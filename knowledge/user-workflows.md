# User Workflows — VyaparApp (Reference)

> **Safety Rule:** All workflows were documented via passive live inspection and static bundle analysis without submitting transactions or modifying production data.

## 1. Authentication & Company Initialization
1. App launches `FTLogin.html` (`User Login`).
2. User logs in manually; Electron transitions the renderer to `Index1.html` (`VyaparApp`).
3. Company context is loaded from local SQLite; user can edit business name from the top bar (`Enter Business Name`) or switch companies via `My Company >` (`SwitchCompany.html`).

## 2. First Sale / Quick Invoice Workflow (Observed Live)
1. On `Home`, user enters `Customer Name*` under **Bill To**.
2. User verifies/edits `Invoice Number` and `Invoice Date`.
3. User clicks `+ Add Sample Item` (or enters item details) and enters `Invoice Amount*` and `Received` amount.
4. `Balance` (`Invoice Amount - Received`) and the right-hand **Tax Invoice** preview update dynamically.
5. `Create Your First Invoice` becomes enabled once required fields are valid.

## 3. Master Data Workflows (Inferred from `app.asar` Bundles)
- **Parties:** Manage customers/suppliers, GSTIN/state, opening balances, and view `AccountStatement` / party ledger.
- **Items & Inventory:** Create products/services (`Items_jsx`), assign categories (`ItemCategoryCache`), set HSN/SAC & tax rates, and track stock via `StockDetailReport` / `LowStockSummary`.

## 4. Reporting & Compliance Workflows (Inferred from `app.asar` Bundles)
- **Financial Reports:** Generate `ProfitAndLossReport`, `BalanceSheetNew`, `TrialBalance`, and `TransactionSummary`.
- **GST/VAT Reports:** Generate `GSTR1`, `GSTR2`, `GSTR3`, `GSTR9`/`9A`, `TaxRateReport`, and `VatReport`.
- **Printing & Export:** Preview invoices/reports via `PreviewPdfDialog` (`NumberOfCopiesPopUp`) and print via `@thesusheer/electron-printer`.
