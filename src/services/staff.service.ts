import { randomUUID } from 'crypto';
import { Request } from 'express';
import { z } from 'zod';
import { getMasterDb } from '../database';
import { AppError } from '../lib/errors';
import { nextCounter } from '../lib/counter';
import { generateTemporaryPassword, hashPassword } from '../lib/password';
import { AuthUser, CAN_CREATE, ROLES, Role } from '../lib/roles';
import { auditMaster } from './audit';
import { reauthenticate } from './auth.service';
import { Chain, actorCovers, assertCovers, chainOf } from './geography.service';

const PREFIX: Record<Role, string> = { SUPER_ADMIN: 'NA', STATE_ADMIN: 'SA', LGA_OFFICER: 'LO', WARD_SUPERVISOR: 'WS', ENUMERATOR: 'EN' };
const MANAGEABLE: Record<Role, Role[]> = { SUPER_ADMIN: [...ROLES], STATE_ADMIN: ['LGA_OFFICER', 'WARD_SUPERVISOR', 'ENUMERATOR'], LGA_OFFICER: ['WARD_SUPERVISOR', 'ENUMERATOR'], WARD_SUPERVISOR: ['ENUMERATOR'], ENUMERATOR: [] };

const geo = { stateId: z.string().uuid().optional(), lgaId: z.string().uuid().optional(), wardId: z.string().uuid().optional(), enumerationAreaId: z.string().uuid().optional() };
const reauth = { confirmPassword: z.string().min(1).max(200), mfaCode: z.string().regex(/^\d{6}$/).optional() };
export const createStaffSchema = z.object({ fullName: z.string().trim().min(3).max(160), email: z.string().trim().toLowerCase().email().max(254), phone: z.string().trim().max(30).optional(), role: z.enum(ROLES), ...geo, ...reauth });
export const updateStaffSchema = z.object({ fullName: z.string().trim().min(3).max(160).optional(), phone: z.string().trim().max(30).optional(), ...geo, ...reauth });
export const reauthSchema = z.object(reauth);

async function targetChain(role: Role, g: z.infer<z.ZodObject<typeof geo>>): Promise<Chain | null> {
  const need = (v: string | undefined, label: string) => { if (!v) throw new AppError(400, 'VALIDATION_ERROR', `${label} is required for this role`); return v; };
  switch (role) {
    case 'SUPER_ADMIN': return null;
    case 'STATE_ADMIN': return chainOf('state', need(g.stateId, 'State'));
    case 'LGA_OFFICER': return chainOf('lga', need(g.lgaId, 'LGA'));
    case 'WARD_SUPERVISOR': return chainOf('ward', need(g.wardId, 'Ward'));
    case 'ENUMERATOR': return chainOf('ea', need(g.enumerationAreaId, 'Enumeration area'));
  }
}

const SELECT = `SELECT u.id, u.staffId, u.fullName, u.email, u.phone, u.status, u.mfaEnabled, u.lastLoginAt, u.createdAt, r.code AS role,
  a.id AS assignmentId, a.stateId, a.lgaId, a.wardId, a.enumerationAreaId, s.name AS stateName, l.name AS lgaName, w.name AS wardName, e.code AS areaCode
  FROM User u JOIN UserAssignment a ON a.userId = u.id AND a.status = 'ACTIVE' JOIN Role r ON r.id = a.roleId
  LEFT JOIN State s ON s.id = a.stateId LEFT JOIN LGA l ON l.id = a.lgaId LEFT JOIN Ward w ON w.id = a.wardId LEFT JOIN EnumerationArea e ON e.id = a.enumerationAreaId`;

function scopeSql(a: AuthUser): { sql: string; params: unknown[] } {
  const roles = MANAGEABLE[a.role];
  if (!roles.length) throw new AppError(403, 'FORBIDDEN', 'You do not have permission');
  const ph = roles.map(() => '?').join(',');
  const base = ` WHERE r.code IN (${ph})`;
  if (a.role === 'SUPER_ADMIN') return { sql: base, params: roles };
  if (a.role === 'STATE_ADMIN') return { sql: `${base} AND a.stateId = ?`, params: [...roles, a.stateId] };
  if (a.role === 'LGA_OFFICER') return { sql: `${base} AND a.lgaId = ?`, params: [...roles, a.lgaId] };
  return { sql: `${base} AND a.wardId = ?`, params: [...roles, a.wardId] };
}

export async function listStaff(a: AuthUser, q: { search?: string; role?: string; status?: string; offset: number; pageSize: number }) {
  const sc = scopeSql(a); let sql = sc.sql; const params = [...sc.params];
  if (q.search) { sql += ' AND (u.fullName LIKE ? OR u.email LIKE ? OR u.staffId LIKE ?)'; const s = `%${q.search.replace(/[%_]/g, '')}%`; params.push(s, s, s); }
  if (q.role && (ROLES as readonly string[]).includes(q.role)) { sql += ' AND r.code = ?'; params.push(q.role); }
  if (q.status && ['ACTIVE', 'DISABLED', 'LOCKED', 'PENDING'].includes(q.status)) { sql += ' AND u.status = ?'; params.push(q.status); }
  const db = getMasterDb();
  const total = Number((await db.query<{ c: number }>(`SELECT COUNT(*) c FROM User u JOIN UserAssignment a ON a.userId = u.id AND a.status = 'ACTIVE' JOIN Role r ON r.id = a.roleId${sql}`, params))[0].c);
  const items = await db.query(`${SELECT}${sql} ORDER BY u.createdAt DESC LIMIT ? OFFSET ?`, [...params, q.pageSize, q.offset]);
  return { items, total };
}

export async function getStaff(a: AuthUser, id: string) {
  const sc = scopeSql(a);
  const r = (await getMasterDb().query(`${SELECT}${sc.sql} AND u.id = ?`, [...sc.params, id]))[0];
  if (!r) throw new AppError(404, 'NOT_FOUND', 'Staff member not found');
  return r;
}

async function assertNoConflict(role: Role, c: Chain | null, exceptUserId?: string) {
  const col = role === 'LGA_OFFICER' ? ['a.lgaId', c?.lgaId] : role === 'WARD_SUPERVISOR' ? ['a.wardId', c?.wardId] : role === 'ENUMERATOR' ? ['a.enumerationAreaId', c?.eaId] : null;
  if (!col) return;
  const rows = await getMasterDb().query(`SELECT a.userId FROM UserAssignment a JOIN Role r ON r.id = a.roleId WHERE a.status = 'ACTIVE' AND r.code = ? AND ${col[0]} = ?${exceptUserId ? ' AND a.userId <> ?' : ''} LIMIT 1`, [role, col[1], ...(exceptUserId ? [exceptUserId] : [])]);
  if (rows.length) throw new AppError(409, 'ASSIGNMENT_CONFLICT', 'This area already has an active responsible person for that role');
}

export async function createStaff(a: AuthUser, b: z.infer<typeof createStaffSchema>, req: Request) {
  if (!CAN_CREATE[a.role].includes(b.role)) throw new AppError(403, 'FORBIDDEN_ROLE', 'You cannot create accounts with this role');
  await reauthenticate(a, b.confirmPassword, b.mfaCode);
  const c = await targetChain(b.role, b);
  if (c) assertCovers(a, c);
  await assertNoConflict(b.role, c);
  const db = getMasterDb();
  const roleRow = (await db.query<{ id: string }>('SELECT id FROM Role WHERE code = ?', [b.role]))[0];
  if (!roleRow) throw new AppError(503, 'DB_NOT_READY', 'Reference data missing');
  const temp = generateTemporaryPassword(); const hash = await hashPassword(temp); const id = randomUUID();
  let staffId = '';
  try {
    await db.transaction(async (tx) => {
      const n = await nextCounter(tx, `staff:${PREFIX[b.role]}:${c?.stateCode ?? 'NG'}`);
      staffId = `${PREFIX[b.role]}-${c?.stateCode ?? 'NG'}-${String(n).padStart(4, '0')}`;
      await tx.exec("INSERT INTO User (id, staffId, email, fullName, phone, passwordHash, status, mustChangePassword, createdById) VALUES (?,?,?,?,?,?, 'ACTIVE', 1, ?)", [id, staffId, b.email, b.fullName, b.phone ?? null, hash, a.id]);
      await tx.exec('INSERT INTO UserAssignment (id, userId, roleId, stateId, lgaId, wardId, enumerationAreaId, assignedById) VALUES (?,?,?,?,?,?,?,?)',
        [randomUUID(), id, roleRow.id, c?.stateId ?? null, c?.lgaId ?? null, c?.wardId ?? null, c?.eaId ?? null, a.id]);
    });
  } catch (e) { if ((e as { code?: string }).code === 'ER_DUP_ENTRY') throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists'); throw e; }
  await auditMaster(req, { actorUserId: a.id, action: 'STAFF_CREATED', entityType: 'User', entityId: id, stateId: c?.stateId, metadata: { role: b.role, staffId } });
  return { user: await getStaff(a, id).catch(() => ({ id, staffId })), temporaryPassword: temp };
}

/** Move a user to a new area (same role). Ends the old assignment; history is kept. */
export async function reassign(a: AuthUser, userId: string, g: z.infer<z.ZodObject<typeof geo>>, req: Request) {
  const cur = await getStaff(a, userId);
  const role = cur.role as Role;
  const c = await targetChain(role, g);
  if (c) assertCovers(a, c);
  await assertNoConflict(role, c, userId);
  const roleRow = (await getMasterDb().query<{ id: string }>('SELECT id FROM Role WHERE code = ?', [role]))[0];
  await getMasterDb().transaction(async (tx) => {
    await tx.exec("UPDATE UserAssignment SET status = 'ENDED', endsAt = NOW(3) WHERE userId = ? AND status = 'ACTIVE'", [userId]);
    await tx.exec('INSERT INTO UserAssignment (id, userId, roleId, stateId, lgaId, wardId, enumerationAreaId, assignedById) VALUES (?,?,?,?,?,?,?,?)',
      [randomUUID(), userId, roleRow!.id, c?.stateId ?? null, c?.lgaId ?? null, c?.wardId ?? null, c?.eaId ?? null, a.id]);
    await tx.exec('UPDATE User SET tokenVersion = tokenVersion + 1 WHERE id = ?', [userId]);
  });
  await auditMaster(req, { actorUserId: a.id, action: 'ASSIGNMENT_CHANGED', entityType: 'User', entityId: userId, stateId: c?.stateId });
}

export async function updateStaff(a: AuthUser, id: string, b: z.infer<typeof updateStaffSchema>, req: Request) {
  await getStaff(a, id);
  await reauthenticate(a, b.confirmPassword, b.mfaCode);
  if (b.fullName !== undefined || b.phone !== undefined) {
    await getMasterDb().exec('UPDATE User SET fullName = COALESCE(?, fullName), phone = COALESCE(?, phone) WHERE id = ?', [b.fullName ?? null, b.phone ?? null, id]);
  }
  if (b.stateId || b.lgaId || b.wardId || b.enumerationAreaId) await reassign(a, id, b, req);
  await auditMaster(req, { actorUserId: a.id, action: 'STAFF_UPDATED', entityType: 'User', entityId: id });
  return getStaff(a, id);
}

export async function setStatus(a: AuthUser, id: string, status: 'ACTIVE' | 'DISABLED', b: z.infer<typeof reauthSchema>, req: Request) {
  if (id === a.id) throw new AppError(400, 'INVALID_OPERATION', 'You cannot change your own account status');
  await getStaff(a, id);
  await reauthenticate(a, b.confirmPassword, b.mfaCode);
  await getMasterDb().exec('UPDATE User SET status = ?, tokenVersion = tokenVersion + 1 WHERE id = ?', [status, id]);
  await auditMaster(req, { actorUserId: a.id, action: status === 'DISABLED' ? 'STAFF_DISABLED' : 'STAFF_ENABLED', entityType: 'User', entityId: id });
  return getStaff(a, id);
}

export async function resetPassword(a: AuthUser, id: string, b: z.infer<typeof reauthSchema>, req: Request) {
  if (id === a.id) throw new AppError(400, 'INVALID_OPERATION', 'Use Change password for your own account');
  await getStaff(a, id);
  await reauthenticate(a, b.confirmPassword, b.mfaCode);
  const temp = generateTemporaryPassword();
  await getMasterDb().exec('UPDATE User SET passwordHash = ?, mustChangePassword = 1, failedLogins = 0, lockedUntil = NULL, tokenVersion = tokenVersion + 1, passwordChangedAt = NOW(3) WHERE id = ?', [await hashPassword(temp), id]);
  await auditMaster(req, { actorUserId: a.id, action: 'STAFF_PASSWORD_RESET', entityType: 'User', entityId: id });
  return { temporaryPassword: temp };
}

export async function assignmentHistory(a: AuthUser, id: string) {
  await getStaff(a, id);
  return getMasterDb().query(`SELECT a.id, r.code AS role, a.status, a.startsAt, a.endsAt, s.name AS stateName, l.name AS lgaName, w.name AS wardName, e.code AS areaCode, ab.fullName AS assignedBy
    FROM UserAssignment a JOIN Role r ON r.id = a.roleId LEFT JOIN State s ON s.id = a.stateId LEFT JOIN LGA l ON l.id = a.lgaId LEFT JOIN Ward w ON w.id = a.wardId
    LEFT JOIN EnumerationArea e ON e.id = a.enumerationAreaId LEFT JOIN User ab ON ab.id = a.assignedById WHERE a.userId = ? ORDER BY a.startsAt DESC`, [id]);
}

export { actorCovers };
