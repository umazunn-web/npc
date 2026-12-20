import { AppError } from '../lib/errors';
import { PoolOptions } from 'mysql2/promise';
import { buildTenantPoolOptions } from './tenantUrl';
import { Db, TenantContext, TenantHandle, TenantRecord, TenantRegistryReader } from './types';

interface CacheEntry { client: Db; stamp: number; rec: TenantRecord }

export class TenantService {
  private cache = new Map<string, CacheEntry>(); // insertion order = LRU order

  constructor(
    private registry: TenantRegistryReader,
    private createClient: (opts: PoolOptions) => Db,
    private decrypt: (blob: string) => string,
    private cacheMax = 10,
  ) {}

  /**
   * Request-path entry point. The state is derived from the authenticated user's
   * server-side assignment. There is deliberately no parameter for a state id,
   * tenant name or connection string that could come from an HTTP request.
   */
  async getTenantClient(ctx: TenantContext): Promise<TenantHandle> {
    if (ctx.role === 'SUPER_ADMIN') {
      throw new AppError(403, 'TENANT_FORBIDDEN', 'National administrators use aggregate reports, not state records');
    }
    if (!ctx.assignedStateId) throw new AppError(403, 'TENANT_NOT_ASSIGNED', 'No state assignment for this account');
    return this.open(ctx.assignedStateId, true);
  }

  /** For server-side jobs only (aggregation, health, migration status). Never call with request input. */
  async getSystemTenantClient(stateId: string, _purpose: 'aggregation' | 'health'): Promise<TenantHandle> {
    return this.open(stateId, false);
  }

  private async open(stateId: string, requireActive: boolean): Promise<TenantHandle> {
    const rec = await this.registry.findByStateId(stateId);
    if (!rec) throw new AppError(503, 'TENANT_UNAVAILABLE', 'State database is not available');
    if (requireActive && rec.status !== 'ACTIVE') throw new AppError(503, 'TENANT_UNAVAILABLE', 'State database is not available');
    if (!requireActive && (rec.status === 'DISABLED' || rec.status === 'PLANNED')) throw new AppError(503, 'TENANT_UNAVAILABLE', 'State database is not available');

    const stamp = rec.updatedAt.getTime();
    const hit = this.cache.get(stateId);
    if (hit && hit.stamp === stamp) {
      this.cache.delete(stateId);
      this.cache.set(stateId, hit);
      return { client: hit.client, stateId, stateSlug: rec.stateSlug };
    }
    if (hit) await this.evict(stateId); // registry changed: rebuild with new settings

    let client: Db;
    try {
      client = this.createClient(buildTenantPoolOptions(rec, this.decrypt(rec.dbPasswordEnc)));
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError(503, 'TENANT_UNAVAILABLE', 'State database is not available'); // no secret details leak
    }
    this.cache.set(stateId, { client, stamp, rec });
    while (this.cache.size > this.cacheMax) {
      const oldest = this.cache.keys().next().value as string;
      await this.evict(oldest);
    }
    return { client, stateId, stateSlug: rec.stateSlug };
  }

  async evict(stateId: string): Promise<void> {
    const e = this.cache.get(stateId);
    this.cache.delete(stateId);
    if (e) await e.client.end().catch(() => undefined);
  }

  async health(stateId: string): Promise<{ ok: boolean; schemaVersion: string | null }> {
    try {
      const { client } = await this.getSystemTenantClient(stateId, 'health');
      const rows = await client.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY appliedAt DESC, version DESC LIMIT 1');
      return { ok: true, schemaVersion: rows[0]?.version ?? null };
    } catch {
      return { ok: false, schemaVersion: null };
    }
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.cache.keys()].map((k) => this.evict(k)));
  }

  get cachedCount() { return this.cache.size; }
}
