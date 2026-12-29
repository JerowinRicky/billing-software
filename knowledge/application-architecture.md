# Application Architecture — VyaparApp (Reference)

> **Evidence Basis:** Live CDP (`Electron/42.8.1`, `Chrome/148.0.7778.280`, `V8 14.8.178.38`) + `app.asar` static bundle/package inventory.

## 1. Process Model (Electron)
- **Main Process & Workers:** Manages multi-window HTML entry points (`FTLogin.html`, `Index1.html`, `SwitchCompany.html`, etc.), native addons, and background database/worker tasks (`connection.worker.task.bundle.js`, `async_worker_connection_worker.js`, `download-package_worker_ts`, `wa-dump_worker_ts`).
- **Renderer Process:** Single-page React + TypeScript UI per window (`Index1.html` observed with 1 frame, 145 resources, 2,236 DOM nodes), communicating with Main via typed IPC channels (`Constants/ipc-channel-constants_ts`).

## 2. Layered Software Architecture
```
Renderer UI (React + TypeScript + ag-grid + vyp-ui)
   │
   ├── In-Memory Caches (NameCache, ItemCategoryCache, CustomFieldsCache, MessageCache)
   ├── Domain / BizLogic (AccountInfo, AuditTrails, PaymentTransactionHelper, kmp-shared-core)
   └── IPC Bridge (ipc-channel-constants)
         │
Main / Worker Process
   ├── DBManager / DAL Layer (SQLite3 QueryGenerator, QueryGeneratorBatches, DBOpsHelper)
   ├── Native SQLite (@vyapar/better-sqlite3 v12.11.1)
   └── Native Hardware (@thesusheer/electron-printer, @serialport/bindings-cpp)
```

## 3. Notable Architectural Patterns
- **Cross-Platform Shared Core:** `packages/kmp-shared-core` (`Kotlin-DateTime-library`, `vyapar-shared-core_js`, `kmp-sqlite-host`) indicates Kotlin Multiplatform (KMP) shared business logic compiled to JS.
- **Modular Feature Packages:** `features/bank-reconciliation`, `features/e-invoicing`, `features/manage-companies`, `features/multi-currency`, `features/party-smart-connect`.
- **Auth & Telemetry:** `api/auth/index_ts`, `config/appConfig_js`, `packages/perf-telemetry`, `IgnoredSentryErrors_ts`.
