# Phase 14.1: Clean-Machine Windows Deployment Checklist

**Target Installer:** `release/VyaparFlow Setup 0.1.0.exe` (`105,653,279` bytes, unsigned NSIS x64)  
**Target Executable:** `release/win-unpacked/VyaparFlow.exe` (`201,233,408` bytes)  
**Overall Status:** `NOT VERIFIED` (No separate clean Windows 10/11 PC/VM available in this session)

| # | Step | Exact Manual Procedure | Expected Result | Status |
|---|---|---|---|---|
| 1 | Fresh Installation | Run `VyaparFlow Setup 0.1.0.exe` on a clean Windows 10/11 PC (confirm SmartScreen prompt since unsigned). | Installs cleanly to user-selected directory & creates desktop shortcut. | `NOT VERIFIED` |
| 2 | First-Time Launch & Company Creation | Launch VyaparFlow without debug flags; create pilot company via `CompanyModal`. | `registry.sqlite` and `companies/company_*.sqlite` created under `%APPDATA%\billing-desktop`. | `NOT VERIFIED` (clean VM) / `VERIFIED` (dev host isolated `--user-data-dir`) |
| 3 | Data Directory Permissions | Run `icacls "%APPDATA%\billing-desktop"`. | Only current Windows user, `SYSTEM`, and `Administrators` have write access. | `NOT VERIFIED` (pilot PC) |
| 4 | Restart Persistence | Close VyaparFlow, relaunch, and verify company, parties, and transactions remain. | Data persists cleanly across restart. | `NOT VERIFIED` (clean VM) / `VERIFIED` (dev host) |
| 5 | Initial Backup & Integrity | Open **Utilities -> Create Backup**, save `.sqlite`, then inspect via **Restore Backup**. | Backup file created; `PRAGMA integrity_check` & `foreign_key_check` pass. | `NOT VERIFIED` (pilot PC OS dialog) / `VERIFIED` (`phase13_backup_restore_ui.test.cjs`) |
| 6 | Isolated Restore Test | Create a throwaway test company and restore the backup into it (explicit mismatch confirm). | Restored data matches; pre-restore `*.pre_restore_*.bak` created; original company untouched. | `NOT VERIFIED` (pilot PC) / `VERIFIED` (automated) |
| 7 | Upgrade Installation | Install a newer version over existing `0.1.0` installation. | Existing `%APPDATA%\billing-desktop` DBs preserved and schema migrated cleanly. | `NOT VERIFIED` |
| 8 | Uninstall & Reinstall | Uninstall via Windows Apps & Features, inspect `%APPDATA%\billing-desktop`, then reinstall. | `deleteAppDataOnUninstall` is not enabled (`false` default); company DBs retained on uninstall and readable after reinstall. | `NOT VERIFIED` |
| 9 | Interrupted Shutdown / Install Recovery | Force-close during idle/write or cancel mid-install; relaunch and verify recovery. | `loadDbWithRecovery()` rejects truncated `.tmp` and recovers valid `.bak` if primary is damaged. | `NOT VERIFIED` (clean VM) / `VERIFIED` (`phase5a`, `phase10_backup_and_perf`) |
