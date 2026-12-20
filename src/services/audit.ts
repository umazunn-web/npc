import { randomUUID } from 'crypto';
import { Request } from 'express';
import { dbConfigured, getMasterDb } from '../database';
import { Db } from '../database/types';

export interface AuditEntry { actorUserId?: string | null; action: string; entityType: string; entityId?: string | null; stateId?: string | null; metadata?: unknown }

export async function auditMaster(req: Request | null, e: AuditEntry, db?: Db) {
  if (!dbConfigured()) return;
  try {
    await (db ?? getMasterDb()).exec(
      'INSERT INTO MasterAuditLog (id, actorUserId, action, entityType, entityId, stateId, ipAddress, metadata) VALUES (?,?,?,?,?,?,?,?)',
      [randomUUID(), e.actorUserId ?? null, e.action, e.entityType, e.entityId ?? null, e.stateId ?? null, req?.ip?.slice(0, 64) ?? null, e.metadata ? JSON.stringify(e.metadata) : null],
    );
  } catch (err) { console.error('audit failed', (err as Error).message); }
}

export async function auditState(db: Db, e: AuditEntry & { actorUserId: string }) {
  await db.exec('INSERT INTO StateAuditLog (id, actorUserId, action, entityType, entityId, metadata) VALUES (?,?,?,?,?,?)',
    [randomUUID(), e.actorUserId, e.action, e.entityType, e.entityId ?? null, e.metadata ? JSON.stringify(e.metadata) : null]);
}
