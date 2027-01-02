# Phase 14.1: GST Professional Review Checklist

**Important:** VyaparFlow is a local accounting and GST return-preparation tool. It **does NOT** provide live GSTN portal integration, e-Invoice IRP submission, e-Way Bill generation, or automated Rule 37A portal verification. Do **not** file statutory returns without independent review by a qualified GST professional (CA / GST Practitioner).

| # | Review Area | VyaparFlow Screen / Output | Reviewer | Status |
|---|---|---|---|---|
| 1 | Tax Rates & HSN/SAC Classifications (`taxable`, `exempt`, `nil_rated`, `non_gst`) | `Items` / `Settings -> Tax Rates` | Qualified GST Professional | `PENDING` |
| 2 | GSTIN Checksum & Place-of-Supply (`CGST+SGST` vs `UTGST` vs `IGST`) | `Sales` / `Purchases` / `InvoicePrintModal` | Qualified GST Professional | `PENDING` |
| 3 | Reverse Charge Mechanism (`RCM-GTA-5`, `RCM GST Payable`, Electronic Cash Ledger offset) | `Purchases` / `GST Reports` | Qualified GST Professional | `PENDING` |
| 4 | Input Tax Credit Eligibility & Blocked Credits (`Sec. 17(5)`) | `Purchases` / `GSTR-3B Table 4` | Qualified GST Professional | `PENDING` |
| 5 | Credit & Debit Notes (`Sec. 34` GST vs Commercial Notes) | `Sales` / `Purchases` / `GSTR-1 Table 9B` | Qualified GST Professional | `PENDING` |
| 6 | GSTR-1 Preparation (`unverified_local_draft` JSON / CSV / Excel) | `GST Reports -> GSTR-1` | Qualified GST Professional | `PENDING` |
| 7 | GSTR-3B Preparation (`books_only_pending_2b_reconciliation`) | `GST Reports -> GSTR-3B` | Qualified GST Professional | `PENDING` |
| 8 | GSTR-2B Import & ITC Reconciliation (`matched`, `possible_match`, `missing_in_books`) | `GST Reports -> GSTR-2B Import & ITC` | Qualified GST Professional | `PENDING` |
| 9 | Export / SEZ (`LUT/Bond` vs `IGST Paid`, Shipping Bill, FX) | `Sales` / `GSTR-1 Table 6A` | Qualified GST Professional | `PENDING` |
