# VyaparFlow Platform — Security Architecture

## 1. Three Distinct Security Boundaries
1. **User Authentication:** Email + password hashed with **Argon2id** (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`). Short-lived JWT access tokens (`15 min`) + opaque rotated `refresh_tokens` (stored as SHA-256 hash with `family_id` reuse detection: if a rotated token is reused, the entire `family_id` is revoked immediately).
2. **Organization Authorization:** Every `/organizations/:orgId/*` endpoint enforces membership in `organization_members` (`status = 'active'`) and RBAC permissions (`roles` -> `role_permissions`) — strict tenant isolation.
3. **Desktop Device Licensing:** Separate Ed25519 `licenseToken` bound to `deviceFingerprintHash` and `subscriptionId`; does not grant arbitrary user/org admin privileges.

## 2. Platform Controls
- **Rate Limiting & Brute-Force:** Sliding-window limits per IP & email (`login_attempts` + Redis/memory limiter), progressive lockout on repeated failed logins.
- **SQL Injection & Input Validation:** Prisma parameterized queries + NestJS `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`.
- **CORS & CSRF:** Strict origin allowlist for web portal; Electron desktop uses `Bearer` / device tokens (no ambient cookies).
- **Audit & Backups:** Immutable `audit_logs` & `admin_audit_logs`; encrypted automated PostgreSQL `pg_dump` / WAL archiving + secret management via environment/vault (never committed).
