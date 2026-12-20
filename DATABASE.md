# NPCMS Module 02 – Database and multi-tenancy

## Layout
- `census_master`: users, roles, geography, **TenantRegistry**, audit metadata, aggregate statistics. No person-level census records.
- `census_<state>` (37 of them): identical schema, `sql/state/NNN_*.sql`. Raw census data lives here only.
- `sql/` holds the versioned migrations (the source of truth): paste into phpMyAdmin, or run with the migrate scripts. Each file records itself in `schema_migrations`. Master: 001 schema, 002 roles + 37 states, 003 session versioning + counters, 004 Gombe LGAs. State: 001 schema, 002 counters.
- `prisma/master/schema.prisma` and `prisma/state/schema.prisma` mirror the SQL for documentation and Prisma Studio (`npm run prisma:studio:master`). They pass Prisma's validator and were cross-checked column by column against the SQL. **Runtime queries use `mysql2` with parameterised SQL**, because that is the layer that could be tested end to end; no `prisma generate` step is needed on Render.
- Geographic ids and user ids in state databases are plain columns pointing at master (MySQL cannot enforce cross-database keys).

## How a request reaches the right database
1. Auth middleware (Module 03) builds a `TenantContext` from the verified session and the user's **server-side assignment**.
2. `TenantService.getTenantClient(ctx)` looks up that state in `TenantRegistry`, requires status `ACTIVE`, decrypts the password with `TENANT_SECRET_KEY`, and returns a cached, bounded connection pool.
3. The function accepts no state id, name or URL from the request. `SUPER_ADMIN` is refused: national views use aggregates only.
4. Clients are cached (LRU, `TENANT_CACHE_MAX`), pooled (`poolLimit`, max 20) and rebuilt when the registry row changes.
5. Database-level defence: each state has its own MySQL user with rights on its own database only, so a bug in app code still cannot cross states.

## Set up on WhoGoHost (cPanel), no shell needed
1. cPanel > **MySQL Databases**: create `census_master` and, to start, `census_gombe`, `census_kano`, `census_nasarawa`. cPanel adds your account prefix (e.g. `abcd_census_gombe`).
2. Create one MySQL user per database and add it **only** to its own database with SELECT, INSERT, UPDATE, DELETE. (Do not tick ALL PRIVILEGES for runtime users.)
3. phpMyAdmin > select `census_master` > SQL tab > run `sql/master/001_init.sql`, then `002_seed_reference.sql` (roles, 36 states + FCT).
4. phpMyAdmin > select each state database > run `sql/state/001_init.sql`. (cPanel's phpMyAdmin user has full rights.)
5. **Remote MySQL** (cPanel): allow the Render backend's outbound IPs. Confirm with WhoGoHost that this is permitted on your plan.
6. On your computer (Node 20+): `npm install`, then for each state:
   `TENANT_SECRET_KEY=<key> TENANT_DB_PASSWORD='<that db user password>' npm run tenant:add -- --slug gombe --host <host> --db abcd_census_gombe --user abcd_gombe`
   Paste the printed SQL into phpMyAdmin on `census_master`, then run the `UPDATE ... status='ACTIVE'` line it prints.
7. Render > Environment: `MASTER_DATABASE_URL`, `TENANT_SECRET_KEY`. Redeploy.
8. Log in as Super Admin and open `GET /api/v1/admin/tenants` to see each state's status, reachability and schema version. `GET /api/v1/ready` reports master connectivity.

## Migrations
Never run on application startup. From your computer, with `MIGRATION_DB_*` set (migration user with DDL rights, separate from runtime users):
`npm run migrate:master` | `npm run migrate:states -- --status` | `npm run migrate:states` | `-- --only gombe` | `-- --dry-run`.
New change = new numbered file (`002_*.sql`) in `sql/state/`, applied to all states by one command.

## Tests
`npm test` runs unit tests (tenant resolution, cache, URL safety, encryption). Set `TEST_DB_ADMIN_URL=mysql://user:pw@127.0.0.1:3306` (a MySQL/MariaDB admin you control, never production) to also run database isolation tests with fictional data.

## Not verified yet (be honest)
- SQL and the whole workflow were tested on MariaDB 10.11, not on WhoGoHost's exact MySQL version or over a real remote TLS link.
- Backups, restore tests and per-state backup tracking are procedures (see RUNBOOK.md); nothing is automated.
