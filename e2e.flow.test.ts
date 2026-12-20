// End-to-end workflow against a real MySQL/MariaDB (fictional data only). Skipped unless TEST_DB_ADMIN_URL is set.
import mysql from 'mysql2/promise';
import path from 'path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrations } from '../scripts/lib/migrate';
import { encryptSecret } from '../src/lib/secretBox';
import { totpAt } from '../src/lib/totp';

const ADMIN = process.env.TEST_DB_ADMIN_URL;
const KEY = 'ab'.repeat(32);
const [M, G, K] = ['census_e2e_master', 'census_e2e_gombe', 'census_e2e_kano'];
const H = { 'X-NPCMS-Client': 'web' };
const BOOT = { identifier: 'zunnurain224@gmail.com', password: process.env.NPCMS_INITIAL_PASSWORD ?? '' };
const NEWPW = 'Fresh-Password-2026';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!ADMIN || !process.env.NPCMS_INITIAL_PASSWORD)('NPCMS end-to-end (Modules 03-10)', () => {
  let app: any; let admin: mysql.Connection;
  const A = () => request.agent(app);
  const api = (ag: any, m: 'get' | 'post' | 'patch', u: string, b?: unknown) => { const r = ag[m](`/api/v1${u}`).set(H); return b === undefined ? r : r.send(b); };
  const login = (ag: any, id: string, pw: string, mfaCode?: string) => api(ag, 'post', '/auth/login', { identifier: id, password: pw, mfaCode });
  const ids: Record<string, string> = {};
  let sup: any, sa: any, lo: any, ws: any, en: any, ksa: any, ken: any;
  const creds: Record<string, { email: string; pw: string }> = {};

  async function onboard(creator: any, creatorPw: string, key: string, body: Record<string, unknown>, ag: any) {
    const r = await api(creator, 'post', '/staff', { ...body, confirmPassword: creatorPw });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const email = body.email as string; const temp = r.body.data.temporaryPassword as string;
    expect((await login(ag, email, temp)).status).toBe(200);
    expect((await api(ag, 'get', '/staff')).status).toBe(403); // blocked until the password is changed (or by role)
    const c = await api(ag, 'post', '/auth/change-password', { currentPassword: temp, newPassword: NEWPW });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    creds[key] = { email, pw: NEWPW };
    return r.body.data;
  }

  beforeAll(async () => {
    admin = await mysql.createConnection({ uri: ADMIN, multipleStatements: true });
    for (const db of [M, G, K]) { await admin.query(`DROP DATABASE IF EXISTS \`${db}\``); await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`); }
    const root = path.resolve(__dirname, '../sql');
    for (const [db, dir, prefix] of [[M, 'master', 'master'], [G, 'state', 'state'], [K, 'state', 'state']]) {
      const c = await mysql.createConnection({ uri: ADMIN!.replace(/\/?$/, `/${db}`), multipleStatements: true });
      await applyMigrations(c, path.join(root, dir), prefix); await c.end();
    }
    const u = new URL(ADMIN!);
    const pw = decodeURIComponent(u.password);
    for (const [slug, db] of [['gombe', G], ['kano', K]]) {
      await admin.query(`INSERT INTO \`${M}\`.TenantRegistry (id, stateId, dbHost, dbPort, dbName, dbUser, dbPasswordEnc, sslMode, status) SELECT UUID(), id, ?, ?, ?, ?, ?, 'DISABLED', 'ACTIVE' FROM \`${M}\`.State WHERE slug = ?`,
        [u.hostname, Number(u.port || 3306), db, decodeURIComponent(u.username), encryptSecret(pw, KEY), slug]);
    }
    Object.assign(process.env, { NODE_ENV: 'test', JWT_SECRET: 'j'.repeat(48), TENANT_SECRET_KEY: KEY, BCRYPT_COST: '4', COOKIE_SAMESITE: 'lax', FRONTEND_ORIGINS: 'http://localhost:5173',
      MASTER_DATABASE_URL: `mysql://${u.username}:${u.password}@${u.hostname}:${u.port || 3306}/${M}` });
    app = (await import('../src/app')).createApp();
    [sup, sa, lo, ws, en, ksa, ken] = [A(), A(), A(), A(), A(), A(), A()];
  }, 60000);
  afterAll(async () => { for (const db of [M, G, K]) await admin?.query(`DROP DATABASE IF EXISTS \`${db}\``); await admin?.end(); const { _setMasterDb } = await import('../src/database'); await (async () => undefined)(); _setMasterDb(null); });

  it('built-in first admin signs in; database user row is created; wrong password rejected', async () => {
    expect((await login(A(), BOOT.identifier, 'wrong')).status).toBe(401);
    const r = await login(sup, BOOT.identifier, BOOT.password);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.user.role).toBe('SUPER_ADMIN');
    creds.sup = { email: BOOT.identifier, pw: BOOT.password };
    const me = await api(sup, 'get', '/auth/me'); expect(me.body.data.user.staffId).toBe('NPCMS-BOOT-0001');
  });

  it('geography: 37 states, Gombe has its 11 LGAs, verified data can be imported, scope is enforced', async () => {
    const st = await api(sup, 'get', '/geography/states');
    expect(st.body.data).toHaveLength(37);
    for (const s of st.body.data) ids[s.slug] = s.id;
    expect((await api(sup, 'get', `/geography/states/${ids.gombe}/lgas`)).body.data).toHaveLength(11);
    const imp = await api(sup, 'post', '/geography/import', { stateId: ids.gombe, rows: [
      { lga: 'Akko', ward: 'Test Ward A', areaCode: 'GO-T-001' }, { lga: 'Akko', ward: 'Test Ward A', areaCode: 'GO-T-002' }, { lga: 'Akko', ward: 'Test Ward B', areaCode: 'GO-T-003' }] });
    expect(imp.status, JSON.stringify(imp.body)).toBe(200); expect(imp.body.data).toMatchObject({ wards: 2, areas: 3 });
    const k = await api(sup, 'post', '/geography/import', { stateId: ids.kano, rows: [{ lga: 'Dala', ward: 'Test Ward K', areaCode: 'KN-T-001' }] });
    expect(k.status).toBe(200);
    const lgas = (await api(sup, 'get', `/geography/states/${ids.gombe}/lgas`)).body.data; ids.akko = lgas.find((l: any) => l.name === 'Akko').id;
    const wards = (await api(sup, 'get', `/geography/lgas/${ids.akko}/wards`)).body.data; ids.wardA = wards.find((w: any) => w.name === 'Test Ward A').id; ids.wardB = wards.find((w: any) => w.name === 'Test Ward B').id;
    const areas = (await api(sup, 'get', `/geography/wards/${ids.wardA}/areas`)).body.data; ids.ea1 = areas.find((a: any) => a.code === 'GO-T-001').id; ids.ea2 = areas.find((a: any) => a.code === 'GO-T-002').id;
    const kl = (await api(sup, 'get', `/geography/states/${ids.kano}/lgas`)).body.data; ids.dala = kl.find((l: any) => l.name === 'Dala').id;
    const kw = (await api(sup, 'get', `/geography/lgas/${ids.dala}/wards`)).body.data[0]; ids.kward = kw.id;
    ids.kea = (await api(sup, 'get', `/geography/wards/${ids.kward}/areas`)).body.data[0].id;
  });

  it('staff hierarchy: Super Admin -> State Admin -> LGA Officer -> Ward Supervisor -> Enumerator', async () => {
    expect((await api(sup, 'post', '/staff', { fullName: 'Test Gombe Admin', email: 'sa.gombe@test.local', role: 'STATE_ADMIN', stateId: ids.gombe, confirmPassword: 'nope' })).status).toBe(403);
    await onboard(sup, BOOT.password, 'sa', { fullName: 'Test Gombe Admin', email: 'sa.gombe@test.local', role: 'STATE_ADMIN', stateId: ids.gombe }, sa);
    await onboard(sup, BOOT.password, 'ksa', { fullName: 'Test Kano Admin', email: 'sa.kano@test.local', role: 'STATE_ADMIN', stateId: ids.kano }, ksa);
    // rules
    expect((await api(sa, 'post', '/staff', { fullName: 'Another Admin', email: 'x@test.local', role: 'STATE_ADMIN', stateId: ids.gombe, confirmPassword: NEWPW })).body.error.code).toBe('FORBIDDEN_ROLE');
    expect((await api(sa, 'post', '/staff', { fullName: 'Wrong State', email: 'y@test.local', role: 'LGA_OFFICER', lgaId: ids.dala, confirmPassword: NEWPW })).body.error.code).toBe('FORBIDDEN_SCOPE');
    await onboard(sa, NEWPW, 'lo', { fullName: 'Test Akko Officer', email: 'lo.akko@test.local', role: 'LGA_OFFICER', lgaId: ids.akko }, lo);
    expect((await api(sa, 'post', '/staff', { fullName: 'Second Officer', email: 'lo2@test.local', role: 'LGA_OFFICER', lgaId: ids.akko, confirmPassword: NEWPW })).body.error.code).toBe('ASSIGNMENT_CONFLICT');
    await onboard(lo, NEWPW, 'ws', { fullName: 'Test Ward Supervisor', email: 'ws.a@test.local', role: 'WARD_SUPERVISOR', wardId: ids.wardA }, ws);
    expect((await api(lo, 'post', '/staff', { fullName: 'Direct Enumerator', email: 'e0@test.local', role: 'ENUMERATOR', enumerationAreaId: ids.ea1, confirmPassword: NEWPW })).body.error.code).toBe('FORBIDDEN_ROLE');
    await onboard(ws, NEWPW, 'en', { fullName: 'Test Enumerator One', email: 'en.1@test.local', role: 'ENUMERATOR', enumerationAreaId: ids.ea1 }, en);
    expect((await api(ws, 'post', '/staff', { fullName: 'Dup Area', email: 'en.dup@test.local', role: 'ENUMERATOR', enumerationAreaId: ids.ea1, confirmPassword: NEWPW })).body.error.code).toBe('ASSIGNMENT_CONFLICT');
    expect((await api(ws, 'post', '/staff', { fullName: 'Other Ward', email: 'en.b@test.local', role: 'ENUMERATOR', enumerationAreaId: (await api(lo, 'get', `/geography/wards/${ids.wardB}/areas`)).body.data[0].id, confirmPassword: NEWPW })).body.error.code).toBe('FORBIDDEN_SCOPE');
    const klo = A(), kws = A();
    await onboard(ksa, NEWPW, 'klo', { fullName: 'Test Dala Officer', email: 'lo.dala@test.local', role: 'LGA_OFFICER', lgaId: ids.dala }, klo);
    await onboard(klo, NEWPW, 'kws', { fullName: 'Test Kano Supervisor', email: 'ws.k@test.local', role: 'WARD_SUPERVISOR', wardId: ids.kward }, kws);
    await onboard(kws, NEWPW, 'ken', { fullName: 'Test Kano Enumerator', email: 'en.k@test.local', role: 'ENUMERATOR', enumerationAreaId: ids.kea }, ken);
    // visibility
    const list = await api(sa, 'get', '/staff'); expect(list.body.data.items.map((x: any) => x.role).sort()).toEqual(['ENUMERATOR', 'LGA_OFFICER', 'WARD_SUPERVISOR']);
    expect((await api(en, 'get', '/staff')).status).toBe(403);
    const kemails = (await api(ksa, 'get', '/staff')).body.data.items.map((x: any) => x.email);
    expect(kemails.sort()).toEqual(['en.k@test.local', 'lo.dala@test.local', 'ws.k@test.local']);
  });

  const hh: Record<string, string> = {};
  const full = { householdType: 'PRIVATE', headName: 'Test Head One', community: 'Test Community', street: 'Test Street', buildingNumber: '12', expectedMembers: 2,
    housing: { dwellingType: 'FLAT', occupancy: 'OCCUPIED', rooms: 3, drinkingWater: 'PIPED', toiletFacility: 'FLUSH', electricity: true, cookingFuel: 'GAS', tenure: 'RENTED' } };

  it('household and person registration (Modules 06/07) with server-derived geography', async () => {
    const c = await api(en, 'post', '/households', { ...full, housing: { dwellingType: 'FLAT' }, stateId: ids.kano, enumerationAreaId: ids.kea });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    hh.id = c.body.data.household.id;
    expect(c.body.data.household.householdCode).toMatch(/^GO-\d{6}$/);
    expect(c.body.data.household.enumerationAreaId).toBe(ids.ea1); // browser-supplied area ignored
    expect(c.body.data.household.status).toBe('DRAFT');
    expect((await api(en, 'patch', `/households/${hh.id}`, { ...full, expectedVersion: 1 })).status).toBe(200);
    expect((await api(en, 'patch', `/households/${hh.id}`, { headName: 'Stale', expectedVersion: 1 })).body.error.code).toBe('VERSION_CONFLICT');
    // incomplete submit
    const s0 = await api(en, 'post', `/households/${hh.id}/submit`); expect(s0.status).toBe(422); expect(s0.body.error.details.some((d: any) => d.field === 'persons')).toBe(true);
    // persons
    const head = await api(en, 'post', `/households/${hh.id}/persons`, { fullName: 'Test Person Head', sex: 'MALE', dateOfBirth: '1985-04-02', relationshipToHead: 'HEAD', maritalStatus: 'MARRIED', educationLevel: 'SECONDARY', employmentStatus: 'EMPLOYED', occupation: 'Test Trader' });
    expect(head.status, JSON.stringify(head.body)).toBe(201);
    expect((await api(en, 'post', `/households/${hh.id}/persons`, { fullName: 'Second Head', sex: 'FEMALE', estimatedAgeYears: 30, relationshipToHead: 'HEAD' })).body.error.code).toBe('HEAD_EXISTS');
    const bad = await api(en, 'post', `/households/${hh.id}/persons`, { fullName: 'Test Toddler', sex: 'FEMALE', estimatedAgeYears: 2, relationshipToHead: 'CHILD', schoolAttendance: 'ATTENDING', occupation: 'x' });
    expect(bad.status).toBe(422); expect(bad.body.error.code).toBe('NOT_APPLICABLE');
    expect((await api(en, 'post', `/households/${hh.id}/persons`, { fullName: 'No Age', sex: 'FEMALE', relationshipToHead: 'CHILD' })).status).toBe(422);
    const kid = await api(en, 'post', `/households/${hh.id}/persons`, { fullName: 'Test Toddler', sex: 'FEMALE', estimatedAgeYears: 2, relationshipToHead: 'CHILD' });
    expect(kid.status).toBe(201); hh.kid = kid.body.data.person.id;
    const dup = await api(en, 'post', `/households/${hh.id}/persons`, { fullName: 'test toddler', sex: 'FEMALE', estimatedAgeYears: 2, relationshipToHead: 'CHILD' });
    expect(dup.body.data.duplicateSuggestions).toHaveLength(1); // suggested, never merged
    await api(en, 'patch', `/persons/${dup.body.data.person.id}`, { fullName: 'Test Toddler Two', sex: 'MALE' });
    const sub = await api(en, 'post', `/households/${hh.id}/submit`);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200); expect(sub.body.data.status).toBe('SUBMITTED');
    expect((await api(en, 'patch', `/households/${hh.id}`, { headName: 'Too Late' })).body.error.code).toBe('NOT_EDITABLE');
    expect((await api(en, 'patch', `/persons/${hh.kid}`, { fullName: 'Too Late' })).body.error.code).toBe('NOT_EDITABLE');
    // isolation between enumerators, wards and states
    const kc = await api(ken, 'post', '/households', { headName: 'Test Kano Head', householdType: 'PRIVATE' });
    expect(kc.status, JSON.stringify(kc.body)).toBe(201); hh.kano = kc.body.data.household.id;
    expect(kc.body.data.household.householdCode).toMatch(/^KN-/);
    expect((await api(en, 'get', `/households/${hh.kano}`)).status).toBe(404);
    expect((await api(ken, 'get', `/households/${hh.id}`)).status).toBe(404);
    expect((await api(en, 'get', '/households')).body.data.items.map((h: any) => h.id)).toEqual([hh.id]);
    expect((await api(sup, 'get', '/households')).status).toBe(403);
  });

  it('verification workflow (Module 08): transitions, reasons, audit, concurrency', async () => {
    const q = await api(ws, 'get', '/reviews?status=SUBMITTED'); expect(q.body.data.items.map((i: any) => i.id)).toContain(hh.id);
    expect((await api(ksa, 'get', `/reviews/${hh.id}`)).status).toBe(404);
    const d = await api(ws, 'get', `/reviews/${hh.id}`); expect(d.body.data.persons.length).toBe(3); const v = d.body.data.household.version;
    expect((await api(ws, 'post', `/reviews/${hh.id}/decision`, { decision: 'ACCEPT', expectedVersion: v - 1 })).body.error.code).toBe('VERSION_CONFLICT');
    expect((await api(ws, 'post', `/reviews/${hh.id}/decision`, { decision: 'RETURN', expectedVersion: v })).status).toBe(400);
    expect((await api(en, 'post', `/reviews/${hh.id}/decision`, { decision: 'ACCEPT', expectedVersion: v })).status).toBe(403);
    expect((await api(ws, 'post', `/reviews/${hh.id}/decision`, { decision: 'START', expectedVersion: v })).body.data.household.status).toBe('UNDER_REVIEW');
    const ret = await api(ws, 'post', `/reviews/${hh.id}/decision`, { decision: 'RETURN', reason: 'Please check the number of rooms', expectedVersion: v + 1 });
    expect(ret.body.data.household.status).toBe('CORRECTION_REQUIRED');
    const mine = await api(en, 'get', `/households/${hh.id}`); expect(mine.body.data.lastReview.reason).toContain('rooms');
    expect((await api(en, 'patch', `/households/${hh.id}`, { housing: { rooms: 4 } })).status).toBe(200);
    expect((await api(en, 'post', `/households/${hh.id}/submit`)).body.data.status).toBe('SUBMITTED');
    const v2 = (await api(ws, 'get', `/reviews/${hh.id}`)).body.data.household.version;
    const acc = await api(ws, 'post', `/reviews/${hh.id}/decision`, { decision: 'ACCEPT', expectedVersion: v2 });
    expect(acc.body.data.household.status).toBe('VERIFIED'); expect(acc.body.data.persons.every((p: any) => p.status === 'VERIFIED')).toBe(true);
    expect(acc.body.data.history.length).toBe(2);
    expect((await api(ws, 'post', `/reviews/${hh.id}/decision`, { decision: 'REJECT', reason: 'late', expectedVersion: v2 + 1 })).body.error.code).toBe('INVALID_TRANSITION');
    // two reviewers at once: exactly one wins
    const c = await api(en, 'post', '/households', { ...full, headName: 'Test Head Race' }); const id2 = c.body.data.household.id;
    await api(en, 'post', `/households/${id2}/persons`, { fullName: 'Test Race Head', sex: 'MALE', dateOfBirth: '1980-01-01', relationshipToHead: 'HEAD' });
    await api(en, 'patch', `/households/${id2}`, { expectedMembers: 1 });
    expect((await api(en, 'post', `/households/${id2}/submit`)).status).toBe(200);
    const vv = (await api(ws, 'get', `/reviews/${id2}`)).body.data.household.version; const w2 = A(); await login(w2, creds.ws.email, creds.ws.pw); const l2 = A(); await login(l2, creds.lo.email, creds.lo.pw);
    const [a, b] = await Promise.all([api(ws, 'post', `/reviews/${id2}/decision`, { decision: 'ACCEPT', expectedVersion: vv }), api(l2, 'post', `/reviews/${id2}/decision`, { decision: 'REJECT', reason: 'dup', expectedVersion: vv })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it('dashboards, aggregation and reports (Modules 05/10)', async () => {
    const st = await api(sa, 'get', '/dashboards/state'); expect(st.status, JSON.stringify(st.body)).toBe(200);
    expect(st.body.data.lgas).toHaveLength(11); expect(st.body.data.snapshot.households.VERIFIED + st.body.data.snapshot.households.REJECTED).toBeGreaterThanOrEqual(2);
    expect((await api(lo, 'get', '/dashboards/lga')).body.data.wards.length).toBe(2);
    expect((await api(ws, 'get', '/dashboards/ward')).body.data.coverage.total).toBe(2);
    const ed = await api(en, 'get', '/dashboards/enumerator'); expect(ed.body.data.counts.approved).toBeGreaterThanOrEqual(1); expect(ed.body.data.assignment.eaCode).toBe('GO-T-001');
    expect((await api(en, 'get', '/dashboards/state')).status).toBe(403);
    expect((await api(sa, 'get', '/dashboards/national')).status).toBe(403);
    expect((await api(sup, 'get', '/dashboards/national')).body.data.empty).toBe(true);
    const rf = await api(sup, 'post', '/reports/refresh'); expect(rf.body.data.states.filter((s: any) => s.ok)).toHaveLength(2);
    const nat = await api(sup, 'get', '/dashboards/national').then((r: any) => r.body.data);
    expect(nat.reportingStates).toBe(2); expect(nat.totals.persons).toBeGreaterThanOrEqual(4); expect(nat.published).toBeNull();
    expect(JSON.stringify(nat)).not.toMatch(/Test Person|Test Head/); // aggregates only
    const rep = await api(sa, 'get', '/reports/demographics?lang=ha'); expect(rep.status).toBe(200);
    expect(rep.body.data.tables[0].columns.map((c: any) => c.label)).toContain('Rukunin shekaru');
    expect(JSON.stringify(rep.body.data.tables[0].rows)).toContain('<5'); // small cells suppressed
    expect((await api(en, 'get', '/reports/geography')).status).toBe(403);
    expect((await api(lo, 'get', '/reports/geography')).body.data.tables[0].rows).toHaveLength(2);
    expect((await api(sup, 'get', '/reports/summary')).body.data.tables[0].rows).toHaveLength(2);
    for (const [format, type] of [['csv', 'text/csv'], ['xlsx', 'spreadsheetml'], ['pdf', 'application/pdf']] as const) {
      const r = await sa.post('/api/v1/reports/export').set(H).send({ report: 'verification', format, lang: 'en' }).buffer(true).parse((res: any, cb: any) => { const d: Buffer[] = []; res.on('data', (c: Buffer) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
      expect(r.status, format).toBe(200); expect(r.headers['content-type']).toContain(type); expect((r.body as Buffer).length).toBeGreaterThan(200);
      if (format === 'pdf') expect((r.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    }
    const t = await api(sup, 'get', '/admin/tenants'); expect(t.body.data.tenants.every((x: any) => x.reachable && x.schemaVersion === 'state-002')).toBe(true);
    expect((await api(sa, 'get', '/admin/tenants')).status).toBe(403);
  });

  it('account security: lockout, disable/session revocation, reassign, MFA', async () => {
    const t = A();
    for (let i = 0; i < 5; i++) expect((await login(t, creds.ws.email, 'wrong-password-1')).status).toBe(401);
    expect((await login(t, creds.ws.email, creds.ws.pw)).status).toBe(423); // locked even with the right password
    const enUser = (await api(sa, 'get', '/staff?role=ENUMERATOR')).body.data.items[0];
    expect((await api(sa, 'post', `/staff/${enUser.id}/disable`, { confirmPassword: 'bad' })).status).toBe(403);
    expect((await api(sa, 'post', `/staff/${enUser.id}/disable`, { confirmPassword: NEWPW })).body.data.status).toBe('DISABLED');
    expect((await api(en, 'get', '/dashboards/enumerator')).status).toBe(401); // existing session revoked
    expect((await login(A(), creds.en.email, creds.en.pw)).body.error.code).toBe('ACCOUNT_DISABLED');
    await api(sa, 'post', `/staff/${enUser.id}/enable`, { confirmPassword: NEWPW });
    const rs = await api(sa, 'post', `/staff/${enUser.id}/reset-password`, { confirmPassword: NEWPW });
    expect(rs.body.data.temporaryPassword).toHaveLength(12);
    const mv = await api(sa, 'patch', `/staff/${enUser.id}`, { enumerationAreaId: ids.ea2, confirmPassword: NEWPW }); expect(mv.status, JSON.stringify(mv.body)).toBe(200);
    const hist = await api(sa, 'get', `/staff/${enUser.id}/assignments`); expect(hist.body.data.length).toBe(2); expect(hist.body.data.filter((h: any) => h.status === 'ACTIVE')).toHaveLength(1);
    // MFA for the super admin
    const setup = await api(sup, 'post', '/auth/mfa/setup'); const secret = setup.body.data.secret;
    expect((await api(sup, 'post', '/auth/mfa/enable', { code: '000000' })).status).toBe(400);
    expect((await api(sup, 'post', '/auth/mfa/enable', { code: totpAt(secret, Date.now()) })).status).toBe(200);
    const m1 = await login(A(), BOOT.identifier, BOOT.password); expect(m1.body.error.code).toBe('MFA_REQUIRED');
    expect((await login(A(), BOOT.identifier, BOOT.password, totpAt(secret, Date.now()))).status).toBe(200);
    expect((await api(sup, 'post', '/staff', { fullName: 'Test Second Admin', email: 'sa2@test.local', role: 'STATE_ADMIN', stateId: ids.kano, confirmPassword: BOOT.password })).body.error.code).toBe('REAUTH_FAILED');
    const [al] = await admin.query(`SELECT COUNT(*) c FROM \`${M}\`.MasterAuditLog WHERE action IN ('LOGIN','STAFF_CREATED','STAFF_DISABLED','MFA_ENABLED')`);
    expect(Number((al as any)[0].c)).toBeGreaterThan(8);
    const [sl] = await admin.query(`SELECT COUNT(*) c FROM \`${G}\`.StateAuditLog WHERE action IN ('HOUSEHOLD_SUBMITTED','REVIEW_ACCEPT')`);
    expect(Number((sl as any)[0].c)).toBeGreaterThanOrEqual(3);
  });
});
