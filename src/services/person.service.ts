import { randomUUID } from 'crypto';
import { z } from 'zod';
import { AppError } from '../lib/errors';
import { AuthUser } from '../lib/roles';
import { auditState } from './audit';
import { householdScope, tenantDb } from './tenantAccess';

/** PROVISIONAL age rules. Replace with the approved census questionnaire when supplied. */
export const AGE_RULES = { maritalStatus: 12, schoolAttendance: 3, educationLevel: 3, literacy: 6, employmentStatus: 15, occupation: 15, industry: 15 } as const;
export const RELATIONSHIPS = ['HEAD', 'SPOUSE', 'CHILD', 'PARENT', 'SIBLING', 'GRANDCHILD', 'OTHER_RELATIVE', 'NON_RELATIVE'] as const;

const o = (n: number) => z.string().trim().max(n).optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const personSchema = z.object({
  fullName: z.string().trim().min(2).max(160), sex: z.enum(['MALE', 'FEMALE']), dateOfBirth: date.optional(), estimatedAgeYears: z.number().int().min(0).max(120).optional(),
  relationshipToHead: z.enum(RELATIONSHIPS), maritalStatus: o(40), residenceStatus: o(40), migrationCategory: o(60), literacy: o(40), schoolAttendance: o(40),
  educationLevel: o(60), employmentStatus: o(60), occupation: o(120), industry: o(120),
});
export const patchPersonSchema = personSchema.partial().extend({ expectedVersion: z.number().int().optional() });
const COLS = ['fullName', 'sex', 'dateOfBirth', 'estimatedAgeYears', 'relationshipToHead', 'maritalStatus', 'residenceStatus', 'migrationCategory', 'literacy', 'schoolAttendance', 'educationLevel', 'employmentStatus', 'occupation', 'industry'] as const;
type P = Partial<z.infer<typeof personSchema>>;
/* eslint-disable @typescript-eslint/no-explicit-any */

export function ageOf(p: { dateOfBirth?: string | null; estimatedAgeYears?: number | null }, today = new Date()): number | null {
  if (p.dateOfBirth) {
    const d = new Date(`${p.dateOfBirth}T00:00:00Z`);
    let a = today.getUTCFullYear() - d.getUTCFullYear();
    if (today.getUTCMonth() < d.getUTCMonth() || (today.getUTCMonth() === d.getUTCMonth() && today.getUTCDate() < d.getUTCDate())) a--;
    return a;
  }
  return p.estimatedAgeYears ?? null;
}

export function validatePerson(p: P) {
  const issues: { path: string; message: string }[] = [];
  if (p.dateOfBirth) {
    const d = new Date(`${p.dateOfBirth}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d > new Date() || d.getUTCFullYear() < 1890) issues.push({ path: 'dateOfBirth', message: 'Date of birth is not valid' });
  }
  if (p.dateOfBirth === undefined && p.estimatedAgeYears === undefined) issues.push({ path: 'estimatedAgeYears', message: 'Give a date of birth or an estimated age' });
  const age = ageOf(p);
  if (age !== null) for (const [f, min] of Object.entries(AGE_RULES)) if ((p as any)[f] && age < min) issues.push({ path: f, message: `Not applicable below age ${min}` });
  if (issues.length) throw new AppError(422, 'NOT_APPLICABLE', 'Some answers do not apply to this age', issues);
}

async function editableHousehold(u: AuthUser, householdId: string, tx: any) {
  const h = (await tx.query('SELECT id, createdById, status FROM Household WHERE id = ? FOR UPDATE', [householdId]))[0];
  if (!h || h.createdById !== u.id) throw new AppError(404, 'NOT_FOUND', 'Household not found');
  if (!['DRAFT', 'CORRECTION_REQUIRED'].includes(h.status)) throw new AppError(409, 'NOT_EDITABLE', 'This household can no longer be edited');
}

export async function listPersons(u: AuthUser, householdId: string) {
  const db = await tenantDb(u); const sc = householdScope(u);
  const ok = await db.query(`SELECT h.id FROM Household h WHERE h.id = ? AND ${sc.sql}`, [householdId, ...sc.params]);
  if (!ok.length) throw new AppError(404, 'NOT_FOUND', 'Household not found');
  const rows = await db.query<any>('SELECT * FROM Person WHERE householdId = ? ORDER BY createdAt', [householdId]);
  return rows.map((r) => ({ ...r, age: ageOf(r) }));
}

export async function getPerson(u: AuthUser, id: string) {
  const db = await tenantDb(u); const sc = householdScope(u);
  const p = (await db.query<any>(`SELECT p.* FROM Person p JOIN Household h ON h.id = p.householdId WHERE p.id = ? AND ${sc.sql}`, [id, ...sc.params]))[0];
  if (!p) throw new AppError(404, 'NOT_FOUND', 'Person not found');
  return { ...p, age: ageOf(p) };
}

async function duplicates(db: any, householdId: string, name: string, sex: string, exceptId: string) {
  return db.query('SELECT id, fullName, sex, estimatedAgeYears, dateOfBirth FROM Person WHERE householdId = ? AND LOWER(fullName) = LOWER(?) AND sex = ? AND id <> ?', [householdId, name, sex, exceptId]);
}

export async function createPerson(u: AuthUser, householdId: string, b: z.infer<typeof personSchema>) {
  validatePerson(b);
  const db = await tenantDb(u); const id = randomUUID();
  await db.transaction(async (tx) => {
    await editableHousehold(u, householdId, tx);
    const rows = await tx.query<any>('SELECT relationshipToHead FROM Person WHERE householdId = ?', [householdId]);
    if (rows.length >= 100) throw new AppError(409, 'LIMIT', 'Too many members in one household');
    if (b.relationshipToHead === 'HEAD' && rows.some((r) => r.relationshipToHead === 'HEAD')) throw new AppError(409, 'HEAD_EXISTS', 'This household already has a head');
    const vals = COLS.map((c) => (b as any)[c] ?? null);
    await tx.exec(`INSERT INTO Person (id, householdId, ${COLS.join(',')}, createdById) VALUES (?,?,${COLS.map(() => '?').join(',')},?)`, [id, householdId, ...vals, u.id]);
    await auditState(tx, { actorUserId: u.id, action: 'PERSON_CREATED', entityType: 'Person', entityId: id });
  });
  return { person: await getPerson(u, id), duplicateSuggestions: await duplicates(db, householdId, b.fullName, b.sex, id) };
}

export async function patchPerson(u: AuthUser, id: string, b: z.infer<typeof patchPersonSchema>) {
  const db = await tenantDb(u);
  await db.transaction(async (tx) => {
    const cur = (await tx.query<any>('SELECT * FROM Person WHERE id = ? FOR UPDATE', [id]))[0];
    if (!cur || cur.createdById !== u.id) throw new AppError(404, 'NOT_FOUND', 'Person not found');
    await editableHousehold(u, cur.householdId, tx);
    if (b.expectedVersion !== undefined && b.expectedVersion !== cur.version) throw new AppError(409, 'VERSION_CONFLICT', 'The record was changed elsewhere. Reload and try again.');
    const merged: P = { ...Object.fromEntries(COLS.map((c) => [c, cur[c] ?? undefined])), ...b } as P;
    if (b.dateOfBirth !== undefined) merged.estimatedAgeYears = b.estimatedAgeYears;
    validatePerson(merged);
    if (b.relationshipToHead === 'HEAD' && cur.relationshipToHead !== 'HEAD') {
      const hd = await tx.query('SELECT id FROM Person WHERE householdId = ? AND relationshipToHead = ? AND id <> ?', [cur.householdId, 'HEAD', id]);
      if (hd.length) throw new AppError(409, 'HEAD_EXISTS', 'This household already has a head');
    }
    const keys = COLS.filter((c) => (b as any)[c] !== undefined);
    if (keys.length) await tx.exec(`UPDATE Person SET ${[...keys.map((k) => `${k} = ?`), 'version = version + 1'].join(', ')} WHERE id = ?`, [...keys.map((k) => (b as any)[k]), id]);
    await auditState(tx, { actorUserId: u.id, action: 'PERSON_UPDATED', entityType: 'Person', entityId: id });
  });
  const person = await getPerson(u, id);
  return { person, duplicateSuggestions: await duplicates(db, person.householdId, person.fullName, person.sex, id) };
}
