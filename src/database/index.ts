import { env } from '../config/env';
import { AppError } from '../lib/errors';
import { decryptSecret } from '../lib/secretBox';
import { createDb, poolOptionsFromUrl } from './pool';
import { TenantService } from './tenantService';
import { Db, SslMode, TenantRecord, TenantRegistryReader, TenantStatus } from './types';

export const dbConfigured = () => Boolean(env.MASTER_DATABASE_URL && env.TENANT_SECRET_KEY);

let master: Db | null = null;
export function getMasterDb(): Db {
  if (!env.MASTER_DATABASE_URL) throw new AppError(503, 'DB_NOT_CONFIGURED', 'Master database is not configured');
  if (!master) master = createDb(poolOptionsFromUrl(env.MASTER_DATABASE_URL, 8));
  return master;
}
/** Tests only: lets a test swap or reset the master connection. */
export function _setMasterDb(db: Db | null) { master = db; }

/* eslint-disable @typescript-eslint/no-explicit-any */
const toRecord = (r: any): TenantRecord => ({
  stateId: r.stateId, stateSlug: r.slug, stateCode: r.code, dbHost: r.dbHost, dbPort: r.dbPort, dbName: r.dbName, dbUser: r.dbUser,
  dbPasswordEnc: r.dbPasswordEnc, sslMode: r.sslMode as SslMode, poolLimit: r.poolLimit, status: r.status as TenantStatus,
  updatedAt: new Date(String(r.updatedAtIso)),
});
const SELECT = `SELECT t.stateId, s.slug, s.code, t.dbHost, t.dbPort, t.dbName, t.dbUser, t.dbPasswordEnc, t.sslMode, t.poolLimit, t.status,
  DATE_FORMAT(t.updatedAt, '%Y-%m-%dT%H:%i:%s.%fZ') AS updatedAtIso FROM TenantRegistry t JOIN State s ON s.id = t.stateId`;

export class SqlTenantRegistry implements TenantRegistryReader {
  async findByStateId(stateId: string) {
    const rows = await getMasterDb().query(`${SELECT} WHERE t.stateId = ?`, [stateId]);
    return rows[0] ? toRecord(rows[0]) : null;
  }
  async listAll() {
    return (await getMasterDb().query(`${SELECT} ORDER BY s.name`)).map(toRecord);
  }
}

let service: TenantService | null = null;
export function getTenantService(): TenantService {
  if (!dbConfigured()) throw new AppError(503, 'DB_NOT_CONFIGURED', 'Database is not configured');
  if (!service) {
    const key = env.TENANT_SECRET_KEY!;
    service = new TenantService(new SqlTenantRegistry(), (opts) => createDb(opts), (blob) => decryptSecret(blob, key), env.TENANT_CACHE_MAX);
  }
  return service;
}
export function _resetTenantService() { service = null; }
