# GSTR-2B Import and ITC Reconciliation (Phase 8.3.4)

**Verification Date:** 2026-12-30  
**Schema Version:** v16  

---

## 1. Official GSTR-2B Format & Supported Files

- **Supported Format:** Official GST Portal **GSTR-2B JSON** (`data.docdata` or root `docdata` with `gstin`, `rtnprd`, `gendt`, `b2b`, `b2ba`, `cdnr`, `cdnra`, `isd`, `isda`, `impg`, `impgsez`) downloaded from [gst.gov.in](https://www.gst.gov.in/).
- **Excel (`.xlsx`):** Binary `.xlsx` import is **not** enabled because no third-party `.xlsx` parser is bundled; JSON format is enforced to avoid formula/macro execution risks.
- **Unsupported Sections:** Any unknown key in `docdata` is explicitly reported in `unsupported_sections` during preview and persisted on `gst2b_imports`.

---

## 2. Database Model (Schema v16)

- `gst2b_imports`: Stores `period_key`, `rtnprd`, `gstin`, `gen_dt`, `source_filename`, SHA-256 `file_hash` (`UNIQUE`), recoverable `raw_json`, `unsupported_sections`, and `status` (`imported` | `superseded` | `rejected`).
- `gst2b_documents` & `gst2b_document_lines`: Preserves normalized document numbers (`doc_number_norm` preserving `-`/`/`), supplier GSTIN, RCM indicator, `itc_avl`/`itc_avl_reason`, and integer-paise tax splits.
- `gst2b_reconciliation`: Tracks `recon_status`, integer-paise tax differences, candidate purchase IDs, and manual ITC eligibility decisions (`pending_review`, `eligible`, `ineligible`, `blocked_17_5`, `reversed`, `claimed`).

---

## 3. Matching & ITC Eligibility Rules

- **Matching:** Compares `(supplier_gstin, doc_number_norm)` against posted inward purchases using a ₹1 (`100` paise) rounding tolerance. Ambiguous matches (`possible_match`) require manual confirmation (`confirmGstr2bMatch`).
- **Statuses:** `matched`, `matched_with_difference`, `missing_in_books`, `missing_in_gstr2b`, `duplicate_in_gstr2b`, `possible_match`, `amended_document`, `credit_note_mismatch`, `ineligible_itc`, `manual_review`.
- **ITC Eligibility (CGST Sec. 16 & Sec. 17(5)):** Matching values never auto-mark a document as eligible; all matched rows default to `pending_review` (or `ineligible` if `itc_avl === 'N'`). Duplicate `claimed` decisions for the same purchase across periods are blocked. Eligibility changes do not silently mutate posted accounting journals.

---

## 4. Known Limitations

- No live GSTN / IMS API sync; GSTR-2B JSON files must be downloaded from `gst.gov.in` and imported manually.
- Does not auto-post ITC reversal journals when a user marks a document `blocked_17_5` or `reversed` in the reconciliation UI.


---

## 5. Phase 8.3.4.1 Audit & Completeness Hardening (`2026-12-30`)

### Official Section Coverage Matrix
| Official Section | JSON Key | Parsed | Stored | Reconciled | Notes |
|---|---|---|---|---|---|
| B2B Invoices & Amendments | `b2b`, `b2ba` | Yes | Yes | Yes | FY-scoped + exact tax-head matching |
| Credit/Debit Notes & Amendments | `cdnr`, `cdnra` | Yes | Yes | Yes | `CN`/`DN` matched to returns/notes |
| ISD & ISD Amendments | `isd`, `isda` | Yes | Yes | Yes | Stored & tracked (`missing_in_books` unless ISD voucher recorded) |
| Import of Goods / SEZ | `impg`, `impgsez` | Yes | Yes | Yes | ICEGATE BOE tracking |
| E-Commerce Operator Supplies | `ecom`, `ecoma` | Yes | Yes | Yes | Added in Phase 8.3.4.1 |
| IMS Rejected Documents | `docRejdata` / `ims_actn='R'` | Yes | Yes | Yes (`ineligible_itc`) | Strictly separated from available ITC |
| ITC Summary Categories | `itcsumm` (`itcavl`, `itcunavl`, `itcrev`) | Partial | Yes | Summary breakdown | `portal_available_itc`, `portal_unavailable_itc`, `ims_rejected_itc` separated |

### Matching & ITC Claim Enhancements
- **FY-Scoped & Zero Tax-Head Tolerance:** Matching requires matching `supplier_gstin`, compatible `doc_type`, `doc_number_norm`, and `fy_key`; cross-FY matches are flagged `possible_match`. Any non-zero per-head tax difference (`igst`, `cgst`, `sgst`, `cess`) is flagged `matched_with_difference`.
- **Partial & Multi-Period Claims (`gst2b_itc_claims`):** Supports partial claims, multi-period claims, Rule 37/37A reversals, and reclaims with per-head cumulative caps (`<= GSTR-2B document tax head`).


---

## 6. Phase 8.3.4.2 Validation & ITC Accounting Integrity (`2026-12-30`)

- **Evidence Classifications:**
  - *Automated Test Verified:* FY-scoped & amendment (`orig_doc_number` + `orig_doc_date`) matching, Rule 37 vs Rule 37A vs IMS rejection separation (`supplier_filing_evidence`), `getItcAccountingReconciliation()`, GSTR-3B Table 4 reversal/reclaim integration, and duplicate-claim blocking (`tests/phase8_3_4_2.test.cjs`).
  - *Static/Code Verified:* JSON parser (`b2b`, `b2ba`, `cdnr`, `cdnra`, `isd`, `isda`, `impg`, `impgsez`, `ecom`, `ecoma`, `docRejdata`) and Schema v17 integrity.
  - *Not Verified:* Live GST Portal / IMS API download with production taxpayer JSON (no live GSTN credentials used).
- **Rule 37 vs Rule 37A vs IMS Separation:**
  - `Rule 37`: 180-day supplier payment condition.
  - `Rule 37A`: Supplier GSTR-3B filing verification (never inferred from IMS rejection or missing GSTR-2B; defaults to `requires_manual_verification`).
  - `IMS Rejection`: Separate portal document status (`ims_status: 'rejected'`, `portal_itc_category: 'ims_rejected'`).


## 7. Phase 8.3.4.3 ITC Reporting Semantics & Reconciliation Audit (`2026-12-30`)

- **Official Sources Checked:** CBIC Circular No. 170/02/2022-GST and Notification No. 14/2022-Central Tax (GSTR-3B Table 4 reporting semantics & Electronic Credit Reversal and Re-claimed Statement).
- **Defects Resolved:**
  1. Renamed `SupplierFilingEvidence` `'verified_in_2b'` -> `'present_in_gstr2b'` (GSTR-2B presence does not establish supplier GSTR-3B filing under Rule 37A; IMS status is never automatic Rule 37A evidence).
  2. Added cross-period / amendment duplicate-claim protection across `gst2b_reconciliation` rows sharing `purchase_txn_id`.
  3. Split GSTR-3B Table 4 into `4(B)(1)` permanent reversals (Rules 38/42/43 & Sec. 17(5)), `4(B)(2)` temporary reversals (Rule 37, Rule 37A, CN/returns), `4(D)(1)` reclaimed ITC disclosure (paired with `4(A)(5)`), and `4(D)(2)` ineligible/blocked ITC; blocked reclaiming permanent reversals or exceeding prior temporary reversal balances.
  4. Upgraded `getItcAccountingReconciliation()` with `ItcReconciliationBridge` separating Book ITC (Opening -> Eligible Purchases -> RCM Discharge -> Adjustments -> Closing Ledger `1300`/`1310`), Portal (GSTR-2B) ITC, and Return-Reported (GSTR-3B) ITC with per-tax-head (`IGST`, `CGST`, `SGST`, `Cess`) breakdowns.
- **Evidence Classifications:**
  - *Automated Test Verified:* `tests/phase8_3_4_3.test.cjs` (filing evidence, cross-FY March->April amendment matching, supplier GSTIN isolation, duplicate claim/reclaim guards, Table `4(B)(1)`/`4(B)(2)`/`4(D)(1)`/`4(A)(5)`, ITC ledger reconciliation bridge, `PRAGMA foreign_key_check`, `PRAGMA integrity_check`).
  - *Static/Code Verified:* `shared/gstr2b.ts`, `shared/gstReports.ts`, `electron/db/gstr2bDal.ts`, `electron/db/gstReportsDal.ts`, `src/features/gst/GstReportsView.tsx`.
  - *Not Verified:* Live GST Portal ECRRS balance validation or live GSTR-3B filing.
