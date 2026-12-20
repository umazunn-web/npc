import { getMasterDb, getTenantService, SqlTenantRegistry } from '../database';
import { Db } from '../database/types';
import { AppError } from '../lib/errors';
import { AuthUser } from '../lib/roles';
import { chainOf } from './geography.service';
import { householdScope, tenantDb } from './tenantAccess';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Scope = { sql: string; params: unknown[] };
export const AGE = 'COALESCE(TIMESTAMPDIFF(YEAR, p.dateOfBirth, CURDATE()), p.estimatedAgeYears)';
const n = (v: unknown) => Number(v ?? 0);
export const BUCKETS = ['DRAFT', 'SUBMITTED', 'VERIFIED', 'REJECTED'] as const;
const hBucket = `CASE WHEN h.status IN ('DRAFT','CORRECTION_REQUIRED') THEN 'DRAFT' WHEN h.status IN ('SUBMITTED','UNDER_REVIEW') THEN 'SUBMITTED' WHEN h.status = 'VERIFIED' THEN 'VERIFIED' ELSE 'REJECTED' END`;
const pBucket = hBucket.replace(/h\.status/g, 'p.status');

export interface Snapshot {
  households: Record<string, number> & { byStatus: Record<string, number> };
  persons: Record<string, { total: number; male: number; female: number; children: number }>;
}

/** Counts for any scope. Draft, submitted and verified are always kept apart. */
export async function snapshot(db: Db, sc: Scope): Promise<Snapshot> {
  const hs = await db.query<any>(`SELECT h.status, ${hBucket} AS bucket, COUNT(*) c FROM Household h WHERE ${sc.sql} GROUP BY h.status, bucket`, sc.params);
  const households: any = { DRAFT: 0, SUBMITTED: 0, VERIFIED: 0, REJECTED: 0, byStatus: {} };
  for (const r of hs) { households[r.bucket] += n(r.c); households.byStatus[r.status] = n(r.c); }
  const ps = await db.query<any>(`SELECT ${pBucket} AS bucket, COUNT(*) total, SUM(p.sex = 'MALE') male, SUM(p.sex = 'FEMALE') female, SUM(${AGE} < 18) children
    FROM Person p JOIN Household h ON h.id = p.householdId WHERE ${sc.sql} GROUP BY bucket`, sc.params);
  const persons: any = Object.fromEntries(BUCKETS.map((b) => [b, { total: 0, male: 0, female: 0, children: 0 }]));
  for (const r of ps) persons[r.bucket] = { total: n(r.total), male: n(r.male), female: n(r.female), children: n(r.children) };
  return { households, persons };
}
const sumP = (s: Snapshot, f: 'total' | 'male' | 'female' | 'children') => s.persons.DRAFT[f] + s.persons.SUBMITTED[f] + s.persons.VERIFIED[f];

async function daily(db: Db, sc: Scope) {
  return (await db.query<any>(`SELECT DATE(h.createdAt) AS day, COUNT(*) households FROM Household h WHERE ${sc.sql} AND h.createdAt >= DATE_SUB(CURDATE(), INTERVAL 13 DAY) GROUP BY day ORDER BY day`, sc.params)).map((r) => ({ day: String(r.day).slice(0, 10), households: n(r.households) }));
}
async function byUnit(db: Db, sc: Scope, col: 'lgaId' | 'wardId' | 'enumerationAreaId' | 'createdById') {
  const rows = await db.query<any>(`SELECT h.${col} AS unitId, COUNT(*) households, SUM(h.status = 'VERIFIED') verified, SUM(h.status IN ('SUBMITTED','UNDER_REVIEW')) pending,
    SUM(h.status = 'REJECTED') rejected, SUM(h.status = 'CORRECTION_REQUIRED') corrections, SUM(h.status = 'DRAFT') drafts,
    COALESCE(SUM((SELECT COUNT(*) FROM Person p WHERE p.householdId = h.id)), 0) persons FROM Household h WHERE ${sc.sql} GROUP BY h.${col}`, sc.params);
  return new Map(rows.map((r) => [r.unitId, { households: n(r.households), persons: n(r.persons), verified: n(r.verified), pending: n(r.pending), rejected: n(r.rejected), corrections: n(r.corrections), drafts: n(r.drafts) }]));
}
const zero = { households: 0, persons: 0, verified: 0, pending: 0, rejected: 0, corrections: 0, drafts: 0 };
const ids = (xs: string[]) => xs.map(() => '?').join(',');
async function userNames(userIds: string[]) {
  if (!userIds.length) return new Map<string, string>();
  const rows = await getMasterDb().query<any>(`SELECT id, fullName, staffId FROM User WHERE id IN (${ids(userIds)})`, userIds);
  return new Map(rows.map((r) => [r.id, `${r.fullName} (${r.staffId})`]));
}
async function staffCount(where: string, params: unknown[], role: string) {
  return n((await getMasterDb().query<any>(`SELECT COUNT(*) c FROM UserAssignment a JOIN Role r ON r.id = a.roleId JOIN User u ON u.id = a.userId WHERE a.status = 'ACTIVE' AND u.status = 'ACTIVE' AND r.code = ? AND ${where}`, [role, ...params]))[0].c);
}
async function pendingList(db: Db, sc: Scope) {
  return db.query<any>(`SELECT h.id, h.householdCode, h.headName, h.status, h.updatedAt FROM Household h WHERE ${sc.sql} AND h.status IN ('SUBMITTED','UNDER_REVIEW') ORDER BY h.updatedAt LIMIT 8`, sc.params);
}
async function enumeratorRows(db: Db, sc: Scope, role: 'ward' | 'any', whereMaster: string, mParams: unknown[]) {
  const stats = await byUnit(db, sc, 'createdById');
  const staff = await getMasterDb().query<any>(`SELECT u.id, u.fullName, u.staffId, e.code AS areaCode FROM UserAssignment a JOIN User u ON u.id = a.userId JOIN Role r ON r.id = a.roleId LEFT JOIN EnumerationArea e ON e.id = a.enumerationAreaId
    WHERE a.status = 'ACTIVE' AND r.code = 'ENUMERATOR' AND ${whereMaster} ORDER BY u.fullName`, mParams);
  return staff.map((s) => ({ id: s.id, name: s.fullName, staffId: s.staffId, areaCode: s.areaCode, status: s.status, ...(stats.get(s.id) ?? zero) }));
}

export async function stateDashboard(u: AuthUser) {
  const db = await tenantDb(u); const sc = householdScope(u); const snap = await snapshot(db, sc); const per = await byUnit(db, sc, 'lgaId');
  const lgas = (await getMasterDb().query<any>('SELECT id, name FROM LGA WHERE stateId = ? ORDER BY name', [u.stateId])).map((l) => ({ id: l.id, name: l.name, ...(per.get(l.id) ?? zero) }));
  return { scope: { state: u.stateSlug }, snapshot: snap, totals: { persons: sumP(snap, 'total'), male: sumP(snap, 'male'), female: sumP(snap, 'female'), children: sumP(snap, 'children') },
    lgaCount: lgas.length, lgas, activeEnumerators: await staffCount('a.stateId = ?', [u.stateId], 'ENUMERATOR'),
    enumerators: (await enumeratorRows(db, sc, 'any', 'a.stateId = ?', [u.stateId])).sort((a, b) => b.households - a.households).slice(0, 10),
    pending: await pendingList(db, sc), daily: await daily(db, sc), updatedAt: new Date().toISOString() };
}

export async function lgaDashboard(u: AuthUser) {
  const db = await tenantDb(u); const sc = householdScope(u); const snap = await snapshot(db, sc); const per = await byUnit(db, sc, 'wardId');
  const wards = (await getMasterDb().query<any>('SELECT id, name FROM Ward WHERE lgaId = ? ORDER BY name', [u.lgaId])).map((w) => ({ id: w.id, name: w.name, ...(per.get(w.id) ?? zero) }));
  return { snapshot: snap, totals: { persons: sumP(snap, 'total'), male: sumP(snap, 'male'), female: sumP(snap, 'female'), children: sumP(snap, 'children') },
    wards, activeWards: wards.filter((w) => w.households > 0).length, assignedEnumerators: await staffCount('a.lgaId = ?', [u.lgaId], 'ENUMERATOR'),
    enumerators: await enumeratorRows(db, sc, 'any', 'a.lgaId = ?', [u.lgaId]), pending: await pendingList(db, sc), daily: await daily(db, sc), updatedAt: new Date().toISOString() };
}

export async function wardDashboard(u: AuthUser) {
  const db = await tenantDb(u); const sc = householdScope(u); const snap = await snapshot(db, sc); const per = await byUnit(db, sc, 'enumerationAreaId');
  const areas = (await getMasterDb().query<any>('SELECT id, code, name FROM EnumerationArea WHERE wardId = ? ORDER BY code', [u.wardId])).map((e) => ({ id: e.id, code: e.code, ...(per.get(e.id) ?? zero) }));
  return { snapshot: snap, totals: { persons: sumP(snap, 'total') }, assignedHouseholds: snap.households.byStatus ? Object.values(snap.households.byStatus).reduce((a, b) => a + b, 0) : 0,
    areas, coverage: { covered: areas.filter((a) => a.households > 0).length, total: areas.length },
    enumerators: await enumeratorRows(db, sc, 'ward', 'a.wardId = ?', [u.wardId]), pending: await pendingList(db, sc), updatedAt: new Date().toISOString() };
}

export async function enumeratorDashboard(u: AuthUser) {
  const db = await tenantDb(u); const sc = householdScope(u); const snap = await snapshot(db, sc);
  const assignment = u.enumerationAreaId ? await chainOf('ea', u.enumerationAreaId) : null;
  const recent = await db.query<any>(`SELECT h.id, h.householdCode, h.headName, h.status, h.updatedAt FROM Household h WHERE ${sc.sql} ORDER BY h.updatedAt DESC LIMIT 6`, sc.params);
  const corrections = await db.query<any>(`SELECT h.id, h.householdCode, h.headName FROM Household h WHERE ${sc.sql} AND h.status = 'CORRECTION_REQUIRED' ORDER BY h.updatedAt DESC LIMIT 10`, sc.params);
  return { assignment, snapshot: snap, counts: { households: Object.values(snap.households.byStatus).reduce((a, b) => a + b, 0), persons: sumP(snap, 'total') + snap.persons.REJECTED.total,
    drafts: snap.households.byStatus.DRAFT ?? 0, submitted: (snap.households.byStatus.SUBMITTED ?? 0) + (snap.households.byStatus.UNDER_REVIEW ?? 0), corrections: snap.households.byStatus.CORRECTION_REQUIRED ?? 0, approved: snap.households.byStatus.VERIFIED ?? 0 },
    recent, corrections, updatedAt: new Date().toISOString() };
}

/* ---------- National: aggregates only ---------- */
export const suppress = (v: number) => (v > 0 && v < 5 ? null : v);
let refreshing: Promise<unknown> | null = null;

export async function refreshAggregates() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const svc = getTenantService(); const master = getMasterDb(); const out: any[] = [];
    for (const t of (await new SqlTenantRegistry().listAll()).filter((x) => x.status === 'ACTIVE')) {
      try {
        const { client } = await svc.getSystemTenantClient(t.stateId, 'aggregation');
        const snap = await snapshot(client, { sql: '1 = 1', params: [] });
        const ver = (await client.query<any>('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1'))[0]?.version ?? 'unknown';
        const rows: [string, string, number][] = [];
        for (const b of ['DRAFT', 'SUBMITTED', 'VERIFIED'] as const) {
          rows.push(['households', b, snap.households[b]], ['persons', b, snap.persons[b].total], ['persons_male', b, snap.persons[b].male], ['persons_female', b, snap.persons[b].female], ['persons_children', b, snap.persons[b].children]);
        }
        rows.push(['households_rejected', 'SUBMITTED', snap.households.REJECTED], ['persons_rejected', 'SUBMITTED', snap.persons.REJECTED.total]);
        await master.transaction(async (tx) => {
          for (const [metric, ds, value] of rows) {
            await tx.exec(`INSERT INTO AggregateStatistic (id, stateId, metric, referencePeriod, dataStatus, value, schemaVersion, refreshedAt) VALUES (UUID(),?,?,'current',?,?,?,NOW(3))
              ON DUPLICATE KEY UPDATE value = VALUES(value), schemaVersion = VALUES(schemaVersion), refreshedAt = NOW(3)`, [t.stateId, metric, ds, value, ver]);
          }
        });
        out.push({ state: t.stateSlug, ok: true });
      } catch (e) { out.push({ state: t.stateSlug, ok: false, error: e instanceof AppError ? e.code : 'ERROR' }); }
    }
    return out;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export async function aggregateRows() {
  return getMasterDb().query<any>(`SELECT s.id stateId, s.name, s.slug, s.code, a.metric, a.dataStatus, a.value, DATE_FORMAT(a.refreshedAt, '%Y-%m-%dT%H:%i:%sZ') refreshedAt
    FROM AggregateStatistic a JOIN State s ON s.id = a.stateId WHERE a.referencePeriod = 'current' ORDER BY s.name`);
}

export async function nationalDashboard() {
  const rows = await aggregateRows();
  const states = new Map<string, any>(); let refreshedAt: string | null = null;
  const totals: Record<string, number> = {};
  for (const r of rows) {
    const s = states.get(r.stateId) ?? { id: r.stateId, name: r.name, slug: r.slug, code: r.code, m: {} as Record<string, number> };
    s.m[`${r.metric}:${r.dataStatus}`] = n(r.value); states.set(r.stateId, s);
    totals[`${r.metric}:${r.dataStatus}`] = (totals[`${r.metric}:${r.dataStatus}`] ?? 0) + n(r.value);
    if (!refreshedAt || r.refreshedAt > refreshedAt) refreshedAt = r.refreshedAt;
  }
  const g = (m: Record<string, number>, k: string) => m[k] ?? 0;
  const table = [...states.values()].map((s) => ({ id: s.id, name: s.name, slug: s.slug,
    households: suppress(g(s.m, 'households:VERIFIED') + g(s.m, 'households:SUBMITTED') + g(s.m, 'households:DRAFT')),
    persons: suppress(g(s.m, 'persons:VERIFIED') + g(s.m, 'persons:SUBMITTED') + g(s.m, 'persons:DRAFT')),
    verifiedPersons: suppress(g(s.m, 'persons:VERIFIED')), pendingHouseholds: suppress(g(s.m, 'households:SUBMITTED')) }));
  const sumAll = (metric: string) => ['DRAFT', 'SUBMITTED', 'VERIFIED'].reduce((a, b) => a + (totals[`${metric}:${b}`] ?? 0), 0);
  return { empty: rows.length === 0, reportingStates: states.size, refreshedAt,
    totals: { households: sumAll('households'), persons: sumAll('persons'), male: sumAll('persons_male'), female: sumAll('persons_female'), children: sumAll('persons_children'), pendingReview: totals['households:SUBMITTED'] ?? 0,
      verifiedPersons: totals['persons:VERIFIED'] ?? 0, submittedPersons: totals['persons:SUBMITTED'] ?? 0, draftPersons: totals['persons:DRAFT'] ?? 0 },
    states: table.sort((a, b) => (b.persons ?? 0) - (a.persons ?? 0)), published: null };
}
