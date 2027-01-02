# VyaparFlow Security Audit (Phase 10.4)

**Date:** 2026-12-30  
**Target:** Electron 35.7.5 + React 19 + TypeScript 5.7 + Vite 6 + sql.js 1.12

## 1. Electron `BrowserWindow` & Process Boundary
- `contextIsolation`: `true` (Verified in `electron/main.ts`)
- `nodeIntegration`: `false` (Verified in `electron/main.ts`)
- `sandbox`: Was omitted (default `false` unless explicitly enabled or app-wide). **Finding (High):** Explicitly set `sandbox: true` and `webSecurity: true`.
- Navigation & Popup Guards: `setWindowOpenHandler` and `will-navigate` were not configured. **Finding (High):** Arbitrary navigation or `window.open()` could load external origins if triggered via content/DOM.

## 2. Preload & IPC Surface
- `electron/preload.ts` uses `contextBridge.exposeInMainWorld('billingApi', ...)` with explicit channel wrappers mapped to `IPC_CHANNELS` — no raw `ipcRenderer` or Node globals exposed to renderer.
- `electron/ipc/registerHandlers.ts`:
  - Uses `sanitizeExportFilename()` (`path.basename` + regex whitelist `[^a-zA-Z0-9._-]`) before `dialog.showSaveDialog` for PDF/CSV exports (`PRINT_EXPORT_PDF`, `EXPORT_CSV`).
  - No `shell.openExternal`, `child_process.exec`, or `spawn` calls exist in main/IPC handlers.

## 3. SQLite & File System Security
- All DAL queries use parameterized SQL (`?` bindings) in `sqlHelpers.ts` (`queryAll`, `queryOne`, `db.run(..., params)`). Schema DDL helpers (`ensureColumn`) are internal-only and not exposed to IPC.
- **Finding (Medium):** Local company SQLite files (`company_*.sqlite`, `.bak`, `.pre_v3.bak`) are stored unencrypted in `app.getPath('userData')`. Access control relies on OS user-profile permissions; do **not** claim at-rest encryption or tamper-proof storage.

## 4. Dependency Vulnerability Scan (`npm audit --omit=dev --json`)
- **Result:** `0` critical, `0` high, `0` moderate, `0` low vulnerabilities across `38` production dependencies (`220` total packages).

## 5. Secrets & Credentials
- No hardcoded API keys, GSTN credentials, or tokens found in `electron/` or `src/`.

## 6. Phase 10.9 & Phase 12.0 Verification (`2026-12-30`)
- Verified `sanitizeExportFilename()` (`../../evil\name?.csv` -> `name_.csv`), corrupted SQLite rejection in `loadDbWithRecovery()`, and `db_file` path-traversal rejection (`../evil.sqlite`) in `tests/phase10_9_release_readiness.test.cjs`.
- Verified `0` `console.log`/`warn`/`error` calls in `electron/` (no PII/financial log leakage) and `%APPDATA%` ACLs (`SYSTEM`, `Administrators`, `Administrator` Full Control only).
- Verified `Get-AuthenticodeSignature`: `VyaparFlow.exe` and `VyaparFlow Setup 0.1.0.exe` are `NotSigned` (`0` code-signing certs in Windows stores).
- Verified `npm audit --omit=dev --json` continues to report `0` vulnerabilities across `38` production dependencies.
