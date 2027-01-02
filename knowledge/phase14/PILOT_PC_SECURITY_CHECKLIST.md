# Phase 14.1: Pilot PC Security Readiness Checklist

**Status:** `PENDING` (To be executed on the physical pilot Windows 10/11 PC before onboarding)  
**Important Limitation:** SQLite database encryption at rest is **NOT IMPLEMENTED** (`sql.js` WASM lacks SQLCipher). Local `.sqlite` and `.bak` files are unencrypted on disk; OS-level **BitLocker** and Windows user ACLs are mandatory compensating controls.

| # | Security Control | Verification Command / Check | Status |
|---|---|---|---|
| 1 | **Windows BitLocker Enabled** | Run `manage-bde -status C:` -> `Protection Status: Protection On` | `PENDING` |
| 2 | **BitLocker Recovery Key Escrowed** | Store recovery key in owner's password manager / offline print / AD | `PENDING` |
| 3 | **Standard Windows User Account** | Daily operator uses a non-Administrator Windows account | `PENDING` |
| 4 | **Restricted AppData ACLs** | Run `icacls "%APPDATA%\billing-desktop"` -> no `Users`/`Everyone` write access | `PENDING` |
| 5 | **Windows Defender & Firewall Active** | Confirm Microsoft Defender Antivirus & Firewall `ON` in Windows Security | `PENDING` |
| 6 | **Windows Updates Enabled** | Confirm automatic security updates active | `PENDING` |
| 7 | **Screen Lock & Physical Access** | Auto-lock timeout <= 5 minutes; password/PIN required on wake | `PENDING` |
| 8 | **Secure Backup Storage** | Store secondary daily backups on an encrypted USB drive or protected folder | `PENDING` |
| 9 | **No DBs/Backups in Git** | Pilot PC does not sync `%APPDATA%` or backups to any Git repo | `PENDING` |
| 10 | **No Debug Ports / Sensitive Logs** | Launch normal shortcut (never `--remote-debugging-port`); `electron/` has `0` `console.*` calls (`VERIFIED` in code) | `VERIFIED` (Code) / `PENDING` (Pilot PC) |
