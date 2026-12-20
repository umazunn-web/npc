# Security checklist (honest status)

## In place and tested
- Passwords: bcrypt (cost 12), strength rules, forced change for temporary passwords, no plaintext anywhere.
- Sessions: HttpOnly cookie, expiry, server-side revocation (`tokenVersion` on password change, disable, reassignment).
- Login protection: rate limit per IP, account lockout (5 failures, 15 minutes), uniform error messages, constant-time-style dummy hashing.
- CSRF: required `X-NPCMS-Client` header (forces a CORS preflight) plus origin allow-list.
- Authorisation: every protected route checks authentication, permission and geographic scope on the server. Dashboards routes in the browser are cosmetic.
- Tenant isolation: state database chosen from the server-side assignment only; Super Admin cannot open state records; separate MySQL user per state; tests prove cross-state reads and writes are refused by the database itself.
- Staff changes need password (and MFA code) re-confirmation; no public registration; hierarchy enforced (you can only create the role directly below you, inside your own area); one responsible person per area.
- MFA (TOTP) available; enforceable for privileged roles with `REQUIRE_MFA_FOR_PRIVILEGED=true`.
- Data minimisation: no NIN, biometrics or photographs; master database holds no person-level census data; national reports use aggregates with small-cell suppression (counts 1 to 4 shown as <5).
- Audit logging in master and in every state database; rejected records are kept, never deleted.
- Input validation (Zod) on every endpoint; parameterised SQL only; CSV export guards against spreadsheet formula injection.
- TLS to databases is strict by default; unencrypted database links are refused except to localhost.

## Known gaps (fix before real data)
- Built-in first admin credentials are in the code (as a hash) and the password was shared in chat. Change it immediately.
- With no `FRONTEND_ORIGINS`, CORS accepts any origin. With no `JWT_SECRET`, sessions reset on restart.
- Rate limiting is in memory (resets on restart, not shared across instances).
- No email password reset (an administrator issues a temporary password). No SMTP is configured.
- No automated backups, no queue or worker for scheduled reports, no tamper-proof audit store.
- No penetration test, no formal NDPA assessment. Hausa translations need review by a native speaker.
- The provisional questionnaire options and age rules are not the official ones.
- Render shared outbound IPs make "allow only Render" database rules weak; prefer a plan with static outbound IPs or a VPN/tunnel.
