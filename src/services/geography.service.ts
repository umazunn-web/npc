import { randomUUID } from 'crypto';
import { z } from 'zod';
import { getMasterDb } from '../database';
import { AppError } from '../lib/errors';
import { AuthUser } from '../lib/roles';

export interface Chain { stateId: string; stateName: string; stateCode: string; stateSlug: string; lgaId?: string; lgaName?: string; wardId?: string; wardName?: string; eaId?: string; eaCode?: string }
const notFound = () => new AppError(404, 'NOT_FOUND', 'Geographic unit not found');

export async function chainOf(level: 'state' | 'lga' | 'ward' | 'ea', id: string): Promise<Chain> {
  const db = getMasterDb();
  const q: Record<string, string> = {
    state: `SELECT s.id stateId, s.name stateName, s.code stateCode, s.slug stateSlug FROM State s WHERE s.id = ?`,
    lga: `SELECT s.id stateId, s.name stateName, s.code stateCode, s.slug stateSlug, l.id lgaId, l.name lgaName FROM LGA l JOIN State s ON s.id = l.stateId WHERE l.id = ?`,
    ward: `SELECT s.id stateId, s.name stateName, s.code stateCode, s.slug stateSlug, l.id lgaId, l.name lgaName, w.id wardId, w.name wardName FROM Ward w JOIN LGA l ON l.id = w.lgaId JOIN State s ON s.id = l.stateId WHERE w.id = ?`,
    ea: `SELECT s.id stateId, s.name stateName, s.code stateCode, s.slug stateSlug, l.id lgaId, l.name lgaName, w.id wardId, w.name wardName, e.id eaId, e.code eaCode FROM EnumerationArea e JOIN Ward w ON w.id = e.wardId JOIN LGA l ON l.id = w.lgaId JOIN State s ON s.id = l.stateId WHERE e.id = ?`,
  };
  const r = (await db.query<Chain>(q[level], [id]))[0];
  if (!r) throw notFound();
  return r;
}

/** Does the actor's own area contain this unit? (management scope) */
export function actorCovers(a: AuthUser, c: Chain): boolean {
  switch (a.role) {
    case 'SUPER_ADMIN': return true;
    case 'STATE_ADMIN': return a.stateId === c.stateId;
    case 'LGA_OFFICER': return !!a.lgaId && a.lgaId === c.lgaId;
    case 'WARD_SUPERVISOR': return !!a.wardId && a.wardId === c.wardId;
    default: return false;
  }
}
export const assertCovers = (a: AuthUser, c: Chain) => { if (!actorCovers(a, c)) throw new AppError(403, 'FORBIDDEN_SCOPE', 'Outside your assigned area'); };

/** May the user look at the children of this unit? Returns an extra SQL filter restricting the list to their own branch. */
function viewScope(a: AuthUser, c: Chain, child: 'lga' | 'ward' | 'ea'): { sql: string; params: unknown[] } {
  const deny = () => { throw new AppError(403, 'FORBIDDEN_SCOPE', 'Outside your assigned area'); };
  if (a.role === 'SUPER_ADMIN') return { sql: '', params: [] };
  if (a.stateId !== c.stateId) deny();
  if (a.role === 'STATE_ADMIN') return { sql: '', params: [] };
  if (child === 'lga') return { sql: ' AND l.id = ?', params: [a.lgaId] };
  if (a.lgaId !== c.lgaId) deny();
  if (a.role === 'LGA_OFFICER') return { sql: '', params: [] };
  if (child === 'ward') return { sql: ' AND w.id = ?', params: [a.wardId] };
  if (a.wardId !== c.wardId) deny();
  if (a.role === 'WARD_SUPERVISOR') return { sql: '', params: [] };
  return { sql: ' AND e.id = ?', params: [a.enumerationAreaId] };
}

export async function listStates(a: AuthUser) {
  const where = a.role === 'SUPER_ADMIN' ? '' : 'WHERE s.id = ?';
  return getMasterDb().query(`SELECT s.id, s.code, s.name, s.slug, s.isFct,
    (SELECT COUNT(*) FROM LGA l WHERE l.stateId = s.id) AS lgaCount,
    (SELECT COUNT(*) FROM UserAssignment ua WHERE ua.stateId = s.id AND ua.status = 'ACTIVE') AS staffCount,
    t.status AS tenantStatus, t.schemaVersion
    FROM State s LEFT JOIN TenantRegistry t ON t.stateId = s.id ${where} ORDER BY s.name`, a.role === 'SUPER_ADMIN' ? [] : [a.stateId]);
}
export async function listLgas(a: AuthUser, stateId: string) {
  const c = await chainOf('state', stateId); const f = viewScope(a, c, 'lga');
  return getMasterDb().query(`SELECT l.id, l.name, l.code, (SELECT COUNT(*) FROM Ward w WHERE w.lgaId = l.id) AS wardCount FROM LGA l WHERE l.stateId = ?${f.sql} ORDER BY l.name`, [stateId, ...f.params]);
}
export async function listWards(a: AuthUser, lgaId: string) {
  const c = await chainOf('lga', lgaId); const f = viewScope(a, c, 'ward');
  return getMasterDb().query(`SELECT w.id, w.name, w.code, (SELECT COUNT(*) FROM EnumerationArea e WHERE e.wardId = w.id) AS areaCount FROM Ward w JOIN LGA l ON l.id = w.lgaId WHERE w.lgaId = ?${f.sql} ORDER BY w.name`, [lgaId, ...f.params]);
}
export async function listAreas(a: AuthUser, wardId: string) {
  const c = await chainOf('ward', wardId); const f = viewScope(a, c, 'ea');
  return getMasterDb().query(`SELECT e.id, e.code, e.name, e.status FROM EnumerationArea e JOIN Ward w ON w.id = e.wardId JOIN LGA l ON l.id = w.lgaId WHERE e.wardId = ?${f.sql} ORDER BY e.code`, [wardId, ...f.params]);
}

const nm = z.string().trim().min(2).max(80);
export const createLgaSchema = z.object({ stateId: z.string().uuid(), name: nm, code: z.string().trim().max(20).optional() });
export const createWardSchema = z.object({ lgaId: z.string().uuid(), name: nm, code: z.string().trim().max(20).optional() });
export const createAreaSchema = z.object({ wardId: z.string().uuid(), code: z.string().trim().min(2).max(30), name: z.string().trim().max(120).optional() });
export const importSchema = z.object({ stateId: z.string().uuid(), rows: z.array(z.object({ lga: nm, ward: nm.optional(), areaCode: z.string().trim().min(2).max(30).optional(), areaName: z.string().trim().max(120).optional() })).min(1).max(3000) });

const dupe = (e: unknown) => (e as { code?: string }).code === 'ER_DUP_ENTRY';
async function insertOrConflict(fn: () => Promise<unknown>) { try { await fn(); } catch (e) { if (dupe(e)) throw new AppError(409, 'ALREADY_EXISTS', 'This item already exists'); throw e; } }

export async function createLga(a: AuthUser, b: z.infer<typeof createLgaSchema>) {
  const c = await chainOf('state', b.stateId); assertCovers(a, c);
  const id = randomUUID();
  await insertOrConflict(() => getMasterDb().exec('INSERT INTO LGA (id, stateId, name, code) VALUES (?,?,?,?)', [id, b.stateId, b.name, b.code ?? null]));
  return { id, name: b.name };
}
export async function createWard(a: AuthUser, b: z.infer<typeof createWardSchema>) {
  const c = await chainOf('lga', b.lgaId); assertCovers(a, c);
  const id = randomUUID();
  await insertOrConflict(() => getMasterDb().exec('INSERT INTO Ward (id, lgaId, name, code) VALUES (?,?,?,?)', [id, b.lgaId, b.name, b.code ?? null]));
  return { id, name: b.name };
}
export async function createArea(a: AuthUser, b: z.infer<typeof createAreaSchema>) {
  const c = await chainOf('ward', b.wardId); assertCovers(a, c);
  const id = randomUUID();
  await insertOrConflict(() => getMasterDb().exec('INSERT INTO EnumerationArea (id, wardId, code, name) VALUES (?,?,?,?)', [id, b.wardId, b.code, b.name ?? null]));
  return { id, code: b.code };
}

/** Bulk import of VERIFIED geography. LGAs must already exist or are created; duplicates are skipped. */
export async function importGeography(a: AuthUser, b: z.infer<typeof importSchema>) {
  const c = await chainOf('state', b.stateId); assertCovers(a, c);
  const counts = { lgas: 0, wards: 0, areas: 0, skipped: 0 };
  await getMasterDb().transaction(async (tx) => {
    const lgaIds = new Map<string, string>(); const wardIds = new Map<string, string>();
    for (const r of b.rows) {
      let lgaId = lgaIds.get(r.lga.toLowerCase());
      if (!lgaId) {
        const ex = (await tx.query<{ id: string }>('SELECT id FROM LGA WHERE stateId = ? AND name = ?', [b.stateId, r.lga]))[0];
        lgaId = ex?.id ?? randomUUID();
        if (!ex) { await tx.exec('INSERT INTO LGA (id, stateId, name) VALUES (?,?,?)', [lgaId, b.stateId, r.lga]); counts.lgas++; }
        lgaIds.set(r.lga.toLowerCase(), lgaId);
      }
      if (!r.ward) continue;
      const wk = `${lgaId}|${r.ward.toLowerCase()}`;
      let wardId = wardIds.get(wk);
      if (!wardId) {
        const ex = (await tx.query<{ id: string }>('SELECT id FROM Ward WHERE lgaId = ? AND name = ?', [lgaId, r.ward]))[0];
        wardId = ex?.id ?? randomUUID();
        if (!ex) { await tx.exec('INSERT INTO Ward (id, lgaId, name) VALUES (?,?,?)', [wardId, lgaId, r.ward]); counts.wards++; }
        wardIds.set(wk, wardId);
      }
      if (!r.areaCode) continue;
      const res = await tx.exec('INSERT IGNORE INTO EnumerationArea (id, wardId, code, name) VALUES (?,?,?,?)', [randomUUID(), wardId, r.areaCode, r.areaName ?? null]);
      if (res.affectedRows) counts.areas++; else counts.skipped++;
    }
  });
  return counts;
}
