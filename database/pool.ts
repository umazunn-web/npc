import mysql, { Pool, PoolConnection, PoolOptions, ResultSetHeader } from 'mysql2/promise';
import { Db } from './types';

type Q = Pool | PoolConnection;
const base = (q: Q) => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: async <T = any>(sql: string, params: unknown[] = []) => (await q.query(sql, params))[0] as T[],
  exec: async (sql: string, params: unknown[] = []) => {
    const r = (await q.query(sql, params))[0] as ResultSetHeader;
    return { affectedRows: r.affectedRows, insertId: r.insertId };
  },
});

export function dbFromPool(pool: Pool): Db {
  return {
    ...base(pool),
    transaction: async (fn) => {
      const c = await pool.getConnection();
      try {
        await c.beginTransaction();
        const out = await fn({ ...base(c), transaction: () => { throw new Error('Nested transactions are not supported'); }, end: async () => undefined });
        await c.commit();
        return out;
      } catch (e) {
        await c.rollback().catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    },
    end: () => pool.end(),
  };
}

export const defaultPoolOptions: PoolOptions = { charset: 'utf8mb4', timezone: 'Z', dateStrings: true, waitForConnections: true, queueLimit: 50, connectTimeout: 10000 };
export const createDb = (opts: PoolOptions): Db => dbFromPool(mysql.createPool({ ...defaultPoolOptions, ...opts }));

/** mysql://user:pass@host:port/db?sslaccept=strict|accept_invalid_certs  ->  pool options */
export function poolOptionsFromUrl(raw: string, connectionLimit = 5): PoolOptions {
  const u = new URL(raw);
  const accept = u.searchParams.get('sslaccept');
  return {
    host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''), connectionLimit,
    ssl: accept === 'strict' ? { rejectUnauthorized: true } : accept === 'accept_invalid_certs' ? { rejectUnauthorized: false } : undefined,
  };
}
