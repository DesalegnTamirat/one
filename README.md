# FlowDesk

FlowDesk is a multi-tenant SaaS business operations platform built as a modular monolith with NestJS, Next.js, PostgreSQL (Prisma), Redis (BullMQ), and S3-compatible object storage.

## Monorepo Layout

- `apps/api` — NestJS REST API & modular monolith backend (OpenAPI/Swagger at `/api/docs`)
- `apps/web` — Next.js App Router frontend (React, TypeScript, Tailwind CSS)
- `packages/shared` — Shared domain enums, contracts, and API error/health types
- `ADR/` — Architecture Decision Records

## Local Prerequisites

- Node.js >= 22
- pnpm >= 9
- Docker & Docker Compose (for PostgreSQL, Redis, MinIO)

## Quick Start

```bash
cp .env.example .env
docker compose up -d
pnpm install
pnpm build
pnpm test
pnpm dev
```

- Web: `http://localhost:3000`
- API: `http://localhost:4000/api/v1/health/live`
- Swagger: `http://localhost:4000/api/docs`
- MinIO Console: `http://localhost:9001`

## Quality Commands

- `pnpm lint` — ESLint across all workspace packages
- `pnpm typecheck` — TypeScript `tsc --noEmit` across all packages
- `pnpm test` — Vitest (`packages/shared`, `apps/web`) and Jest/Supertest (`apps/api`)
- `pnpm build` — Production build for all packages and apps
