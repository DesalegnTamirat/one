# FlowDesk — Database Design & Migration Standard

## 1. Overview

FlowDesk uses **PostgreSQL 16** with **Prisma ORM** in a shared-database, shared-schema multi-tenant architecture.

## 2. Core Entities (Mission 2)

| Table | Purpose | Tenant-Scoped |
| :--- | :--- | :--- |
| `User` | Global identity, Argon2id password hash, profile, active status | No (users can belong to multiple orgs) |
| `Organization` | Tenant root entity (`slug` unique, JSON `settings`) | Root |
| `OrganizationMembership` | Join table binding `User` ↔ `Organization` with `OrganizationRole` | Yes (`organizationId`) |
| `OrganizationInvitation` | Hashed invite tokens, expiry, status (`PENDING`/`ACCEPTED`/`REVOKED`/`EXPIRED`) | Yes (`organizationId`) |
| `RefreshToken` | Opaque refresh token hashes with `familyId` for rotation & reuse detection | No (user session) |
| `AuditLog` | Append-only security & operational event trail | Optional (`organizationId` nullable for global auth events) |

## 3. Multi-Tenancy & Composite Constraints

1. **Unique Membership:** `@@unique([organizationId, userId])` prevents duplicate memberships.
2. **Composite Tenant Key:** `OrganizationMembership` (and all future tenant-owned tables such as `Team`, `Project`, `Task`) exposes `@@unique([id, organizationId])` so child tables can reference `(parentId, organizationId)` via composite foreign keys—preventing cross-tenant links at the database level.
3. **Audit Preservation:** `AuditLog` uses `onDelete: SetNull` for `organizationId` and `actorUserId` so compliance history is never silently destroyed by user/org deletion, and exposes no update/delete API endpoints.

## 4. Migration Workflow Rules

- **Development:** `pnpm --filter @flowdesk/api prisma:migrate:dev -- --name <change>`
- **CI / Staging / Production:** `pnpm --filter @flowdesk/api prisma:migrate:deploy`
- **Forbidden:** Never use `prisma db push` against shared/staging/production databases, and never delete or edit applied migration history.

## 5. Backup & Restore Procedures

### Logical Backup (`pg_dump`)
```bash
pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" > flowdesk_$(date +%Y%m%d_%H%M%S).dump
```

### Restore (`pg_restore`)
```bash
pg_restore --clean --if-exists --no-owner --no-acl --dbname="$TARGET_DATABASE_URL" flowdesk_backup.dump
```

### Verification
1. Restore into a separate verification database regularly.
2. Run `prisma migrate status` and row-count sanity checks on `Organization`, `User`, and `AuditLog`.
