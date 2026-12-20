import { getTenantService } from '../database';
import { Db } from '../database/types';
import { AppError } from '../lib/errors';
import { AuthUser } from '../lib/roles';

/** The ONLY way request handlers get a state database: derived from the authenticated user's assignment. */
export async function tenantDb(user: AuthUser): Promise<Db> {
  return (await getTenantService().getTenantClient({ userId: user.id, role: user.role, assignedStateId: user.stateId })).client;
}

/** SQL restricting Household rows (alias h) to what this role may see. */
export function householdScope(u: AuthUser, alias = 'h'): { sql: string; params: unknown[] } {
  switch (u.role) {
    case 'ENUMERATOR': return { sql: `${alias}.createdById = ?`, params: [u.id] };
    case 'WARD_SUPERVISOR': return { sql: `${alias}.wardId = ?`, params: [u.wardId] };
    case 'LGA_OFFICER': return { sql: `${alias}.lgaId = ?`, params: [u.lgaId] };
    case 'STATE_ADMIN': return { sql: '1 = 1', params: [] };
    default: throw new AppError(403, 'FORBIDDEN', 'You do not have permission');
  }
}
