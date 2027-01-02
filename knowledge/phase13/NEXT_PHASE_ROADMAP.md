# Phase 13.0: Next-Phase Roadmap & P1 Implementation Designs

## 1. P1 Design: CSV/Excel Import Workflow (Parties, Suppliers, Items, Opening Inventory)
- **Step 1 (Parse & Column Mapping):** User selects `.csv`/`.xlsx` -> IPC parses headers -> UI maps columns to `SavePartyInput` / `SaveItemInput`.
- **Step 2 (Dry-Run Validation & Preview):**
  - Validate required fields (`name`, `type`, `unit`, `gstin` Mod-36 checksum, `hsn_sac` 4/6/8 digits, `opening_date` `YYYY-MM-DD`).
  - Detect duplicates against existing DB (`name` / `gstin` / `sku`) and within the import file; **never silently overwrite** existing records (require explicit `Skip` or `Reject` policy).
  - Display preview table with row-level pass/error status and downloadable Error Report CSV.
- **Step 3 (Transactional Import):** Execute all valid rows inside a single SQLite `BEGIN TRANSACTION ... COMMIT` under `withWriteLock()` (full `ROLLBACK` on any failure). Opening stock rows must post explicit `opening_date` stock movements and `Inventory Asset <-> Opening Balance Equity` journals via `MastersDal.saveItem()`.

## 2. P1 Design: Year-End Closing Workflow
- **Preconditions:** Validate FY start/end dates, confirm no `draft` transactions remain in the closing FY, run `getTrialBalance()`, `getControlAccountReconciliation()`, and `getReconciliationDiagnostics()`.
- **Closing Journal (`fy_key`):** Transfer net P&L (`Sales`, `Purchases`, `COGS`, `Operating Expenses`) to `Retained Earnings / Capital` (`3000`) on the FY end date; carry forward Balance Sheet accounts (`Assets`, `Liabilities`, `Equity`) as opening balances for the next FY.
- **Safeguards:** Idempotency key `year_close:<fy_key>` prevents duplicate closing; lock the closed FY (`lockAccountingPeriod`); reversal requires explicit unlock + reason + compensating reversal journal recorded in `audit_logs`.
- **Governance:** Do not enable automated closing journals until independently reviewed by a qualified CA.

## 3. Recommended Post-Pilot Sequence
1. **External Release Prerequisites:** Authenticode code signing + clean-machine NSIS install/upgrade/uninstall QA + physical thermal printer QA.
2. **Phase 14 (Controlled Pilot):** Deploy signed or internal-pilot build on BitLocker-enabled Windows PCs with manual Backup/Restore in `UtilitiesView`.
3. **Phase 15 (Post-Pilot P1):** CSV/Excel Import Wizard + CA-reviewed Year-End Closing.
4. **Phase 16 (Post-Pilot P2):** Multi-Firm, Bill-Wise/Item/Party P&L, GSTR-9, Loan Accounts, Passcode Lock.
