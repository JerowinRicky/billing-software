# Phase 14.1: Initial Backup & Restore Validation Record

**Purpose:** Must be completed on the pilot company database **before** entering real business transactions.

## A. Automated Safeguard Verification (Completed on Dev Host — `VERIFIED`)
Executed in [phase13_backup_restore_ui.test.cjs](file:///C:/Projects/billing/tests/phase13_backup_restore_ui.test.cjs) (`npm test` `63/63` passed):
1. Created Company 1 with parties, items, opening stock, and `BAK-INV-1`.
2. Exported backup via `exportBackupToFile()` and verified post-write `PRAGMA integrity_check`.
3. Verified `inspectBackupFile()` rejects corrupted and 0-byte files.
4. Switched to Company 2; verified `matchesActiveCompany: false` and `restoreBackupFromFile()` blocks silent cross-company overwrite (`Company mismatch`).
5. Verified explicit cross-company restore creates `*.pre_restore_<timestamp>.bak` safety backup, restores `BAK-INV-1`, and leaves Company 1 untouched.

## B. Pilot PC Manual Execution (Before Live Data Entry — `NOT VERIFIED`)
| Step | Action | Expected Result | Status |
|---|---|---|---|
| 1 | Create pilot company on Pilot PC | Active DB initialized | `PENDING` |
| 2 | Click **Utilities -> Create Backup** | `.sqlite` backup saved & integrity banner shown | `PENDING` |
| 3 | Switch to isolated `Pilot Restore Test Co`, click **Restore Backup** | Mismatch warning shown; safety `.bak` created; data restored | `PENDING` |
| 4 | Run **Reports -> Integrity & Audit** & **Trial Balance** | All checks pass; TB balanced; original pilot company untouched | `PENDING` |
