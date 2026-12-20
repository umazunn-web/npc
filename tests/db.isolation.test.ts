// Integration tests against a real MySQL/MariaDB. Skipped unless TEST_DB_ADMIN_URL is set,
// e.g. TEST_DB_ADMIN_URL=mysql://npcms_admin:pw@127.0.0.1:3306  (needs CREATE DATABASE / CREATE USER / GRANT).
import mysql, { Connection } from 'mysql2/promise';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrations } from '../scripts/lib/migrate';
import { seedFictional } from '../scripts/lib/fictional';

const ADMIN = process.env.TEST_DB_ADMIN_URL;
const sql = path.resolve(__dirname, '../sql');
const G = 'census_test_gombe', K = 'census_test_kano', M = 'census_test_master';

describe.skipIf(!ADMIN)('database-level tenant isolation (fictional data)', () => {
  let admin: Connection, gombe: Connection, kano: Connection;
  const conn = (db: string, user: string, pw: string) => { const u = new URL(ADMIN!); return mysql.createConnection({ host: u.hostname, port: Number(u.port || 3306), user, password: pw, database: db }); };

  beforeAll(async () => {
    admin = await mysql.createConnection({ uri: ADMIN, multipleStatements: true });
    for (const db of [G, K, M]) { await admin.query(`DROP DATABASE IF EXISTS \`${db}\``); await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`); }
    for (const [u, db] of [['t_gombe', G], ['t_kano', K]]) {
      await admin.query(`DROP USER IF EXISTS '${u}'@'%'`);
      await admin.query(`CREATE USER '${u}'@'%' IDENTIFIED BY 'pw_${u}'`);
      await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON \`${db}\`.* TO '${u}'@'%'`); // runtime user: no DDL
    }
    for (const db of [G, K, M]) {
      const c = await mysql.createConnection({ uri: ADMIN!.replace(/\/?$/, `/${db}`), multipleStatements: true });
      if (db === M) await applyMigrations(c, path.join(sql, 'master'), 'master'); else await applyMigrations(c, path.join(sql, 'state'), 'state');
      if (db === G) await seedFictional(c, 'GO', 'G');
      if (db === K) await seedFictional(c, 'KN', 'K');
      await c.end();
    }
    gombe = await conn(G, 't_gombe', 'pw_t_gombe');
    kano = await conn(K, 't_kano', 'pw_t_kano');
  });
  afterAll(async () => { await gombe?.end(); await kano?.end(); for (const db of [G, K, M]) await admin?.query(`DROP DATABASE IF EXISTS \`${db}\``); await admin?.end(); });

  it('each tenant user reads only its own fictional households', async () => {
    const [g] = await gombe.query('SELECT householdCode FROM Household');
    const [k] = await kano.query('SELECT householdCode FROM Household');
    expect((g as { householdCode: string }[]).every((r) => r.householdCode.startsWith('GO-TEST'))).toBe(true);
    expect((k as { householdCode: string }[]).every((r) => r.householdCode.startsWith('KN-TEST'))).toBe(true);
  });
  it('Gombe credentials cannot read Kano person records', async () => {
    await expect(gombe.query(`SELECT fullName FROM \`${K}\`.Person`)).rejects.toMatchObject({ code: expect.stringMatching(/ER_(TABLEACCESS|DBACCESS)_DENIED_ERROR/) });
  });
  it('Kano credentials cannot modify Gombe households', async () => {
    await expect(kano.query(`UPDATE \`${G}\`.Household SET headName = 'x'`)).rejects.toMatchObject({ code: expect.stringMatching(/ER_(TABLEACCESS|DBACCESS)_DENIED_ERROR/) });
  });
  it('runtime users cannot change the schema', async () => {
    await expect(gombe.query('DROP TABLE Person')).rejects.toMatchObject({ code: 'ER_TABLEACCESS_DENIED_ERROR' });
  });
  it('migrations are idempotent and recorded', async () => {
    const c = await mysql.createConnection({ uri: ADMIN!.replace(/\/?$/, `/${G}`), multipleStatements: true });
    const r = await applyMigrations(c, path.join(sql, 'state'), 'state');
    expect(r.applied).toEqual([]);
    expect(r.skipped).toContain('state-001');
    await c.end();
  });
  it('master database has no person-level columns', async () => {
    const [rows] = await admin.query("SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.columns WHERE TABLE_SCHEMA = ? AND COLUMN_NAME IN ('fullName','headName','dateOfBirth','occupation','relationshipToHead') AND TABLE_NAME <> 'User'", [M]);
    expect(rows).toEqual([]);
    const [t] = await admin.query("SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN ('Person','Household')", [M]);
    expect(t).toEqual([]);
  });
});
