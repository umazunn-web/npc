# NPCMS Backend (Render Web Service) – Module 01

Independent prototype. Not an official government system.

## Modules (backend)
| # | Module | Status |
|---|---|---|
| 01 | Foundation, health/ready, errors, CORS, logging | done, tested |
| 02 | Master + per-state databases, tenant registry, migrations | done, tested on MariaDB |
| 03 | Auth: database users, lockout, sessions, password change, MFA (TOTP), role redirect | done, tested. Email password reset not built (admin reset instead) |
| 04 | Geography, import, assignments, conflict rules, history | done, tested |
| 05 | Five dashboards with real statistics, national aggregation | done, tested |
| 06 | Household registration with transactions, duplicate suggestions | done, tested |
| 07 | Person registration, age-aware questions | done, tested. Questionnaire is provisional |
| 08 | Review workflow, concurrency-safe decisions, audit | done, tested |
| 09 | Staff management, hierarchy, re-authentication | done, tested |
| 10 | Reports, CSV/Excel/PDF export, disclosure control | done, tested. No scheduled worker |
| 11 | English/Hausa | done (frontend). Hausa needs native review |
| 12 | Security, tests, CI, deployment docs | docs and CI done. Backups, pen-test, NDPA review are yours to do |
See `docs/` for deployment, database, security, testing and runbook.

## Deploy on Render
1. Push this folder to GitHub. Render > New > Web Service. Build: `npm ci --include=dev && npm run build`. Start: `npm start`. Health check: `/api/v1/health`.
2. Set `NODE_ENV=production`. Nothing else is required: the first Super Admin is built into `src/config/initialAdmin.ts` (email + bcrypt hash only).
3. Optional but recommended: `JWT_SECRET` and `FRONTEND_ORIGINS` (see `.env.example`).
4. Keep the GitHub repository PRIVATE, because the password hash is in the code.
5. Cookies across WhoGoHost and Render: default is `SameSite=None; Secure`, which works across domains in most browsers. Custom subdomains (`census.` and `api.yourdomain.com`) with `COOKIE_SAMESITE=lax` are more reliable.

## Local development
```
# no .env needed locally; the app runs with defaults
npm install && npm run dev
npm test
```
Rotate the admin password by generating a new hash and updating the Render variable. Rotating `JWT_SECRET` signs everyone out.

## Known limits (be honest before real use)
- One bootstrap admin only; no MFA yet; no account lockout beyond IP rate limiting.
- Render free/starter instances use shared outbound IPs. Module 02 needs WhoGoHost Remote MySQL to allow Render; confirm that with WhoGoHost first.
