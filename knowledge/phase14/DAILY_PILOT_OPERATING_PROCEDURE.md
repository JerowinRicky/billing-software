# Phase 14.1: Daily Pilot Operating Procedure

**Rule:** Keep the business's existing billing/accounting system running in parallel as fallback throughout the 2–4 week pilot.

| Frequency | Task | Performer | Verifier | VyaparFlow Screen / Check |
|---|---|---|---|---|
| **Continuous** | Record Sales Invoices, Cash/Credit, Discounts, Returns, Credit Notes | Billing Operator | Store Manager | `Sales` / `InvoicePrintModal` |
| **Continuous** | Record Supplier Purchases, Expenses, Purchase Returns | Billing Operator | Accountant | `Purchases` / `Payments & Expenses` |
| **Continuous** | Record Customer Receipts, Supplier Payments, Advances, Reversals | Billing Operator | Accountant | `Payments & Expenses` / `Cash & Bank` |
| **Continuous** | Record Stock Adjustments & Inter-Warehouse Transfers | Inventory Staff | Store Manager | `Items` / `Warehouses` / `Stock Transfers` |
| **End of Day** | Verify Cash & Bank Balances against physical cash & bank portal | Billing Operator | Business Owner | `Cash & Bank` |
| **End of Day** | Review Customer & Supplier Outstanding vs. existing system | Accountant | Business Owner | `Reports -> Party Outstanding` |
| **End of Day** | Review Inventory Qty, Valuation, Trial Balance & Balance Sheet | Accountant | Business Owner | `Reports -> Stock Summary / TB / BS / Integrity & Audit` |
| **End of Day** | Create Daily Backup (**Utilities -> Create Backup**) & copy to encrypted USB/secondary folder | Billing Operator | Business Owner | `Utilities -> Create Backup` (log in `BACKUP_MONITORING_LOG.md`) |
