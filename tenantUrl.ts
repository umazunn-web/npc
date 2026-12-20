import { PoolOptions } from 'mysql2/promise';
import { AppError } from '../lib/errors';
import { TenantRecord } from './types';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export function buildTenantPoolOptions(rec: TenantRecord, password: string): PoolOptions {
  if (!/^[A-Za-z0-9.-]{1,255}$/.test(rec.dbHost)) throw new AppError(500, 'TENANT_CONFIG_INVALID', 'Invalid tenant host');
  if (!/^[A-Za-z0-9_]{1,64}$/.test(rec.dbName)) throw new AppError(500, 'TENANT_CONFIG_INVALID', 'Invalid tenant database name');
  if (rec.sslMode === 'DISABLED' && !LOCAL_HOSTS.has(rec.dbHost)) {
    throw new AppError(500, 'TENANT_CONFIG_INVALID', 'Unencrypted connections are only allowed to localhost');
  }
  return {
    host: rec.dbHost, port: rec.dbPort, user: rec.dbUser, password, database: rec.dbName,
    connectionLimit: Math.min(Math.max(rec.poolLimit, 1), 20),
    ssl: rec.sslMode === 'STRICT' ? { rejectUnauthorized: true } : rec.sslMode === 'ACCEPT_INVALID_CERTS' ? { rejectUnauthorized: false } : undefined,
  };
}
