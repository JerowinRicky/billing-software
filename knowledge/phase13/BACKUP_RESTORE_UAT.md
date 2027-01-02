# Phase 13.0: Backup & Restore UAT Evidence

**Date:** 2026-12-30  
**Implementation:**
- Backend: `DatabaseManager.exportBackupToFile()`, `inspectBackupFile()`, `restoreBackupFromFile()` ([database.ts](file:///C:/Projects/billing/electron/db/database.ts))
- IPC: `BACKUP_EXPORT`, `BACKUP_PICK_AND_INSPECT`, `BACKUP_RESTORE` ([registerHandlers.ts](file:///C:/Projects/billing/electron/ipc/registerHandlers.ts))
- UI: **Backup & Restore Database** card & **Confirm Database Restore** modal ([UtilitiesView.tsx](file:///C:/Projects/billing/src/features/utilities/UtilitiesView.tsx))

## Automated & Safeguard Verification (`tests/phase13_backup_restore_ui.test.cjs` — `VERIFIED`)
1. **Backup Creation & Post-Write Integrity:** Exported active company DB via `atomicSaveDb()`, verified `verifySqliteIntegrity()` on the written file, confirmed company name and byte size returned.
2. **Corrupted & Empty Backup Rejection:** Verified `inspectBackupFile()` rejects non-SQLite bytes and 0-byte files before touching the active DB.
3. **Cross-Company Guard:** Verified `inspectBackupFile()` flags `matchesActiveCompany: false` when restoring Company 1's backup into Company 2, and `restoreBackupFromFile()` throws `Company mismatch` unless `allowDifferentCompany: true` is explicitly confirmed.
4. **Automatic Pre-Restore Safety Backup:** Verified `restoreBackupFromFile()` writes `*.pre_restore_<timestamp>.bak` before replacing the active DB, preserving Company 1 untouched.
5. **Packaged UI Verification:** Verified `UtilitiesView` renders `Create Backup` and `Restore Backup` controls in packaged `VyaparFlow.exe` (`PARTIALLY VERIFIED` for native OS `showSaveDialog`/`showOpenDialog` file-picker click, which requires manual desktop interaction).
