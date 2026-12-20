// npm run seed:fictional -- --db census_test_gombe --state GO --label G   (MIGRATION_DB_* env)
import mysql from 'mysql2/promise';
import { seedFictional } from './lib/fictional';

const a = process.argv.slice(2);
const get = (k: string) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : undefined; };
(async () => {
  const db = get('db'), state = get('state'), label = get('label') ?? 'T';
  if (!db || !state || !/census_test_/.test(db)) { console.error('Refusing: --db must be a census_test_* database'); process.exit(1); }
  const c = await mysql.createConnection({ host: process.env.MIGRATION_DB_HOST ?? '127.0.0.1', port: Number(process.env.MIGRATION_DB_PORT ?? 3306), user: process.env.MIGRATION_DB_USER, password: process.env.MIGRATION_DB_PASSWORD, database: db });
  await seedFictional(c, state, label);
  console.log('Seeded fictional records into', db);
  await c.end();
})();
