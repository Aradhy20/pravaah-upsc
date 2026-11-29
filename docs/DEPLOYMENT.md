# Pravaah UPSC — Deployment & Database Operations Runbook

## 1. Environments & Database Architecture

Pravaah UPSC uses PostgreSQL (Prisma 5 ORM) deployed across three strictly isolated environments:

| Environment | Purpose | Database Target | Connection String Architecture |
| :--- | :--- | :--- | :--- |
| **Local Development** | Engineering & testing | Isolated local container (`localhost:5432/pravaah_upsc`) | Direct TCP connection |
| **Preview Deployments** | PR & branch previews on Vercel | **Dedicated Staging/Preview DB** (Isolated branch cluster) | `DATABASE_URL` (pooled) + `DIRECT_URL` (direct) |
| **Production** | Live candidate traffic (`pravaah-upsc.vercel.app`) | **Production Cluster** (Strict read/write isolation) | `DATABASE_URL` (pooled) + `DIRECT_URL` (direct) |

> [!IMPORTANT]
> **Preview Isolation Guarantee**: Vercel Preview environments must **NEVER** share credentials with the Production database. Configure environment variables in Vercel scoped specifically to `Preview` pointing to a distinct staging database.

### Dual-URL Connection Model
- **`DATABASE_URL` (Pooled)**: Configured in PgBouncer / Supabase transaction pooler mode (port `6543`). Used exclusively by Next.js App Router serverless functions at runtime to prevent connection exhaustion.
- **`DIRECT_URL` (Non-Pooling)**: Direct TCP connection (port `5432`). Used exclusively by Prisma Migrate (`prisma migrate deploy`) because migration DDL transactions cannot run through session/transaction poolers.

---

## 2. Zero-DB Build Policy

Application builds (`npm run build`) strictly execute:
```bash
prisma generate && next build
```
- The Next.js build step **never** connects to any database, never applies DDL, and never runs migration or push scripts.
- `scripts/deploy_db_setup.mjs` and `prisma db push --accept-data-loss` are permanently decommissioned from the build pipeline.

---

## 3. Running Database Migrations

Database migrations are gated and executed independently of Next.js static builds:

### Gated Deployment Step (CI / Manual Release)
```bash
# Deploys unapplied migrations using DIRECT_URL with zero db-push fallback
npm run db:migrate:deploy
```
This runs `prisma migrate deploy` directly against the target database. If any migration fails, the process exits with a non-zero code immediately, blocking promotion.

### Baselining Existing Databases (Databases previously synchronized via `db push`)
If a target database was previously maintained via `prisma db push`, its `_prisma_migrations` table may lack historical migration entries. Run the following steps **before** invoking `db:migrate:deploy`:

1. **Verify Schema Parity**:
   ```bash
   npx prisma migrate diff \
     --from-schema-datasource prisma/schema.prisma \
     --to-schema-datamodel prisma/schema.prisma \
     --script
   ```
   *(Ensure output is empty, confirming zero uncommitted drift).*

2. **Mark Historical Migrations as Applied**:
   ```bash
   npx prisma migrate resolve --applied 20261122000000_init
   npx prisma migrate resolve --applied 20261124000000_add_question_format_and_corpus_metadata
   npx prisma migrate resolve --applied 20261124220000_add_cashfree_payment_fields
   npx prisma migrate resolve --applied 20261124230000_sync_all_schema_tables_and_columns
   ```

3. **Verify Status**:
   ```bash
   npx prisma migrate status
   # Expected output: "Database schema is up to date!"
   ```

---

## 4. Rollback & Disaster Recovery

1. **Additive Schema Mandate**: All schema changes must be backward-compatible (new columns must be nullable or have safe defaults). Columns or tables must never be dropped in production.
2. **Generating Reversible Down-Migrations**:
   If an applied migration must be reverted:
   ```bash
   npx prisma migrate diff \
     --from-schema-datasource prisma/schema.prisma \
     --to-schema-datamodel prisma/schema.prisma.previous \
     --script > rollback.sql
   ```
   Review the SQL, test in a staging branch, and apply as a new forward migration.
3. **Point-in-Time Recovery (PITR)**: For critical database incidents, restore the managed PostgreSQL cluster to the snapshot timestamp preceding the migration deployment.
