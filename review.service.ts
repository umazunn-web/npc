import { randomUUID } from 'crypto';
import { z } from 'zod';
import { AppError } from '../lib/errors';
import { AuthUser } from '../lib/roles';
import { auditState } from './audit';
import { missingForSubmit } from './household.service';
import { ageOf } from './person.service';
import { householdScope, tenantDb } from './tenantAccess';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const decisionSchema = z.object({ decision: z.enum(['START', 'ACCEPT', 'RETURN', 'REJECT']), reason: z.string().trim().max(500).optional(), expectedVersion: z.number().int() });

// Allowed transitions: from -> decision -> to
const TRANSITIONS: Record<string, Record<string, string>> = {
  SUBMITTED: { START: 'UNDER_REVIEW', ACCEPT: 'VERIFIED', RETURN: 'CORRECTION_REQUIRED', REJECT: 'REJECTED' },
  UNDER_REVIEW: { ACCEPT: 'VERIFIED', RETURN: 'CORRECTION_REQUIRED', REJECT: 'REJECTED' },
};
const VERDICT: Record<string, string> = { ACCEPT: 'ACCEPT', RETURN: 'RETURN', REJECT: 'REJECT' };

export async function listReviews(u: AuthUser, q: { status?: string; offset: number; pageSize: number }) {
  const db = await tenantDb(u); const sc = householdScope(u, 'h');
  const status = q.status && ['SUBMITTED', 'UNDER_REVIEW', 'CORRECTION_REQUIRED', 'VERIFIED', 'REJECTED'].includes(q.status) ? q.status : null;
  const where = `${sc.sql} AND h.status ${status ? '= ?' : "<> 'DRAFT'"}`; const params = [...sc.params, ...(status ? [status] : [])];
  const total = Number((await db.query<any>(`SELECT COUNT(*) c FROM Household h WHERE ${where}`, params))[0].c);
  const items = await db.query(`SELECT h.id, h.householdCode, h.headName, h.status, h.version, h.wardId, h.updatedAt, (SELECT COUNT(*) FROM Person p WHERE p.householdId = h.id) AS personCount
    FROM Household h WHERE ${where} ORDER BY h.updatedAt DESC LIMIT ? OFFSET ?`, [...params, q.pageSize, q.offset]);
  const counts = await db.query<any>(`SELECT h.status, COUNT(*) c FROM Household h WHERE ${sc.sql} AND h.status <> 'DRAFT' GROUP BY h.status`, sc.params);
  return { items, total, counts: Object.fromEntries(counts.map((r) => [r.status, Number(r.c)])) };
}

export async function getReview(u: AuthUser, id: string) {
  const db = await tenantDb(u); const sc = householdScope(u, 'h');
  const h = (await db.query<any>(`SELECT h.* FROM Household h WHERE h.id = ? AND h.status <> 'DRAFT' AND ${sc.sql}`, [id, ...sc.params]))[0];
  if (!h) throw new AppError(404, 'NOT_FOUND', 'Record not found');
  const housing = (await db.query<any>('SELECT * FROM HousingCharacteristic WHERE householdId = ?', [id]))[0] ?? null;
  const persons = (await db.query<any>('SELECT * FROM Person WHERE householdId = ? ORDER BY createdAt', [id])).map((p) => ({ ...p, age: ageOf(p) }));
  const missing = await missingForSubmit(db, id);
  const warnings: { code: string; message: string }[] = [];
  if (h.expectedMembers != null && h.expectedMembers !== persons.length) warnings.push({ code: 'MEMBER_COUNT', message: `Expected ${h.expectedMembers} members, registered ${persons.length}` });
  const dupHouseholds = await db.query('SELECT id, householdCode, headName FROM Household WHERE enumerationAreaId = ? AND LOWER(headName) = LOWER(?) AND id <> ? LIMIT 5', [h.enumerationAreaId, h.headName, id]);
  if (dupHouseholds.length) warnings.push({ code: 'POSSIBLE_DUPLICATE', message: 'Another household in this area has the same head name' });
  const history = await db.query('SELECT id, decision, reason, reviewerId, recordVersion, createdAt FROM VerificationRecord WHERE targetType = ? AND targetId = ? ORDER BY createdAt DESC', ['HOUSEHOLD', id]);
  return { household: h, housing, persons, validation: { missing, warnings, duplicateHouseholds: dupHouseholds }, history };
}

export async function decide(u: AuthUser, id: string, b: z.infer<typeof decisionSchema>) {
  if ((b.decision === 'RETURN' || b.decision === 'REJECT') && !b.reason) throw new AppError(400, 'VALIDATION_ERROR', 'A reason is required', [{ path: 'reason', message: 'required' }]);
  const db = await tenantDb(u); const sc = householdScope(u, 'h');
  await db.transaction(async (tx) => {
    const h = (await tx.query<any>(`SELECT h.id, h.status, h.version FROM Household h WHERE h.id = ? AND ${sc.sql} FOR UPDATE`, [id, ...sc.params]))[0];
    if (!h) throw new AppError(404, 'NOT_FOUND', 'Record not found');
    if (h.version !== b.expectedVersion) throw new AppError(409, 'VERSION_CONFLICT', 'Another reviewer changed this record. Reload to see the latest state.');
    const to = TRANSITIONS[h.status]?.[b.decision];
    if (!to) throw new AppError(409, 'INVALID_TRANSITION', `Cannot ${b.decision.toLowerCase()} a record that is ${h.status}`);
    const v = h.version + 1;
    await tx.exec('UPDATE Household SET status = ?, version = ? WHERE id = ?', [to, v, id]);
    if (b.decision !== 'START') {
      await tx.exec("UPDATE Person SET status = ?, version = version + 1 WHERE householdId = ? AND status IN ('SUBMITTED','UNDER_REVIEW')", [to, id]);
      await tx.exec('INSERT INTO VerificationRecord (id, targetType, targetId, reviewerId, decision, reason, recordVersion) VALUES (?,?,?,?,?,?,?)', [randomUUID(), 'HOUSEHOLD', id, u.id, VERDICT[b.decision], b.reason ?? null, h.version]);
    }
    await auditState(tx, { actorUserId: u.id, action: `REVIEW_${b.decision}`, entityType: 'Household', entityId: id, metadata: { from: h.status, to, version: v } });
  });
  return getReview(u, id);
}
