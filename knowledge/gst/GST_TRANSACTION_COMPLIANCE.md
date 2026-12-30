# GST Transaction Compliance Specification & Audit Report (Phase 8.3.2 / 8.3.2.1)

**Verification Date:** 2026-12-29  
**Schema Version:** v12  

---

## 1. Credit Notes & Debit Notes (CGST Act Section 34)

- **Status:** *Implemented and tested* (DB, DAL, UI); *Requires tax-professional validation* (Section 34(2) GSTR-9 filing-date cutoff & recipient ITC reversal proof).
- **Statutory Basis:** Section 34(1)–(4), CGST Act, 2017 ([CBIC CGST Act / Circulars](https://www.cbic-gst.gov.in/)).
  - Section 34(2): Output tax reduction on a credit note must be declared on or before **30th November** following the end of the financial year of the original supply, or the date of furnishing the relevant annual return (GSTR-9), whichever is earlier, **and** is permitted only if the registered recipient reverses attributable ITC.
- **Audit Corrections Implemented (Phase 8.3.2.1):**
  1. **Commercial vs GST Credit Notes (`credit_note_tax_mode`):** Added explicit `'gst_tax_adjust'` vs `'commercial_no_tax'` classification in Schema v12, `TransactionsDal`, and `TransactionsView.tsx`. Commercial credit notes reject `tax_amount > 0` or `cess_amount > 0` so output GST is never silently reduced.
  2. **Original Document Linking & Over-Credit Guard (`original_txn_id`):** Linked notes verify the original document exists, is not `draft` or `cancelled`, matches the party, and cumulative active credit notes against an `original_txn_id` cannot exceed the original document total.
  3. **Inventory Isolation:** `affect_inventory` defaults to `false` on `credit_note` and `debit_note` so price corrections never alter stock or WAC unless explicitly enabled for goods returns / quantity corrections.
- **Accounting Entries:**
  - **Sales GST Credit Note:** Dr `Sales Account`, Dr `Output GST Payable`, Dr `Output Cess Payable` / Cr `Accounts Receivable` (+ optional `Dr Inventory Asset / Cr Cost of Goods Sold` when `affect_inventory = true`).
  - **Sales Commercial Credit Note:** Dr `Sales Account` / Cr `Accounts Receivable` (zero GST/Cess change).
  - **Sales Debit Note:** Dr `Accounts Receivable` / Cr `Sales Account`, Cr `Output GST Payable`, Cr `Output Cess Payable`.
  - **Purchase Credit/Debit Note:** Symmetric `Accounts Payable`, `Inventory Asset` / `Purchase Account`, `Input GST Credit`, and `Input Cess Credit`.

---

## 2. Reverse Charge Mechanism (CGST Act Sec. 9(3)/9(4), IGST Act Sec. 5(3)/5(4))

- **Status:** *Implemented and tested* (RCM liability, pending ITC clearing, partial/full settlement, ineligible ITC capitalization); *Deferred* (full CBIC RCM rate/exemption matrix & GTA forward-charge declaration tracking).
- **Seeded `rcm_rules` Audit (6 Sample Entries — Not Exhaustive):**

| Rule Code | Category | Notification & Entry | Supplier / Recipient Conditions | Default Rate | ITC |
|---|---|---|---|---|---|
| `RCM-GTA-5` | Goods Transport Agency (GTA) | Notif. 13/2017-CT(R) Sr. 1 (amended by Notif. 5/2022-CT(R)) | GTA not opting for forward charge -> Specified factory/society/body corporate/registered person | 5% | Eligible |
| `RCM-LEGAL-18` | Legal Services by Advocate / Arbitral Tribunal | Notif. 13/2017-CT(R) Sr. 2 | Individual/Firm of Advocates or Arbitral Tribunal -> Any business entity in taxable territory | 18% | Eligible |
| `RCM-SPONSOR-18` | Sponsorship Services | Notif. 13/2017-CT(R) Sr. 4 (subject to later amendments) | Any person -> Body corporate or partnership firm in taxable territory | 18% | Eligible |
| `RCM-SEC-18` | Security Services | Notif. 13/2017-CT(R) Sr. 14 (inserted w.e.f. 01-Jan-2019) | Any person **other than** a body corporate -> Registered person (excl. Sec. 51 TDS-only) | 18% | Eligible |
| `RCM-IMP-SVC-18` | Import of Services | Notif. 10/2017-IT(R) Sr. 1 | Supplier located outside India -> Any person located in taxable territory (other than non-taxable online recipient) | 18% IGST | Eligible |
| `RCM-INELIG-18` | Blocked / Ineligible Credit RCM Supply | Sec. 17(5) CGST Act | Supplies where ITC is blocked under Sec. 17(5) | 18% | Ineligible |

- **Source URL:** [CBIC GST Notifications (cbic-gst.gov.in)](https://www.cbic-gst.gov.in/) (verified 2026-12-29).
- **Audit Correction Implemented (`RCM ITC Clearing` Timing):**
  - **On RCM Purchase Posting (Eligible):**
    - Dr `Inventory Asset` / `Purchase Account` (taxable) / Cr `Accounts Payable` (taxable only)
    - Dr `RCM ITC Clearing` (`1320`) / Cr `RCM GST Payable` (`2320`) — *ITC is NOT yet in `Input GST Credit`*
  - **On Cash/Bank Settlement (`settleRcmLiability` — supports partial & multiple settlements):**
    - Dr `RCM GST Payable` (`2320`) / Cr `Cash` / `Bank Account`
    - Dr `Input GST Credit` (+ `Input Cess Credit` proportionally) / Cr `RCM ITC Clearing` (`1320`)
  - **On RCM Purchase Posting (Ineligible / Sec. 17(5)):**
    - Dr `Purchase Account` (tax + cess) / Cr `RCM GST Payable` (`2320`)

---

## 3. GST Compensation Cess (GST Compensation to States Act, 2017)

- **Status:** *Implemented and tested* (`percent`, `per_unit`, `both` modes, fractional quantity paise rounding, separate `1310 Input Cess Credit` and `2310 Output Cess Payable` accounts).
- **Cess ITC Isolation:** `Input Cess Credit` (`1310`) is maintained in a separate asset account and never cross-utilized against CGST, SGST, UTGST, or IGST liabilities.
- **Limitation:** Item-level cess rates must be configured by the user; no automated HSN-to-Cess-schedule lookup table is bundled.

---

## 4. Export & SEZ Zero-Rated Supplies (IGST Act Section 2(6) & Section 16)

- **Status:** *Implemented and tested* (`export_goods`, `export_services`, `sez_unit`, `sez_developer`, `lut_bond` vs `igst_paid`, `lut_bond_ref`, `shipping_bill_no`, `export_currency`, `exchange_rate`, `not_distinct_person`).
- **Statutory Basis (Sec. 2(6) IGST Act — 5 Cumulative Conditions for Export of Services, verified 2026-12-29):**
  1. Supplier located in India
  2. Recipient located outside India
  3. Place of supply outside India
  4. Payment received in convertible foreign exchange (or RBI-permitted INR)
  5. Supplier and recipient are **not** merely establishments of a distinct person (Explanation 1 to Sec. 8 IGST Act)
- **Known Limitations (*Requires tax-professional validation* / *Deferred*):**
  - Exchange rate is user-entered and persisted (`exchange_rate`); automated CBIC/RBI Customs exchange-rate feed is **Deferred**.
  - LUT/Bond ARN expiry checks, shipping-bill ICEGATE matching, and automated IGST refund claims (RFD-01) are **Deferred**.

---

## 5. Composition Scheme Status (CGST Act Section 10)

- **Implemented and tested:** Outward GST/Cess blocking, inter-state outward supply blocking (Sec. 10(2)(c)), `BILL OF SUPPLY` print wording, and non-creditable purchase GST capitalization.
- **Explicitly Deferred (*Deferred*):**
  - Section 10(2A) service-provider composition scheme (6% rate & ₹50L turnover threshold).
  - Aggregate turnover threshold monitoring (₹1.5 Cr / ₹75L special-category states).
  - Automated composition tax levy calculation (1% / 5% / 6% on turnover) & CMP-08 filing output.
  - Separate Composition Tax Liability ledger accrual.

---

## 6. Reconciliation & Integrity Diagnostics

`ReportsDal.getGstComplianceDiagnostics()` adds 6 automated checks alongside the 13 core checks in `getReconciliationDiagnostics()`:
1. `rcm_liability_settlements`: `RCM GST Payable` (`2320`) matches unsettled RCM liabilities.
2. `rcm_itc_clearing`: `RCM ITC Clearing` (`1320`) matches unsettled eligible RCM ITC.
3. `cess_payable_ledger`: `Output Cess Payable` (`2310`) non-negative integrity.
4. `input_cess_credit`: `Input Cess Credit` (`1310`) isolation integrity.
5. `linked_note_balances`: Linked credit notes never exceed original document totals.
6. `export_lut_tax`: LUT/Bond zero-rated exports carry zero GST and Cess.


---

## 7. Phase 8.3.2.2 Amendments & RCM Settlement Integrity (`2026-12-29`)

### A. RCM Supplier Payment vs Government Tax Payment (Sec. 49(4) CGST Act)
- **Supplier Payment (`PaymentsDal.recordPayment`):** Settles `Accounts Payable` (taxable value only on RCM bills). Does **not** reduce `RCM GST Payable` (`2320`) and does **not** release `RCM ITC Clearing` (`1320`).
- **Government RCM Tax Payment (`TransactionsDal.settleRcmLiability`):**
  - Enforces Cash (`1000`) or active Bank accounts only — explicitly blocking Input Tax Credit / clearing accounts per Section 49(4) CGST Act.
  - Records CGST, SGST, UTGST, IGST, and Cess components in `rcm_settlements`, prevents duplicate challan references (`idx_rcm_settlement_unique_ref`), supports partial/multiple payments, and supports full atomic reversal via `reverseRcmSettlement()` (reversing both liability discharge and ITC release).

### B. Date-Aware Section 34 CGST Act Rules
1. **Before `2025-10-01` (`PRE_2025_10_01`):** Incidence-of-tax confirmation required; standalone `post_sale_discount` requires pre-agreement/invoice linking.
2. **Effective `2025-10-01` (`FA2025_2025_10_01` — Finance Act 2025, Sec. 126):**
   - Registered recipients require `recipient_itc_reversed = true` (plus optional IMS/reversal reference).
   - Unregistered recipients require `tax_incidence_not_passed = true`.
3. **Effective `2026-11-01` (`FA2026_2026_11_01` — Finance Act 2026, Sec. 154, Notif. 03/2026-CT):**
   - `post_sale_discount` u/s 15(3)(b) is added as an eligible Sec. 34(1) GST credit-note reason, subject to Sec. 34(2) Nov 30 deadline and recipient ITC reversal / incidence-of-tax conditions.
- **Note:** User-entered ITC reversal confirmations are recorded for auditability and do **not** constitute live GSTN/IMS verification.


---

## 8. Phase 8.3.2.3: GST Electronic Cash Ledger & RCM Liability Offset (`2026-12-30`)

### A. Statutory Framework (Verified 2026-12-30)
- **Electronic Cash Ledger (Sec. 49(1), Form GST PMT-05 & PMT-06):** Deposits made via bank/cash under a PMT-06 challan (with CIN) credit the Electronic Cash Ledger under major heads (`CGST`, `SGST/UTGST`, `IGST`, `Cess`). Depositing funds into the Electronic Cash Ledger does **not** discharge any tax liability until offset in GSTR-3B ([CBIC Sec. 49](https://www.cbic-gst.gov.in/), [GST Portal PMT-06](https://www.gst.gov.in/)).
- **Mandatory Cash Discharge for RCM (Sec. 49(4)):** Electronic Credit Ledger (`Input GST Credit` / `Input Cess Credit`) cannot be used to pay RCM tax liability; RCM must be discharged strictly by debiting `GST Electronic Cash Ledger` (`1330`).
- **ITC Recognition & Partial Payment (Sec. 16(2)(c)):** Under Section 16(2)(c), ITC is admissible only to the extent tax has been actually paid to the Government via Electronic Cash Ledger offset. If an RCM liability is partially offset, ITC is recognized only for the discharged portion; unpaid RCM liability attracts interest under Section 50.

### B. Three-Step Accounting Model
1. **GST Cash-Ledger Deposit (`depositGstCashLedger`):**
   - `Dr GST Electronic Cash Ledger (1330)` / `Cr Cash or Bank`
   - *Does not reduce `RCM GST Payable` (`2320`) and does not release `RCM ITC Clearing` (`1320`).*
2. **RCM Liability Offset (`offsetRcmLiability`):**
   - Validates per-tax-head Electronic Cash Ledger balances (`CGST`, `SGST`, `UTGST`, `IGST`, `Cess`).
   - `Dr RCM GST Payable (2320)` / `Cr GST Electronic Cash Ledger (1330)` *(no bank movement)*.
3. **RCM ITC Recognition (Combined in `offsetRcmLiability` when `rcm_itc_eligible = 1` & regular taxpayer):**
   - `Dr Input GST Credit (1300)` + `Dr Input Cess Credit (1310)` / `Cr RCM ITC Clearing (1320)`.
   - Reversing an offset (`reverseRcmSettlement`) atomically restores `GST Electronic Cash Ledger`, restores `RCM GST Payable`, and reverses the released ITC.

### C. Limitations
- User-entered PMT-06 challan numbers, CINs, and tax periods are stored for auditability and do **not** represent live GSTN/ICEGATE/bank API verification.
