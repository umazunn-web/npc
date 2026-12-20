import fs from 'fs';
import path from 'path';
import type { Connection } from 'mysql2/promise';

export interface MigrationResult { applied: string[]; skipped: string[] }

export function listMigrations(dir: string, prefix: string) {
  return fs.readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort()
    .map((f) => ({ file: f, version: `${prefix}-${f.slice(0, 3)}`, sql: () => fs.readFileSync(path.join(dir, f), 'utf8') }));
}

export async function appliedVersions(conn: Connection): Promise<Set<string>> {
  try {
    const [rows] = await conn.query('SELECT version FROM schema_migrations');
    return new Set((rows as { version: string }[]).map((r) => r.version));
  } catch (e) {
    if ((e as { code?: string }).code === 'ER_NO_SUCH_TABLE') return new Set();
    throw e;
  }
}

/** Applies pending migrations in order. Idempotent. Never invoked at application startup. */
export async function applyMigrations(conn: Connection, dir: string, prefix: string, dryRun = false): Promise<MigrationResult> {
  const done = await appliedVersions(conn);
  const result: MigrationResult = { applied: [], skipped: [] };
  for (const m of listMigrations(dir, prefix)) {
    if (done.has(m.version)) { result.skipped.push(m.version); continue; }
    if (!dryRun) {
      await conn.query(m.sql());
      await conn.query('INSERT IGNORE INTO schema_migrations (version, description) VALUES (?, ?)', [m.version, m.file]);
    }
    result.applied.push(m.version);
  }
  return result;
}
