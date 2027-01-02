# VyaparFlow Master Implementation Roadmap

> **Reference Application:** VyaparApp `39.1.0` (`Electron/42.8.1`, inspected live via CDP + static `app.asar` analysis)  
> **Target Application:** VyaparFlow (`C:\Projects\billing\`, clean-room `Electron 35.7.5` + `React 19` + `TypeScript 5.7` + `Vite 6` + `sql.js 1.12`)  
> **Architecture Validation:** [ARCHITECTURE_VALIDATION_REPORT.md](file:///C:/Projects/billing/knowledge/ARCHITECTURE_VALIDATION_REPORT.md) (defines double-entry rules, `payments`/`payment_allocations`, SQLite table-rebuild migrations, inventory `stock_posted` guard, and Windows atomic writes)  
> **Rule:** Clean-room implementation only. All findings below are classified as `Verified` (observed in source code or live CDP/files), `Partially Verified`, `Inferred`, or `Not Inspected`.

---

## A. Current Application Status (`Verified`)

### A.1 Technology Stack & Process Architecture
- **Electron Main Process** ([electron/main.ts](file:///C:/Projects/billing/electron/main.ts)): Creates `BrowserWindow` (`1280x820`, `contextIsolation: true`, `nodeIntegration: false`), initializes `DatabaseManager`, registers IPC handlers, and loads `dist/index.html` (or `VITE_DEV_SERVER_URL`).
- **Preload Bridge** ([electron/preload.ts](file:///C:/Projects/billing/electron/preload.ts)): Exposes typed `window.billingApi` (`BillingApi` in [shared/types.ts](file:///C:/Projects/billing/shared/types.ts)) over `IPC_CHANNELS` ([shared/ipc-channels.ts](file:///C:/Projects/billing/shared/ipc-channels.ts)).
- **Database Layer (`sql.js` WASM SQLite):**
  - [electron/db/database.ts](file:///C:/Projects/billing/electron/db/database.ts): Manages `registry.sqlite` (multi-company list) and per-company `.sqlite` files under `app.getPath('userData')/companies/`.
  - [electron/db/schema.ts](file:///C:/Projects/billing/electron/db/schema.ts): Schema v1 with 10 tables (`schema_meta`, `tax_rates`, `accounts`, `parties`, `item_categories`, `items`, `transactions`, `transaction_items`, `stock_movements`, `ledger_entries`) + seeded GST slabs (`0%`–`28%`) and 6 system accounts.
  - Modular DALs: [mastersDal.ts](file:///C:/Projects/billing/electron/db/mastersDal.ts), [transactionsDal.ts](file:///C:/Projects/billing/electron/db/transactionsDal.ts), [reportsDal.ts](file:///C:/Projects/billing/electron/db/reportsDal.ts), [sqlHelpers.ts](file:///C:/Projects/billing/electron/db/sqlHelpers.ts).
- **Renderer UI** ([src/App.tsx](file:///C:/Projects/billing/src/App.tsx), [src/styles.css](file:///C:/Projects/billing/src/styles.css)):
  - Top menu bar (`Company`, `Reports`, `Shortcuts (Ctrl+F)`, Refresh), collapsible dark sidebar, `Open Anything (Ctrl+F)` quick-jump modal, editable business name header, and `CompanyModal`.
  - Implemented feature views: `DashboardView` (KPIs + Quick Sale + Live Preview), `PartiesView` (+ Ledger modal), `ItemsView` (+ Stock Adjustment), `TransactionsView` (Sales/Returns, Estimates + Convert to Sale, Purchases/Returns), `PaymentsExpensesView`, `CashBankView`, `ReportsView`, `UtilitiesView`, `SettingsView`, `InvoicePrintModal` (`window.print()` + `webContents.printToPDF`).

### A.2 Observed Architectural & Data Risks (`Verified`)
1. **Non-atomic `sql.js` persistence:** `saveDbToFile()` calls `fs.writeFileSync(filePath, Buffer.from(db.export()))` directly on the target file on every mutation; a crash mid-write could truncate the `.sqlite` file, and full-file rewrites will degrade on large DBs.
2. **Invoice numbering collision risk:** `TransactionsDal.getNextTxnNumber()` uses `SELECT COUNT(*) + 1`, which will collide with existing `txn_number` values if an earlier transaction is deleted.
3. **Incomplete double-entry ledger posting:** `accounts` is seeded (`Cash in Hand`, `Bank Account`, `Sales Account`, `Purchase Account`, `Owner Capital`), but `TransactionsDal.createTransaction()` only posts `account_id` for `expense` (`Operating Expenses`). `CashBankView` derives cash totals from `transactions.paid_amount` rather than account ledger balances.
4. **No negative-stock or duplicate-number validation:** `TransactionsDal` allows stock to go negative unconditionally and does not enforce unique `txn_number` per `txn_type`.

---

## B. Module-by-Module Comparison

| Module | VyaparApp (`Verified` / `Inferred`) | VyaparFlow (`Verified` in Source) | Missing / Partial in VyaparFlow | Required Changes (UI / DB / IPC) |
|---|---|---|---|---|
| **1. Shell & Multi-Company** | Top bar (`Company`, `Help`, `Versions`, `Shortcuts`), `Ctrl+F` search, collapsible sidebar, `SwitchCompany.html`, Multi-Firm | Top bar, `Ctrl+F` quick-jump, collapsible sidebar, `CompanyModal` (Create/Edit/Switch DB) | Missing: Multi-Firm within a company, Help/Shortcuts dialog, Zoom/Scale setting | **UI:** Shortcuts modal, Multi-Firm selector<br>**DB:** `firms` table or `companies` firm support<br>**IPC:** `firm:*` |
| **2. Home / Quick Sale** | `#/FTU` Quick Sale + Live Tax Invoice Preview (`Add Sample Item`, `Amount`, `Received`, `Balance`) | `DashboardView` has KPI strip + Quick Sale + Live Preview | Partial: Quick Sale hardcodes 18% GST extraction (`totalAmt / 1.18`) and single line item | **UI:** Selectable tax rate & multi-item in Quick Sale<br>**DB/IPC:** None |
| **3. Parties** | `#/parties/party-details`; `Add Party` 3-tab modal (`GST & Address`, `Credit & Balance`, `Additional Fields`); `GST Type`, `Shipping Address`, `As Of Date`, `No Limit/Custom Limit`, `Save & New` | `PartiesView` CRUD + Party Ledger modal + filter (`all`/`customer`/`supplier`) + search | Missing: `GST Type`, `Shipping Address`, `As Of Date` on opening balance, `No Limit/Custom Limit` toggle, `Additional Fields (1–4)`, `Save & New` | **UI:** 3-tab `PartyModal` + `Save & New`<br>**DB:** Alter `parties` (`gst_type`, `shipping_address`, `opening_date`, `credit_limit_enabled`, `custom_fields_json`)<br>**IPC:** Extend `SavePartyInput` |
| **4. Items & Inventory** | `Add Item` (`Product`/`Service` toggle, `Pricing` + `Stock` tabs); `With/Without Tax`, `Disc. on Sale`, `Wholesale Price`, `Assign Code`, `At Price`, `Location`, `Add Image` | `ItemsView` CRUD, Categories, Stock Adjustment + history, Low-stock filter | Missing: `With Tax / Without Tax` mode, Sale Discount, Wholesale Price, `Location`, `At Price`, `Assign Code`, Item Image, `Save & New` | **UI:** 2-tab `ItemModal` + `Save & New`<br>**DB:** Alter `items` (`price_tax_mode`, `sale_discount`, `wholesale_price`, `location`, `image_path`)<br>**IPC:** Extend `SaveItemInput` |
| **5. Sales** | `Sale Invoices` (`This Month`, `All Firms`, KPI `% vs last month`), `Estimate/Quotation`, `Payment In`, `Sale Return`, `Sale Order`, `Delivery Challan`, `Vyapar POS` | `TransactionsView` (`sale`, `sale_return`, `estimate` + Convert to Sale), `PaymentsExpensesView` (`payment_in`), `InvoicePrintModal` | Missing: `Sale Order`, `Delivery Challan`, `Proforma`, POS screen, date-preset filter (`This Month`/`This Quarter`), payment allocations (`Cash`/`Bank`/`UPI`/`Cheque`) | **UI:** Order/Challan tabs, date presets, payment allocation drawer<br>**DB:** Add `sale_order`, `delivery_challan`, `proforma` to `txn_type`; `document_links` + `payments` + `payment_allocations`<br>**IPC:** Convert Order/Challan to Sale |
| **6. Purchase & Expense** | `Purchase Bills`, `Payment-Out`, `Expenses`, `Purchase Order`, `Purchase Return/Dr. Note` | `TransactionsView` (`purchase`, `purchase_return`), `PaymentsExpensesView` (`payment_out`, `expense`) | Missing: `Purchase Order` + Convert PO to Purchase Bill, Expense categories | **UI:** Purchase Order tab + Expense Category selector<br>**DB:** Add `purchase_order` to `txn_type`, `expense_categories` table<br>**IPC:** Convert PO to Purchase |
| **7. Cash & Bank** | `Bank Accounts` (multi-bank, UPI QR on invoice, NEFT/RTGS), `Cash In Hand`, `Cheques`, `Loan Accounts` | `CashBankView` shows aggregate Cash In Hand, Receivables, Payables | Partial: Read-only summary only; no Bank Accounts CRUD, Cheques, or Loan Accounts | **UI:** Bank Accounts CRUD, Cash adjustment, Cheques & Loans tabs<br>**DB:** `bank_accounts` table + cheque fields on `payments`<br>**IPC:** `bank:*`, `payment:*`, `loan:*` |
| **8. Reports** | Transaction (`Sale`, `Purchase`, `Day book`, `All Txns`, `P&L`, `Bill Wise Profit`, `Cash flow`, `Trial Balance`, `Balance Sheet`), Party reports, GST (`GSTR-1/2/3/9/9A`), Stock reports | `ReportsView` (`Daybook`, `Stock Summary`, `P&L & Balances`, `GSTR-1/3B`) + CSV export | Missing: `Trial Balance` account table, `Balance Sheet`, `Bill Wise Profit`, `Party wise P&L`, `GSTR-9`, `Item-wise P&L`, `Discount Report` | **UI:** Sub-sidebar report tree + new report tables<br>**DB:** Queries over `ledger_entries`, `accounts`, `transaction_items`<br>**IPC:** `report:trialBalance`, `report:balanceSheet`, `report:itemPnl`, `report:billProfit` |
| **9. Settings** | 10-tab overlay (`GENERAL`, `TRANSACTION`, `PRINT`, `TAXES & GST`, `TRANSACTION MESSAGE`, `PARTY`, `ITEM`, `SERVICE REMINDERS`, `ACCOUNTING`, `MULTI CURRENCY`) | `SettingsView` only lists/creates `tax_rates` | Missing: App settings persistence (Passcode, Decimal Places, Stop Negative Stock, Block New Item/Party, Print template, Thermal 58/80mm, Zoom) | **UI:** Multi-tab `SettingsView`<br>**DB:** `app_settings` key-value table<br>**IPC:** `settings:getAll`, `settings:save` |
| **10. Utilities** | 12 tools (`Import Items`, `Import Parties`, `Barcode Generator`, `Update Items In Bulk`, `Close Financial Year`, `Verify Data`, `Tally Import/Export`) | `UtilitiesView` has 3 static shortcut cards | Missing: CSV/Excel Import for Items & Parties, Bulk Item Update, Barcode Generator, Close Financial Year, Data Integrity Check | **UI:** Import wizard, Bulk Update grid, Close FY modal<br>**DB:** Batch upsert helpers + FY closing lock<br>**IPC:** `utility:importCsv`, `utility:bulkUpdateItems`, `utility:verifyData` |
| **11. Sync, Share & Backup** | `Sync & Share`, `Auto Backup`, `Backup To Computer`, `Backup To Drive`, `Restore Backup` | Not implemented | Missing all backup/restore & sync features | **UI:** Backup/Restore view<br>**DB:** Atomic `.sqlite` export/import + schema version check<br>**IPC:** `backup:export`, `backup:restore` |
| **12. Grow Your Business** | `Google Profile Manager`, `Marketing Tools`, `WhatsApp Marketing`, `Online Store`, `Smart Ads` | Not implemented | Out of scope for core local billing (P2 optional) | Optional future external integrations |

---

## C. Implementation Priorities

### P0 — Critical Core Billing & Data Integrity
- **Atomic SQLite persistence & sequence numbering:** Prevents DB corruption and duplicate invoice numbers after deletions.
- **App Settings persistence (`app_settings`):** Decimal places, Stop Sale on Negative Stock, Default Tax Mode (`With/Without Tax`), Print/Invoice prefix rules.
- **Party & Item Parity Fields:** `GST Type` (`Regular`/`Composition`/`Unregistered`), `Shipping Address`, `With Tax / Without Tax` item pricing, `Sale Discount %`.
- **Payment Mode & Bank Account linkage:** Recording whether a Sale/Purchase/Payment is `Cash`, `Bank`, `UPI`, or `Cheque` and posting true double-entry `ledger_entries`.
- **Thermal (58mm/80mm) + A4 Print Templates + Bank/UPI QR on Invoice.**

### P1 — Important Business Operations
- **Orders & Challans:** `Sale Order`, `Purchase Order`, `Delivery Challan` with 1-click conversion to Invoice/Bill.
- **Full Financial & GST Reports:** `Trial Balance`, `Balance Sheet`, `Bill-Wise Profit`, `Item-Wise P&L`, `Party-Wise P&L`, `GSTR-9` annual summary.
- **Cash & Bank Management:** `Bank Accounts` CRUD, `Cheques` register, `Loan Accounts`.
- **Local Backup & Restore (`Backup To Computer` / `Restore Backup`) + Auto Backup.**
- **Utilities:** CSV/Excel Import for Items & Parties, Bulk Item Price/Stock Update, `Verify My Data` consistency check.

### P2 — Advanced Functionality & Integrations
- **Audit Trail (`audit_logs`):** Track create/edit/delete user actions with timestamps.
- **Multi-Firm & Financial Year Closing (`Close Financial Year`).**
- **Barcode Generator & Label Printing / Serial Barcode Scanner.**
- **Optional External Integrations:** WhatsApp share links, Tally XML export, Cloud Sync / Online Store.

---

## D. Database Implementation Plan

Reuse existing tables in [electron/db/schema.ts](file:///C:/Projects/billing/electron/db/schema.ts) via incremental `SCHEMA_VERSION` migrations (`v2`, `v3`, `v4`):

1. **Migration v2 — Core Settings, Sequences & Master Extensions:**
   - `CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)` (stores `decimal_places`, `stop_negative_stock`, `passcode_hash`, `invoice_prefix`, `print_size`, `zoom_scale`, etc.).
   - `CREATE TABLE txn_sequences (txn_type TEXT NOT NULL, fy_key TEXT NOT NULL, prefix TEXT NOT NULL, next_num INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (txn_type, fy_key))` (eliminates `COUNT(*) + 1` collisions and supports FY-scoped numbering).
   - `ALTER TABLE parties ADD COLUMN gst_type TEXT NOT NULL DEFAULT 'unregistered'`, `shipping_address TEXT NOT NULL DEFAULT ''`, `opening_date TEXT NOT NULL DEFAULT ''`, `credit_limit_enabled INTEGER NOT NULL DEFAULT 0`, `custom_fields_json TEXT NOT NULL DEFAULT '{}'`.
   - `ALTER TABLE items ADD COLUMN price_tax_mode TEXT NOT NULL DEFAULT 'without_tax'`, `sale_discount_percent REAL NOT NULL DEFAULT 0`, `wholesale_price REAL NOT NULL DEFAULT 0`, `location TEXT NOT NULL DEFAULT ''`.
2. **Migration v3 — Paise Precision, Double-Entry Journals, Payments, Bank Accounts & Document Links (Table Rebuild Required):**
   - **Important:** SQLite cannot `ALTER` a `CHECK` constraint. Expanding `transactions.txn_type` and converting `REAL` columns to `INTEGER` paise requires a full table rebuild (`PRAGMA foreign_keys = OFF`, create `*_new`, copy & convert `CAST(ROUND(col * 100) AS INTEGER)`, drop/rename, recreate indexes, `PRAGMA foreign_key_check`). See [ARCHITECTURE_VALIDATION_REPORT.md](file:///C:/Projects/billing/knowledge/ARCHITECTURE_VALIDATION_REPORT.md).
   - **Monetary Precision (`Recommended`):** Migrate all monetary columns to `INTEGER` paise (`*_paise`) and unit costs to `INTEGER` micros (`avg_cost_micros`, `unit_cost_micros`).
   - **Partial Conversion (`Recommended`):** Add `document_links` + `stock_movements(transaction_item_id)` with `UNIQUE(transaction_item_id)` (no `stock_posted` boolean on `transactions`).
   - **Payments & Cheques (`Recommended`):** Add `payments` (with `cheque_no`, `cheque_date`, `cheque_status`, `bank_name` directly on `payments`) and `payment_allocations`; `transactions` has **no** `payment_mode` or `bank_account_id` columns.
   - **Double-Entry Journals (`Recommended`):** Add `journal_entries` header table + `ledger_entries.journal_id` + system accounts (`Accounts Receivable`, `Accounts Payable`, `Output GST Payable`, `Input GST Credit`, `Cheques in Hand`, `Cheques Issued (PDC)`, `Inventory Asset`, `Cost of Goods Sold`, `Opening Balance Equity`, `Inventory Adjustment`, `Rounding Off`).
   - Add `CREATE UNIQUE INDEX idx_txn_type_fy_number ON transactions(txn_type, fy_key, txn_number)`.
3. **Migration v4 — Audit Trail & Financial Year Lock:**
   - `CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL, action TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`.
   - `CREATE TABLE fiscal_years (fy_key TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL, is_closed INTEGER NOT NULL DEFAULT 0)`.

---

## E. Frontend Implementation Plan

1. **Reusable Components (`src/components/`):**
   - `DataTable.tsx`: Sortable, searchable, paginated table component for Parties, Items, Transactions, and Reports.
   - `DateRangeFilterBar.tsx`: Preset selector (`Today`, `This Week`, `This Month`, `This Quarter`, `This FY`, `Custom`) + `From` / `To` date pickers.
   - `InvoicePrintModal.tsx` (enhance): Add A4 vs. Thermal (`58mm`/`80mm`) layout toggle, Company Bank Details + UPI QR code block, and Amount in Words.
2. **Screens to Create / Upgrade (`src/features/`):**
   - `PartiesView.tsx`: Upgrade modal to 3 tabs (`GST & Address`, `Credit & Balance`, `Additional Fields`), `Save & New`, and split-pane selected-party detail view.
   - `ItemsView.tsx`: Upgrade modal to `Product`/`Service` toggle + `Pricing` & `Stock` tabs, `With/Without Tax` calculation, `Assign Code`, and `Save & New`.
   - `TransactionsView.tsx`: Add `Sale Order`, `Purchase Order`, `Delivery Challan` modes, payment mode selector (`Cash`/`Bank`/`UPI`/`Cheque`), and `This Month` preset bar.
   - `CashBankView.tsx`: Replace static cards with tabs for `Bank Accounts`, `Cash In Hand`, and `Cheques`.
   - `ReportsView.tsx`: Add left report-category rail matching VyaparApp (`Transaction`, `Party`, `GST`, `Stock`) + `Trial Balance`, `Balance Sheet`, `Bill-Wise Profit`, and `Item-Wise P&L`.
   - `SettingsView.tsx`: Upgrade to multi-tab settings (`General`, `Transaction`, `Print`, `Taxes & GST`, `Party`, `Item`).
   - `UtilitiesView.tsx` & `BackupView.tsx`: CSV Import wizard (with preview & validation), Bulk Item Update table, and Backup/Restore `.sqlite` controls.

---

## F. Backend Implementation Plan

1. **Atomic Persistence, Serialized Writes & Backup (`electron/db/database.ts`):**
   - Serialize all DB writes through a single `withWriteLock(fn)` mutex.
   - Write to `${filePath}.tmp`, `fsyncSync`, maintain `${filePath}.bak`, and `fs.renameSync()` with Windows `EPERM`/`EBUSY` retry (`3` attempts); reload in-memory `sql.js` DB from `.bak`/disk if `saveDbToFile()` fails.
   - Always execute `PRAGMA foreign_keys = ON;` and `PRAGMA integrity_check;` on every company DB open.
2. **Business Logic & Validation (`electron/db/transactionsDal.ts`):**
   - Atomic `txn_sequences (txn_type, fy_key)` increment inside `runInTransaction`.
   - Enforce `stop_negative_stock` setting when enabled in `app_settings`.
   - Support `With Tax` vs. `Without Tax` unit price math in integer paise with residual CGST/SGST split.
   - Post balanced `journal_entries` + `ledger_entries` (`SUM(debit_paise) === SUM(credit_paise)`) for all 13 transaction/payment/cheque/adjustment types using perpetual inventory (`Inventory Asset` + `Cost of Goods Sold`).
   - Prevent duplicate/excessive stock conversion via `document_links` and `UNIQUE(transaction_item_id)` on `stock_movements`, and block deletion of parent documents with linked children.
   - Maintain Weighted-Average Costing (`avg_cost_micros` on `items`, `cogs_paise` on `transaction_items`) with deterministic replay on backdated edits.
   - Recompute `parties.current_balance_paise` and `accounts.current_balance_paise` solely from `ledger_entries` without double-counting opening balances.
3. **IPC Surface (`shared/ipc-channels.ts`, `electron/ipc/registerHandlers.ts`):**
   - Add `settings:*`, `bank:*`, `cheque:*`, `utility:*`, `backup:*`, and extended `report:*` handlers with consistent error messages.

---

## G. Implementation Dependencies

```
1. Serialized IPC Write Lock + Atomic .tmp/.bak Persistence + PRAGMA foreign_keys = ON
       │
       ├──► 2. Schema v2 (app_settings, txn_sequences) + Settings & Master Parity
       │          │
       │          ├──► 3. Schema v3 (Paise/Milli/Micros, journal_entries, payments, document_links)
       │          │          │
       │          │          ├──► 4. Double-Entry Ledger, Bank Accounts, Cheques & Advances
       │          │          │          │
       │          │          │          └──► 5. Billing, Orders/Challans & Thermal/A4 Print
       │          │          │                     │
       │          │          │                     └──► 6. Financial & GST Reports (Trial Balance, BS, GSTR-9)
       │          │          │
       │          │          └──► 7. Utilities (CSV Import, Bulk Update, Data Verify)
       │          │
       │          └──► 8. Schema v4 (audit_logs, fiscal_years) + Backup/Restore
```

---

## H. Testing and Acceptance Criteria

| Area | Required Tests & Acceptance Criteria |
|---|---|
| **Database & Migrations** | Fresh DB creation + v1→v2→v3→v4 migration on existing DB without data loss; atomic save leaves valid `.sqlite` file; `txn_sequences` never collides after deleting transactions. |
| **Masters (Party & Item)** | Create/Edit/Delete Party with `GST Type`, `Shipping Address`, `Credit Limit`; `With Tax` vs `Without Tax` item pricing; `stop_negative_stock` blocks overselling when enabled. |
| **Billing & Orders** | Create `Estimate` / `Sale Order` / `Purchase Order` (0 stock & 0 ledger impact) → Convert to `Sale` / `Purchase` (stock & ledger updated); Delete reverses stock, party balance, and bank balance cleanly. |
| **GST & Financial Reports** | Intra-state (`CGST + SGST`) vs Inter-state (`IGST`) verified; `Trial Balance` total debits == total credits; `Balance Sheet` Assets == Liabilities + Equity; CSV export matches table rows. |
| **UI & Build** | `npm run typecheck` and `npm run build` exit `0`; Electron app launches cleanly and renders all routes without console errors. |

---

## I. Development Phases

### Phase 5A: Foundation Hardening, Atomic Persistence, Schema v2 & Sequences (`Implemented & Verified`)
- **Features:**
  - Atomic `.tmp` → `fsyncSync` → `.bak` → `renameSync` (Windows `EPERM`/`EBUSY` retry) persistence + `PRAGMA integrity_check` startup recovery (`electron/db/persistence.ts`).
  - Serialized `withWriteLock` IPC mutation queue + in-memory reload rollback on disk failure (`electron/db/database.ts`, `electron/ipc/registerHandlers.ts`).
  - Additive Schema v2 (`app_settings`, `txn_sequences`, additive `parties`/`items` columns) (`electron/db/schema.ts`).
  - Sequence allocation (`txn_sequences`) preventing collisions on delete (`electron/db/transactionsDal.ts`).
  - General `AppSettings` UI (`decimal_places`, `stop_negative_stock`, `default_tax_mode`, `invoice_prefix`) (`src/features/settings/SettingsView.tsx`).
- **Changed / Added Files:** `electron/db/persistence.ts`, `electron/db/schema.ts`, `electron/db/database.ts`, `electron/db/transactionsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `shared/types.ts`, `shared/ipc-channels.ts`, `src/features/settings/SettingsView.tsx`, `tests/phase5a.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`5/5` passing), `npm run build` (`0`).

### Phase 5B: Accounting Foundation & Schema v3 (`Implemented & Verified`)
- **Features:**
  - Fixed-point integer helpers (`shared/money.ts`: `toPaise`/`fromPaise`, `toMilli`/`fromMilli`, `toMicros`/`fromMicros`, `computeCogsPaise`, `calculateLineTotalsPaise`).
  - Atomic Schema v3 migration (`electron/db/schema.ts`): pre-v3 backup, `PRAGMA foreign_keys = OFF`, table rebuilds for all 7 core tables (`*_paise`, `qty_milli`, `*_micros`, `source_event_key`), 19 Chart of Accounts seeding, idempotent `Opening Balance` journal + `migration_discrepancies` logging, `PRAGMA foreign_key_check`, `PRAGMA integrity_check`, rollback on failure, and `PRAGMA foreign_keys = ON`.
  - Immutable `JournalDal` (`electron/db/journalDal.ts`): `postJournalBatch` (balanced debit/credit validation, account validation, no dual dr/cr), `reverseJournal` (`reversed_journal_id UNIQUE`), and Customer/Supplier advance & refund postings.
  - Updated `mastersDal.ts`, `transactionsDal.ts`, `reportsDal.ts`, `database.ts`, `registerHandlers.ts`, and `preload.ts` to v3 integer columns while keeping UI DTOs compatible.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`14/14` passing across `phase5a.test.cjs` + `phase5b.test.cjs`), `npm run build` (`0`).

### Phase 5C: Complete Transaction Accounting, Payments & Inventory (`Implemented & Verified`)
- **Features:**
  - `InventoryDal` (`electron/db/inventoryDal.ts`): `source_event_key` idempotency, multi-warehouse stock, Weighted-Average Costing (`avg_cost_micros`), COGS calculation, `stop_negative_stock` enforcement, and backdated `(movement_date, id)` WAC replay.
  - `PaymentsDal` (`electron/db/paymentsDal.ts`): Bank Accounts CRUD, `recordPayment` (`cash`/`bank`/`upi`/`card`/`cheque`), multi-invoice & partial allocations, over-allocation guard, unallocated `Customer Advances` & `Supplier Advances`, incoming/outgoing cheque lifecycle (`clearCheque`, `bounceCheque`, `reissue` via `replaces_payment_id`, `reversePayment`), and `paid_paise` / `balance_due_paise` / `parties.current_balance_paise` cache reconciliation.
  - `TransactionsDal` (`electron/db/transactionsDal.ts`): Full perpetual-inventory double-entry postings for `sale` (with COGS), `purchase`, `sale_return`, `purchase_return`, `expense`, `payment_in`, `payment_out`, partial delivery conversion via `document_links`, and immutable journal + stock reversal on delete.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`17/17` passing across `phase5a.test.cjs`, `phase5b.test.cjs`, `phase5c.test.cjs`), `npm run build` (`0`).

### Phase 6.1: PartiesView Parity (`Implemented & Verified`)
- **Features:** 3-tab Add/Edit Party modal (`GST & Address`, `Credit & Balance`, `Additional Fields`), GSTIN 15-char validation, `Enable Shipping Address`, `As Of Date`, `No Limit / Custom Limit` toggle, `Save & New`, Party Details & Ledger modal.
- **Changed / Added Files:** `shared/types.ts`, `electron/db/mastersDal.ts`, `src/features/parties/PartiesView.tsx`, `tests/phase6_1.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`18/18` passing), `npm run build` (`0`).

### Phase 6.2: ItemsView Parity (`Implemented & Verified`)
- **Features:** 2-tab Add/Edit Item modal (`Pricing` & `Stock`), `Product`/`Service` toggle, `Assign Code` (`ITM-0001`), duplicate SKU rejection, `Without Tax`/`With Tax`, `Disc. On Sale Price %`, `Opening Quantity` + `Opening Stock Value` + `Warehouse/Godown`, `Current Stock` & `Average Purchase Cost` display, opening stock accounting (`Inventory Asset` ↔ `Opening Balance Equity`), service exclusion from stock/COGS, and `stop_negative_stock` badge/enforcement.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/mastersDal.ts`, `electron/db/database.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/features/items/ItemsView.tsx`, `tests/phase6_2.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`19/19` passing), `npm run build` (`0`).

### Phase 6.3: CashBankView Parity (`Implemented & Verified`)
- **Features:** Ledger-derived `Cash in Hand`, `Bank Accounts`, `Cheques in Hand`, and `Cheques Issued (PDC)` KPI strip; Bank Account CRUD modal (Account Name, Bank, Account No, IFSC, UPI ID, Default); Cash ↔ Bank Transfer modal; Cheque Register (`All`/`Open`/`Cleared`/`Bounced`) with `Clear`, `Bounce`, and `Reissue` actions; Payment History with `Reverse` action.
- **Changed / Added Files:** `src/features/accounting/CashBankView.tsx`, `tests/phase6_3.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`20/20` passing), `npm run build` (`0`).

### Phase 6.4: Payment Allocation UI (`Implemented & Verified`)
- **Features:** Payment In / Payment Out modal with customer/supplier outstanding invoices table, `Auto-Fill` and manual partial/multi-invoice allocations, over-allocation validation, live `Total` / `Allocated` / `Unallocated (Advance)` bar, Available Customer/Supplier Advance display + `Allocate from Advance` & `Refund Advance`, Payment Allocations detail modal, and Payment Reversal.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/paymentsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/features/billing/PaymentsExpensesView.tsx`, `tests/phase6_4.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`21/21` passing), `npm run build` (`0`).

### Phase 6.5: Invoice Printing (`Implemented & Verified`)
- **Features:** Selectable **A4**, **80mm Thermal**, and **58mm Thermal** layouts in `InvoicePrintModal`, dynamic `@page` sizing & `@media print` CSS, intra-state CGST+SGST vs. inter-state IGST breakdown from saved transaction values, Indian amount in words (`numberToIndianWords`), payment status (`PAID` / `PARTIALLY PAID` / `UNPAID` / `CANCELLED / REVERSED`), Bank details & scannable UPI QR code (`qrcode`) when a valid UPI ID is configured and `balance_due > 0`.
- **Changed / Added Files:** `shared/invoicePrint.ts`, `shared/types.ts`, `electron/db/transactionsDal.ts`, `src/components/InvoicePrintModal.tsx`, `src/styles.css`, `tests/phase6_5.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`23/23` passing), `npm run build` (`0`).
- **Known Limitation:** Physical hardware output on 58mm/80mm thermal and A4 printers requires manual verification on target printer hardware.

### Phase 6.6: End-to-End Integration Validation (`Implemented & Verified`)
- **Features:** Full 18-step end-to-end business workflow validation across Phases 5A–6.5 on a fresh isolated test database: party/item creation, GST purchase & partial supplier payment, WAC & stock verification, multi-item GST sales & COGS, multi-invoice payment allocation, customer advance receipt & allocation, cash-to-bank transfer, A4/80mm/58mm print rendering, payment reversal, database & accounting integrity checks (`PRAGMA integrity_check`, `PRAGMA foreign_key_check`, journal debit/credit balance, duplicate `source_event_key` check, stock reconciliation, over-allocation check), and persistence across database reopen/restart.
- **Changed / Added Files:** `tests/phase6_6.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`24/24` passing), `npm run build` (`0`).
- **Manual Testing Required:** Interactive Electron GUI rendering/click-through and physical 58mm/80mm/A4 printer output.

### Phase 6.7: Electron GUI Smoke Testing and Integration Fixes (`Implemented & Verified`)
- **Modules Tested (Live Electron + CDP on isolated `--user-data-dir`):** Home/Dashboard, Parties & Party Details/Ledger, Items, Sale Invoices, Estimate / Quotation, Payment In, Purchase Bills, Payment Out, Expenses, Cash & Bank, Reports (Daybook, Stock Summary, P&L & Balances, GST), Utilities, and Settings — zero horizontal overflow, zero console/runtime exceptions.
- **GUI Workflow Completed:** Company creation & switching (`Smoke Test Co`), Customer & Supplier creation, Product & Service creation, Purchase Bill (`PUR-0001`), stock increment (`10 PCS`), Payment Out (`5000`), Sale Invoices (`INV-0001`, `INV-0002`), multi-invoice Payment In (`8000`), Customer Advance (`3000`) & advance allocation (`2720`), Bank account & Cash-to-Bank transfer (`2000`), Party Ledger verification, A4 / 80mm / 58mm Print Preview verification with UPI QR, Payment Reversal (`PAYIN-0002`), and persistence across Electron close & reopen.
- **Bugs Discovered & Fixed:**
  1. **Sandboxed Preload Failure (`electron/preload.ts`):** Electron 35's default sandboxed preload failed with `Error: module not found: ../shared/ipc-channels`, leaving `window.billingApi` undefined and rendering a blank screen. Fixed by inlining `IPC_CHANNELS` in `electron/preload.ts` so preload has zero relative runtime `require()` calls.
  2. **Transaction Number Sequence Desync (`electron/db/transactionsDal.ts`):** `getNextTxnNumber()` returned `INV-0001` again after saving a UI-submitted `INV-0001` because `createTransaction()` skipped `allocateTxnNumber()` when `txn_number` was non-empty. Fixed by adding `syncSequencePastNumber()` on explicit `txn_number` inserts and skipping existing `transactions` numbers in `getNextTxnNumber()`.
- **Changed / Added Files:** `electron/preload.ts`, `electron/db/transactionsDal.ts`, `tests/phase6_7.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`26/26` passing), `npm run build` (`0`).
- **Remaining Manual Limitations:** Physical print output on actual 58mm thermal, 80mm thermal, and A4 printer hardware/drivers still requires manual testing on target printers; also note that `CompanyModal` stays open after `Save Company` (user clicks `×` to dismiss) and Electron opens on the first company (`My Business`) on restart rather than persisting the last active company selection.

### Phase 6.8: Payment Reversal and Ledger Reconciliation (`Implemented & Verified`)
- **Investigation Findings:**
  1. **Why `INV-0002` showed `₹4,000` after `PAYIN-0002` reversal:** In the Phase 6.7 GUI test, `INV-0002` (`₹4,720`) had not yet been saved when `PAYIN-0002` (`₹8,000`) was recorded (`₹6,000` allocated to `INV-0001`, `₹2,000` unallocated). `PAYIN-0003` (`₹3,000`) was also unallocated, giving `₹5,000` total advance. When `allocatePartyAdvance(₹2,720)` ran for `INV-0002`, it consumed `₹2,000` from `PAYIN-0002` and `₹720` from `PAYIN-0003` (leaving `INV-0002` with `₹2,000` due before reversal, not `₹0`). Reversing `PAYIN-0002` removed its `₹2,000` allocation on `INV-0002`, leaving `₹720` paid from `PAYIN-0003` (`₹4,000` due).
  2. **Root-Cause Accounting Bug Fixed (`electron/db/paymentsDal.ts` & `electron/db/journalDal.ts`):** `allocatePartyAdvance()` previously posted a single unlinked journal (`source_type = 'advance', source_id = transaction_id`) while attaching `payment_allocations` rows to the underlying unallocated payments (`PAYIN-0002`, `PAYIN-0003`). When `PAYIN-0002` was reversed, its advance-allocation journal portion (`Dr Customer Advances ₹2,000 / Cr Accounts Receivable ₹2,000`) was NOT reversed, causing a `₹2,000` desync between `Accounts Receivable` (`₹12,030`) and invoice `balance_due` (`₹14,030`), and between `Customer Advances` (`₹280`) and unallocated payments (`₹2,280`). Fixed by posting each FIFO advance-allocation slice (`take`) with `source_type = 'payment'` and `source_id = p.id` (and updating `bounceCheque()` to reverse all non-reversed `source_type = 'payment'` journals for the payment).
  3. **Party Balance vs. Customer Advances:** `parties.current_balance_paise` reflects `Accounts Receivable - Accounts Payable` (`₹8,750` before reversal: `INV-0001 ₹10,030 + INV-0002 ₹4,720 - PAYIN-0002 ₹6,000`), while `Customer Advances` (`₹5,000` before allocation) is tracked in its own Liability account (`Customer Advances`).
- **Changed / Added Files:** `electron/db/journalDal.ts`, `electron/db/paymentsDal.ts`, `tests/phase6_8.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`28/28` passing), `npm run build` (`0`).

### Phase 7.1: Reporting Foundation and Financial Data Accuracy (`Implemented & Verified`)
- **Implemented Data Layer & IPC (`electron/db/reportsDal.ts`, `shared/types.ts`, `shared/ipc-channels.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `shared/csv.ts`):**
  - **Core Financial Reports (Journal-Sourced, Integer Paise Internally):** Day Book (`getDaybook`), General Ledger (`getGeneralLedger` with opening & running balances), Trial Balance (`getTrialBalance` with opening, period, closing & `is_balanced`), Profit & Loss (`getProfitAndLoss`: revenue, sales returns, net revenue, direct costs, COGS, gross profit, operating expenses, other income, net profit), Balance Sheet (`getBalanceSheet` with `total_assets === total_liabilities + total_equity` including `current_period_profit`), and Cash Flow Statement (`getCashFlowStatement` excluding internal Cash/Bank transfers).
  - **Operational Reports:** Sales Register (`getSalesRegister`), Purchase Register (`getPurchaseRegister`), Party Outstanding (`getPartyOutstanding` with AR, AP, Customer Advances, Supplier Advances), Stock Summary (`getStockSummary` using `avg_cost_micros` WAC valuation), Stock Movement (`getStockMovementsReport`), Expense Summary (`getExpenseSummary`), and Payment Register (`getPaymentRegister`).
  - **Filters & Export:** `ReportFilter` (`fromDate`, `toDate`, `fyKey`, `partyId`, `itemId`, `accountId`, `status`), excluding `draft` and `cancelled` transactions by default, plus `buildCsvReport()` helper.
- **Reconciliation Results (`tests/phase7_1.test.cjs`):** Trial Balance opening/period/closing debits equal credits (`is_balanced: true`), Balance Sheet balances (`total_assets === total_liabilities + total_equity`), Cash Flow matches Cash+Bank ledger movements, Party Outstanding & Customer/Supplier Advances reconcile with payment reversals, draft/cancelled/estimate exclusions hold, and queries persist across database reopen.
- **Missing Functionality (Deferred to Phase 7.2+):** Dedicated UI tabs in `ReportsView.tsx` for General Ledger, Trial Balance, Balance Sheet, Cash Flow, Party Outstanding, Payment Register, and Stock Movements; Bill-Wise Profit, Party-Wise P&L, Item-Wise P&L, and GSTR-9.
- **Known Limitations:** `stock_movements` stores `warehouse_id` without a `warehouses` master table (`warehouse_name` defaults to `Main Warehouse` / `Warehouse #<id>`).
- **Changed / Added Files:** `shared/csv.ts`, `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `tests/phase7_1.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`29/29` passing), `npm run build` (`0`).

### Phase 7.1.1: Sales Return Accounting and Inventory Reconciliation Fix (`Implemented & Verified`)
- **Fixes Implemented:**
  1. **Sales Return COGS & Inventory Asset Reversal (`electron/db/transactionsDal.ts`):** `sale_return` now restores inventory using the original linked sale line's cost basis (`cogs_paise / qty_milli` via `source_links`, or item WAC when standalone, never selling price `line.unit_price`), stores `cogs_paise` on return `transaction_items`, and posts a balanced `Dr Inventory Asset / Cr Cost of Goods Sold` journal alongside the `Dr Sales Account / Dr Output GST Payable / Cr Accounts Receivable` journal. Service items in sales returns never create stock movements or COGS reversals.
  2. **Partial & Multiple Return Validation (`electron/db/transactionsDal.ts`):** Enforces `sale`-only parent links for `sale_return` and uses `document_links` cumulative `converted_qty_milli` to prevent returning more quantity than originally sold across multiple partial returns. Reversing (`deleteTransaction`) a `sale_return` reverses both journals, records compensating stock movements, and frees `document_links` quantities.
  3. **Stock Valuation Precision Fix (`electron/db/reportsDal.ts`):** Fixed `getStockSummary()` to use `computeCogsPaise(current_stock_milli, avg_cost_micros)` instead of dividing by `1_000_000_000` (which produced rupees instead of paise before `fromPaise()`).
- **Remaining Limitations:** `TransactionsView.tsx` currently creates standalone `sale_return` records without a UI picker to link `source_links` to a parent sale invoice (deferred to UI enhancement); `stock_movements` still uses `warehouse_id` without a `warehouses` master table.
- **Changed / Added Files:** `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `tests/phase5c.test.cjs`, `tests/phase7_1.test.cjs`, `tests/phase7_1_1.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`30/30` passing), `npm run build` (`0`).

### Phase 7.1.2: Sales Return UI and Original Invoice Linking (`Implemented & Verified`)
- **Backend & IPC (`electron/db/transactionsDal.ts`, `electron/db/paymentsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `shared/types.ts`, `shared/ipc-channels.ts`):**
  - Added `listEligibleSalesForReturn()` returning posted `sale` invoices with `remaining_returnable_qty > 0`, and `getSaleReturnContext(saleTxnId)` returning original line details (original/returned/remaining qty, rate, discount, GST, taxable) and `linked_returns` history.
  - Added `sale_return` refund settlement support (`Credit Note`, `Cash Refund`, `Bank Refund` via `payment_mode` & `payment_account_id`) and updated `PaymentsDal.recordPaymentInCurrentTx()` so `direction: 'out'` allocations against `sale_return` debit `Accounts Receivable` instead of `Accounts Payable`.
- **UI (`src/features/billing/TransactionsView.tsx`):**
  - Added linked **Create Sales Return (Credit Note)** modal with invoice search (by invoice #, customer, or date), eligible invoice selector, original line-item table with return-qty validation (`> 0` and `<= remaining_qty`), original pricing/GST preservation, intra/inter-state GST breakdown, and Credit Note / Cash Refund / Bank Refund settlement.
  - Added **Return History** modal (`RotateCcw` action on `sale` rows) showing per-item sold/returned/remaining quantities and all linked `sale_return` documents.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/transactionsDal.ts`, `electron/db/paymentsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/features/billing/TransactionsView.tsx`, `tests/phase7_1_2.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`31/31` passing), `npm run build` (`0`).

### Phase 7.2: Financial Reports UI and Operational Reporting (`Implemented & Verified`)
- **Implemented Reports (`src/features/reports/ReportsView.tsx`):**
  - **Financial Reports:** Day Book, General Ledger, Trial Balance, Profit & Loss, Balance Sheet, Cash Flow Statement, and GST (GSTR-1 / 3B).
  - **Operational Reports:** Party Outstanding, Payment Register, Sales Register, Purchase Register, Expense Summary, Stock Summary, and Stock Movements.
- **Backend & IPC Enhancements (`electron/db/reportsDal.ts`, `shared/types.ts`, `shared/ipc-channels.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`):**
  - Added `txnType` and `paymentMode` filters to `ReportFilter` and `ReportsDal` (`getDaybook`, `getPaymentRegister`).
  - Added typed `EXPORT_CSV` (`exportCsvFile`) IPC handler using Electron's native `dialog.showSaveDialog` + `fs.writeFileSync`, wired to `buildCsvReport()` from `shared/csv.ts` on all 14 reports.
- **Electron GUI Validation:** Verified all 14 report screens in the live Electron app via CDP on `Smoke Test Co` with zero console/runtime exceptions, zero horizontal overflow, and verified dynamic filter refresh (`Day Book` date range filter).
- **Remaining Limitations:** Dedicated `Bill-Wise Profit`, `Party-Wise P&L`, `Item-Wise P&L`, and `GSTR-9` reports remain for future phases; `Expense Summary` lists individual expense vouchers rather than multi-category groupings since all expenses currently post to `Operating Expenses (5200)`.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/features/reports/ReportsView.tsx`, `tests/phase7_2.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`32/32` passing), `npm run build` (`0`).

### Phase 7.3: Business Analytics Dashboard and Management Insights (`Implemented & Verified`)
- **Dashboard KPIs (`src/features/dashboard/DashboardView.tsx`, `electron/db/reportsDal.ts`):**
  - **Selected Period Activity:** Total Sales, Sales Returns, Net Sales, Total Purchases, Total Expenses, Amount Received (from `payments` table), Amount Paid (from `payments` table).
  - **Current Balances (As of Today):** Customer Outstanding, Supplier Outstanding, Cash in Hand, Bank Balance, Current Stock Value.
- **Charts & Breakdowns:** Sales vs. Purchases Trend, Revenue vs. Expenses & COGS Trend, Payment Collection vs. Net AR Increase Trend (with `Daily` / `Weekly` / `Monthly` granularity), Top 5 Customers table, and Inventory Overview (total products, stock valuation, low-stock, out-of-stock, negative-stock).
- **Business Alerts (Actionable Navigation):** Customers with Outstanding Balances, Suppliers with Outstanding Payments, Unpaid / Partial Invoices, Low / Out-of-Stock Products, Pending Cheques, Negative Stock (when detected), and Accounting Ledger Balance Status.
- **Date Range Controls:** `Today`, `Yesterday`, `This Week`, `This Month`, `Previous Month`, `This Financial Year`, `Previous Financial Year`, and `Custom Date Range`.
- **Backend & IPC:** Added `DashboardAnalytics` / `DashboardAnalyticsFilter` DTOs, `ReportsDal.getDashboardAnalytics()` using SQL aggregation and integer paise internally, and `REPORT_DASHBOARD_ANALYTICS` IPC handler.
- **Remaining Limitations:** Transactions schema has no `due_date` column, so invoice/customer alerts report unpaid/partial balances rather than calendar-overdue days.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/features/dashboard/DashboardView.tsx`, `tests/phase7_3.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`33/33` passing), `npm run build` (`0`), plus live Electron GUI validation (`Smoke Test Co`, `0` console errors, `0` horizontal overflow).

### Phase 7.4: Financial Year Management, Due Dates and Accounting Period Controls (`Implemented & Verified`)
- **Database Migration (`electron/db/schema.ts`, Schema v4):**
  - Additive v4 migration (preserving existing data and creating `.pre-v4.bak` when a pre-v3 backup path is present) adds `transactions.due_date` (nullable, never invented for historical records), `transactions.payment_terms`, `parties.default_payment_terms`, `accounting_periods`, and `period_audit_logs`, plus `idx_txn_due_date` and FY defaults in `app_settings` (`fy_start_month = 4`, `fy_start_day = 1`, `active_fy_key`, `fy_aware_numbering`).
- **Financial Years, Due Dates & Payment Terms (`shared/fiscalYear.ts`, `electron/db/transactionsDal.ts`, `electron/db/mastersDal.ts`):**
  - Leap-year-safe local-date FY calculation (`getFiscalYearForDate`, `computeDueDate`, `diffDaysLocal`), supporting Indian FY (Apr 1 – Mar 31) and configurable start month.
  - Payment terms (`due_on_receipt`, `net_7`, `net_15`, `net_30`, `net_45`, `custom`), party-level `default_payment_terms`, explicit `due_date` precedence, FY-aware transaction numbering toggle, and `Due Date` display on `InvoicePrintModal`.
- **Aging Reports & Period Controls (`electron/db/reportsDal.ts`, `electron/db/journalDal.ts`, `electron/db/database.ts`):**
  - `getAgingReport('customer' | 'supplier', asOfDate, partyId?)` computes `not_due`, `1–30`, `31–60`, `61–90`, and `> 90` days overdue from `payment_allocations` as of `asOfDate` (excluding cancelled/reversed documents and keeping advances separate).
  - `getDueDateRegister()` and `getFinancialYearSummary(fyKey)` added to `ReportsDal` and `ReportsView.tsx`.
  - `assertDateNotLocked()` enforced in `JournalDal.postJournalBatch()`, `JournalDal.reverseJournal()`, `TransactionsDal.createTransaction()`, and `TransactionsDal.deleteTransaction()`; `lockAccountingPeriod()` and `unlockAccountingPeriod()` record immutable `period_audit_logs`.
- **Dashboard & Settings UI:** `DashboardView.tsx` now displays genuine `Overdue Receivables` and `Overdue Payables` alerts; `SettingsView.tsx` includes FY configuration, Accounting Period Lock/Unlock controls, and Period Audit Trail.
- **Remaining Limitations:** Year-end closing/carry-forward journal entries are intentionally not implemented; period unlock requires a mandatory reason string but does not yet enforce multi-user role-based permissions.
- **Changed / Added Files:** `shared/fiscalYear.ts`, `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/schema.ts`, `electron/db/database.ts`, `electron/db/journalDal.ts`, `electron/db/mastersDal.ts`, `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/features/settings/SettingsView.tsx`, `src/features/parties/PartiesView.tsx`, `src/features/billing/TransactionsView.tsx`, `src/components/InvoicePrintModal.tsx`, `src/features/reports/ReportsView.tsx`, `src/features/dashboard/DashboardView.tsx`, `tests/phase5a.test.cjs`, `tests/phase7_4.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`34/34` passing), `npm run build` (`0`), plus live Electron GUI validation (`Settings`, `Reports` Aging/Due Date/FY Summary, `Sale` modal due date/terms, `0` errors).

### Phase 7.5: Accounting Integrity, Audit Trail and Production Readiness (`Implemented & Verified`)
- **Verified Defects Fixed:**
  1. **Temporal Historical Aging Defect (`electron/db/schema.ts` Schema v5, `electron/db/paymentsDal.ts`, `electron/db/reportsDal.ts`):** `payment_allocations` previously lacked `allocation_date` and `payments` lacked `reversed_at_date`, causing historical aging (`asOfDate`) to include advance allocations made after `asOfDate` and exclude payments reversed/bounced after `asOfDate`. Fixed via additive Schema v5 (`payment_allocations.allocation_date`, `payments.reversed_at_date`) and temporal filtering in `getAgingReport()` & `getDueDateRegister()`.
  2. **Export Path Traversal Guard (`electron/ipc/registerHandlers.ts`):** Added `sanitizeExportFilename()` on `PRINT_EXPORT_PDF` and `EXPORT_CSV` IPC handlers.
- **Period-Lock Audit:** Verified and enforced `assertDateNotLocked()` across `JournalDal.postJournalBatch()`, `JournalDal.reverseJournal()`, `TransactionsDal.createTransaction()`, `TransactionsDal.deleteTransaction()`, `PaymentsDal` mutations, and `InventoryDal.recordMovement()`.
- **Immutable Audit Trail (`audit_logs`):** Added `audit_logs` table with SQLite `BEFORE UPDATE` and `BEFORE DELETE` `RAISE(ABORT, ...)` triggers; logged transaction create/delete, payment create/reverse/bounce, advance allocation/refund, and period lock/unlock events.
- **Reconciliation Diagnostics (`ReportsDal.getReconciliationDiagnostics()`, `ReportsView.tsx`):** Implemented 11-check integrity report (`Integrity & Audit` tab) covering journal balance, valid accounts, duplicate reversals, valid allocations, over-allocations, advances reconciliation, cash/bank vs. ledger, stock qty vs. movements, WAC valuation vs. Inventory Asset, transaction caches vs. allocations, and Trial Balance / Balance Sheet equation.
- **Negative Cash Investigation (`Smoke Test Co`):** Verified `-₹4,000.00` Cash in Hand was legitimate (`+₹3,000` advance − `₹5,000` supplier payout − `₹2,000` bank transfer after `₹8,000` receipt reversal) and matched across Dashboard, Cash & Bank, General Ledger, and Trial Balance.
- **Remaining Risks:** Single-user desktop architecture (no multi-user RBAC); `Smoke Test Co` (created before Phase 6.8 fix) surfaces the expected `WARNING` in Diagnostics for its pre-fix historical advance reversal without auto-mutating posted journals.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/schema.ts`, `electron/db/database.ts`, `electron/db/journalDal.ts`, `electron/db/inventoryDal.ts`, `electron/db/paymentsDal.ts`, `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/features/reports/ReportsView.tsx`, `tests/phase7_5.test.cjs`, `package.json`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`35/35` passing), `npm run build` (`0`), plus live Electron GUI validation (`Integrity & Audit` tab, `0` console errors).

### Phase 6: Cash & Bank, Payments/Cheques, Double-Entry & Print Upgrade (`P0/P1`)
- **Features:** `Bank Accounts` CRUD, `payments` & `payment_allocations` (Cash/Bank/UPI/Card/Cheque, partial & multi-invoice, `Customer Advances` & `Supplier Advances`), `Cheques in Hand` / `Cheques Issued (PDC)` clearing, double-entry `journal_entries` + `ledger_entries` posting, Thermal `58mm`/`80mm` + Bank/UPI QR on `InvoicePrintModal`.
- **Prerequisites:** Phase 5.
- **Expected Files:** `electron/db/bankDal.ts`, `electron/db/paymentsDal.ts`, `electron/db/transactionsDal.ts`, `src/features/accounting/CashBankView.tsx`, `src/components/InvoicePrintModal.tsx`.
- **DB Changes:** Schema v3 (`payments`, `payment_allocations`, `bank_accounts`, `journal_entries`, `document_links`, `migration_discrepancies`, and `INTEGER` paise/milli/micros table rebuilds).
- **Testing & DoD:** Payment-In/Out/Cheque Clear/Bounce updates Party, Bank, and Control Account balances cleanly; `SUM(debit_paise) === SUM(credit_paise)`; Print preview renders A4 & Thermal cleanly.

### Phase 7: Orders, Challans & Full Financial/GST Reports (`P1`)
- **Features:** `Sale Order`, `Purchase Order`, `Delivery Challan` + partial/full conversion via `document_links`; `Trial Balance`, `Balance Sheet`, `Bill-Wise Profit`, `Item-Wise P&L`, `Party-Wise P&L`, `GSTR-9` in `ReportsView`.
- **Prerequisites:** Phase 6.
- **Expected Files:** `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `src/features/billing/TransactionsView.tsx`, `src/features/reports/ReportsView.tsx`.
- **DB Changes:** Uses Schema v3 `document_links` and `txn_type` enum (`sale_order`, `purchase_order`, `delivery_challan`, `proforma`).
- **Testing & DoD:** Partial Order → Challan → Invoice conversion deducts only unshipped stock; Trial Balance debits == credits.

### Phase 8: Utilities, Backup/Restore & Audit Trail (`P1/P2`)
- **Features:** CSV Import for Items & Parties, Bulk Item Update, `Verify My Data` integrity check, `Backup To Computer` / `Restore Backup`, `Close Financial Year`, and `Audit Trail` log (`audit_logs`).
- **Prerequisites:** Phase 7.
- **Expected Files:** `electron/db/utilitiesDal.ts`, `src/features/utilities/UtilitiesView.tsx`, `src/features/backup/BackupView.tsx`.
- **DB Changes:** Schema v4 (`audit_logs`, `fiscal_years`).
- **Testing & DoD:** CSV import handles invalid rows gracefully; Backup/Restore round-trips `.sqlite` without data loss; `typecheck` + `build` pass.


### Phase 8.0: Warehouse and Multi-Location Inventory Management (`Implemented & Verified`)
- **Database & Schema v6 (`electron/db/schema.ts`):**
  - Added `warehouses` master table (`id`, `name`, `code` unique, `address`, `contact_person`, `phone`, `description`, `is_default`, `is_active`, timestamps) and seeded default warehouse (`id = 1`, `code = 'MAIN'`, `name = 'Main Warehouse'`, `is_default = 1`).
  - Added `stock_transfers` table (`transfer_number` unique, `transfer_date`, `from_warehouse_id`, `to_warehouse_id`, `item_id`, `qty_milli`, `notes`, `status`, `reversed_by_transfer_id`, `created_at`) with foreign keys to `warehouses(id)` and `items(id)` and `CHECK (from_warehouse_id != to_warehouse_id)`.
  - Added `warehouse_id INTEGER REFERENCES warehouses(id)` to `transactions`, backfilled `stock_movements.warehouse_id = 1` where `NULL`, and seeded `stock_transfer` sequence in `txn_sequences`.
- **Backend & Valuation (`electron/db/inventoryDal.ts`, `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`):**
  - Implemented warehouse CRUD (`listWarehouses`, `getWarehouse`, `saveWarehouse`, `deactivateWarehouse`, `deleteWarehouse`) with duplicate code prevention, single default enforcement, and delete guard when referenced by `stock_movements`, `items`, `transactions`, or `stock_transfers`.
  - Implemented `createStockTransfer()` and `reverseStockTransfer()` with accounting-neutral paired outgoing/incoming `stock_movements` (`source_event_key` idempotency), source warehouse stock check, locked-period enforcement (`assertDateNotLocked`), and `audit_logs` recording.
  - Preserved company-wide Weighted Average Cost (`items.avg_cost_micros`) so warehouse transfers remain accounting-neutral (`0` journal entries) and `SUM(warehouse_stock_value) === Inventory Asset`.
  - Integrated `warehouse_id` across purchases, sales, sales returns (including return-to-warehouse override), and opening stock.
  - Added `ReportsDal.getWarehouseStockSummary()` and `warehouseId` filtering on `getStockSummary()` and `getStockMovementsReport()`.
- **UI & IPC (`WarehousesView.tsx`, `App.tsx`, `ItemsView.tsx`, `TransactionsView.tsx`, `ReportsView.tsx`, `registerHandlers.ts`, `preload.ts`):**
  - Built `WarehousesView.tsx` with warehouse master list/search/status filters, Add/Edit Warehouse modal, Warehouse Detail modal, Stock Transfer modal (live available source stock), and Transfer History with reversal.
  - Wired warehouse selection in `ItemsView.tsx` (Opening Warehouse), `TransactionsView.tsx` (Purchase/Sale/Return warehouse), and `ReportsView.tsx` (`Warehouse Stock Summary`, `Transfer Register`, and `warehouseId` filters).
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/schema.ts`, `electron/db/database.ts`, `electron/db/inventoryDal.ts`, `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/App.tsx`, `src/features/inventory/WarehousesView.tsx`, `src/features/items/ItemsView.tsx`, `src/features/billing/TransactionsView.tsx`, `src/features/reports/ReportsView.tsx`, `tests/phase5c.test.cjs`, `tests/phase8_0.test.cjs`, `package.json`, `knowledge/VYAPARFLOW_MASTER_ROADMAP.md`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`36/36` passing), `npm run build` (`0`), plus live Electron CDP GUI validation (`Warehouses`, `Add Warehouse` -> `WH-GUI`, `Stock Transfer` modal, `Items` Stock tab warehouse selector, `New Sale Invoice` warehouse selector, `Reports` -> `Warehouse Stock Summary` & `Transfer Register`, `0` console/page errors).


### Phase 8.1: Purchase Orders, Sales Orders and Delivery Challans (`Implemented & Verified`)
- **Database & Schema v7 (`electron/db/schema.ts`):**
  - Rebuilt `transactions` table (with `PRAGMA foreign_keys = OFF`, `PRAGMA foreign_key_check`, `PRAGMA integrity_check`) to expand `status` CHECK constraint to `('draft', 'open', 'partial', 'paid', 'converted', 'completed', 'cancelled')` and add `terms TEXT NOT NULL DEFAULT ''`.
  - Added `idx_doc_links_parent` and `idx_doc_links_child` indexes on `document_links`.
- **Backend & Accounting/Inventory Rules (`electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`):**
  - Purchase Orders (`PO-XXXX`) and Sales Orders (`SO-XXXX`) create zero stock movements and zero journal entries; support Draft, Open, Partial, Completed, and Cancelled statuses, item-level fulfillment tracking via `document_links`, and over-conversion guards.
  - Delivery Challans (`DC-XXXX`) deduct physical inventory from the selected warehouse when published/delivered (never when `draft`), create zero revenue/GST/AR journals, and carry proportional COGS over to resulting Sale Invoices without deducting stock a second time.
  - Implemented `updateOrderOrChallan()`, `cancelTransaction()` (with compensating stock movements and parent order status restoration), and `getDocumentConversionContext()`.
  - Added `getOrderRegisterReport()` and `getPendingInvoicingReport()` in `ReportsDal` (excluded from financial statements).
- **UI & Printing (`OrdersChallansView.tsx`, `App.tsx`, `InvoicePrintModal.tsx`, `ReportsView.tsx`):**
  - Added sidebar navigation and views for `Purchase Orders`, `Sales Orders`, and `Delivery Challans` with search, date/status/party/warehouse filters, Draft/Open/Edit/Convert/Print/Cancel workflows.
  - Updated `InvoicePrintModal.tsx` to display non-financial document statuses and suppress UPI QR for orders and delivery challans.
  - Added 7 operational registers (`Purchase Order Register`, `Sales Order Register`, `Delivery Challan Register`, `Pending Purchase Orders`, `Pending Sales Orders`, `Pending Deliveries`, `Pending Invoicing`) with CSV export in `ReportsView.tsx`.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/schema.ts`, `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/App.tsx`, `src/components/InvoicePrintModal.tsx`, `src/features/billing/OrdersChallansView.tsx`, `src/features/reports/ReportsView.tsx`, `tests/phase8_1.test.cjs`, `package.json`, `knowledge/VYAPARFLOW_MASTER_ROADMAP.md`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`37/37` passing), `npm run build` (`0`), plus live Electron CDP GUI validation (`PO-0001` create & receive, `SO-0001` create & challan, `DC-0001` print & invoice, operational registers, `0` console/page errors).


### Phase 8.1.1: Document Lifecycle Integrity and Inventory Reconciliation (`Implemented & Verified`)
- **Bugs Discovered & Fixed:**
  1. `deleteTransaction()` in `electron/db/transactionsDal.ts` did not refresh parent order/challan status (`refreshParentDocumentStatus`) after `ON DELETE CASCADE` removed child `document_links`, leaving parent PO/SO/DC stuck in `'completed'` or `'partial'`. Fixed by capturing `parent_txn_id` before `DELETE` and refreshing parent statuses afterward.
  2. `createTransaction()` `source_links` validation in `electron/db/transactionsDal.ts` did not verify `parentItem.transaction_id === link.parent_txn_id`, did not explicitly block `'completed'`/`'converted'` parents, and did not enforce valid document conversion types (`PO -> Purchase`, `SO -> DC/Sale`, `DC -> Sale`, `Sale -> Sale Return`). Added strict guards.
  3. `cancelTransaction()` and `deleteTransaction()` did not filter `movement_kind != 'reversal'` when collecting `origMovements`. Added filter to guarantee reversals never reverse reversals.
  4. `ReportsDal.getReconciliationDiagnostics()` (`Inventory WAC Valuation vs. Inventory Asset`) flagged a false warning whenever a Delivery Challan was delivered (reducing stock) but not yet invoiced (prior to COGS/Inventory Asset posting). Updated check #9 to include proportional unbilled Delivery Challan COGS (`wacTotalPaise + unbilledDcCogsPaise`).
- **Changed / Added Files:** `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `tests/phase8_1_1.test.cjs`, `package.json`, `knowledge/VYAPARFLOW_MASTER_ROADMAP.md`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`38/38` passing), `npm run build` (`0`), plus live Electron CDP GUI validation (persisted `DC-0001` history, active-invoice cancellation block, `Integrity & Audit` diagnostics, `0` console/page errors).


### Phase 8.2: Advanced Inventory Management (`Implemented & Verified`)
- **Database & Schema v8 (`electron/db/schema.ts`):**
  - Seeded system accounts `'4200' Inventory Adjustment Gain` (income/credit) and `'5310' Inventory Adjustment Loss` (expense/debit).
  - Added `track_batch_expiry INTEGER NOT NULL DEFAULT 0` to `items`.
  - Created `item_batches`, `batch_movements`, `stock_adjustments`, `stock_counts`, `stock_count_items`, and `reorder_rules` tables with foreign keys, uniqueness constraints, and `idx_item_batches_fefo`.
  - Seeded `txn_sequences` for `stock_adjustment` (`ADJ`), `stock_count` (`CNT`), and `stock_writeoff` (`WOFF`).
- **Backend (`electron/db/advancedInventoryDal.ts`, `inventoryDal.ts`, `transactionsDal.ts`, `mastersDal.ts`, `reportsDal.ts`):**
  - **Stock Adjustments & Write-offs:** Draft/Posted/Reversed lifecycle, `source_event_key` idempotency, locked-period enforcement, batch-linked write-offs, insufficient-stock guards, compensating reversals, and balanced `stock_adjustment` journals (`Dr Inventory Asset / Cr Inventory Adjustment Gain` for increases; `Dr Inventory Adjustment Loss / Cr Inventory Asset` for decreases & write-offs).
  - **Physical Stock Counts:** Warehouse snapshot (`snapshot_max_movement_id`), automatic variance calculation, stale-snapshot detection & blocking unless explicitly resolved, and idempotent variance posting.
  - **Reorder Management:** Per-item, per-warehouse thresholds (`min_stock`, `reorder_level`, `preferred_reorder_qty`, `max_stock`, `preferred_supplier_id`), live alert status (`out_of_stock`, `below_reorder`, `low_stock`, `ok`), and suggested order quantities.
  - **Batch & Expiry Tracking (FEFO):** Per-item opt-in (`track_batch_expiry`), batch creation & purchase receipt capture, FEFO consumption on sales & delivery challans (skipping expired batches), batch transfers & reversals, while preserving company-wide WAC (`items.avg_cost_micros`) for `Inventory Asset` & `COGS` accounting.
- **UI & Reports (`AdvancedInventoryView.tsx`, `ItemsView.tsx`, `App.tsx`, `ReportsView.tsx`):**
  - Added sidebar navigation and views for `Stock Adjustments`, `Stock Count`, `Stock Write-offs`, `Batch & Expiry`, and `Reorder Management`, plus `Track Batch & Expiry (FEFO)` toggle in `ItemsView.tsx`.
  - Added 8 operational reports with CSV export in `ReportsView.tsx`: `Stock Adjustment Register`, `Physical Stock Count Variance`, `Damaged Stock Register`, `Expired Stock Register`, `Reorder Recommendations`, `Batch Stock Summary`, `Expiry Forecast`, and `Warehouse-wise Inventory Valuation`.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/schema.ts`, `electron/db/advancedInventoryDal.ts`, `electron/db/database.ts`, `electron/db/inventoryDal.ts`, `electron/db/mastersDal.ts`, `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/App.tsx`, `src/features/items/ItemsView.tsx`, `src/features/inventory/AdvancedInventoryView.tsx`, `src/features/reports/ReportsView.tsx`, `tests/phase8_2.test.cjs`, `package.json`, `knowledge/VYAPARFLOW_MASTER_ROADMAP.md`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`39/39` passing), `npm run build` (`0`), plus live Electron CDP GUI validation (Stock Adjustment, Write-off, Stock Count snapshot, Batch `GUI-BATCH-1`, Reorder Rule, Operational Reports, `0` console/page errors).


### Phase 8.2.1: Advanced Inventory Integrity, Batch Workflow and Accounting Validation (`Implemented & Verified`)
- **Bugs Discovered & Fixed:**
  1. **Batch Purchase UI (`src/features/billing/TransactionsView.tsx`, `electron/db/transactionsDal.ts`):** Added inline `Batch # *`, `Mfg Date` (optional), and `Expiry Date *` inputs on Purchase Bills for `track_batch_expiry` items, supporting multiple batches per item in one receipt and enforcing batch number + `expiry_date >= mfg_date` validation in both UI and backend.
  2. **Sales Return Batch Restoration (`electron/db/advancedInventoryDal.ts`, `electron/db/transactionsDal.ts`):** Linked `sale_return` transactions now restore proportional returned quantities back to the original consumed batch(es) via `restoreBatchesForSaleReturnInCurrentTx()`.
  3. **Batch & Warehouse Reconciliation (`electron/db/reportsDal.ts`):** Added Checks #12 (`batch_warehouse_reconciliation`) and #13 (`batch_movement_integrity`) to `getReconciliationDiagnostics()` (updating total diagnostic checks from 11 to 13).
  4. **Physical Count Recount & Cancel (`electron/db/advancedInventoryDal.ts`, `AdvancedInventoryView.tsx`):** Added `recountStockCount()` (refreshes system snapshot & clears stale flag) and `cancelStockCount()` with UI actions and IPC wiring.
  5. **Dashboard Warehouse Reorder Alerts (`electron/db/reportsDal.ts`, `DashboardView.tsx`, `shared/types.ts`):** Added active-warehouse-only, deduplicated `reorder_alerts` to `DashboardAnalytics` and rendered **Warehouse Reorder Alerts** on `DashboardView`.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/advancedInventoryDal.ts`, `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/features/billing/TransactionsView.tsx`, `src/features/dashboard/DashboardView.tsx`, `src/features/inventory/AdvancedInventoryView.tsx`, `tests/phase7_5.test.cjs`, `tests/phase8_2_1.test.cjs`, `package.json`, `knowledge/VYAPARFLOW_MASTER_ROADMAP.md`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`40/40` passing), `npm run build` (`0`), plus live Electron CDP GUI validation (batch purchase inputs, Dashboard Warehouse Reorder Alerts, 13-check Integrity & Audit report, `0` console/page errors).


### Phase 8.2.2: Final Inventory Edge-Case Validation and Data Integrity (`Implemented & Verified`)
- **Defects Discovered & Fixed:**
  1. **Bidirectional Batch Reconciliation (`electron/db/reportsDal.ts`):** Updated Check #12 (`batch_warehouse_reconciliation`) to use a `UNION` of `(item_id, warehouse_id)` pairs from both `stock_movements` and `item_batches` (excluding non-batch-tracked items), and fixed SQLite `HAVING` without `GROUP BY` in both Check #12 and `listUnbatchedBatchItems()`.
  2. **Legacy Batch Tracking Conversion (`electron/db/advancedInventoryDal.ts`, `AdvancedInventoryView.tsx`):** Added `listUnbatchedBatchItems()` and `assignLegacyOpeningBatches()`, plus the **Convert Unbatched** modal in `Batch & Expiry`, allowing users who enable `track_batch_expiry` on existing products to assign unbatched warehouse stock to opening batches with batch numbers and expiry dates without creating duplicate `stock_movements` or duplicate journal entries.
  3. **Standalone Sales Return Batch Support (`electron/db/transactionsDal.ts`):** Unlinked standalone `sale_return` transactions on batch-tracked items now require a valid `batch_number`, reject expired batch assignments (`expiry_date < txn_date`), and update `item_batches` + `batch_movements`. `purchase_return` on batch-tracked items also consumes batches in FEFO order.
  4. **Posted Stock Count Reversal (`electron/db/advancedInventoryDal.ts`, `AdvancedInventoryView.tsx`):** Added `reverseStockCount()` to reverse posted physical count stock movements (`movement_kind: 'reversal'`) and `stock_adjustment` journals immutably, with UI button **Reverse Count**.
- **Changed / Added Files:** `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/advancedInventoryDal.ts`, `electron/db/transactionsDal.ts`, `electron/db/reportsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`, `src/features/inventory/AdvancedInventoryView.tsx`, `tests/phase8_2_2.test.cjs`, `package.json`, `knowledge/VYAPARFLOW_MASTER_ROADMAP.md`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`41/41` passing), `npm run build` (`0`), plus live Electron CDP GUI validation (Legacy unbatched stock conversion `OPEN-*`, 13-check Integrity & Audit diagnostics, Dashboard Reorder Alerts, `0` console/page errors).
- **Phase 8.2 Completion Status:** **Complete & Ready for Phase 8.3.**


### Phase 8.3.1: GST Foundation and Tax Calculation Engine (`Implemented & Verified`)
- **GST Engine & Validators (`shared/gst.ts`, `knowledge/gst/GST_FOUNDATION.md`):**
  - Implemented `INDIAN_STATES` (36 States/UTs + `97` Other Territory, flagging UTs without legislature for UTGST), `COMMON_HSN_SAC`, `validateGstin()` (15-char format, state code, PAN, `Z`, Mod-36 checksum, explicitly marked `formatOnly: true`), `validateHsnSac()`, `determineSupplyType()`, and `calculateGstInvoice()` (pure integer paise, CGST/SGST/UTGST/IGST, inclusive/exclusive, line & proportional invoice-level discounts with largest-remainder paise reconciliation, and 5 tax classifications: `taxable`, `exempt`, `nil_rated`, `non_gst`, `zero_rated`).
- **Database & Schema v9 (`electron/db/schema.ts`, `electron/db/database.ts`, `electron/db/transactionsDal.ts`, `electron/db/mastersDal.ts`, `electron/db/reportsDal.ts`):**
  - Extended `companies` in `registry.sqlite` with `gst_registration_type`, `registered_name`, `state_name`, `registration_address`, `gst_registration_status`.
  - Schema v9 added `tax_classification` to `items` and `transaction_items`; `cgst_paise`, `sgst_paise`, `utgst_paise`, `igst_paise` to `transaction_items` and `transactions`; `place_of_supply_state_code` and `supply_type` to `transactions`.
  - Integrated GST split persistence and `getGstReport()` reading persisted tax splits.
- **UI (`CompanyModal.tsx`, `ItemsView.tsx`, `TransactionsView.tsx`, `InvoicePrintModal.tsx`):**
  - Added GST Registration Type, Registered Legal Name, State selector, and GSTIN checksum validation in `CompanyModal`.
  - Added `Tax Classification` and `Common HSN / SAC Lookup` in `ItemsView`.
  - Added `Place of Supply` selector and registration/classification tax guards in `TransactionsView`, and UTGST / Place of Supply display in `InvoicePrintModal`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`42/42` passing), `npm run build` (`0`), plus live Electron CDP GUI validation (`CompanyModal`, `ItemsView`, `TransactionsView`, `0` console/page errors).


### Phase 8.3.1.1: GST Legal Rule Validation and Accounting Integrity (`Implemented & Verified`)
- **Defects Found & Fixed:**
  1. **Composition & Unregistered Outward/Inward Rules (`electron/db/transactionsDal.ts`):** Enforced Section 10(4) CGST Act (composition/unregistered taxpayers cannot charge GST on outward supplies, and cannot claim `Input GST Credit` on purchases — non-creditable purchase GST is capitalized into `Inventory Asset` / `Purchase Account` & WAC) and Section 10(2)(c) CGST Act (composition taxpayers cannot make inter-state outward supplies).
  2. **Bill of Supply Print Wording (`src/components/InvoicePrintModal.tsx`):** Composition sales print `BILL OF SUPPLY` with the statutory declaration *"Composition taxable person, not eligible to collect tax on supplies"*; unregistered sales print `BILL / INVOICE`.
  3. **Place of Supply Override Audit (`electron/db/schema.ts` v10, `electron/db/transactionsDal.ts`, `src/features/billing/TransactionsView.tsx`):** Added `pos_override_reason` to `transactions` and required an explicit override reason whenever `place_of_supply_state_code` differs from the party's state.
  4. **Configurable HSN/SAC Validation (`shared/gst.ts`):** Updated `validateHsnSac()` to support configurable 2/4/6/8-digit HSN and 4/6-digit `99xxxx` SAC (`formatOnly: true`).
- **Documentation:** Created `knowledge/gst/GST_RULE_VALIDATION.md` mapping each GST rule to its official statutory source, implemented behavior, test coverage, and limitations.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`43/43` passing), `npm run build` (`0`), and live Electron CDP GUI check (`Integrity & Audit`, `0` console/page errors).
- **Readiness:** GST foundation is **ready for Phase 8.3.2**.


### Phase 8.3.2: GST Transaction Compliance (`Implemented & Verified`)
- **Database & Schema v11 (`electron/db/schema.ts`):**
  - Seeded 4 GST compliance accounts: `1310 Input Cess Credit`, `1320 RCM ITC Clearing`, `2310 Output Cess Payable`, and `2320 RCM GST Payable`.
  - Added `cess_mode`, `cess_rate_percent`, `cess_per_unit_paise` on `items`; `cess_paise` on `transaction_items`; rebuilt `transactions` to support `credit_note`, `debit_note`, `note_direction`, `note_reason`, `affect_inventory`, `is_rcm`, `rcm_rule_code`, `rcm_itc_eligible`, `rcm_settled_paise`, `cess_paise`, `export_type`, `export_gst_mode`, `shipping_bill_no`, `shipping_bill_date`, `export_currency`, `exchange_rate`, `foreign_total_amount`, `recipient_country`.
  - Created `rcm_rules` (seeded 6 CBIC RCM notifications) and `rcm_settlements`.
- **Backend & Accounting (`shared/gst.ts`, `shared/types.ts`, `shared/ipc-channels.ts`, `electron/db/mastersDal.ts`, `electron/db/transactionsDal.ts`, `electron/ipc/registerHandlers.ts`, `electron/preload.ts`):**
  - Implemented `calculateCessPaise()`, `validateExportSupply()`, `credit_note` (`CN`) / `debit_note` (`DN`) with optional `affect_inventory` COGS/Inventory Asset postings, RCM liability + ITC Clearing + `settleRcmLiability()`, Compensation Cess postings, and Export/SEZ zero-rated (`lut_bond` vs `igst_paid`) validation.
- **UI & Documentation (`ItemsView.tsx`, `TransactionsView.tsx`, `InvoicePrintModal.tsx`, `knowledge/gst/GST_TRANSACTION_COMPLIANCE.md`):**
  - Added Cess configuration in `ItemsView`, Credit/Debit Notes, RCM rules + `Settle RCM` modal, and Export/SEZ metadata in `TransactionsView`, plus `CREDIT NOTE` / `DEBIT NOTE`, `REVERSE CHARGE (RCM)`, `Compensation Cess`, and Export/Shipping Bill display in `InvoicePrintModal`.
- **Verification:** `npm run typecheck` (`0`), `npm test` (`44/44` passing including `tests/phase8_3_2.test.cjs` and all 13 reconciliation diagnostics), `npm run build` (`0`), plus live Electron CDP inspection (`list_electron_targets`, `inspect_electron_page` on `http://127.0.0.1:9223`).


### Phase 8.3.2.1: GST Transaction Compliance Audit and Hardening (`Implemented & Verified`)
- **Audit Fixes Implemented:**
  - **Credit/Debit Notes (`schema.ts` v12, `transactionsDal.ts`, `TransactionsView.tsx`):** Added `credit_note_tax_mode` (`gst_tax_adjust` vs `commercial_no_tax`) and `original_txn_id` foreign-key linking; blocked tax amounts on commercial credit notes, blocked notes against `draft`/`cancelled` documents, enforced cumulative over-credit prevention across multiple notes, and defaulted `affect_inventory` to `false` for notes.
  - **RCM ITC Timing (`transactionsDal.ts`):** `RCM ITC Clearing` (`1320`) now holds pending eligible ITC until `settleRcmLiability()` records cash/bank payment, releasing `Input GST Credit` / `Input Cess Credit` proportionally upon settlement.
  - **Export of Services (`shared/gst.ts`, `TransactionsView.tsx`):** Strengthened `validateExportSupply()` to validate `exchangeRate > 0` and `notDistinctPerson` (Sec. 2(6)(v) IGST Act), plus added `lut_bond_ref`.
  - **GST Compliance Diagnostics (`reportsDal.ts`):** Added `getGstComplianceDiagnostics()` with 6 dedicated GST compliance checks (`rcm_liability_settlements`, `rcm_itc_clearing`, `cess_payable_ledger`, `input_cess_credit`, `linked_note_balances`, `export_lut_tax`).
- **Verification:** `tests/phase8_3_2_1.test.cjs` added (`45/45` automated tests, `npm run typecheck`, `npm run build`, and live Electron CDP inspection).


### Phase 8.3.2.2: GST Legal Amendments and RCM Settlement Integrity (`Implemented & Verified`)
- **RCM Supplier vs Government Payment Separation (`schema.ts` v13, `transactionsDal.ts`, `TransactionsView.tsx`):**
  - Enforced Cash/Bank-only funding for `settleRcmLiability()` (blocking ITC utilization per Sec. 49(4)), tracked per-tax-head settled amounts (`cgst_paise`, `sgst_paise`, `utgst_paise`, `igst_paise`, `cess_paise`), prevented duplicate challan references, and added `listRcmSettlements()` + `reverseRcmSettlement()`.
- **Date-Aware Section 34 Rules (`shared/gst.ts`, `schema.ts` v13, `transactionsDal.ts`, `TransactionsView.tsx`):**
  - Implemented `evaluateSection34Eligibility()` covering `PRE_2025_10_01`, `FA2025_2025_10_01` (w.e.f. 01-Oct-2025 recipient ITC reversal / incidence-of-tax proviso), and `FA2026_2026_11_01` (w.e.f. 01-Nov-2026 `post_sale_discount` u/s 15(3)(b)), persisting rule version, eligibility, and reversal reference.
- **Credit Note Cumulative Limits & Diagnostics (`transactionsDal.ts`, `reportsDal.ts`):**
  - Validated cumulative linked credit notes independently against original taxable value, GST, Cess, and total; expanded `getGstComplianceDiagnostics()` to 8 read-only checks.
- **Verification:** `tests/phase8_3_2_2.test.cjs` added (`46/46` automated tests, `npm run typecheck`, `npm run build`).


### Phase 8.3.2.3: GST Electronic Cash Ledger and RCM Liability Settlement (`Implemented & Verified`)
- **Schema v14 & Chart of Accounts (`electron/db/schema.ts`):** Added `1330 GST Electronic Cash Ledger`, `gst_cash_ledger_deposits` (tracking PMT-06 challan, CIN, tax period, and per-head amounts with duplicate-challan/CIN unique indexes), and `tax_period` / `offset_type` on `rcm_settlements`.
- **Three-Step Workflow (`transactionsDal.ts`, `registerHandlers.ts`, `preload.ts`, `shared/types.ts`):**
  - `depositGstCashLedger()`: `Dr GST Electronic Cash Ledger (1330) / Cr Cash or Bank` without touching RCM payable or ITC.
  - `offsetRcmLiability()`: validates per-head Electronic Cash Ledger balances (`CGST`, `SGST`, `UTGST`, `IGST`, `Cess`), posts `Dr RCM GST Payable (2320) / Cr GST Electronic Cash Ledger (1330)`, and releases eligible ITC proportionally from `RCM ITC Clearing (1320)` upon actual discharge (Sec. 16(2)(c) & Sec. 49(4)).
  - `reverseGstCashDeposit()` (blocked if utilized) & `reverseRcmSettlement()` (reverses both offset and ITC release).
- **Diagnostics & Tests (`reportsDal.ts`, `tests/phase8_3_2_3.test.cjs`):** Added `gst_cash_ledger_balance` and `gst_cash_ledger_heads` (10 total GST compliance diagnostics) and 15-scenario regression test (`47/47` automated tests passing).


### Phase 8.3.3: GST Reporting and Return Preparation (`Implemented & Verified`)
- **Schema v15 & Return Persistence (`electron/db/schema.ts`, `shared/gstReports.ts`):** Added `gst_return_preparations` and `gst_period_locks` tables, plus typed monthly/quarterly (`QRMP`) period resolution and return bundle models.
- **GST Reporting Engine (`electron/db/gstReportsDal.ts`, `database.ts`, `registerHandlers.ts`, `preload.ts`):**
  - Implemented GSTR-1 (`b2b`, `b2cl` > ₹1L, `b2cs`, `exp`, `cdnr`, `cdnur`, `commercial_notes`, `nil`, `hsn`, `doc_iss`), GSTR-3B (Tables 3.1, 4 with Sec. 16(2)(c) RCM offset-gated ITC, 5, and 6), Reconciliation Dashboard with transaction drill-down, and validated GSTR-1 Portal JSON export (`GST3.1.6`).
- **UI (`src/features/gst/GstReportsView.tsx`, `src/App.tsx`):** Added `GST Returns` section with period selector, GSTR-1/GSTR-3B/Reconciliation tabs, validation issues, period lock, and JSON / CSV / Excel / Print-PDF exports.
- **Verification:** `tests/phase8_3_3.test.cjs` added (`48/48` automated tests, `npm run typecheck`, `npm run build`).


### Phase 8.3.3.1: GST Return Reporting Audit and Hardening (`Implemented & Verified`)
- **Audit Fixes Implemented (`shared/gstReports.ts`, `electron/db/gstReportsDal.ts`, `src/features/gst/GstReportsView.tsx`):**
  - Replaced unverified `GST3.1.6` claim with explicit `unverified_local_draft` status and enforced the 5 MB GST Portal JSON upload size limit.
  - Added date-aware B2CL threshold (`> ₹2.5L` before `2024-08-01`, `> ₹1L` from `2024-08-01` per Notif. 12/2024-CT) using invoice value.
  - Added May 2025 Table 12 HSN bifurcation (`hsn_b2b` and `hsn_b2c` for periods `>= 2025-05-01`).
  - Marked GSTR-3B Table 4(A)(5) as `books_only_pending_2b_reconciliation` with `GSTR2B_NOT_IMPORTED` & `RCM_USER_RECORDED_UNVERIFIED` warnings, `Purchase Register vs GSTR-2B` (`missing_data`) reconciliation row, and explicit `deferred_sections`.
- **Verification:** `tests/phase8_3_3_1.test.cjs` added (`49/49` automated tests, `npm run typecheck`, `npm run build`).


### Phase 8.3.4: GSTR-2B Import and ITC Reconciliation (`Implemented & Verified`)
- **Schema v16 (`electron/db/schema.ts`, `shared/gstr2b.ts`):** Added `gst2b_imports`, `gst2b_documents`, `gst2b_document_lines`, and `gst2b_reconciliation` with SHA-256 duplicate-file protection and recoverable `raw_json` storage.
- **GSTR-2B Engine (`electron/db/gstr2bDal.ts`, `database.ts`, `registerHandlers.ts`, `preload.ts`, `gstReportsDal.ts`):**
  - Implemented GSTR-2B JSON preview & atomic import (`b2b`, `b2ba`, `cdnr`, `cdnra`, `isd`, `isda`, `impg`, `impgsez`), integer-paise matching (`matched`, `matched_with_difference`, `missing_in_books`, `missing_in_gstr2b`, `duplicate_in_gstr2b`, `possible_match`, `amended_document`, `credit_note_mismatch`, `ineligible_itc`), manual match confirmation, Sec. 16/17(5) eligibility review with duplicate-claim prevention, and GSTR-3B Table 4 reconciliation integration.
- **UI (`src/features/gst/GstReportsView.tsx`):** Added `GSTR-2B Import & ITC` tab with file preview, import/supersede, status filters, eligibility decision controls, and reconciliation CSV export.
- **Verification:** `tests/phase8_3_4.test.cjs` added (`50/50` automated tests, `npm run typecheck`, `npm run build`).


### Phase 8.3.4.1: GSTR-2B Reconciliation Completeness and GUI Validation (`Implemented & Verified`)
- **Schema v17 & Official Section Expansion (`schema.ts`, `gstr2bDal.ts`, `shared/gstr2b.ts`):** Added `ecom`, `ecoma`, `docRejdata` (IMS rejected), `ims_status`, `portal_itc_category`, and `gst2b_itc_claims` table for partial/multi-period claims, reversals (Rule 37A), and reclaims.
- **Matching & UI (`gstr2bDal.ts`, `GstReportsView.tsx`):** Enforced FY-scoped matching + zero tax-head mismatch tolerance, added `Confirm Match` button for `possible_match` rows, and separated Portal Available / Unavailable / IMS Rejected ITC in `GstReportsView`.
- **Verification:** `tests/phase8_3_4_1.test.cjs` added (`51/51` automated tests, `npm run typecheck`, `npm run build`).


### Phase 8.3.4.2: Final GSTR-2B Validation and ITC Accounting Integrity (`Implemented & Verified`)
- **Amendment Matching & Rule 37/37A Separation (`gstr2bDal.ts`, `shared/gstr2b.ts`):** Linked `b2ba`/`cdnra`/`isda`/`ecoma` amendments via `orig_doc_number` + original FY, and separated `Rule 37` (180-day payment), `Rule 37A` (supplier GSTR-3B), and `IMS Rejection` (`supplier_filing_evidence: 'verified_in_2b' | 'requires_manual_verification'`).
- **ITC Accounting Reconciliation & GSTR-3B Integration (`gstr2bDal.ts`, `gstReportsDal.ts`, `registerHandlers.ts`, `preload.ts`):** Added `getItcAccountingReconciliation()` reconciling Portal Available/Unavailable/IMS Rejected/Pending Review/Claimed by Period/Reversed/Reclaimed/Unclaimed ITC against `1300`/`1310` ledger balances, and wired `gst2b_itc_claims` reversals/reclaims into GSTR-3B Table `4(B)` & `4(A)(5)`.
- **Verification:** `tests/phase8_3_4_2.test.cjs` added (`52/52` automated tests, `npm run typecheck`, `npm run build`).


### Phase 8.3.4.3 — ITC Reporting Semantics & Reconciliation Audit (`Completed 2026-12-30`)
- **Status:** Implemented & Automated Test Verified (`tests/phase8_3_4_3.test.cjs`).
- **Key Changes:** Renamed `'verified_in_2b'` -> `'present_in_gstr2b'`; enforced cross-period duplicate ITC claim and permanent-reversal reclaim blocks in `Gstr2bDal.recordItcClaim()`; split GSTR-3B Table 4 into `4(B)(1)`, `4(B)(2)`, `4(D)(1)`, and `4(D)(2)` per CBIC Circular No. 170/02/2022-GST; added `ItcReconciliationBridge` in `Gstr2bDal.getItcAccountingReconciliation()` separating Book, Portal (GSTR-2B), and Return-Reported (GSTR-3B) ITC by tax head.


### Phase 9 — Full Application Accounting Integrity Audit (`Completed 2026-12-30`)
- **Status:** Implemented & Independent End-to-End Verified (`tests/phase9_accounting_integrity.test.cjs`).
- **Critical/High Defects Fixed:**
  1. `transactionsDal.ts` (`purchase`): Fixed invoice-level discount allocation across `Inventory Asset` and `Purchase Account` when a purchase contains service items (`netProd + netSvc === subtotalPaise - discountPaise`), preventing unbalanced journal batches.
  2. `mastersDal.ts` (`saveParty`): Posted `Accounts Receivable` / `Accounts Payable` vs `Opening Balance Equity` journal entries when creating or updating party opening balances.
  3. `reportsDal.ts` (`getPartyOutstanding`, `getReconciliationDiagnostics`): Derived `receivable_due` / `payable_due` from `1100` (`Accounts Receivable`) and `2100` (`Accounts Payable`) ledger entries so Customer/Supplier Outstanding always reconciles 1:1 with control accounts, and added `ar_ap_control_reconcile` diagnostic check #14.
- **Open Medium Finding:** `mastersDal.ts` (`saveItem`) posts opening stock with `new Date().toISOString().slice(0, 10)` rather than an explicit opening date; backdated transactions dated prior to item creation replay before opening stock in `recomputeItemStockAndWac()`.


### Phase 9.1 — Accounting Integrity Gap Closure (`Completed 2026-12-30`)
- **Status:** Implemented & Automated Test Verified (`tests/phase9_1_accounting_hardening.test.cjs`).
- **Fixes:**
  1. `shared/types.ts` & `mastersDal.ts` (`saveItem`): Added `opening_date?: string` with strict `YYYY-MM-DD` calendar validation and local-timezone business date fallback (`localTodayYmd()`) for both `stock_movements.movement_date` and opening-stock `journal_entries.entry_date`.
  2. `mastersDal.ts` (`saveParty`): Fixed opening-balance direction switching (`receivable <-> payable`) so the prior opening balance is reversed out of the old control account (`1100`/`2100`) and the new opening balance is posted to the new control account; validated `opening_date` and ensured zero duplicate journals on repeated or non-balance edits.
  3. `reportsDal.ts` (`getControlAccountReconciliation`): Added per-party AR/AP mismatch detection (`party_mismatches`), unattributed ledger tracking (`unattributed_ar_ledger`, `unattributed_ap_ledger`), and explicit `ar_unexplained_difference` / `ap_unexplained_difference`.


### Phase 9.2 — Historical COGS and Inventory Accounting Consistency (`Completed 2026-12-30`)
- **Status:** Implemented & Automated Test Verified (`tests/phase9_2_historical_cogs.test.cjs`).
- **Key Changes:**
  1. `inventoryDal.ts` (`reconcileHistoricalCogsForItem`): Replays `stock_movements` chronologically, compares corrected COGS against posted `Cost of Goods Sold` (`5100`) ledger entries per posted `sale` / `sale_return`, posts balanced idempotent adjustment journals (`COGS <-> Inventory Asset`) preserving original journals, updates `transaction_items.cogs_paise`, and records `audit_logs` (`historical_cogs_adjustment`).
  2. Triggered automatically after `transactionsDal.ts` inbound/return postings, `mastersDal.ts` opening stock adjustments, and `advancedInventoryDal.ts` stock adjustments.
  3. `ItemsView.tsx`: Added `Opening Stock Date` input (`type="date"`) on the Stock tab, defaulting to local today and preserving existing opening movement dates on edit.
  4. `reportsDal.ts` (`getHistoricalCogsDiagnostics`): Audits inventory valuation vs. `Inventory Asset`, recalculated vs. posted COGS, missing/duplicate COGS adjustments, and cancelled-sale reversal consistency.


### Phase 9.3 — Purchase Return Valuation and Locked-Period COGS Adjustments (`Completed 2026-12-30`)
- **Status:** Implemented & Automated Test Verified (`tests/phase9_3_purchase_return_period_lock.test.cjs`).
- **Key Changes:**
  1. `transactionsDal.ts` (`purchase_return`): Credits `Inventory Asset` (`1200`) at inventory carrying value (WAC `totalCogsPaise`) and posts any Purchase Price Variance (`netProd - carryingPaise`) to `Purchase Account` (`5000`), keeping `Inventory Asset` reconciled with WAC across equal, higher, and lower supplier return prices.
  2. `inventoryDal.ts` (`reconcileHistoricalCogsForItem`): Explicitly rejects backdated movements that alter COGS for sales in locked accounting periods (`Locked-period COGS conflict`), rolling back the entire transaction atomically without partial stock or journal mutations.
  3. `reportsDal.ts` (`getPurchaseReturnDiagnostics`): Reports invoice net value, carrying cost removed, PPV, missing original links, duplicate return postings, and reversal consistency.


### Phase 10 — Real-World Application Validation (`Completed 2026-12-30`)
- **Status:** Security hardened, backup/recovery & 50k-txn performance benchmarked (`tests/phase10_backup_and_perf.test.cjs`), report published in `knowledge/PHASE10_VALIDATION_REPORT.md`.
- **Key Changes:**
  1. `electron/main.ts`: Added `sandbox: true`, `webSecurity: true`, `setWindowOpenHandler` deny, and `will-navigate` origin guard (`knowledge/security/security-audit.md`, `security-remediation.md`).
  2. `electron/db/schema.ts`: Added `idx_txn_date`, `idx_txn_items_txn`, and `idx_ledger_txn` indexes (fixing >70s GST return query bottleneck on 50k txns / 100k lines down to `6.90s`).
  3. **Release Blockers Noted:** `electron-builder` Windows installer packaging, Authenticode code signing, and interactive Playwright GUI click-through remain open before external distribution.


### Phase 10.7 — Release Blocker Closure (`Completed 2026-12-30`)
- **Status:** Performance, security, interactive CDP UAT, and unsigned NSIS Windows installer (`release/VyaparFlow Setup 0.1.0.exe`) completed.
- **Key Changes:** Added `listTransactions` SQL pagination (`1.25ms` for 50 rows on 50k txns), `InvoicePrintModal.tsx` `(null%)` tax fix, `database.ts` `db_file` path-traversal guard, `electron-builder` NSIS packaging config (`dist:win`), and interactive CDP UAT screenshots.
- **Open Blockers:** Authenticode code signing and clean-machine NSIS install/upgrade/uninstall QA remain `Not Verified`.


### Phase 10.8 — Release Candidate Verification (`Completed 2026-12-30`)
- **Status:** Completed and documented in [RELEASE_CANDIDATE_REPORT.md](file:///C:/Projects/billing/knowledge/RELEASE_CANDIDATE_REPORT.md).
- **Key Changes:** Added `TXN_LIST_PAGE` (`listTransactionsPage`) IPC & server-side pagination (`PAGE_SIZE = 100`) in `TransactionsView.tsx`, bounded `listTransactions` limits in `OrdersChallansView.tsx` and `PaymentsExpensesView.tsx`, added `tests/phase10_8_rc_verification.test.cjs` (50k-txn pagination, `atomicSaveDb` breakdown, small vs 50k invoice profiling), verified `release/win-unpacked/VyaparFlow.exe` startup/restart persistence in an isolated user-data dir, confirmed `0` prod vulnerabilities (`npm audit --omit=dev --json`), and reconciled `PHASE10_VALIDATION_REPORT.md`.
- **Open Blockers:** Authenticode code signing and clean-machine NSIS install/upgrade/uninstall QA remain `Not Verified`.


### Phase 10.9 — Final Release Readiness & Manual UAT (`Completed 2026-12-30`)
- **Status:** Completed and documented in [PHASE_10_9_FINAL_RELEASE_READINESS_REPORT.md](file:///C:/Projects/billing/knowledge/PHASE_10_9_FINAL_RELEASE_READINESS_REPORT.md).
- **Key Changes:** Resolved Phase 10.8 `fsyncMs` double-save accumulation discrepancy via 5x single-`atomicSaveDb()` profiling, added server-side `fromDate`/`toDate` + type filters and full-filtered CSV export to `TransactionsView.tsx`, verified packaged `VyaparFlow.exe` interactive workflows and restart persistence, verified isolated backup/restore + integrity/FK/TB/BS checks, and rebuilt `release/VyaparFlow Setup 0.1.0.exe` (`105,651,173` bytes).
- **Open Blockers:** Authenticode code signing and clean-machine NSIS install/upgrade/uninstall QA remain `Not Verified`.


### Phase 11.0 — Real-World Business Workflow Validation (`Completed 2026-12-30`)
- **Status:** Completed and documented in [PHASE_11_REAL_WORLD_VALIDATION_REPORT.md](file:///C:/Projects/billing/knowledge/PHASE_11_REAL_WORLD_VALIDATION_REPORT.md).
- **Key Changes:** Validated end-to-end synthetic Indian business workflows (`Kaveri Traders Pvt Ltd` + `UT Traders` for UTGST) in [phase11_business_workflows.test.cjs](file:///C:/Projects/billing/tests/phase11_business_workflows.test.cjs); discovered and fixed `P11-DEF-01` (RCM AP double-subtraction in `reportsDal.ts`); confirmed zero unexplained AR/AP/Inventory/GST/Trial Balance/Balance Sheet discrepancies.
- **Open Blockers:** Authenticode code signing and clean-machine NSIS install/upgrade/uninstall QA remain `Not Verified`.


### Phase 12.0 — Production Hardening and Release Blocker Closure (`Completed 2026-12-30`)
- **Status:** Completed and documented in [PHASE_12_PRODUCTION_HARDENING_REPORT.md](file:///C:/Projects/billing/knowledge/PHASE_12_PRODUCTION_HARDENING_REPORT.md).
- **Key Findings:** Verified `0` unexplained financial discrepancies via independent calculation (`verify_fin_p12.cjs`), verified zero `electron/` log leakage and `%APPDATA%` ACLs, documented SQLCipher vs BitLocker/EFS encryption evaluation (`NOT IMPLEMENTED`), confirmed `NotSigned` Authenticode status (`0` certs in store), and recommended **Controlled Pilot / Internal Distribution Only** (`62/62` tests passing, `0` prod vulnerabilities).
- **Open Blockers:** Authenticode code signing (`BLOCKED` pending cert) and clean-machine NSIS install/upgrade/uninstall QA (`NOT VERIFIED`) before public external release.


### Phase 13.0 — Pilot Readiness Gap Closure and Product Scope Finalization (`Completed 2026-12-30`)
- **Status:** Completed and documented in [PHASE_13_PILOT_READINESS_REPORT.md](file:///C:/Projects/billing/knowledge/PHASE_13_PILOT_READINESS_REPORT.md).
- **Key Changes:** Implemented P0 UI-driven Backup & Restore (`UtilitiesView.tsx`, `DatabaseManager.exportBackupToFile`/`inspectBackupFile`/`restoreBackupFromFile`, `BACKUP_*` IPC) with integrity checks, cross-company guard, and pre-restore safety backups (`tests/phase13_backup_restore_ui.test.cjs`); published [PRODUCT_FEATURE_GAP_MATRIX.md](file:///C:/Projects/billing/knowledge/PRODUCT_FEATURE_GAP_MATRIX.md), [PRODUCT_SCOPE_DECISIONS.md](file:///C:/Projects/billing/knowledge/PRODUCT_SCOPE_DECISIONS.md), and P1 designs in [NEXT_PHASE_ROADMAP.md](file:///C:/Projects/billing/knowledge/phase13/NEXT_PHASE_ROADMAP.md).
- **Recommendation:** Approved for **Phase 14 Controlled Real-Business Pilot**; Authenticode signing and clean-machine NSIS QA remain required before public release.


### Phase 14.0 — Controlled Real-Business Pilot (`Operational Package Ready — Live Pilot Pending`)
- **Status:** Pilot installer packaged (`npx electron-builder --win --x64`) and operational governance logs created in [PHASE_14_CONTROLLED_PILOT_REPORT.md](file:///C:/Projects/billing/knowledge/PHASE_14_CONTROLLED_PILOT_REPORT.md) and `knowledge/phase14/`.
- **Live Execution Status:** `NOT VERIFIED` / `BLOCKED` (awaiting real business selection, BitLocker-enabled pilot PC provisioning, 2–4 week live transaction/reconciliation execution, and qualified GST professional review).


### Phase 14.1 — Real Business Pilot Onboarding & Deployment (`Onboarding Package Ready — Live Execution Pending`)
- **Status:** Documented in [PHASE_14_1_ONBOARDING_READINESS_REPORT.md](file:///C:/Projects/billing/knowledge/PHASE_14_1_ONBOARDING_READINESS_REPORT.md) with 6 actionable deployment, security, onboarding, backup, daily SOP, and CA GST review checklists under `knowledge/phase14/`.
- **Readiness Decision:** Technical application is `READY WITH DOCUMENTED LIMITATIONS` (`63/63` tests passing, `VyaparFlow Setup 0.1.0.exe` `105,653,279` bytes); physical pilot onboarding remains `BLOCKED` / `NOT VERIFIED` until a real business owner and dedicated BitLocker-enabled Windows PC are available.


### Phase 15.0 — CSV / Excel Import & Data Migration System (`Implemented & Verified`)
- **Status:** Completed and documented in [PHASE_15_0_IMPORT_WIZARD_REPORT.md](file:///C:/Projects/billing/knowledge/PHASE_15_0_IMPORT_WIZARD_REPORT.md), [IMPORT_FORMAT_SPECIFICATION.md](file:///C:/Projects/billing/knowledge/phase15/IMPORT_FORMAT_SPECIFICATION.md), and [IMPORT_TEST_REPORT.md](file:///C:/Projects/billing/knowledge/phase15/IMPORT_TEST_REPORT.md).
- **Key Changes:** Implemented `.csv` & `.xlsx` parsing (`importParser.ts`), transactional `ImportDal` (`importDal.ts`) with `SAVEPOINT` nested transaction & single-flush `runAtomicBatch()`, IPC/preload (`IMPORT_*`), 8-step `ImportWizardModal.tsx` in `UtilitiesView.tsx`, and `tests/phase15_import_system.test.cjs` (`64/64` tests passing).


### Phase 15.1 — Import System Security & Financial Integrity Hardening (`Implemented & Verified`)
- **Status:** Completed and documented in [PHASE_15_1_IMPORT_HARDENING_REPORT.md](file:///C:/Projects/billing/knowledge/PHASE_15_1_IMPORT_HARDENING_REPORT.md), [IMPORT_SECURITY_TEST_REPORT.md](file:///C:/Projects/billing/knowledge/phase15/IMPORT_SECURITY_TEST_REPORT.md), and [IMPORT_ACCOUNTING_INTEGRITY_REPORT.md](file:///C:/Projects/billing/knowledge/phase15/IMPORT_ACCOUNTING_INTEGRITY_REPORT.md).
- **Key Changes:** Uninstalled `exceljs` (resolving `GHSA-2756-j7rr-9464` & `GHSA-w5hq-g745-h8pq` to **`0` prod vulnerabilities**), built zero-dependency native `node:zlib` `.xlsx` parser with ZIP-bomb/XXE/macro/external-formula/row-col-cell limits, added ambiguous duplicate rejection in `importDal.ts`, hardened required-mapping & double-submit guards in `ImportWizardModal.tsx`, and verified `64/64` tests + packaged `VyaparFlow.exe`.


### Phase 16.0 — Advanced Bulk Item Management (`Implemented & Verified`)
- **Status:** Completed and documented in [PHASE_16_0_BULK_ITEM_MANAGEMENT_REPORT.md](file:///C:/Projects/billing/knowledge/PHASE_16_0_BULK_ITEM_MANAGEMENT_REPORT.md), [BULK_ITEM_MANAGEMENT_SPECIFICATION.md](file:///C:/Projects/billing/knowledge/phase16/BULK_ITEM_MANAGEMENT_SPECIFICATION.md), and [BULK_ITEM_TEST_REPORT.md](file:///C:/Projects/billing/knowledge/phase16/BULK_ITEM_TEST_REPORT.md).
- **Key Changes:** Added additive `items.barcode`/`description`/`is_active`, paginated/filtered `listItemsPage` & `listFilteredItemIds`, `generateItemBarcode()`, atomic `previewBulkItemUpdate`/`executeBulkItemUpdate`, `BulkEditItemsModal.tsx`, bulk toolbar & CSV export/template in `ItemsView.tsx`, and `tests/phase16_bulk_items.test.cjs` (`65/65` tests passing).
