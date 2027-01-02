# Phase 15.1: Import System Security & Financial Integrity Hardening Report

**Date:** 2026-12-30  
**Version:** `0.1.0` (`billing-desktop`)

---

## 1. Production Dependency Vulnerability Resolution (`VERIFIED`)
- **Investigated:** `exceljs@4.4.0` pulled `unzipper@0.10.14` (`GHSA-2756-j7rr-9464`, high) and `uuid@8.3.2` (`GHSA-w5hq-g745-h8pq`, moderate).
- **Resolution:** Uninstalled `exceljs` (`npm uninstall exceljs`, removing 137 packages) and replaced it with a zero-dependency, hardened native `node:zlib` `.xlsx` parser in [importParser.ts](file:///C:/Projects/billing/electron/db/importParser.ts).
- **Verification (`npm audit --omit=dev --json`):** **`0` vulnerabilities** across `38` production dependencies (`0` critical, `0` high, `0` moderate, `0` low).

---

## 2. Malicious Spreadsheet Protections ([importParser.ts](file:///C:/Projects/billing/electron/db/importParser.ts))
- `MAX_FILE_BYTES`: `25 MB`
- `MAX_UNCOMPRESSED_ENTRY_BYTES`: `20 MB` (enforced via `zlib.inflateRawSync({ maxOutputLength })`)
- `MAX_TOTAL_UNCOMPRESSED_BYTES`: `50 MB` across all extracted entries
- `MAX_ZIP_ENTRIES`: `250`, `MAX_COMPRESSION_RATIO`: `100:1` (ZIP bomb guard)
- `MAX_WORKSHEETS`: `50`, `MAX_ROWS`: `50,000`, `MAX_COLS`: `200`, `MAX_CELL_CHARS`: `32,767`
- **Active Content & Path Guards:** Rejects `<!DOCTYPE` / `<!ENTITY` (XXE), `xl/vbaProject.bin` (macros), `xl/externalLinks/`, external workbook/URL formulas (`[...]`, `http://`, `file://`), and ZIP entry path traversal (`..` / leading `/`). Never executes macros or formulas.

---

## 3. Transaction, Duplicate & UI Hardening
- **Atomic Batch & Rollback:** `DatabaseManager.runAtomicBatch()` wraps `ImportDal.executeImport()` in `runInTransaction()` (`SAVEPOINT` nested transactions in [sqlHelpers.ts](file:///C:/Projects/billing/electron/db/sqlHelpers.ts)) and persists **once** via `atomicSaveDb()`. On disk-write failure, `persistActiveCompany()` rolls back `activeCompanyDb` from disk.
- **Ambiguous Duplicate Guard ([importDal.ts](file:///C:/Projects/billing/electron/db/importDal.ts)):** Rejects rows matching multiple existing records by name/GSTIN or name/SKU instead of auto-merging.
- **UI Hardening ([ImportWizardModal.tsx](file:///C:/Projects/billing/src/features/utilities/ImportWizardModal.tsx)):** Enforces required column mappings before validation, disables confirm when `busy` or `invalidRows > 0`, and displays `Importing...` progress.

---

## 4. Verification Summary
- `npm run typecheck`: **Passed** (`0` errors)
- `npm test`: **64/64 passed** (`0` failed, `0` skipped)
- `npm run build` & `npx electron-builder --win --x64`: **Passed**
- `npm audit --omit=dev --json`: **`0` vulnerabilities**
- **Packaged UI UAT (`VyaparFlow.exe`):** Verified Import Wizard, party import, restart persistence, and backup/restore in an isolated `--user-data-dir`. (Native OS `showOpenDialog` click remains manual.)
