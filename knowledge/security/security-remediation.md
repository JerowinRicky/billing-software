# VyaparFlow Security Remediation (Phase 10.4)

**Date:** 2026-12-30

## Remediations Applied

| Severity | Finding | Remediation | Status |
| :--- | :--- | :--- | :--- |
| **High** | `BrowserWindow` lacked explicit `sandbox: true` and `webSecurity: true` | Added `sandbox: true` and `webSecurity: true` in `electron/main.ts` | **Fixed & Verified (`npm run build`)** |
| **High** | Missing `setWindowOpenHandler` and `will-navigate` guards | Added `setWindowOpenHandler(() => ({ action: 'deny' }))` and `will-navigate` origin guard in `electron/main.ts` | **Fixed & Verified (`npm run build`)** |
| **Medium** | Local `.sqlite` and `.bak` files are unencrypted on disk | Documented OS-profile boundary; SQLite encryption (SQLCipher) deferred to future release if required | **Documented (Open)** |
| **Low** | `VITE_DEV_SERVER_URL` allowed in dev mode | Restricted to explicit env var in `will-navigate` guard; production builds load local `dist/index.html` only | **Mitigated** |


## Phase 10.7 Security Closure & Encryption Decision
- **Database Path Traversal Guard (`electron/db/database.ts`):** Added `path.basename(row.db_file) !== row.db_file || row.db_file.includes('..')` validation before opening any company database file.
- **Encryption-at-Rest Decision:** `sql.js` (WASM SQLite) does not include SQLCipher. Custom cryptography was explicitly rejected. Local `.sqlite` and `.bak` files remain unencrypted at rest; deployment safeguards require Windows BitLocker / EFS and per-user Windows OS profile ACLs (`%APPDATA%`).

## Phase 10.9 & Phase 12.0 Verification (`2026-12-30`)
- Automated regression tests in `tests/phase10_9_release_readiness.test.cjs` verified `sanitizeExportFilename()`, `loadDbWithRecovery()` corrupted-file rejection, and `DatabaseManager.switchCompany()` path-traversal rejection (`../evil.sqlite`). `npm audit --omit=dev --json` reported `0` vulnerabilities.
- Phase 12.0 evaluated SQLCipher vs Windows BitLocker/EFS vs app-level field encryption (`PHASE_12_PRODUCTION_HARDENING_REPORT.md`): BitLocker + per-user `%APPDATA%` ACLs required for controlled pilot; SQLCipher migration deferred as a future native-addon architecture change.
