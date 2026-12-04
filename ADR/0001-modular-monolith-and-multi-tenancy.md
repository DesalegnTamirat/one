# ADR-0001: Modular Monolith & Shared-Schema Multi-Tenancy

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

FlowDesk requires strict tenant isolation across organizations, multiple roles per user across different organizations, background job processing, and rapid iterative delivery without operational sprawl.

## Decision

1. **Modular Monolith over Microservices:**
   All backend domain modules live in `apps/api` with explicit module boundaries and dependency injection. Async workloads will run via BullMQ workers sharing domain services.
2. **Shared-Database, Shared-Schema Multi-Tenancy over Database-per-Tenant:**
   Tenant-owned records include `organizationId` and enforce relational integrity via composite keys (`[id, organizationId]`).

## Alternatives Considered

- **Microservices:** Rejected due to distributed transaction complexity, network latency, and premature operational overhead.
- **Schema-per-Tenant / DB-per-Tenant:** Rejected for initial scale due to Prisma migration fan-out complexity and connection pool exhaustion risks.

## Consequences

- **Positive:** Fast local development, transactional consistency across domain modules, single migration pipeline.
- **Negative / Risks:** A missing `organizationId` filter could leak tenant data. Mitigated by mandatory backend tenant guards, composite DB constraints, and automated tenant-isolation tests.
