# FlowDesk — Engineering Log

## 2026-12-04 — Audit & Mission 1 (Foundation)

- Audited `D:\fav proj\one`: confirmed empty workspace (no existing code, migrations, or git history).
- Initialized Git repository and `pnpm` monorepo (`apps/api`, `apps/web`, `packages/shared`).
- Configured Docker Compose for PostgreSQL 16, Redis 7, and MinIO (S3-compatible storage) with healthchecks.
- Scaffolded NestJS API with fail-fast Zod environment validation, global `ValidationPipe`, Swagger/OpenAPI (`/api/docs`), graceful shutdown hooks, and `/api/v1/health/live` + `/api/v1/health/ready`.
- Scaffolded Next.js 15 App Router frontend with Tailwind CSS and Vitest + React Testing Library.
- Recorded ADR-0001 for Modular Monolith & Shared-Schema Multi-Tenancy.

## 2026-12-04 — Mission 2 (Core Prisma Schema, Migrations & Seed)

- Resolved host port conflicts (`5432` and `6379` already bound by other local Docker stacks) by mapping FlowDesk PostgreSQL to `5436` and Redis to `6381` in `.env.example` and `docker-compose.yml`.
- Designed `apps/api/prisma/schema.prisma` with `User`, `Organization`, `OrganizationMembership`, `OrganizationInvitation`, `RefreshToken` (with `familyId` for reuse detection), and `AuditLog` (`onDelete: SetNull` to preserve compliance history).
- Applied initial Prisma migration `20261204070305_init_core_schema` to PostgreSQL 16 and verified idempotent seeding via `prisma:seed` run twice.
- Wired global `PrismaModule` / `PrismaService` with graceful disconnect and updated `/api/v1/health/ready` to return `503` when PostgreSQL is unreachable.
- Documented schema, composite tenant constraints, migration rules, and backup/restore commands in `DATABASE_DESIGN.md`.

## 2026-12-04 — Mission 3 (Authentication, Rotating Refresh Tokens & CSRF)

- Added `PasswordResetToken` model to `apps/api/prisma/schema.prisma` and applied migration `20261204071219_add_password_reset_tokens`.
- Implemented `AuthModule` (`register`, `login`, `refresh`, `logout`, `logout-all`, `sessions`, `password-reset/request`, `password-reset/confirm`, `me`) with Argon2id hashing (`memoryCost: 65536`, `timeCost: 3`), short-lived JWT access tokens, and SHA-256 hashed rotating opaque refresh tokens in `HttpOnly` cookies.
- Implemented refresh-token reuse detection: replaying a rotated/revoked token revokes the entire `familyId` session chain and records `auth.token.reuse_detected` in `AuditLog`.
- Added HMAC-signed double-submit `CsrfGuard`, `helmet()`, `cookie-parser`, and `@nestjs/throttler` rate limiting.
- Verified with `auth.e2e-spec.ts` against PostgreSQL (`localhost:5436/flowdesk_dev`).

## 2026-12-04 — Mission 4 (Organizations, RBAC & Tenant Isolation)

- Defined `Permission` enum and `ROLE_PERMISSIONS` matrix in `packages/shared` for `OWNER`, `ADMIN`, `MANAGER`, and `MEMBER`.
- Implemented global `RbacModule` with `TenantGuard` (validates `:orgId` / `x-organization-id` against `OrganizationMembership` and rejects conflicting route/header IDs) and `PermissionsGuard` (`@RequirePermissions`).
- Implemented `OrganizationsModule` with org creation (transactional `OWNER` assignment), org listing, detail/update/settings, organization switching, member listing, role updates (with last-`OWNER` protection and `OWNER`-only promotion/demotion guard), member removal, and SHA-256 hashed invitations with email-bound acceptance.
- Verified RBAC permissions and cross-tenant isolation in `apps/api/test/organizations.e2e-spec.ts`.

## 2026-12-04 — Mission 5 (Observability, Error Envelope & Audit Logs)

- Added `RequestContextMiddleware` for `x-request-id` correlation, request duration measurement, and structured JSON request logging.
- Added global `AllExceptionsFilter` emitting standardized `ApiErrorResponse` payloads with `requestId` and `timestamp`.
- Added `MetricsModule` (`GET /api/v1/metrics`) exporting Prometheus-compatible counters and uptime gauges.
- Added read-only `AuditModule` (`GET /api/v1/organizations/:orgId/audit-logs`) gated by `Permission.AUDIT_READ` with pagination and date/action/actor/resource filters.
- Documented `OBSERVABILITY.md` and verified with `apps/api/test/observability-audit.e2e-spec.ts`.

## 2026-12-04 — Mission 6 (Teams, Projects & Tasks API)

- Extended `apps/api/prisma/schema.prisma` with `Team`, `TeamMember`, `Project`, `ProjectMember`, and `Task` (with self-referential subtasks), enforcing composite `[id, organizationId]` foreign keys across all tenant-owned relationships; applied migration `20261204083636_add_teams_projects_tasks`.
- Implemented `TeamsModule`, `ProjectsModule` (pagination, search/status filters, member assignment, archiving, and `groupBy` progress calculation), and `TasksModule` (subtasks, priorities, statuses, labels, deadlines, sorting, filtering, and automatic `completedAt` transitions).
- Verified RBAC (`MEMBER` write vs `MANAGER`/`OWNER` delete), progress calculation, and cross-tenant isolation in `apps/api/test/work-management.e2e-spec.ts`.

## 2026-12-05 — Mission 7 (Redis/BullMQ Worker, Comments & Notifications)

- Added `TaskComment`, `TaskActivity`, and `Notification` (with unique `idempotencyKey`) to `apps/api/prisma/schema.prisma` and applied migration `20261205060531_add_collaboration_notifications`.
- Wired `@nestjs/bullmq` + `ioredis` against Redis (`localhost:6381`) with exponential backoff retries (`attempts: 3`) and an idempotent `NotificationsProcessor` (`upsert` on `idempotencyKey`).
- Implemented `CollaborationModule` for task comments, org-scoped `@email` mention parsing, task activity history, and notification listing/mark-read endpoints.
- Verified BullMQ mention dispatch, processor idempotency on duplicate jobs, and cross-tenant isolation in `apps/api/test/collaboration.e2e-spec.ts`.

## 2026-12-05 — Mission 8 (S3-Compatible File Storage & Access Control)

- Added `FileObject` model to `apps/api/prisma/schema.prisma` with composite `[projectId, organizationId]` and `[taskId, organizationId]` foreign keys and applied migration `20261205073814_add_file_objects`.
- Updated `docker-compose.yml` to use `chrislusf/seaweedfs:latest` (`server -dir=/data -s3 -s3.port=9000`) for unauthenticated local S3-compatible object storage after `minio/minio` Hub/Quay images returned access errors.
- Implemented `S3StorageService` (`@aws-sdk/client-s3` with `forcePathStyle: true`) and `FilesModule` enforcing `10 MiB` max size, MIME allowlist, path-traversal filename sanitization, SHA-256 checksums, `X-Content-Type-Options: nosniff` streaming downloads, and `FILE_READ`/`FILE_WRITE`/`FILE_DELETE` RBAC.
- Verified upload, MIME rejection, S3 round-trip download, deletion, and cross-tenant isolation in `apps/api/test/files.e2e-spec.ts`.

## 2026-12-05 — Mission 9 (Dashboard, Reporting & Targeted Caching)

- Implemented `CacheModule` / `RedisCacheService` (`ioredis`) using O(1) per-organization cache version counters (`flowdesk:org_version:<orgId>`) for instant invalidation without Redis key scans.
- Implemented `ReportingModule` (`GET /reports/dashboard`, `/reports/workload`, `/reports/completion`) using aggregated `groupBy` / `count` queries with `projectId` and date-range filters.
- Wired `RedisCacheService.invalidateOrganization` into `ProjectsService` and `TasksService` mutations.
- Verified reporting accuracy, Redis cache hit/miss + invalidation on task creation, and cross-tenant isolation in `apps/api/test/reporting.e2e-spec.ts`.
