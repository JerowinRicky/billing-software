# Clean-Room Billing & Accounting Desktop App Specification

> **Workspace:** `c:\Projects\billing`  
> **Target Stack:** Electron + React + TypeScript + SQLite (`better-sqlite3`)  
> **Reference Architecture (Observed from `C:\Users\Administrator\AppData\Local\Programs\Vyaparapp\resources\app.asar`):**  
> Electron desktop shell, multi-company local SQLite database with DAL + query-builder layer, typed IPC bridge, in-memory domain caches, React + TypeScript UI with data grids and PDF/thermal print preview.

---

## 1. High-Level Architecture

```
c:\Projects\billing\
├── electron/                  # Electron Main Process & Preload
│   ├── main.ts                # App lifecycle, BrowserWindow, multi-company DB switching
│   ├── preload.ts             # Typed contextBridge IPC API
│   ├── ipc/                   # Domain IPC handlers (billing, items, parties, reports, company)
│   └── db/                    # SQLite connection, migrations, DAL & QueryBuilder
├── src/                       # React + TypeScript Renderer
│   ├── app/                   # Router, layout, navigation sidebar, company switcher
│   ├── store/                 # State & domain caches (Parties, Items, TaxRates, Settings)
│   ├── features/
│   │   ├── dashboard/         # KPIs, cash/bank summary, recent transactions, low-stock alerts
│   │   ├── billing/           # Sales Invoice, Purchase Bill, Estimate/Proforma, Payment In/Out
│   │   ├── items/             # Products/Services, Categories, Stock Adjustments, Barcode/SKU
│   │   ├── parties/           # Customers & Suppliers, Party Ledger, Opening Balances
│   │   ├── accounting/        # Chart of Accounts, Cash/Bank, Expenses, Journal/Close Book
│   │   └── reports/           # P&L, Balance Sheet, Trial Balance, GSTR-1/2/3B, Stock Summary
│   └── components/            # Shared UI (DataGrid, PDF/Print Preview, Modal, Form controls)
├── shared/                    # Shared TypeScript types, IPC channel constants, tax/math utilities
└── knowledge/                 # Architecture & module specs
```

---

## 2. Core Data Model (SQLite Schema Overview)

| Table | Purpose | Key Columns |
|---|---|---|
| `companies` | Multi-company profile & fiscal settings | `id`, `name`, `gstin`, `address`, `state_code`, `currency`, `fy_start`, `db_path` |
| `parties` | Customers & Suppliers | `id`, `name`, `type` (`customer` \| `supplier` \| `both`), `phone`, `email`, `gstin`, `state_code`, `opening_balance`, `balance_type`, `credit_limit` |
| `item_categories` | Item grouping | `id`, `name`, `parent_id` |
| `items` | Products & Services | `id`, `type` (`product` \| `service`), `name`, `sku`, `hsn_sac`, `category_id`, `unit`, `sale_price`, `purchase_price`, `tax_rate_id`, `opening_stock`, `current_stock`, `min_stock` |
| `tax_rates` | GST / VAT / Tax slabs | `id`, `name`, `rate_percent`, `cgst_percent`, `sgst_percent`, `igst_percent` |
| `transactions` | Invoices, Bills, Estimates, Payments | `id`, `txn_type` (`sale` \| `purchase` \| `estimate` \| `sale_return` \| `purchase_return` \| `payment_in` \| `payment_out` \| `expense`), `txn_number`, `txn_date`, `party_id`, `subtotal`, `discount_amount`, `tax_amount`, `round_off`, `total_amount`, `paid_amount`, `balance_due`, `status`, `notes` |
| `transaction_items` | Line items for invoices/bills | `id`, `transaction_id`, `item_id`, `description`, `qty`, `unit_price`, `discount_percent`, `tax_rate_id`, `tax_amount`, `line_total` |
| `stock_movements` | Inventory audit trail | `id`, `item_id`, `transaction_id`, `qty_delta`, `unit_cost`, `movement_date`, `reason` |
| `ledger_entries` | Double-entry / party & account ledger | `id`, `account_id`, `party_id`, `transaction_id`, `entry_date`, `debit`, `credit`, `narration` |
| `accounts` | Chart of Accounts (Cash, Bank, Income, Expense, Assets, Liabilities) | `id`, `name`, `group_type`, `opening_balance`, `current_balance` |

---

## 3. Module-by-Module Build Roadmap

We will build and verify one module at a time in the following order:

### Phase 1: Project Foundation & Shell
- [ ] **1.1 App Scaffold:** Electron + Vite + React + TypeScript + `better-sqlite3` + Tailwind/CSS setup in `c:\Projects\billing`.
- [ ] **1.2 Database & Migration Engine:** SQLite initialization, schema migrations, WAL mode, and typed IPC bridge (`preload.ts` + `ipc/`).
- [ ] **1.3 App Shell & Company Management:** Left navigation sidebar, top bar, Company Profile / Switch Company modal, and Dashboard skeleton.

### Phase 2: Master Data — Items & Parties
- [ ] **2.1 Tax & Unit Masters:** Configurable GST/tax slabs (0%, 5%, 12%, 18%, 28%) and units (PCS, KG, BOX, LTR, etc.).
- [ ] **2.2 Items & Inventory:** Create/edit products & services, categories, HSN/SAC codes, SKU/barcode, stock-in/out adjustments, and low-stock alerts.
- [ ] **2.3 Parties (Customers & Suppliers):** Create/edit parties, GSTIN & state code (for intra-state CGST/SGST vs. inter-state IGST), opening balance, and Party Statement / Ledger view.

### Phase 3: Core Billing & Invoicing
- [ ] **3.1 Sales Invoice:** Itemized invoice builder, auto tax calculation (CGST+SGST vs. IGST), discounts, round-off, partial/full payment, and automatic stock & party balance updates.
- [ ] **3.2 Estimates / Proforma & Quotations:** Create estimates and convert them to Sales Invoices in one click.
- [ ] **3.3 Purchase Bills & Returns:** Record supplier bills, Sale Return (Credit Note), Purchase Return (Debit Note), and stock/ledger reversals.
- [ ] **3.4 Payment In / Payment Out & Expenses:** Record payments linked to open invoices/bills, plus standalone business expenses.
- [ ] **3.5 Print & PDF Preview:** Clean A4 invoice & thermal receipt preview with print/export to PDF.

### Phase 4: Financial & GST/Tax Reports
- [ ] **4.1 Sales, Purchase & Daybook Reports:** Date-range filtering, party/item filters, and CSV/PDF export.
- [ ] **4.2 Stock Reports:** Stock Summary, Low Stock Summary, Item-wise Profit & Loss, Stock Detail ledger.
- [ ] **4.3 Financial Statements:** Trial Balance, Profit & Loss (P&L), and Balance Sheet derived from `ledger_entries` & `accounts`.
- [ ] **4.4 GST Reports:** GSTR-1 (Outward Supplies), GSTR-2/3B summary, and Tax Rate Report.

---

## 4. Clean-Room & Verification Rules
- All code is written from scratch in TypeScript/React/SQLite—no proprietary code or assets copied from third-party binaries.
- Every phase must pass TypeScript typecheck (`tsc --noEmit`), build, and SQLite/UI verification before moving to the next module.
