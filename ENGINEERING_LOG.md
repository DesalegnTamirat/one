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
