# Electron Security Review — Phase 16.5.6

- **Process Isolation:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- **No Private Keys on Desktop:** Only Ed25519 public verification keys are stored/fetched on desktop.
- **No Raw Tokens in Renderer:** `window.billingApi` exposes only `getLicenseStatus`, `activateLicense`, `refreshLicense`, and `deactivateLicense`, returning sanitized `DesktopLicenseStatus` (no `licenseToken`, `accessToken`, or credentials).
- **No Direct PostgreSQL Access:** Electron communicates strictly over HTTP(S) REST APIs to `vyaparflow-platform`.
- **Accounting Data Safety:** Local SQLite company databases are never deleted or modified when a license expires, is suspended, or is deactivated; only new paid write operations are gated while viewing, reporting, backup/restore, and export remain accessible.
- **Known Limitations:** A user with administrative control over the local OS clock and application files can tamper with local state; offline revocation takes effect on the next online validation.
