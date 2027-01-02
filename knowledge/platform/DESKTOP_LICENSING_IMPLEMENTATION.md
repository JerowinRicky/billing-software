# Desktop Licensing Implementation — VyaparFlow Electron

**Project:** `C:\Projects\billing\`  
**Platform Backend:** `C:\Projects\vyaparflow-platform\`

## Implemented Main-Process Modules
- `electron/licensing/deviceIdentity.ts`: Generates and persists `installationId` (UUIDv4) and `devicePublicId` in `app.getPath('userData')/device-identity.json`. Reused across restarts, updates, and company switches.
- `electron/licensing/tokenStore.ts`: Persists licensing state (`licenseToken`, `accessToken`, `lastValidatedUtcSeconds`, `publicKeys`) in `license-store.json` encrypted via Electron `safeStorage` when available.
- `electron/licensing/tokenVerifier.ts`: Local Ed25519 signature verification (`v1.*`), issuer/audience/device/organization checks, key rotation (`kid`), paid (7-day) and trial (2-day) offline grace evaluation, and persisted clock-rollback detection (`300s` tolerance).
- `electron/licensing/platformClient.ts`: Main-process-only HTTP client with HTTPS enforcement in production, 5-second timeouts, transient retry on `5xx`/network errors, and zero token/password logging.
- `electron/licensing/licensingManager.ts`: Startup orchestration, online validation/refresh, activation/deactivation, and `assertWriteAllowed()` gating on `TXN_CREATE` when expired/suspended/revoked.
- `src/features/settings/LicensePanel.tsx` & `src/App.tsx`: Settings card and non-intrusive warning banner.
