# VyaparFlow Feature Gap Analysis

> **Reference:** VyaparApp (`Vyaparapp/39.1.0`)  
> **Target:** VyaparFlow (`c:\Projects\billing`, clean-room Electron + React + TypeScript + `sql.js`)  
> **Master Implementation Roadmap:** [VYAPARFLOW_MASTER_ROADMAP.md](file:///C:/Projects/billing/knowledge/VYAPARFLOW_MASTER_ROADMAP.md)

## 1. Implemented in VyaparFlow (Parity Achieved)
| Area | VyaparFlow Status | Notes |
|---|---|---|
| **Desktop Shell** | Implemented | Top menu bar, collapsible dark sidebar, `Open Anything (Ctrl+F)`, editable business header |
| **Multi-Company** | Implemented | `registry.sqlite` + per-company `.sqlite` files, Switch/Create/Edit Company modal |
| **Home Quick-Sale + Live Preview** | Implemented | Split-pane Quick Sale form + live Tax Invoice preview card |
| **Parties & Ledgers** | Implemented | Customer/Supplier/Both CRUD, GSTIN, state code, opening balance, Party Ledger statement |
| **Items & Inventory** | Implemented | Products/Services, categories, HSN/SAC, SKU, tax slabs, stock adjustments + history, low-stock alerts |
| **Sales, Estimates, Purchases & Returns** | Implemented | Itemized builder, CGST+SGST vs IGST, 1-click Estimate-to-Sale, Sale/Purchase Returns |
| **Payments & Expenses** | Implemented | Payment In/Out (with party balance & ledger updates), Business Expenses |
| **Print & PDF Export** | Implemented | A4 Tax Invoice preview, `window.print()` (`@media print`), native `printToPDF` Save PDF |
| **Reports & GST** | Implemented | Daybook, Stock Summary, Profit & Loss / Balances, GSTR-1 / 2 / 3B summary + CSV export |

## 2. Gaps / Future Modules (Present in VyaparApp, Not Yet in VyaparFlow)
1. **Authentication & User Accounts:** Login (`FTLogin.html`), multi-user sync, role permissions.
2. **Additional Transaction Types:** Delivery Challan, Sale Order, Purchase Order, Fixed Assets, Loan Accounts, Cheques.
3. **Extended GST / Tax Reports:** GSTR-9 / 9A, VAT Report, Item-wise P&L, Discount Report, Audit Trails.
4. **Hardware & Printing:** Direct silent/thermal ESC/POS printing (`electron-printer`) and barcode scanner (`serialport`).
5. **Cloud & Growth Integrations:** Online Store, WhatsApp Bulk Share, Bank Reconciliation (import bank statements), Tally Sync, Google Drive Auto-Backup, E-Invoicing / EDC POS.
6. **Utilities:** Bulk CSV/Excel import for Items & Parties, Close Financial Year / Close Book, Recycle Bin.

## 3. Detailed Module Specs (`knowledge/modules/`)
- [parties.md](file:///C:/Projects/billing/knowledge/modules/parties.md)
- [items.md](file:///C:/Projects/billing/knowledge/modules/items.md)
- [sales.md](file:///C:/Projects/billing/knowledge/modules/sales.md)
- [purchase-expenses.md](file:///C:/Projects/billing/knowledge/modules/purchase-expenses.md)
- [cash-bank.md](file:///C:/Projects/billing/knowledge/modules/cash-bank.md)
- [reports.md](file:///C:/Projects/billing/knowledge/modules/reports.md)
- [settings.md](file:///C:/Projects/billing/knowledge/modules/settings.md)
- [utilities.md](file:///C:/Projects/billing/knowledge/modules/utilities.md)
- [sync-backup.md](file:///C:/Projects/billing/knowledge/modules/sync-backup.md)
- [grow-business.md](file:///C:/Projects/billing/knowledge/modules/grow-business.md)

## 4. Recommended Next Priorities for VyaparFlow
1. **Import Parties & Items (CSV)** in `Utilities`
2. **Sale Order / Purchase Order / Delivery Challan** in `Sale` & `Purchase`
3. **Item-wise P&L & GSTR-9** in `Reports`
4. **Thermal Receipt (58mm/80mm) Print Template** in `InvoicePrintModal`
