# VyaparFlow Phase 12.0: Production Hardening & Release Blocker Closure Report

**Date:** 2026-12-30  
**Version:** `0.1.0` (`billing-desktop`)  
**Stack:** Electron `35.7.5` + React `19` + TypeScript `5.7` + Vite `6` + `sql.js` `1.12`  
**Host OS:** `Microsoft Windows NT 10.0.26300.0` (Windows x64)

---

## 1. Executive Summary & Pilot Recommendation

**Recommendation:** **Ready for Controlled Real-Business Pilot (Internal / Managed Deployment) Only** — **NOT Ready for Public External Distribution**.

- **Why Controlled Pilot is Supported:** Core accounting, perpetual inventory/WAC, GST calculations, backup/recovery atomicity, security isolation (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, path-traversal guard, `0` prod vulnerabilities), and packaged `VyaparFlow.exe` startup/restart persistence are **VERIFIED** with **0** unexplained financial discrepancies.
- **Why Public Distribution is Blocked:**
  1. **Authenticode Code Signing:** **BLOCKED / NOT VERIFIED** (no OV/EV certificate installed; both `VyaparFlow.exe` and `VyaparFlow Setup 0.1.0.exe` report `Status: NotSigned`).
  2. **Clean-Machine NSIS Installer Lifecycle:** **NOT VERIFIED** (no separate clean Windows VM/machine available in this environment).
  3. **Database Encryption at Rest:** **NOT IMPLEMENTED** (`sql.js` WASM lacks SQLCipher; requires Windows BitLocker / EFS + per-user `%APPDATA%` ACLs for pilot machines).

---

## 2. Windows Installer Lifecycle (`NOT VERIFIED` / `BLOCKED`)

- **Built Artifact:** `C:\Projects\billing\release\VyaparFlow Setup 0.1.0.exe` (NSIS x64, `oneClick: false`, `perMachine: false`).
- **Status:** **NOT VERIFIED** for clean-machine fresh install, upgrade over an earlier version, schema migration during upgrade, uninstall, reinstall, and interrupted/permission-denied install.
- **Reason:** No separate clean Windows environment was available; existing user data on the dev host was not modified.

---

## 3. Authenticode Code Signing (`BLOCKED` / `NOT VERIFIED`)

- **Certificate Store Check:** `Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert` and `Cert:\LocalMachine\My -CodeSigningCert` returned **0** certificates.
- **Signature Check (`Get-AuthenticodeSignature`):**
  - `release\win-unpacked\VyaparFlow.exe`: `Status = NotSigned`, `SignerCertificate = null`
  - `release\VyaparFlow Setup 0.1.0.exe`: `Status = NotSigned`, `SignerCertificate = null`
- **Exact Steps Required Before Public Distribution:**
  1. Provision an OV or EV Windows Code Signing certificate (`.pfx` or hardware token / Azure Trusted Signing).
  2. Set `CSC_LINK` and `CSC_KEY_PASSWORD` (or configure `win.certificateSubjectName` + RFC 3161 timestamp server `http://timestamp.digicert.com` in `package.json` `"build.win"`).
  3. Re-run `npm run dist:win` and verify `Get-AuthenticodeSignature` returns `Status: Valid` with publisher identity and timestamp on both `VyaparFlow.exe` and `VyaparFlow Setup 0.1.0.exe`.

---

## 4. Database Encryption at Rest Evaluation (`NOT IMPLEMENTED`)

| Option | Security Properties | `sql.js` Compatibility | Performance Impact | Migration & Key Management | Data-Loss Risk |
|---|---|---|---|---|---|
| **SQLCipher (`better-sqlite3-multiple-ciphers` / `@journeyapps/sqlcipher`)** | AES-256-CBC full-DB encryption at rest | **Incompatible with `sql.js` WASM**; requires native Node addon rebuild for Electron 35 x64 | Low-to-moderate per-page crypto; eliminates full-DB `export()` overhead if incremental | High: requires exporting plain `sql.js` DB into encrypted SQLCipher file + passphrase/DPAPI key store | **High if key lost** (unrecoverable without DPAPI/recovery key) |
| **Windows BitLocker (Full-Volume)** | AES-128/256 full-disk encryption; protects `.sqlite`, `.bak`, `.tmp`, swap | **100% Compatible** (transparent OS layer) | Negligible on modern AES-NI CPUs | Zero app migration; managed via Windows Recovery Key / AD / Intune | Low (OS recovery key escrow) |
| **Windows EFS (Per-User NTFS)** | Per-user certificate encryption of `%APPDATA%` folder | **100% Compatible** | Minimal | Zero app migration; ties decryption to Windows user profile | Moderate if user profile deleted without EFS cert backup |
| **App-Level Field Encryption** | Protects selected columns only; schema/amounts/metadata remain exposed | Compatible | Moderate | High: breaks SQL `LIKE` search, indexes, and reporting queries | Moderate |

**Decision:** No custom cryptography implemented. Pilot deployments must enable **Windows BitLocker** and enforce per-user `%APPDATA%` ACLs.

---

## 5. Backup, Recovery & Security Review (`VERIFIED`)

- **Electron Security (`electron/main.ts`):** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, `setWindowOpenHandler` deny, `will-navigate` origin guard.
- **IPC & Filesystem (`electron/ipc/registerHandlers.ts`, `electron/db/database.ts`):**
  - `sanitizeExportFilename()` strips path traversal (`../../evil\name?.csv` -> `name_.csv`).
  - `DatabaseManager.switchCompany()` rejects `db_file` path traversal (`../evil.sqlite`).
  - `loadDbWithRecovery()` verifies `PRAGMA integrity_check` before promoting `.bak`/`.tmp` and rejects malformed SQLite files.
- **Host `%APPDATA%` ACLs (`icacls "$env:APPDATA"`):** Full Control restricted to `NT AUTHORITY\SYSTEM`, `BUILTIN\Administrators`, and `RICKY\Administrator` (no `Users`/`Everyone` write access).
- **Application Logs:** Zero `console.log`/`console.warn`/`console.error` calls in `electron/` (no PII/GSTIN/financial leakage to stdout/stderr).
- **Dependency Audit (`npm audit --omit=dev --json`):** `0` vulnerabilities across `38` production dependencies.

---

## 6. Independent Financial Verification (`VERIFIED`)

Independent calculation on the Phase 11 synthetic scenario (`Kaveri Traders Pvt Ltd`, `verify_fin_p12.cjs`) matched VyaparFlow's Trial Balance, Balance Sheet, P&L, and Inventory Valuation with **0** discrepancies:

| Metric | Independent Expected (₹) | VyaparFlow Actual (₹) | Difference (₹) |
|---|---:|---:|---:|
| Accounts Receivable (`1100`) | 8,030.00 | 8,030.00 | 0.00 |
| Accounts Payable (`2100`) | 25,668.00 | 25,668.00 | 0.00 |
| Inventory Asset (`1200`) / `I1` (`24` @ `₹1,000`) | 24,000.00 | 24,000.00 | 0.00 |
| Cost of Goods Sold (`5100`) | 4,000.00 | 4,000.00 | 0.00 |
| Input GST Credit (`1300`) | 3,268.00 | 3,268.00 | 0.00 |
| Output GST Payable (`2300`) | 1,530.00 | 1,530.00 | 0.00 |
| RCM GST Payable (`2320`) | 0.00 | 0.00 | 0.00 |
| Cash in Hand (`1010`) | 2,000.00 | 2,000.00 | 0.00 |
| Bank Account (`HDFC Current A/c`) | 5,900.00 | 5,900.00 | 0.00 |
| Customer Advances (`2210`) | 1,000.00 | 1,000.00 | 0.00 |
| AR / AP Control Unexplained Diff | 0.00 | 0.00 | 0.00 |
| Balance Sheet Balanced | `true` | `true` | — |

---

## 7. Packaged UI UAT & Final Regression (`VERIFIED`)

- **Packaged UI UAT (`release/win-unpacked/VyaparFlow.exe`):** Executed `uat_p109.cjs` in isolated `--user-data-dir`, verifying Parties, Purchase/Sale, Partial Payment, Customer Advance & Allocation, Sales Return, Payment Reversal, Stock Transfer, Trial Balance, Balance Sheet, P&L, GST Report, and restart persistence (`hasEditedCust: true`, `txnTotal: 2`).
- **Regression Suite:** `npm run typecheck` (`0`), `npm test` (**62/62 passed**), `npm run build` (`0`), `npm audit --omit=dev --json` (`0` vulnerabilities).
