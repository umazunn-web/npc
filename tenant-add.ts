// Prints an SQL statement to register a state database. Paste it into phpMyAdmin (census_master).
// The DB password is encrypted here; the plaintext is never written anywhere.
//   TENANT_SECRET_KEY=<64 hex> TENANT_DB_PASSWORD='...' npm run tenant:add -- --slug gombe --host localhost --db user_census_gombe --user user_gombe
import { encryptSecret } from '../src/lib/secretBox';

const a = process.argv.slice(2);
const get = (k: string, d?: string) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : d; };
const key = process.env.TENANT_SECRET_KEY;
const pw = process.env.TENANT_DB_PASSWORD;
const slug = get('slug'), host = get('host'), db = get('db'), user = get('user');
const port = Number(get('port', '3306')), ssl = get('ssl', 'STRICT')!, pool = Number(get('pool', '5'));
if (!key || !/^[0-9a-fA-F]{64}$/.test(key) || !pw || !slug || !host || !db || !user) {
  console.error('Need TENANT_SECRET_KEY (64 hex), TENANT_DB_PASSWORD env and --slug --host --db --user');
  process.exit(1);
}
if (!['STRICT', 'ACCEPT_INVALID_CERTS', 'DISABLED'].includes(ssl)) { console.error('--ssl must be STRICT, ACCEPT_INVALID_CERTS or DISABLED'); process.exit(1); }
const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
console.log(`INSERT INTO TenantRegistry (id, stateId, dbHost, dbPort, dbName, dbUser, dbPasswordEnc, sslMode, poolLimit, status)
SELECT UUID(), id, ${q(host)}, ${port}, ${q(db)}, ${q(user)}, ${q(encryptSecret(pw, key))}, ${q(ssl)}, ${pool}, 'PROVISIONED'
FROM State WHERE slug = ${q(slug)}
ON DUPLICATE KEY UPDATE dbHost=VALUES(dbHost), dbPort=VALUES(dbPort), dbName=VALUES(dbName), dbUser=VALUES(dbUser),
  dbPasswordEnc=VALUES(dbPasswordEnc), sslMode=VALUES(sslMode), poolLimit=VALUES(poolLimit), updatedAt=NOW(3);
-- After migrations are applied and tested, activate it:
-- UPDATE TenantRegistry SET status='ACTIVE', updatedAt=NOW(3) WHERE stateId=(SELECT id FROM State WHERE slug=${q(slug)});`);
