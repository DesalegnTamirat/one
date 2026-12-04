# FlowDesk — System Architecture

## Architectural Style

FlowDesk is implemented as a **Modular Monolith** inside a `pnpm` monorepo:

- **Single deployable API (`apps/api`)** organized into strict domain modules (`auth`, `organizations`, `rbac`, `teams`, `projects`, `tasks`, `collaboration`, `files`, `reporting`, `audit`, `health`).
- **Background worker capability** (added in Mission 7 with Redis + BullMQ) that can scale as a separate worker process from the same codebase without splitting into microservices prematurely.
- **Next.js frontend (`apps/web`)** communicating with the API over versioned REST (`/api/v1`) with `HttpOnly` cookie sessions and CSRF protection.

## Multi-Tenancy Strategy

- **Model:** Shared PostgreSQL database and shared schema with mandatory `organizationId` scoping on all tenant-owned tables.
- **Defense in Depth:**
  1. **API Layer:** Never trust client-supplied `organizationId` without verifying active membership and role in the backend.
  2. **Database Layer:** Composite unique constraints (`@@unique([id, organizationId])`) and composite foreign keys prevent cross-tenant relational references even if application code has a bug.
  3. **Testing Layer:** Dedicated cross-tenant isolation integration tests on every protected resource.

## Infrastructure Topology (Local / Target)

- **PostgreSQL 16:** Primary relational store with Prisma migrations.
- **Redis 7:** Rate limiting, targeted read caching, and BullMQ job queues.
- **S3-Compatible Storage (MinIO locally):** Binary file storage; metadata and ACLs remain in PostgreSQL.
