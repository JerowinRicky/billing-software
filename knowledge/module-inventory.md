# Module Inventory — VyaparApp (Reference)

> **Evidence Basis:** Live sidebar navigation (`vyapar-live-home.png`) + `app.asar` bundle/directory inventory (`4,480` files, `528` directories).

## 1. Live Sidebar Modules (Verified Visually)
| Sidebar Item | Type | Observed Sub-features / Purpose |
|---|---|---|
| `Open Reports` / `Open Anything (Ctrl+F)` | Quick Launcher | Command/search bar at top of sidebar |
| `Home` | Primary Screen | First-sale / quick-sale builder + live invoice preview |
| `Parties` (`v`) | Expandable | Customers & Suppliers, Party statements/ledgers |
| `Items` (`+`) | Direct + Quick Add | Products & Services, stock, categories, HSN/SAC |
| `Sale` (`v`) | Expandable | Sale Invoices, Estimates/Quotations, Payment In, Sale Returns |
| `Purchase & Expense` (`v`) | Expandable | Purchase Bills, Payment Out, Expenses, Purchase Returns |
| `Grow Your Business` (`v`) | Expandable | Online Store, WhatsApp/Marketing, Loyalty/Network |
| `Cash & Bank` (`v`) | Expandable | Cash in Hand, Bank Accounts, Bank Reconciliation |
| `Reports` | Primary Screen | Financial, GST/VAT, Stock, Party, and Transaction reports |
| `Sync, Share & Backup` (`v`) | Expandable | Multi-user sync, local/Drive backup, Tally sync |
| `Utilities` (`v`) | Expandable | Data import, bulk item updates, close book |
| `Settings` | Primary Screen | App, tax, invoice, print, and company settings |
| `Plans & Pricing` | Primary Screen | Trial/subscription status (`Get Vyapar Premium`) |
| `My Company` (`>`) | Footer Switcher | Switch/manage companies |

## 2. Static `app.asar` Feature Bundles (Verified in Inventory)
- **Billing & Logic (`BizLogic`):** `AccountInfo`, `AuditTrails`, `estimate-proforma`, `PaymentTransactionHelper`, `E-Invoicing` (`features/e-invoicing`)
- **Inventory & Store:** `Items_jsx`, `ProductDetailsContainer`, `stock-transfer-listing`, `manufacturingConsumptionReport`, `BarcodeDAL`
- **Reports (`components/reports/*`):** `GSTR1`, `GSTR2`, `GSTR3`, `GSTR9`, `GSTR9A`, `VatReport`, `TaxRateReport`, `ProfitAndLossReportComponent`, `BalanceSheetNew`, `TrialBalance`, `AccountStatement`, `TransactionSummary`, `StockSummary`, `LowStockSummary`, `ItemWiseProfitAndLoss`, `DiscountReport`, `OrderTxnReport`, `ExpenseCategoryReport`
- **Extensions & Integrations:** `bank-reconciliation`, `manage-companies`, `multi-currency`, `loyaltyPoints`, `onlineStore`, `EDCPayments`, `WhatsAppBulkShare`, `fixedAsset`, `syncTallyData.html`
