# Deployment guide (backend on Render, frontend and databases on WhoGoHost)

## 0. Order of work
1. Backend on Render (works immediately, first admin built in).
2. Frontend on WhoGoHost, point `config.js` at the backend.
3. Databases on WhoGoHost, then connect them to Render (see `DATABASE.md`).
4. Add states one at a time; test each before real data.

## 1. Render (backend)
- New > Web Service > your repo (this folder is the repo root). Runtime Node. Build `npm ci --include=dev && npm run build`. Start `npm start`. Health check `/api/v1/health`.
- The server binds to `0.0.0.0` and the `PORT` Render provides.
- Environment variables: see `.env.example`. Minimum for production: `JWT_SECRET`, `FRONTEND_ORIGINS`, `MASTER_DATABASE_URL`, `TENANT_SECRET_KEY`.
- Use a custom domain (`api.yourdomain.com`) with `COOKIE_SAMESITE=lax` and `COOKIE_DOMAIN=.yourdomain.com` for reliable sign-in. Using `*.onrender.com` with `none` can be blocked by browsers that block third-party cookies.
- Render free instances sleep when idle: the first request can take about a minute. Use a paid instance for field work.

## 2. WhoGoHost (frontend)
- Upload the contents of `public_html/` (including the hidden `.htaccess`) to the subdomain's document root. Enable AutoSSL.
- Edit `config.js`: `API_URL` = your Render address. Add the frontend address to `FRONTEND_ORIGINS` on Render.

## 3. Go-live gates (do not skip)
- [ ] Change the built-in admin password (Security page) and enable MFA; set `REQUIRE_MFA_FOR_PRIVILEGED=true`.
- [ ] `FRONTEND_ORIGINS` and `JWT_SECRET` set.
- [ ] Remote MySQL works over TLS with certificate validation (`sslaccept=strict`).
- [ ] Runtime DB users have DML rights only; separate migration user kept off Render.
- [ ] Backup and restore tested for master and every state (RUNBOOK.md).
- [ ] Data-protection review (NDPA 2023): lawful basis, DPIA, retention, breach process, officer appointed.
- [ ] The approved census questionnaire has replaced the provisional answer options and age rules.
- [ ] Official assets and written authorisation obtained before removing the "Independent Prototype" notice.
- [ ] Penetration test and `npm audit` reviewed.

## 4. Environment variables
| Variable | Purpose |
|---|---|
| `JWT_SECRET` | Signs session cookies. Rotating it signs everyone out. |
| `FRONTEND_ORIGINS` | CORS allow-list. |
| `COOKIE_SAMESITE`, `COOKIE_DOMAIN` | Cookie behaviour across hosts. |
| `REQUIRE_MFA_FOR_PRIVILEGED` | Force MFA for Super Admin and State Admin. |
| `MASTER_DATABASE_URL` | Connection to `census_master`. |
| `TENANT_SECRET_KEY` | Encrypts state database passwords stored in `TenantRegistry`. |
| `TENANT_CACHE_MAX`, `BCRYPT_COST`, `SESSION_HOURS` | Tuning. |
