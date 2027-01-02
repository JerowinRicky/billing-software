# VyaparFlow Product Feature Gap Matrix (Phase 13.0)

**Date:** 2026-12-30 | **Version:** `0.1.0`  
Statuses: `IMPLEMENTED AND VERIFIED`, `IMPLEMENTED BUT PARTIALLY VERIFIED`, `NOT IMPLEMENTED`, `DEFERRED BY PRODUCT DECISION`, `BLOCKED BY EXTERNAL DEPENDENCY`.

| # | Module | Feature Area | Status | Notes / Missing Feature Impact (Purpose, Complexity, Accounting/Security, Priority) |
|---|---|---|---|---|
| 1 | **Shell & Multi-Company** | Multi-Company Switch/Create/Edit, `Ctrl+F` Quick-Jump | `IMPLEMENTED AND VERIFIED` | Multi-Firm within 1 company (`NOT IMPLEMENTED`, Low-Med complexity, post-pilot), Shortcuts Modal & Zoom (`DEFERRED BY PRODUCT DECISION`) |
| 2 | **Dashboard & Quick Sale** | KPIs, Trend Charts, Alerts, Quick Sale + Preview | `IMPLEMENTED AND VERIFIED` | `DashboardView.tsx`, `getDashboardAnalytics` |
| 3 | **Parties** | 3-Tab Party Modal, GSTIN, Opening Date, Credit Limit, Ledger | `IMPLEMENTED AND VERIFIED` | `PartiesView.tsx`, `mastersDal.ts` |
| 4 | **Items & Inventory** | 2-Tab Item Modal, Assign Code, Multi-WH, Transfers, Counts, Batch/FEFO, WAC | `IMPLEMENTED AND VERIFIED` | `ItemsView.tsx`, `WarehousesView.tsx`, `inventoryDal.ts`, `advancedInventoryDal.ts` |
| 5 | **Sales** | Invoices, Returns, Credit/Debit Notes, Orders, Challans, Paginated/Filtered CSV | `IMPLEMENTED AND VERIFIED` | Dedicated POS & Proforma (`DEFERRED BY PRODUCT DECISION`, post-pilot) |
| 6 | **Purchase & Expenses** | Bills, Orders, Returns (PPV), Expenses, RCM, Blocked ITC | `IMPLEMENTED AND VERIFIED` | `TransactionsView.tsx`, `OrdersChallansView.tsx`, `PaymentsExpensesView.tsx` |
| 7 | **Cash & Bank** | Bank CRUD, Transfers, Cheque Clear/Bounce/Reissue, GST Cash Ledger | `IMPLEMENTED AND VERIFIED` | Loan Accounts (`NOT IMPLEMENTED`, Medium complexity, P2 post-pilot) |
| 8 | **Reports** | Daybook, GL, TB, P&L, BS, Cash Flow, Aging, Due Date, FY, Diagnostics, GST | `IMPLEMENTED AND VERIFIED` | GSTR-9, Bill-Wise Profit, Item/Party P&L, Discount Report (`DEFERRED BY PRODUCT DECISION`, post-pilot) |
| 9 | **Settings** | GST Config, Tax Rates, FY Boundaries, Period Locks, Negative Stock Policy | `IMPLEMENTED AND VERIFIED` | Passcode Lock (`DEFERRED BY PRODUCT DECISION`, post-pilot; OS login/BitLocker used for pilot) |
| 10 | **Utilities** | Backup & Restore UI, Integrity Diagnostics, Period Audit | `IMPLEMENTED AND VERIFIED` | CSV/Excel Import & Year-End Closing (`NOT IMPLEMENTED`, P1 designed in `NEXT_PHASE_ROADMAP.md`); Bulk Update, Barcode, Tally (`DEFERRED BY PRODUCT DECISION`) |
| 11 | **Backup & Restore** | UI Save/Open Dialogs, Integrity Check, Cross-Company Guard, Safety Backup | `IMPLEMENTED AND VERIFIED` | Cloud Backup / Sync (`DEFERRED BY PRODUCT DECISION`, local-first architecture) |
| 12 | **GST** | CGST/SGST/UTGST/IGST, Cess, Exports/SEZ, RCM, GSTR-1/3B/2B | `IMPLEMENTED BUT PARTIALLY VERIFIED` | Live GSTN APIs & external official JSON schema validation (`BLOCKED BY EXTERNAL DEPENDENCY` — GSTN credentials/portal) |
| 13 | **Security** | Sandbox, Context Isolation, Nav Guards, Path Traversal, Param SQL, `0` Audit Vulns | `IMPLEMENTED AND VERIFIED` | Encryption at rest (`DEFERRED BY PRODUCT DECISION` — BitLocker + `%APPDATA%` ACLs for pilot; SQLCipher post-pilot) |
| 14 | **Install & Distribution** | NSIS Installer Build (`VyaparFlow Setup 0.1.0.exe`) | `BLOCKED BY EXTERNAL DEPENDENCY` | Authenticode signing (`BLOCKED` pending cert) & Clean-machine NSIS lifecycle (`IMPLEMENTED BUT PARTIALLY VERIFIED` / `NOT VERIFIED` on clean VM) |
