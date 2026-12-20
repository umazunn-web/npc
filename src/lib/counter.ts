import { Db } from '../database/types';
/** Atomic counter. MUST be called with a transaction handle (same connection for the SELECT). */
export async function nextCounter(tx: Db, name: string): Promise<number> {
  await tx.exec('INSERT INTO Counter (name, value) VALUES (?, LAST_INSERT_ID(1)) ON DUPLICATE KEY UPDATE value = LAST_INSERT_ID(value + 1)', [name]);
  const r = await tx.query<{ v: number | string }>('SELECT LAST_INSERT_ID() AS v');
  return Number(r[0].v);
}
