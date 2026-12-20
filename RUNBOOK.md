# Operations runbook

## Daily or weekly
- Super Admin > Settings: check every state database is Reachable and on the expected schema version.
- Review audit logs (`MasterAuditLog`, `StateAuditLog`) for repeated `LOGIN_FAILED`, `LOGIN_BLOCKED_LOCKED`, `STAFF_PASSWORD_RESET`.

## Backups (per database, tracked separately)
| Database | Schedule | Last successful | Last restore test | Owner |
|---|---|---|---|---|
| census_master | daily | | | |
| census_<state> | daily during fieldwork | | | |
Use cPanel Backup / JetBackup or scheduled `mysqldump` to storage outside the hosting account. Keep one copy off WhoGoHost. Encrypt backups and protect their credentials. **Test a restore into a scratch database before fieldwork and monthly after.** Also back up `TENANT_SECRET_KEY` separately: without it the stored state passwords cannot be decrypted.

## Add a state
1. Create database and user in cPanel (DML rights only). 2. Import `sql/state/*.sql` in order. 3. Run `tenant:add` and paste the SQL into master. 4. Check Settings shows Reachable. 5. Set status ACTIVE. 6. Import verified geography. 7. Create the State Admin.

## Schema change
New numbered file in `sql/state/`. Apply with `npm run migrate:states -- --status`, then `npm run migrate:states` using the migration user from your computer, one pilot state first.

## People
- Forgot password: supervisor opens Staff > person > Reset password, gives the temporary password securely.
- Locked account: wait 15 minutes, or reset the password.
- Staff leaves: Disable (sessions end immediately). Assignment history is kept.
- Lost MFA device: an administrator above them cannot remove MFA; reset by editing `User.mfaEnabled=0, mfaSecretEnc=NULL` in master after verifying identity, then force a password reset.
- Lost Super Admin access: edit `passwordHash` in `User` (generate with `npm run hash-password`) or set the `BOOTSTRAP_ADMIN_*` variables and delete the user row.

## Incidents
Contain (disable accounts, rotate `JWT_SECRET`, rotate database passwords and re-run `tenant:add`), preserve logs, assess personal-data impact, notify as NDPA requires (the Commission within 72 hours for qualifying breaches), document.

## Troubleshooting
| Symptom | Likely cause |
|---|---|
| Login works then immediately signs out | Cookie blocked cross-site. Use a custom domain with `COOKIE_SAMESITE=lax`. |
| "Cannot reach the server" | Wrong `API_URL` in `config.js`, or Render instance asleep. |
| CORS error in console | Frontend address missing from `FRONTEND_ORIGINS`. |
| Settings shows Reachable = No | Remote MySQL not allowed for Render, wrong password or TLS setting, status not ACTIVE. |
| `DB_NOT_READY` | Master migrations 001 to 004 not applied. |
| State admin sees `TENANT_UNAVAILABLE` | Tenant row missing, not ACTIVE, or database unreachable. |
| Blank page after refresh on WhoGoHost | `.htaccess` not uploaded. |
