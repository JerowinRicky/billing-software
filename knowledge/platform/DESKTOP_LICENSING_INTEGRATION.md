# Desktop Licensing Integration Contract (VyaparFlow Electron <-> Platform)

**Platform API Base:** `/api/v1`  
**Target Desktop App:** `C:\Projects\billing\` (Electron 35 + SQLite)

## 1. Device Registration & Activation Flow
1. On first launch, Electron main process generates and persists a local `installationId` (UUIDv4) and `devicePublicId` (non-hardware-only random identifier) in Electron `safeStorage` / app config.
2. After user sign-in (`POST /api/v1/auth/login`) and organization selection (`GET /api/v1/organizations`):
   - Call `POST /api/v1/organizations/:orgId/devices` with `{ installationId, devicePublicId, deviceName, osPlatform, osVersion, appVersion }` -> receives `{ id: deviceId, activationStatus }`.
   - Call `POST /api/v1/organizations/:orgId/devices/:deviceId/activate` -> receives `{ licenseToken, kid, entitlements, expiresAt, offlineGraceUntil }`.

## 2. Token Storage & Electron Main Process Responsibilities
- **Only the Electron main process** may store `licenseToken`, `lastValidatedUtcSeconds`, and public keys (using Electron `safeStorage.encryptString` + local file, never `localStorage` in renderer).
- Renderer receives only read-only entitlement flags (`features`, `limits`, `status`, `offlineGraceUntil`) via IPC.
- Public verification keys are bundled in the app and refreshed from `GET /api/v1/licenses/public-keys` when online.

## 3. Online Validation, Refresh & Offline Algorithm
- **Online startup / periodic check:**
  `POST /api/v1/licenses/validate` with `{ organizationId, deviceId, token, appVersion, clientClockUtc }`.
  Or `POST /api/v1/licenses/refresh` with `{ token, appVersion, clientClockUtc }`.
- **Offline startup algorithm:**
  1. Verify `v1.<hdr>.<pay>.<sig>` Ed25519 signature against `publicKeys[header.kid]`.
  2. Check `payload.iss`, `payload.aud === 'vyaparflow-desktop'`, `payload.orgId`, and `payload.deviceId`.
  3. Check `nowSec >= lastValidatedUtcSeconds - 300` (anti-rollback). Update `lastValidatedUtcSeconds = max(lastValidatedUtcSeconds, nowSec)` on success.
  4. Check `payload.status === 'active' || payload.status === 'trialing'`.
  5. Permit if `nowSec <= payload.exp` (`online_fresh`) or `nowSec <= payload.offlineGraceUntil` (`offline_grace`).

## 4. Error Codes
- `401 Unauthorized`: Invalid/expired JWT, invalid/revoked license token (`revoked`), or malformed signature.
- `403 Forbidden`: Device limit reached, missing `organization:billing:manage`, suspended/expired/cancelled subscription, or cross-org access.
- `404 Not Found`: Device not found in organization.
- `429 Too Many Requests`: Rate limit exceeded.

## 5. Accounting Data Preservation
- If subscription expires, is suspended, or offline grace expires: **NEVER delete or modify local company SQLite databases** in `C:\Projects\billing\`. Lock new invoice/voucher creation and keep read-only viewing, reports, and backup/export accessible.
