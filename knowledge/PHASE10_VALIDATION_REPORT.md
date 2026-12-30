# Phase 10: VyaparFlow Real-World Application Validation Report

**Date:** 2026-12-30  
**Stack:** Electron 35.7.5 + React 19 + TypeScript 5.7 + Vite 6 + sql.js 1.12

---

## 1. UI Workflows Tested & Results (Phase 10.1)

| Workflow | Verification Level | Result | Notes |
| :--- | :--- | :--- | :--- |
| Company creation, switching, FY & period locks | Automated Test Verified | Pass | `phase5a`, `phase7_4`, `phase7_5`, `phase10_backup_and_perf` |
| Party creation/edit, GSTIN, opening balances | Automated Test Verified | Pass | `phase6_1`, `phase9`, `phase9_1` |
| Item creation/edit, HSN/SAC, opening stock & date | Automated Test Verified / Static UI | Pass | `phase6_2`, `phase9_1`, `ItemsView.tsx` |
| Sales (Cash, UPI, Bank, Credit), Discounts, GST | Automated Test Verified | Pass | `phase5c`, `phase6_6`, `phase8_3_1`, `phase9` |
| Purchases, Returns, Credit/Debit Notes, RCM | Automated Test Verified | Pass | `phase8_3_2`–`phase8_3_2_3`, `phase9_3` |
| Partial payments, advances, cheques, transfers | Automated Test Verified | Pass | `phase6_3`, `phase6_4`, `phase6_8` |
| Warehouses, PO/SO/DC conversion, Batch/FEFO | Automated Test Verified | Pass | `phase8_0`–`phase8_2_2` |
| Reports, GSTR-1, GSTR-3B, GSTR-2B reconciliation | Automated Test Verified | Pass | `phase7_1`–`phase7_3`, `phase8_3_3`–`phase8_3_4_3` |
| Electron Renderer Startup & Shell DOM | Live CDP Observed (Non-Interactive) | Pass | `641` DOM nodes, `0` console errors |
| Full Interactive Electron GUI Click-Through | **Not Verified** | — | Playwright Windows Electron IPC evaluate limitation (`Promise garbage collected`); manual UAT required |

## 2. Invoice & Document Rendering Validation (Phase 10.2)
- **Automated Test Verified (`phase6_5.test.cjs`):** Intra-state CGST/SGST vs. inter-state IGST rendering, Indian amount-in-words, UPI QR payload generation, historical invoice stability after master edits, partial/paid/unpaid/return states, and `58mm` / `80mm` / `A4` print CSS rules.
- **Not Verified (Manual Print/PDF):** Physical thermal printer output (`58mm`/`80mm`) and multi-page A4 PDF visual inspection via `dialog.showSaveDialog` require manual desktop QA.

## 3. Backup & Recovery Results (Phase 10.3 — `Automated Test Verified`)
- Verified in `tests/phase10_backup_and_perf.test.cjs`:
  - Isolated company backup via `atomicSaveDb()` (`writeSync` + `fsyncSync` + `.bak` + `renameSync`).
  - Integrity verification (`verifySqliteIntegrity()`) and isolated restore into a second company across restart.
  - Verified restored parties, items, stock quantities, transactions, and balanced Trial Balance.
  - Verified corrupted `.sqlite` and truncated `.tmp` files are rejected by `loadDbWithRecovery()`, leaving the original company database untouched and intact.

## 4. Security Audit & Fixes (Phase 10.4 — `Static/Code Verified` & `Automated Test Verified`)
- See [security-audit.md](file:///C:/Projects/billing/knowledge/security/security-audit.md) and [security-remediation.md](file:///C:/Projects/billing/knowledge/security/security-remediation.md).
- **Fixes Applied in [electron/main.ts](file:///C:/Projects/billing/electron/main.ts):**
  - Enabled `sandbox: true` and `webSecurity: true` alongside `contextIsolation: true` and `nodeIntegration: false`.
  - Added `setWindowOpenHandler(() => ({ action: 'deny' }))` and `will-navigate` origin guard.
- **Dependency Scan (`npm audit --omit=dev --json`):** `0` vulnerabilities across 38 production dependencies.

## 5. Performance Measurements (Phase 10.5 — Historical Pre-Pagination Baseline, `Automated Test Verified`)
Measured in `tests/phase10_backup_and_perf.test.cjs` on **10,000 masters (5,000 parties + 5,000 items), 50,000 transactions, 100,000 transaction lines, 100,000 stock movements** across `2025-26` and `2026-27` (~40 MB DB; note that `atomicSaveDb()` timings depend on DB size and Windows NTFS `fsyncSync` flush latency):
- **Optimization Applied ([schema.ts](file:///C:/Projects/billing/electron/db/schema.ts)):** Added `idx_txn_date`, `idx_txn_items_txn`, and `idx_ledger_txn` indexes (resolved a >70s `gst_prepare` table-scan bottleneck down to `6.90s`).
- **Measured Timings (Historical Phase 10.5 Run):**
  - Startup (`DatabaseManager.create`): `3497.22 ms` (cold open)
  - Company Switch (2 switches): `8492.10 ms` (`2917.62 ms` + `5574.48 ms`)
  - Dashboard Summary: `138.33 ms` | Dashboard Analytics: `296.60 ms`
  - Search Parties (5k): `198.85 ms` | Search Items (5k): `240.35 ms`
  - List Transactions (unpaginated 50k rows, pre-10.7): `4398.22 ms` (and `7743.56 ms` in unindexed/unwarmed profiler)
  - Stock Summary (5k items / 100k movements): `54.55 ms`
  - Trial Balance: `1.27 ms` | Profit & Loss: `0.44 ms` | Balance Sheet: `0.66 ms`
  - GST Prepare Returns (2,500 monthly txns): `6901.67 ms` (pre-10.7 save overhead; `2443.99 ms` in Phase 10.7 profiler)
  - Create Invoice (incl. full ~40 MB WASM DB persist): `6361.52 ms` (see Phase 10.7 / 10.8 below for post-optimization breakdown)
  - Atomic Backup (`atomicSaveDb` on ~40 MB DB): `8948.17 ms`

## 6. Windows Release Readiness (Phase 10.6)
- **Verified:** Production build (`npm run build` -> `dist/` + `dist-electron/`), clean user-data directory initialization (`registry.sqlite` + `companies/company_default.sqlite`), and version display (`app.getVersion()`).
- **Release Blockers (`Not Verified`):**
  1. `electron-builder` / NSIS or MSIX Windows installer packaging is not configured in `package.json`.
  2. Authenticode code-signing certificate is not configured (unsigned binaries trigger Windows SmartScreen warnings).
  3. Upgrade-installer & uninstaller flows on a clean Windows machine are not yet tested.

## 7. Known Limitations
- Local SQLite databases (`.sqlite`, `.bak`) are unencrypted at rest (rely on Windows OS user-profile permissions).
- `listTransactions()` fetches all rows without SQL pagination (`4.4s` at 50k transactions); UI pagination/virtualization or SQL `LIMIT/OFFSET` is recommended for >25k transactions.
- Live GSTN portal APIs (GSTR-1/3B filing, GSTR-2B download, live IMS, ECRRS) are not integrated.


---

## Phase 10.7: Release Blocker Closure Updates (`2026-12-30`)

### A. Before-and-After Performance Measurements (50k Txns / 100k Lines / 100k Stock Movements)
- **Transaction Listing:**
  - Before (`listTransactions()` fetching all 50,000 rows): `7,743.56 ms` (and `6,979.66 ms` in profiler).
  - After (`listTransactions(undefined, { limit: 50, offset: 0 })` using `idx_txn_date`): **`1.25 ms`** (`EXPLAIN QUERY PLAN`: `SCAN t USING INDEX idx_txn_date`, `SEARCH p USING INTEGER PRIMARY KEY`). **Target `< 1,000 ms`: Met.**
- **Invoice Creation (`createTransaction`):**
  - Before: `12,434.88 ms` -> After (`profile-p107.cjs`): **`1,757.48 ms`** (`31.27 ms` SQL/accounting/COGS + `1,726.21 ms` `atomicSaveDb()` full WASM `export()` + `fsyncSync()`). **Target `< 2,000 ms`: Met.**
- **GST Return Preparation (`prepareReturns` for 2,500 monthly txns):**
  - Initial (no indexes): `> 70,000 ms` (timed out) -> After indexes (`idx_txn_date`, `idx_txn_items_txn`, `idx_ledger_txn`): **`2,443.99 ms`** (`~718 ms` SQL/GST calculation + `~1,726 ms` `atomicSaveDb()`). **Measured limitation:** Full WASM `export()` + `fsyncSync()` adds ~1.73s per persisted save on a ~40 MB database.

### B. Interactive Electron & Print UAT (`Interactive GUI Verified`)
- Executed via Node 22 CDP WebSocket (`uat-cdp-p107.cjs`) against the built Electron 35.7.5 app with isolated `--user-data-dir`:
  - **Parties:** Created `UAT Customer Alpha` via Add Party modal (`partyRes: true`).
  - **Items:** Verified `Opening Stock Date` field on Stock tab and created `UAT Widget` (`hasOpeningDate: true`, `saved: true`).
  - **Print & PDF Preview:** Opened `Print / PDF` modal on `INV-0001` (`printRes: true`) and captured screenshots for **A4** (`uat-invoice-a4.png`), **80mm Thermal** (`uat-invoice-80mm.png`), and **58mm Thermal** (`uat-invoice-58mm.png`). Fixed `(null%)` tax-rate display in `InvoicePrintModal.tsx`.
  - **Reports & Restart Persistence:** Navigated to Reports (`reportRes: true`), restarted Electron on a fresh port (`9228`), and verified `partyPersisted: true`, `itemPersisted: true`, `txnPersisted: true`.
- **Not Verified:** Physical thermal printer hardware output, native OS `showSaveDialog` PDF save click, and manual multi-page invoice scroll inspection.

### C. Security Closure & Encryption Decision
- Added `db_file` path-traversal guard (`path.basename(row.db_file) !== row.db_file || row.db_file.includes('..')`) in `electron/db/database.ts`.
- **Encryption-at-Rest Decision:** Deferred (`sql.js` WASM does not bundle SQLCipher; custom cryptography rejected). Local `.sqlite` and `.bak` files remain unencrypted at rest; production deployments should enforce Windows BitLocker / EFS and per-user OS ACLs (`%APPDATA%`).

### D. Windows Installer (`electron-builder` 26.18.0)
- Configured `"build"` and `"dist:win"` in `package.json` and built:
  - Installer: `release/VyaparFlow Setup 0.1.0.exe` (`105,650,156` bytes, unsigned NSIS x64).
  - Unpacked app: `release/win-unpacked/VyaparFlow.exe`.
- **Remaining Release Blockers (`Not Verified`):**
  1. **Authenticode Code Signing:** Unsigned (`no code signing certificate configured, signing is skipped`); requires an EV/OV Authenticode certificate for public Windows distribution without SmartScreen warnings.
  2. **Clean-Machine Installer / Upgrade / Uninstall QA:** NSIS install, upgrade from an earlier version, and uninstall flows on a separate clean Windows machine are **Not Verified**.
