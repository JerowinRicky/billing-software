# Phase 11: Defect Register

| ID | Affected Module | Severity | Expected Value | Actual Value (Before Fix) | Root Cause | Resolution | Status |
|---|---|---|---|---|---|---|---|
| `P11-DEF-01` | `electron/db/reportsDal.ts` (`getControlAccountReconciliation`) | **High** | `ap_unexplained_difference = ₹0.00` for RCM purchases (`P-RCM-1`, `₹2,000` taxable, `₹100` RCM GST) | `ap_unexplained_difference = ₹100.00` | `transactionsDal.ts` already subtracts `tax_paise + cess_paise` when storing `balance_due_paise` on RCM purchases (`supplierBalanceDuePaise`). `reportsDal.ts` subtracted `tax_paise + cess_paise` a **second time**, understating `ap_subledger` by `₹100.00`. | Removed the duplicate `is_rcm = 1` tax subtraction in `getControlAccountReconciliation()` (`WHEN txn_type = 'purchase' THEN balance_due_paise`). Verified in `tests/phase11_business_workflows.test.cjs`. | **Fixed & Verified** |
