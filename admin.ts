import { Router } from 'express';
import { dbConfigured, getMasterDb, getTenantService, SqlTenantRegistry } from '../database';
import { ah, ok } from '../lib/http';
import { requirePermission } from '../lib/permissions';
import { requireAuth } from '../middleware/auth';

const router = Router();
export async function readiness() {
  if (!dbConfigured()) return { database: 'not_configured' as const };
  try { await getMasterDb().query('SELECT 1'); return { database: 'ok' as const }; } catch { return { database: 'error' as const }; }
}
router.get('/admin/tenants', requireAuth, requirePermission('admin.tenants'), ah(async (_req, res) => {
  if (!dbConfigured()) return ok(res, { configured: false, tenants: [] }, 'Database not configured');
  const svc = getTenantService();
  const rows = await new SqlTenantRegistry().listAll();
  const tenants = await Promise.all(rows.map(async (t) => {
    const h = ['ACTIVE', 'MAINTENANCE', 'PROVISIONED'].includes(t.status) ? await svc.health(t.stateId) : { ok: false, schemaVersion: null };
    return { state: t.stateSlug, code: t.stateCode, status: t.status, reachable: h.ok, schemaVersion: h.schemaVersion };
  }));
  ok(res, { configured: true, tenants });
}));
export default router;
