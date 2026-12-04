# FlowDesk — Observability & Audit Logging

## 1. Request Correlation (`x-request-id`)
- `RequestContextMiddleware` reads an incoming `x-request-id` header (or generates a UUIDv4) and echoes it on every response header and inside `ApiErrorResponse.requestId`.

## 2. Structured Logging
- Every completed HTTP request emits a single-line JSON log containing:
  `event`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `userId`, and `organizationId`.
- Unhandled 5xx exceptions are logged with stack traces server-side while returning a sanitized `500 Internal Server Error` envelope to the caller.

## 3. Standardized Error Envelope (`AllExceptionsFilter`)
All HTTP and unhandled errors conform to `ApiErrorResponse` (`@flowdesk/shared`):
```json
{
  "statusCode": 403,
  "error": "Forbidden",
  "message": "Insufficient permissions for this organization action",
  "requestId": "9f1f4c12-...",
  "timestamp": "2026-12-04T10:36:00.000Z",
  "path": "/api/v1/organizations/..."
}
```

## 4. Metrics & Health Probes
- `GET /api/v1/health/live` — Liveness probe (process running).
- `GET /api/v1/health/ready` — Readiness probe (verifies PostgreSQL `SELECT 1`).
- `GET /api/v1/metrics` — Prometheus exposition format (`flowdesk_http_requests_total`, `flowdesk_http_request_duration_ms_sum`, `flowdesk_process_uptime_seconds`).

## 5. Immutable Audit Logs
- `GET /api/v1/organizations/:orgId/audit-logs` (requires `Permission.AUDIT_READ`: `OWNER` / `ADMIN` only).
- Supports `page`, `limit`, `action`, `actorUserId`, `resourceType`, `from`, and `to` filters.
- No update or delete endpoints are exposed.
