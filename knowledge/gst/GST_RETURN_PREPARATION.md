# GST Return Preparation & Reconciliation Specification (Phase 8.3.3)

**Verification Date:** 2026-12-30  
**Schema Version:** v15  
**Portal JSON Schema Target:** GSTR-1 Offline JSON `GST3.1.6` (refer to [GST Portal Offline Tools](https://www.gst.gov.in/) and [CBIC GST](https://www.cbic-gst.gov.in/))

---

## 1. Architecture & Data Integrity Principles

- **Backend Engine:** `electron/db/gstReportsDal.ts` (`GstReportsDal`) + `shared/gstReports.ts`.
- **Persisted Tax Authority:** Aggregates strictly from saved `transactions` and `transaction_items` integer-paise columns (`cgst_paise`, `sgst_paise`, `utgst_paise`, `igst_paise`, `cess_paise`, `tax_classification`, `place_of_supply_state_code`, `supply_type`). Never recalculates historical invoices from current item master rates.
- **Exclusions:** `draft` and `cancelled` transactions are excluded from tax totals (`cancelled` documents are counted in GSTR-1 Table 13 `doc_iss.cancel`).
- **Preparation vs Filing:** Local statuses are `not_prepared`, `prepared`, `validation_errors`, `ready_for_review`, and `exported`. VyaparFlow never marks a return as `Filed` or `Accepted` without live GSTN integration.

---

## 2. GSTR-1 Section Mapping

| GSTR-1 Table | Source Filter | Notes |
|---|---|---|
| **4A/6B (B2B / SEZ)** | Registered recipient (`15`-char GSTIN), domestic taxable (`R`) or SEZ (`SEWP` / `SEWOP`) | Grouped by recipient `ctin` |
| **5 (B2CL)** | Inter-state unregistered `sale` with `total_paise > ₹1,00,000` | Reflects revised ₹1L threshold |
| **7 (B2CS)** | Intra-state unregistered + inter-state unregistered `<= ₹1,00,000` | Aggregated by `sply_ty`, `pos`, `rate_percent` with `txn_ids` traceability |
| **6A (EXP)** | `export_goods` / `export_services` (`WPAY` vs `WOPAY`) | Includes shipping bill & FX metadata |
| **9B (CDNR / CDNUR)** | Outward `sale_return`, `credit_note`, `debit_note` | Excludes `commercial_no_tax` & Sec. 34-ineligible notes (`commercial_notes` tracked separately) |
| **8 (NIL)** | `nil_rated`, `exempt`, `non_gst` outward lines | Split by `INTRA` / `INTER` |
| **12 (HSN)** | Outward `transaction_items` | Net of returns/GST credit notes |
| **13 (DOC_ISS)** | All non-draft outward documents in period | Sequential `from` / `to` / `totnum` / `cancel` / `net_issue` |

---

## 3. GSTR-3B Section Mapping

- **Table 3.1:** `3.1(a)` outward taxable, `3.1(b)` zero-rated, `3.1(c)` nil/exempt, `3.1(d)` inward RCM, `3.1(e)` non-GST.
- **Table 4 (ITC):**
  - `4(A)(2)` Import of services RCM & `4(A)(3)` Other inward RCM: populated **only** from `rcm_settlements` actually offset via `GST Electronic Cash Ledger` in the period (Sec. 16(2)(c)).
  - `4(A)(5)` Forward-charge ITC (regular taxpayers only), `4(B)` Purchase Return / Credit Note ITC reversals, `4(C)` Net ITC, `4(D)` Ineligible / Blocked ITC.
- **Table 5:** Exempt/Nil-rated and Non-GST inward supplies.
- **Table 6:** Tax liability, eligible ITC, RCM cash required, Electronic Cash Ledger deposits (`gst_cash_ledger_deposits`), and recorded RCM offsets (`user_recorded_unverified`).

---

## 4. Known Limitations & Manual Verification Steps

1. **No Live GSTN / IMS Integration:** Return JSON (`GSTR-1`), CSV, Excel (`.xls`), and Print/PDF summaries must be manually reviewed and uploaded on `gst.gov.in`.
2. **GSTR-2B / IMS Matching:** Inward ITC in Table 4(A)(5) reflects book purchases; reconcile against GSTR-2B on the GST Portal before filing.
3. **Previous-Period Notes:** Notes referencing an `original_txn_id` from an earlier period raise a `PREVIOUS_PERIOD_NOTE` warning for manual verification against Section 34(2) deadlines.


---

## 5. Phase 8.3.3.1 Audit & Hardening (`2026-12-30`)

- **JSON Schema Verification Status (`unverified_local_draft`):** Because an official GSTN JSON Schema file was not downloaded/validated locally via JSON Schema validator, the export is explicitly labeled `unverified_local_draft` (not `GST3.1.6`-verified) and enforces the **5 MB** (`5 * 1024 * 1024` bytes) GST Portal single-file upload size limit ([GST Portal Offline Tools](https://www.gst.gov.in/)).
- **Historical B2CL Threshold (Notif. 12/2024-CT):** Uses `> ₹2,50,000` invoice value prior to `2024-08-01` and `> ₹1,00,000` invoice value from `2024-08-01` onwards.
- **May 2025 Table 12 HSN Bifurcation:** Return periods `>= 2025-05-01` separate Table 12 into `hsn_b2b` (Table 12A) and `hsn_b2c` (Table 12B).
- **GSTR-3B Table 4(A)(5) & GSTR-2B Limitation:** Marked `books_only_pending_2b_reconciliation` with explicit `GSTR2B_NOT_IMPORTED` warning and `Purchase Register vs GSTR-2B` (`missing_data`) reconciliation row.
- **Deferred GSTR-1 Sections:** Table 11A/11B (Advances), Table 9A/9C/10 (Amendments), and Table 14/15 (E-Commerce Operator supplies) are explicitly listed as deferred.
