# Testing

## Automated (run in CI on every push)
Backend `npm test` (35 tests): unit tests for tenant resolution, cache, TLS rules, encryption; database-level isolation tests (Gombe cannot read or change Kano, runtime users cannot alter the schema, master has no person columns, migrations are idempotent); a full end-to-end workflow against a real database covering login, lockout, MFA, hierarchy, geography import, household and person registration, age-based questions, submission, review transitions, simultaneous reviewers (exactly one wins), session revocation, dashboards, aggregation, role-scoped reports, small-cell suppression, CSV/XLSX/PDF exports, tenant status. Database tests need `TEST_DB_ADMIN_URL` (a throw-away MySQL/MariaDB). The tests that sign in with the built-in first admin also need `NPCMS_INITIAL_PASSWORD` (that password is deliberately not stored in the repository; in GitHub Actions add it as a repository secret).
Frontend `npm test` (10 tests): English and Hausa key parity and coverage, placeholder parity, language switch keeps typed values, accessible form errors, 44px targets, empty states.

## Manual acceptance (do on the real deployment with fictional data)
1. Sign in as the first admin; change password; enable MFA.
2. Create a State Admin for Gombe; sign in as them; set the password.
3. Import Gombe wards and areas; create LGA officer, ward supervisor, enumerator.
4. Enumerator on a phone: register a household and members, submit.
5. Supervisor: return for correction with a reason; enumerator fixes and resubmits; supervisor verifies.
6. Check dashboards at each level, switch to Hausa on every screen, export a report in each format.
7. Try forbidden actions (another state, another ward, a direct URL) and confirm they are refused.
8. Disable a user and confirm their open session stops working.
Not automated: browser layout on real devices, screen-reader testing, load testing, restore drills.
