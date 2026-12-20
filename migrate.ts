// Usage:
//   npm run migrate:master [-- --dry-run]
//   npm run migrate:states [-- --only gombe] [-- --status] [-- --dry-run]
// Uses SEPARATE migration credentials (MIGRATION_DB_*), never the runtime user.
import mysql from 'mysql2/promise';
import path from 'path';
import { applyMigrations, listMigrations, appliedVersions } from './lib/migrate';

const need = (k: string) => { const v = process.env[k]; if (!v) { console.error(`Missing ${k}`); process.exit(1); } return v; };
const args = process.argv.slice(2);
const target = args[0];
const flag = (f: string) => args.includes(f);
const opt = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const dryRun = flag('--dry-run');
const cfg = { host: need('MIGRATION_DB_HOST'), port: Number(process.env.MIGRATION_DB_PORT ?? 3306), user: need('MIGRATION_DB_USER'), password: need('MIGRATION_DB_PASSWORD'), multipleStatements: true,
  ssl: process.env.MIGRATION_DB_SSL === 'off' ? undefined : { rejectUnauthorized: process.env.MIGRATION_DB_SSL !== 'insecure' } };
const masterDb = process.env.MIGRATION_MASTER_DB ?? 'census_master';
const root = path.resolve(__dirname, '../sql');

async function main() {
  if (target === 'master') {
    const c = await mysql.createConnection({ ...cfg, database: masterDb });
    console.log(masterDb, await applyMigrations(c, path.join(root, 'master'), 'master', dryRun));
    await c.end();
    return;
  }
  if (target !== 'states') { console.error('Usage: migrate.ts master|states'); process.exit(1); }
  const m = await mysql.createConnection({ ...cfg, database: masterDb });
  const [rows] = await m.query("SELECT s.slug, t.dbName FROM TenantRegistry t JOIN State s ON s.id = t.stateId WHERE t.status IN ('PROVISIONED','ACTIVE','MAINTENANCE') ORDER BY s.slug");
  let tenants = rows as { slug: string; dbName: string }[];
  const only = opt('--only');
  if (only) tenants = tenants.filter((t) => t.slug === only);
  const all = listMigrations(path.join(root, 'state'), 'state').map((x) => x.version);
  const report: Record<string, unknown>[] = [];
  for (const t of tenants) {
    try {
      const c = await mysql.createConnection({ ...cfg, database: t.dbName });
      if (flag('--status')) {
        const have = await appliedVersions(c);
        report.push({ state: t.slug, db: t.dbName, current: all.filter((v) => have.has(v)).pop() ?? 'none', pending: all.filter((v) => !have.has(v)).join(',') || '-' });
      } else {
        const r = await applyMigrations(c, path.join(root, 'state'), 'state', dryRun);
        const latest = all[all.length - 1];
        if (!dryRun) await m.query('UPDATE TenantRegistry SET schemaVersion = ?, updatedAt = NOW(3) WHERE stateId = (SELECT id FROM State WHERE slug = ?)', [latest, t.slug]);
        report.push({ state: t.slug, db: t.dbName, applied: r.applied.join(',') || '-', skipped: r.skipped.length });
      }
      await c.end();
    } catch (e) {
      report.push({ state: t.slug, db: t.dbName, error: (e as Error).message });
    }
  }
  console.table(report);
  await m.end();
  if (report.some((r) => r.error)) process.exit(1);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
