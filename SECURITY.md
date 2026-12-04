# FlowDesk — Security Architecture & Controls

## 1. Authentication & Password Storage
- **Password Hashing:** Argon2id (`argon2.argon2id`) with explicit memory (`64 MiB`), time (`3` iterations), and parallelism (`1`) parameters.
- **User Enumeration Protection:** Login returns a generic `401 Invalid credentials` error; password reset requests always return `200 OK` regardless of whether the email exists.

## 2. Token & Session Architecture
- **Access Tokens:** Short-lived JWT (`15m` default) signed with `JWT_ACCESS_SECRET`, sent as `Authorization: Bearer <token>` or stored in `HttpOnly` cookie (`flowdesk_access_token`).
- **Refresh Tokens:** Cryptographically random 48-byte opaque tokens; only the SHA-256 hash is persisted in PostgreSQL (`RefreshToken`). Sent exclusively in an `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth` cookie (`flowdesk_refresh_token`) with `Secure=true` in staging/production.
- **Rotation & Reuse Detection:**
  - Every `/auth/refresh` atomically marks the presented token as `revokedAt = now()` and issues a successor token sharing the same `familyId`.
  - If a **revoked** refresh token is ever presented again, FlowDesk treats it as token theft, revokes **all** tokens in that `familyId`, logs `auth.token.reuse_detected` in `AuditLog`, clears auth cookies, and returns `401 Unauthorized`.

## 3. CSRF Protection
- **Double-Submit Cookie Pattern:** On login/register/refresh, the backend sets a readable `XSRF-TOKEN` cookie (`SameSite=Lax`) containing an HMAC-signed random token.
- State-changing cookie-authenticated endpoints (`POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all`, `DELETE /auth/sessions/:familyId`) require the `x-csrf-token` header to match the `XSRF-TOKEN` cookie using `crypto.timingSafeEqual`.

## 4. Transport, Headers & Rate Limiting
- **Helmet:** Sets security headers (`X-Content-Type-Options`, `X-Frame-Options`, HSTS in production, etc.).
- **Rate Limiting:** `@nestjs/throttler` guards auth endpoints against brute-force and credential-stuffing attacks.
- **Input Validation:** Global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`).
