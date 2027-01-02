# VyaparFlow Platform — Electron Desktop Integration Design

## 1. Strict Decoupling Rules
- VyaparFlow Desktop (`C:\Projects\billing\`) **never** connects to PostgreSQL.
- `vyaparflow-platform` **never** reads or accesses local company `.sqlite` files.
- Licensing state lives in Electron `main` process (`userData/license.json`, encrypted/signed via OS `safeStorage` where available) and is exposed to the renderer **only** as read-only entitlement status via `contextBridge` (`billingApi.getLicenseStatus()`).
- Private signing keys and payment gateway secrets are never shipped in the Electron binary.

## 2. Expiry, Offline Grace & Data Ownership Policy
- **Local Data Sovereignty:** Subscription expiry or cancellation **never** deletes, encrypts, or blocks access to local company SQLite databases.
- **Always-Available Operations:** `Utilities -> Create Backup`, `Restore Backup`, `Export CSV`, `Export PDF`, and read-only access to Reports/Ledgers/Invoices remain **always available** even if a subscription is expired.
- **Grace Policy:** Online check every 24h when internet is present; offline operation allowed up to `offlineGraceUntil` (with monotonic clock-tamper detection).
