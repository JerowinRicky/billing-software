# Phase 11: Independent Expected Accounting Results

All calculations below are derived independently from the Phase 11 scenario ledger before querying VyaparFlow reports.

## 1. Inventory & COGS Independent Reconciliation (`I1`: Router X1)
1. `2026-04-01` Opening Stock: `10` units @ `₹1,000` = `₹10,000.00`
2. `2026-04-03` Backdated Purchase `P-02`: `+10` units @ `₹800` = `₹8,000.00` -> Pool: `20` units, `₹18,000.00` (`WAC = ₹900.00`)
3. `2026-04-05` Purchase `P-01`: `+10` units @ `₹1,200` = `₹12,000.00` -> Pool: `30` units, `₹30,000.00` (**`WAC = ₹1,000.00`**)
4. `2026-04-06` Sale `S-01`: `-5` units @ `₹1,000` -> COGS = `₹5,000.00` (initially `₹5,500.00`, adjusted `-₹500.00` by `reconcileHistoricalCogsForItem`) -> Pool: `25` units, `₹25,000.00`
5. `2026-04-09` Sale `S-03`: `-2` units @ `₹1,000` -> COGS = `₹2,000.00` -> Pool: `23` units, `₹23,000.00`
6. `2026-04-13` Sale Return `SR-01`: `+1` unit @ `₹1,000` -> COGS reversed `-₹1,000.00` -> Pool: `24` units, `₹24,000.00`
7. `2026-04-14` Purchase Return `PR-01`: `-2` units @ carrying `₹1,000` = `-₹2,000.00` (Supplier credit `₹2,400` -> `₹400.00` PPV to `Purchase Account`) -> Pool: `22` units, `₹22,000.00`
8. `2026-04-17` Export Sale `S-EXP`: `-2` units @ `₹1,000` -> COGS = `₹2,000.00` -> **Closing `I1`: `20` units (`WH-MAIN: 15`, `WH-BLR: 5`), Valuation = `₹20,000.00`**

## 2. Core Accounting Control Checks
- **Trial Balance:** `total_debit === total_credit` across all posted journals (`0` unbalanced journals).
- **Balance Sheet:** `is_balanced === true` (`Assets === Liabilities + Equity + Net Profit`).
- **AR Control (`1100`) Reconciliation:** `Accounts Receivable` ledger balance == Sum of customer party outstanding balances (`getControlAccountReconciliation().ar_unexplained_difference === 0`).
- **AP Control (`2100`) Reconciliation:** `Accounts Payable` ledger balance == Sum of supplier party outstanding balances (`ap_unexplained_difference === 0`).
- **Inventory Asset (`1200`) Reconciliation:** `Inventory Asset` ledger balance == Sum of item stock valuations (`getHistoricalCogsDiagnostics().valuation_mismatches.length === 0`).
- **GST Reconciliation:**
  - `RCM GST Payable` (`2320`) == `₹0` after Electronic Cash Ledger offset (`₹100` deposited & offset).
  - `RCM ITC Clearing` (`1320`) == `₹0` after RCM offset releases `₹100` to `Input GST Credit` (`1300`).
  - `Output Cess Payable` (`2310`) == `₹24.00` (`2400` paise).
