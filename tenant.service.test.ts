import { describe, expect, it, vi } from 'vitest';
import { TenantService } from '../src/database/tenantService';
import { buildTenantPoolOptions } from '../src/database/tenantUrl';
import { Db, TenantRecord } from '../src/database/types';
import { decryptSecret, encryptSecret } from '../src/lib/secretBox';

const KEY = 'ab'.repeat(32);
const rec = (slug: string, over: Partial<TenantRecord> = {}): TenantRecord => ({
  stateId: `id-${slug}`, stateSlug: slug, stateCode: slug.slice(0, 2).toUpperCase(), dbHost: 'db.example.com', dbPort: 3306,
  dbName: `census_${slug}`, dbUser: `u_${slug}`, dbPasswordEnc: encryptSecret(`pw-${slug}-p@ss/word`, KEY), sslMode: 'STRICT', poolLimit: 5,
  status: 'ACTIVE', updatedAt: new Date(1000), ...over,
});

function setup(records: TenantRecord[], cacheMax = 10) {
  const created: string[] = [];
  const clients: Db[] = [];
  const svc = new TenantService(
    { findByStateId: async (id) => records.find((r) => r.stateId === id) ?? null, listAll: async () => records },
    (opts) => { created.push(String(opts.database)); const c = { end: vi.fn(async () => undefined), query: vi.fn(), exec: vi.fn(), transaction: vi.fn() } as unknown as Db; clients.push(c); return c; },
    (b) => decryptSecret(b, KEY),
    cacheMax,
  );
  return { svc, created, clients, records };
}
const ctx = (role: 'ENUMERATOR' | 'STATE_ADMIN' | 'SUPER_ADMIN', state: string | null) => ({ userId: 'u1', role, assignedStateId: state });

describe('tenant resolution and isolation', () => {
  it('Gombe user only ever gets the Gombe database', async () => {
    const { svc, created } = setup([rec('gombe'), rec('kano')]);
    const h = await svc.getTenantClient(ctx('ENUMERATOR', 'id-gombe'));
    expect(h.stateSlug).toBe('gombe');
    expect(created).toHaveLength(1);
    expect(created[0]).toBe('census_gombe');
    expect(created.join()).not.toContain('census_kano');
  });
  it('Kano user never opens Gombe', async () => {
    const { svc, created } = setup([rec('gombe'), rec('kano')]);
    await svc.getTenantClient(ctx('STATE_ADMIN', 'id-kano'));
    expect(created.every((u) => u === 'census_kano')).toBe(true);
  });
  it('super admin cannot obtain a state client through the request path', async () => {
    const { svc } = setup([rec('gombe')]);
    await expect(svc.getTenantClient(ctx('SUPER_ADMIN', 'id-gombe'))).rejects.toMatchObject({ code: 'TENANT_FORBIDDEN' });
  });
  it('unassigned user is refused', async () => {
    const { svc } = setup([rec('gombe')]);
    await expect(svc.getTenantClient(ctx('ENUMERATOR', null))).rejects.toMatchObject({ code: 'TENANT_NOT_ASSIGNED' });
  });
  it.each(['PLANNED', 'PROVISIONED', 'MAINTENANCE', 'DISABLED'] as const)('refuses non-active tenant (%s)', async (status) => {
    const { svc } = setup([rec('gombe', { status })]);
    await expect(svc.getTenantClient(ctx('ENUMERATOR', 'id-gombe'))).rejects.toMatchObject({ code: 'TENANT_UNAVAILABLE' });
  });
  it('unknown state is unavailable, with no detail leaked', async () => {
    const { svc } = setup([]);
    const e = await svc.getTenantClient(ctx('ENUMERATOR', 'id-nowhere')).catch((x) => x);
    expect(e.code).toBe('TENANT_UNAVAILABLE');
    expect(e.message).not.toMatch(/mysql|census_/);
  });
  it('handle never exposes the connection string or password', async () => {
    const { svc } = setup([rec('gombe')]);
    const h = await svc.getTenantClient(ctx('ENUMERATOR', 'id-gombe'));
    expect(JSON.stringify(Object.keys(h))).not.toMatch(/url|password/i);
  });
  it('reuses the cached client, rebuilds when the registry changes', async () => {
    const { svc, created, records, clients } = setup([rec('gombe')]);
    await svc.getTenantClient(ctx('ENUMERATOR', 'id-gombe'));
    await svc.getTenantClient(ctx('ENUMERATOR', 'id-gombe'));
    expect(created).toHaveLength(1);
    records[0] = rec('gombe', { updatedAt: new Date(2000) });
    await svc.getTenantClient(ctx('ENUMERATOR', 'id-gombe'));
    expect(created).toHaveLength(2);
    expect(clients[0].end).toHaveBeenCalled();
  });
  it('bounds the client cache and disconnects evicted clients', async () => {
    const { svc, clients } = setup([rec('a1'), rec('b2'), rec('c3')], 2);
    for (const s of ['a1', 'b2', 'c3']) await svc.getTenantClient(ctx('ENUMERATOR', `id-${s}`));
    expect(svc.cachedCount).toBe(2);
    expect(clients[0].end).toHaveBeenCalled();
  });
});

describe('connection options and secrets', () => {
  it('keeps the raw password, enforces strict TLS and a bounded pool', () => {
    const o = buildTenantPoolOptions(rec('gombe', { poolLimit: 500 }), 'p@ss/w:rd#1');
    expect(o.password).toBe('p@ss/w:rd#1');
    expect(o.ssl).toEqual({ rejectUnauthorized: true });
    expect(o.connectionLimit).toBe(20);
    expect(o.database).toBe('census_gombe');
  });
  it('rejects hostile host or database names', () => {
    expect(() => buildTenantPoolOptions(rec('x', { dbHost: 'evil.com/;drop' }), 'p')).toThrow();
    expect(() => buildTenantPoolOptions(rec('x', { dbName: 'a;b' }), 'p')).toThrow();
  });
  it('refuses unencrypted connections to remote hosts', () => {
    expect(() => buildTenantPoolOptions(rec('x', { sslMode: 'DISABLED' }), 'p')).toThrow();
    expect(() => buildTenantPoolOptions(rec('x', { sslMode: 'DISABLED', dbHost: 'localhost' }), 'p')).not.toThrow();
  });
  it('encrypts round-trip, uses fresh IVs, and detects tampering or wrong key', () => {
    const a = encryptSecret('secret', KEY), b = encryptSecret('secret', KEY);
    expect(a).not.toBe(b);
    expect(decryptSecret(a, KEY)).toBe('secret');
    expect(() => decryptSecret(a.slice(0, -2) + 'AA', KEY)).toThrow();
    expect(() => decryptSecret(a, 'cd'.repeat(32))).toThrow();
  });
});
