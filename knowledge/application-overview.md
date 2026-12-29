# Application Overview — VyaparApp (Reference)

> **Evidence Basis:** Live CDP inspection at `http://127.0.0.1:9222` (`Vyaparapp/39.1.0`, `Electron/42.8.1`, `Chrome/148.0.7778.280`) + static inventory of `C:\Users\Administrator\AppData\Local\Programs\Vyaparapp\resources\app.asar`.

## 1. Identity & Runtime Stack
- **Application Name:** VyaparApp (`Vyaparapp/39.1.0`)
- **Publisher / Signer (observed in PE Authenticode):** `SIMPLY VYAPAR APPS PRIVATE LIMITED`
- **Shell & Runtime:** Electron `42.8.1` (Chromium `148.0.7778.280`, V8 `14.8.178.38`)
- **Frontend Stack:** React + TypeScript/JSX bundled via Webpack (`*.bundle.js` chunks, `ag-grid-community` v22.1.1, SCSS themes)
- **Local Persistence:** SQLite via `@vyapar/better-sqlite3` (`better-sqlite3` 12.11.1) with async worker connection (`connection.worker.task.bundle.js`)
- **Native Hardware Integrations:** `@thesusheer/electron-printer` (A4/thermal printing), `@serialport/bindings-cpp` (serial/barcode hardware), `node-notifier`

## 2. Live Observation Summary
- **Pre-Login Target:** `User Login` (`UIComponent/FTLogin.html`, 1 frame, 109 resources)
- **Post-Login Target:** `VyaparApp` (`UIComponent/Index1.html`, 1 frame, 145 resources, 2,236 DOM nodes)
- **Visual Capture:** `vyapar-live-home.png` (`sha256: a68b3799685a791a69b437418110c6f2c9b0795bc070fa00be043d3ca3ccdc2b`) confirms the post-login Home screen with left navigation sidebar, top menu bar, quick-sale onboarding form, and live sample Tax Invoice preview.

## 3. Core Purpose
VyaparApp is a local-first desktop billing, inventory, GST/VAT compliance, and accounting suite for small and medium businesses, supporting multi-company databases, invoicing, stock tracking, party ledgers, financial statements, and optional cloud/online-store integrations.
