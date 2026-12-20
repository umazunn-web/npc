import { Role } from '../lib/roles';

/** Tiny database interface: implemented by mysql2 pools in production and tests. */
export interface Db {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string, params?: unknown[]): Promise<{ affectedRows: number; insertId: number }>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  end(): Promise<void>;
}

export type TenantStatus = 'PLANNED' | 'PROVISIONED' | 'ACTIVE' | 'MAINTENANCE' | 'DISABLED';
export type SslMode = 'STRICT' | 'ACCEPT_INVALID_CERTS' | 'DISABLED';

export interface TenantRecord {
  stateId: string; stateSlug: string; stateCode: string;
  dbHost: string; dbPort: number; dbName: string; dbUser: string; dbPasswordEnc: string;
  sslMode: SslMode; poolLimit: number; status: TenantStatus; updatedAt: Date;
}
export interface TenantRegistryReader {
  findByStateId(stateId: string): Promise<TenantRecord | null>;
  listAll(): Promise<TenantRecord[]>;
}
// Built ONLY from the server-verified session and assignments, never from request input.
export interface TenantContext { userId: string; role: Role; assignedStateId: string | null }
export interface TenantHandle { client: Db; stateId: string; stateSlug: string }
