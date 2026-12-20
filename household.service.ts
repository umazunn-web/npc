import { randomUUID } from 'crypto';
import { z } from 'zod';
import { Db } from '../database/types';
import { nextCounter } from '../lib/counter';
import { AppError } from '../lib/errors';
import { AuthUser } from '../lib/roles';
import { auditState } from './audit';
import { householdScope, tenantDb } from './tenantAccess';

const s = (n: number) => z.string().trim().max(n);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const housingSchema = z.object({ dwellingType: s(40), occupancy: s(40), rooms: z.number().int().min(0).max(100), drinkingWater: s(60), toiletFacility: s(60), electricity: z.boolean(), cookingFuel: s(60), tenure: s(40) }).partial();
const core = { householdType: s(40), headName: s(160).min(2), registrationDate: date, community: s(120), street: s(160), buildingNumber: s(30), expectedMembers: z.number().int().min(1).max(100) };
export const createHouseholdSchema = z.object({ ...core, housing: housingSchema.optional() }).partial({ householdType: true, registrationDate: true, community: true, street: true, buildingNumber: true, expectedMembers: true });
export const patchHouseholdSchema = z.object({ ...core, housing: housingSchema.optional(), expectedVersion: z.number().int().optional() }).partial();

const FIELDS = ['householdType', 'headName', 'registrationDate', 'community', 'street', 'buildingNumber', 'expectedMembers'] as const;
const HOUSING = ['dwellingType', 'occupancy', 'rooms', 'drinkingWater', 'toiletFacility', 'electricity', 'cookingFuel', 'tenure'] as const;
const EDITABLE = ['DRAFT', 'CORRECTION_REQUIRED'];

/* eslint-disable @typescript-eslint/no-explicit-any */
const nf = () => new AppError(404, 'NOT_FOUND', 'Household not found');

async function findDuplicates(db: Db, ea: string, headName: string, building: string | null | undefined, exceptId: string) {
  return db.query(`SELECT id, householdCode, headName, buildingNumber, status FROM Household WHERE enumerationAreaId = ? AND LOWER(headName) = LOWER(?) AND id <> ?
    ${building ? 'AND buildingNumber = ?' : ''} LIMIT 5`, [ea, headName, exceptId, ...(building ? [building] : [])]);
}

export async function getHousehold(u: AuthUser, id: string) {
  const db = await tenantDb(u); const sc = householdScope(u);
  const h = (await db.query<any>(`SELECT h.* FROM Household h WHERE h.id = ? AND ${sc.sql}`, [id, ...sc.params]))[0];
  if (!h) throw nf();
  const housing = (await db.query<any>('SELECT * FROM HousingCharacteristic WHERE householdId = ?', [id]))[0] ?? null;
  if (housing) housing.electricity = housing.electricity === null ? null : !!housing.electricity;
  const personCount = Number((await db.query<any>('SELECT COUNT(*) c FROM Person WHERE householdId = ?', [id]))[0].c);
  const lastReview = (await db.query<any>("SELECT decision, reason, createdAt FROM VerificationRecord WHERE targetType = 'HOUSEHOLD' AND targetId = ? ORDER BY createdAt DESC LIMIT 1", [id]))[0] ?? null;
  return { ...h, housing, personCount, lastReview };
}

export async function listHouseholds(u: AuthUser, q: { status?: string; search?: string; offset: number; pageSize: number }) {
  const db = await tenantDb(u); const sc = householdScope(u);
  let where = sc.sql; const params: unknown[] = [...sc.params];
  if (q.status) { where += ' AND h.status = ?'; params.push(q.status); }
  if (q.search) { where += ' AND (h.householdCode LIKE ? OR h.headName LIKE ?)'; const l = `%${q.search.replace(/[%_]/g, '')}%`; params.push(l, l); }
  const total = Number((await db.query<any>(`SELECT COUNT(*) c FROM Household h WHERE ${where}`, params))[0].c);
  const items = await db.query(`SELECT h.id, h.householdCode, h.headName, h.status, h.version, h.registrationDate, h.community, h.street, h.expectedMembers, h.createdAt,
    (SELECT COUNT(*) FROM Person p WHERE p.householdId = h.id) AS personCount FROM Household h WHERE ${where} ORDER BY h.createdAt DESC LIMIT ? OFFSET ?`, [...params, q.pageSize, q.offset]);
  return { items, total };
}

async function upsertHousing(tx: Db, householdId: string, housing: Record<string, unknown> | undefined) {
  if (!housing) return;
  const keys = HOUSING.filter((k) => housing[k] !== undefined);
  if (!keys.length) return;
  await tx.exec(`INSERT INTO HousingCharacteristic (id, householdId, ${keys.join(',')}) VALUES (?,?,${keys.map(() => '?').join(',')})
    ON DUPLICATE KEY UPDATE ${keys.map((k) => `${k} = VALUES(${k})`).join(', ')}`, [randomUUID(), householdId, ...keys.map((k) => housing[k] as unknown)]);
}

export async function createHousehold(u: AuthUser, b: z.infer<typeof createHouseholdSchema>) {
  if (!u.enumerationAreaId || !u.lgaId || !u.wardId || !u.stateCode) throw new AppError(409, 'NO_AREA_ASSIGNED', 'You have no assigned enumeration area');
  const db = await tenantDb(u); const id = randomUUID();
  await db.transaction(async (tx) => {
    const n = await nextCounter(tx, 'household');
    const code = `${u.stateCode}-${String(n).padStart(6, '0')}`;
    await tx.exec(`INSERT INTO Household (id, householdCode, stateCode, lgaId, wardId, enumerationAreaId, community, street, buildingNumber, householdType, headName, expectedMembers, registrationDate, createdById)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?, CURDATE()),?)`,
      [id, code, u.stateCode, u.lgaId, u.wardId, u.enumerationAreaId, b.community ?? null, b.street ?? null, b.buildingNumber ?? null, b.householdType ?? null, b.headName, b.expectedMembers ?? null, b.registrationDate ?? null, u.id]);
    await upsertHousing(tx, id, b.housing);
    await auditState(tx, { actorUserId: u.id, action: 'HOUSEHOLD_CREATED', entityType: 'Household', entityId: id });
  });
  return { household: await getHousehold(u, id), duplicateSuggestions: await findDuplicates(db, u.enumerationAreaId, b.headName!, b.buildingNumber, id) };
}

export async function patchHousehold(u: AuthUser, id: string, b: z.infer<typeof patchHouseholdSchema>) {
  const db = await tenantDb(u);
  await db.transaction(async (tx) => {
    const h = (await tx.query<any>('SELECT id, createdById, status, version FROM Household WHERE id = ? FOR UPDATE', [id]))[0];
    if (!h || h.createdById !== u.id) throw nf();
    if (!EDITABLE.includes(h.status)) throw new AppError(409, 'NOT_EDITABLE', 'This record can no longer be edited');
    if (b.expectedVersion !== undefined && b.expectedVersion !== h.version) throw new AppError(409, 'VERSION_CONFLICT', 'The record was changed elsewhere. Reload and try again.');
    const keys = FIELDS.filter((k) => (b as any)[k] !== undefined);
    await tx.exec(`UPDATE Household SET ${[...keys.map((k) => `${k} = ?`), 'version = version + 1'].join(', ')} WHERE id = ?`, [...keys.map((k) => (b as any)[k]), id]);
    await upsertHousing(tx, id, b.housing);
    await auditState(tx, { actorUserId: u.id, action: 'HOUSEHOLD_UPDATED', entityType: 'Household', entityId: id });
  });
  const household = await getHousehold(u, id);
  return { household, duplicateSuggestions: await findDuplicates(db, household.enumerationAreaId, household.headName, household.buildingNumber, id) };
}

export async function missingForSubmit(db: Db, id: string) {
  const h = (await db.query<any>('SELECT * FROM Household WHERE id = ?', [id]))[0];
  const g = (await db.query<any>('SELECT * FROM HousingCharacteristic WHERE householdId = ?', [id]))[0] ?? {};
  const persons = await db.query<any>('SELECT relationshipToHead FROM Person WHERE householdId = ?', [id]);
  const miss: { field: string; message: string }[] = [];
  const need = (ok: boolean, field: string) => { if (!ok) miss.push({ field, message: 'required' }); };
  need(!!h.headName, 'headName'); need(!!h.householdType, 'householdType'); need(!!h.registrationDate, 'registrationDate');
  need(!!(h.community || h.street), 'community'); need(h.expectedMembers != null, 'expectedMembers');
  for (const k of ['dwellingType', 'occupancy', 'drinkingWater', 'toiletFacility', 'cookingFuel', 'tenure']) need(!!g[k], `housing.${k}`);
  need(g.rooms != null, 'housing.rooms'); need(g.electricity != null, 'housing.electricity');
  need(persons.length >= 1, 'persons');
  need(persons.filter((p: any) => p.relationshipToHead === 'HEAD').length === 1, 'persons.head');
  return miss;
}

export async function submitHousehold(u: AuthUser, id: string) {
  const db = await tenantDb(u);
  await db.transaction(async (tx) => {
    const h = (await tx.query<any>('SELECT id, createdById, status, version FROM Household WHERE id = ? FOR UPDATE', [id]))[0];
    if (!h || h.createdById !== u.id) throw nf();
    if (!EDITABLE.includes(h.status)) throw new AppError(409, 'NOT_EDITABLE', 'This record was already submitted');
    const miss = await missingForSubmit(tx, id);
    if (miss.length) throw new AppError(422, 'INCOMPLETE_RECORD', 'Mandatory information is missing', miss);
    const v = h.version + 1;
    await tx.exec("UPDATE Household SET status = 'SUBMITTED', version = ? WHERE id = ?", [v, id]);
    await tx.exec("UPDATE Person SET status = 'SUBMITTED', version = version + 1 WHERE householdId = ? AND status IN ('DRAFT','CORRECTION_REQUIRED')", [id]);
    await tx.exec("INSERT INTO RegistrationSubmission (id, householdId, submittedById, recordVersion, status) VALUES (?,?,?,?, 'SUBMITTED')", [randomUUID(), id, u.id, v]);
    await auditState(tx, { actorUserId: u.id, action: 'HOUSEHOLD_SUBMITTED', entityType: 'Household', entityId: id, metadata: { version: v } });
  });
  return getHousehold(u, id);
}
