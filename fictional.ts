import { randomUUID } from 'crypto';
import type { Connection } from 'mysql2/promise';

// FICTIONAL TEST DATA ONLY. Names are obvious placeholders; no real people, ever.
export async function seedFictional(conn: Connection, stateCode: string, label: string, households = 2, personsEach = 3) {
  const lga = randomUUID(), ward = randomUUID(), ea = randomUUID(), user = randomUUID();
  const ids: string[] = [];
  for (let h = 1; h <= households; h++) {
    const id = randomUUID(); ids.push(id);
    await conn.query(
      "INSERT INTO Household (id, householdCode, stateCode, lgaId, wardId, enumerationAreaId, headName, registrationDate, createdById) VALUES (?,?,?,?,?,?,?,CURDATE(),?)",
      [id, `${stateCode}-TEST-${label}-${h}`, stateCode, lga, ward, ea, `Test Head ${label}-${h}`, user],
    );
    for (let p = 1; p <= personsEach; p++) {
      await conn.query(
        "INSERT INTO Person (id, householdId, fullName, sex, estimatedAgeYears, relationshipToHead, createdById) VALUES (?,?,?,?,?,?,?)",
        [randomUUID(), id, `Test Person ${label}-${h}-${p}`, p % 2 ? 'MALE' : 'FEMALE', 20 + p, p === 1 ? 'HEAD' : 'MEMBER', user],
      );
    }
  }
  return ids;
}
