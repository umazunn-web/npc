import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { Request } from 'express';
import { env } from '../config/env';
import { dbConfigured, getMasterDb } from '../database';
import { AppError } from '../lib/errors';
import { assertStrongPassword, hashPassword, verifyPassword } from '../lib/password';
import { AuthUser, Role } from '../lib/roles';
import { decryptSecret, encryptSecret } from '../lib/secretBox';
import { generateTotpSecret, otpauthUri, verifyTotp } from '../lib/totp';
import { auditMaster } from './audit';

export const BOOT_ID = 'bootstrap-super-admin';
const DUMMY_HASH = bcrypt.hashSync('npcms-dummy-password', 4);
const invalid = () => new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');

function bootstrapUser(): AuthUser {
  return { id: BOOT_ID, staffId: 'NPCMS-BOOT-0001', fullName: env.BOOTSTRAP_ADMIN_NAME, email: env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase(), role: 'SUPER_ADMIN', status: 'ACTIVE',
    stateId: null, stateCode: null, stateSlug: null, lgaId: null, wardId: null, enumerationAreaId: null, mustChangePassword: false, mfaEnabled: false, tokenVersion: 0 };
}

const AUTH_SELECT = `SELECT u.id, u.staffId, u.email, u.fullName, u.status, u.mustChangePassword, u.mfaEnabled, u.tokenVersion, r.code AS role,
  a.stateId, a.lgaId, a.wardId, a.enumerationAreaId, s.code AS stateCode, s.slug AS stateSlug
  FROM User u JOIN UserAssignment a ON a.userId = u.id AND a.status = 'ACTIVE' JOIN Role r ON r.id = a.roleId LEFT JOIN State s ON s.id = a.stateId`;

/* eslint-disable @typescript-eslint/no-explicit-any */
const toUser = (r: any): AuthUser => ({ id: r.id, staffId: r.staffId, email: r.email, fullName: r.fullName, role: r.role as Role, status: r.status,
  stateId: r.stateId ?? null, stateCode: r.stateCode ?? null, stateSlug: r.stateSlug ?? null, lgaId: r.lgaId ?? null, wardId: r.wardId ?? null,
  enumerationAreaId: r.enumerationAreaId ?? null, mustChangePassword: !!r.mustChangePassword, mfaEnabled: !!r.mfaEnabled, tokenVersion: Number(r.tokenVersion) });

export async function loadAuthUser(id: string): Promise<AuthUser | null> {
  if (!dbConfigured()) return id === BOOT_ID ? bootstrapUser() : null;
  const rows = await getMasterDb().query(`${AUTH_SELECT} WHERE u.id = ? LIMIT 1`, [id]);
  return rows[0] ? toUser(rows[0]) : null;
}

async function ensureBootstrapRow() {
  const db = getMasterDb();
  const email = env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  if ((await db.query('SELECT id FROM User WHERE email = ?', [email])).length) return;
  const role = (await db.query<{ id: string }>("SELECT id FROM Role WHERE code = 'SUPER_ADMIN'"))[0];
  if (!role) throw new AppError(503, 'DB_NOT_READY', 'Reference data missing. Run the master migrations first.');
  await db.transaction(async (tx) => {
    const id = randomUUID();
    const r = await tx.exec("INSERT IGNORE INTO User (id, staffId, email, fullName, passwordHash, status, mustChangePassword) VALUES (?,?,?,?,?,'ACTIVE',0)",
      [id, 'NPCMS-BOOT-0001', email, env.BOOTSTRAP_ADMIN_NAME, env.BOOTSTRAP_ADMIN_PASSWORD_HASH]);
    if (r.affectedRows === 1) await tx.exec('INSERT INTO UserAssignment (id, userId, roleId) VALUES (?,?,?)', [randomUUID(), id, role.id]);
  });
}

async function failure(userId: string) {
  await getMasterDb().exec(`UPDATE User SET lockedUntil = IF(failedLogins + 1 >= 5, DATE_ADD(NOW(3), INTERVAL 15 MINUTE), lockedUntil),
    failedLogins = IF(failedLogins + 1 >= 5, 0, failedLogins + 1) WHERE id = ?`, [userId]);
}

export async function login(identifier: string, password: string, mfaCode: string | undefined, req: Request): Promise<AuthUser> {
  const ident = identifier.trim();
  if (!dbConfigured()) { // database not connected yet: built-in first admin only
    const ok = await bcrypt.compare(password, ident.toLowerCase() === env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase() ? env.BOOTSTRAP_ADMIN_PASSWORD_HASH : DUMMY_HASH);
    if (ident.toLowerCase() !== env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase() || !ok) throw invalid();
    return bootstrapUser();
  }
  const db = getMasterDb();
  const find = async () => (await db.query('SELECT u.*, (u.lockedUntil IS NOT NULL AND u.lockedUntil > NOW(3)) AS locked FROM User u WHERE u.email = ? OR u.staffId = ? LIMIT 1', [ident, ident]))[0];
  let u = await find();
  if (!u && ident.toLowerCase() === env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) { await ensureBootstrapRow(); u = await find(); }
  const ok = await verifyPassword(password, u?.passwordHash ?? DUMMY_HASH);
  if (!u) throw invalid();
  if (u.locked) { await auditMaster(req, { actorUserId: u.id, action: 'LOGIN_BLOCKED_LOCKED', entityType: 'User', entityId: u.id }); throw new AppError(423, 'ACCOUNT_LOCKED', 'Account temporarily locked. Try again later.'); }
  if (!ok) { await failure(u.id); await auditMaster(req, { actorUserId: u.id, action: 'LOGIN_FAILED', entityType: 'User', entityId: u.id }); throw invalid(); }
  if (u.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is disabled');
  if (u.mfaEnabled) {
    if (!mfaCode) throw new AppError(401, 'MFA_REQUIRED', 'Authentication code required');
    if (!verifyTotp(decryptSecret(u.mfaSecretEnc, env.TENANT_SECRET_KEY!), mfaCode)) { await failure(u.id); throw new AppError(401, 'INVALID_MFA', 'Invalid authentication code'); }
  }
  await db.exec('UPDATE User SET failedLogins = 0, lockedUntil = NULL, lastLoginAt = NOW(3) WHERE id = ?', [u.id]);
  const user = await loadAuthUser(u.id);
  if (!user) throw new AppError(403, 'NO_ASSIGNMENT', 'No active role assignment for this account');
  await auditMaster(req, { actorUserId: u.id, action: 'LOGIN', entityType: 'User', entityId: u.id, stateId: user.stateId });
  return user;
}

const needDb = () => { if (!dbConfigured()) throw new AppError(409, 'DB_NOT_CONFIGURED', 'Connect the database first. Until then the built-in first admin is fixed in code.'); };

export async function changePassword(user: AuthUser, current: string, next: string, req: Request): Promise<AuthUser> {
  needDb();
  const row = (await getMasterDb().query('SELECT passwordHash FROM User WHERE id = ?', [user.id]))[0];
  if (!row || !(await verifyPassword(current, row.passwordHash))) throw new AppError(400, 'WRONG_PASSWORD', 'Current password is incorrect');
  if (current === next) throw new AppError(400, 'WEAK_PASSWORD', 'Choose a different password');
  assertStrongPassword(next, user.email);
  await getMasterDb().exec('UPDATE User SET passwordHash = ?, mustChangePassword = 0, passwordChangedAt = NOW(3), tokenVersion = tokenVersion + 1 WHERE id = ?', [await hashPassword(next), user.id]);
  await auditMaster(req, { actorUserId: user.id, action: 'PASSWORD_CHANGED', entityType: 'User', entityId: user.id, stateId: user.stateId });
  return (await loadAuthUser(user.id))!;
}

export async function mfaSetup(user: AuthUser) {
  needDb();
  if (user.mfaEnabled) throw new AppError(409, 'MFA_ALREADY_ENABLED', 'MFA is already enabled');
  const secret = generateTotpSecret();
  await getMasterDb().exec('UPDATE User SET mfaSecretEnc = ? WHERE id = ?', [encryptSecret(secret, env.TENANT_SECRET_KEY!), user.id]);
  return { secret, otpauthUri: otpauthUri(secret, user.email) };
}
async function secretOf(userId: string) {
  const r = (await getMasterDb().query('SELECT mfaSecretEnc FROM User WHERE id = ?', [userId]))[0];
  if (!r?.mfaSecretEnc) throw new AppError(400, 'MFA_NOT_STARTED', 'Start MFA setup first');
  return decryptSecret(r.mfaSecretEnc, env.TENANT_SECRET_KEY!);
}
export async function mfaEnable(user: AuthUser, code: string, req: Request) {
  needDb();
  if (!verifyTotp(await secretOf(user.id), code)) throw new AppError(400, 'INVALID_MFA', 'Invalid authentication code');
  await getMasterDb().exec('UPDATE User SET mfaEnabled = 1 WHERE id = ?', [user.id]);
  await auditMaster(req, { actorUserId: user.id, action: 'MFA_ENABLED', entityType: 'User', entityId: user.id });
}
export async function mfaDisable(user: AuthUser, password: string, code: string, req: Request) {
  needDb();
  const row = (await getMasterDb().query('SELECT passwordHash FROM User WHERE id = ?', [user.id]))[0];
  if (!(await verifyPassword(password, row.passwordHash)) || !verifyTotp(await secretOf(user.id), code)) throw new AppError(400, 'INVALID_CREDENTIALS', 'Password or code is incorrect');
  await getMasterDb().exec('UPDATE User SET mfaEnabled = 0, mfaSecretEnc = NULL WHERE id = ?', [user.id]);
  await auditMaster(req, { actorUserId: user.id, action: 'MFA_DISABLED', entityType: 'User', entityId: user.id });
}

/** Re-authentication for sensitive staff changes: password (+ MFA code if the actor uses MFA). */
export async function reauthenticate(actor: AuthUser, password: string, mfaCode?: string) {
  needDb();
  const row = (await getMasterDb().query('SELECT passwordHash, mfaEnabled, mfaSecretEnc FROM User WHERE id = ?', [actor.id]))[0];
  if (!row || !(await verifyPassword(password, row.passwordHash))) throw new AppError(403, 'REAUTH_FAILED', 'Password confirmation failed');
  if (row.mfaEnabled && !(mfaCode && verifyTotp(decryptSecret(row.mfaSecretEnc, env.TENANT_SECRET_KEY!), mfaCode))) throw new AppError(403, 'REAUTH_FAILED', 'Authentication code required');
}
