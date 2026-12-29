# GST Transaction Compliance Specification (Phase 8.3.2)

## 1. Credit Notes & Debit Notes (CGST Act Section 34)

- **Document Types:** `credit_note` (`CN` sequence) and `debit_note` (`DN` sequence) with `note_direction` (`sale` | `purchase`), `note_reason` (`sales_return` | `post_sale_discount` | `price_revision` | `quantity_shortage` | `deficiency_in_service` | `other`), optional `original_txn_id`, and `affect_inventory` flag.
- **Standalone vs Linked Notes:** Supports both invoice-linked notes (validating `total <= original.total_amount` when linked) and standalone notes where legally permitted.
- **Section 34 Time-Limit Advisory:** Credit notes adjusting output tax must be declared on or before 30th November following the end of the financial year of the original supply (or the date of furnishing the annual return, whichever is earlier).
- **Inventory & Accounting Isolation:**
  - Inventory stock movements are created **only** when `affect_inventory` is true; price revisions and post-sale discounts post purely financial adjustments without touching stock or WAC.
  - **Sales Credit Note:** Dr `Sales Account`, Dr `Output GST Payable`, Dr `Output Cess Payable` (if any) / Cr `Accounts Receivable`.
  - **Sales Debit Note:** Dr `Accounts Receivable` / Cr `Sales Account`, Cr `Output GST Payable`, Cr `Output Cess Payable`.
  - **Purchase Credit Note:** Dr `Accounts Payable` / Cr `Inventory Asset` or `Purchase Account`, Cr `Input GST Credit`, Cr `Input Cess Credit` (when ITC eligible).
  - **Purchase Debit Note:** Dr `Inventory Asset` or `Purchase Account`, Dr `Input GST Credit`, Dr `Input Cess Credit` / Cr `Accounts Payable`.

## 2. Reverse Charge Mechanism (CGST Act Sec. 9(3)/9(4), IGST Act Sec. 5(3)/5(4))

- **Seeded CBIC Rules (`rcm_rules`):**
  - `RCM-GTA` (Goods Transport Agency — Notif. 13/2017-CT(R) Entry 1, 5% GST, ITC eligible)
  - `RCM-LEGAL` (Legal Services by Advocate — Notif. 13/2017-CT(R) Entry 2, 18% GST, ITC eligible)
  - `RCM-SPONSOR` (Sponsorship Services — Notif. 13/2017-CT(R) Entry 4, 18% GST, ITC eligible)
  - `RCM-SECURITY` (Security Services by non-body-corporate — Notif. 29/2018-CT(R), 18% GST, ITC eligible)
  - `RCM-IMPORT-SVC` (Import of Services — Notif. 10/2017-IT(R) Entry 1, 18% IGST, ITC eligible)
  - `RCM-RENT-MOTOR` (Renting of Motor Vehicle — Notif. 22/2019-CT(R), 5% GST, ITC restricted)
- **Accounting Model (Distinct Liability vs ITC):**
  1. **On RCM Purchase Posting:** Supplier payable is **taxable value only** (`total = subtotal - discount`), while GST/Cess liability is booked separately:
     - Dr `Inventory Asset` / `Purchase Account` (taxable value) / Cr `Accounts Payable` (taxable value)
     - Dr `RCM ITC Clearing` (`1320`, tax + cess) / Cr `RCM GST Payable` (`2320`, tax + cess)
     - If `rcm_itc_eligible = true`: Dr `Input GST Credit` (+ `Input Cess Credit`) / Cr `RCM ITC Clearing` (`1320`)
     - If `rcm_itc_eligible = false`: Dr `Purchase Account` / Cr `RCM ITC Clearing` (`1320`) (tax becomes cost)
  2. **On RCM Cash/Bank Settlement (`settleRcmLiability`):**
     - Dr `RCM GST Payable` (`2320`) / Cr `Cash` or `Bank Account` (`rcm_settlements` table tracks each challan/payment).
  - *Note on Cash vs Accrual ITC Timing:* Under Section 16(2), ITC on RCM is availed in the period tax is paid in cash; `RCM ITC Clearing` separates the liability recognition from cash discharge, and `rcm_settlements` provides the audit trail for cash payment.

## 3. GST Compensation Cess (GST Compensation to States Act, 2017)

- **Modes (`cess_mode`):** `none`, `percent` (ad-valorem on taxable value), `per_unit` (specific rate per unit using `qty_milli`), and `both`.
- **Accounts:** `2310 Output Cess Payable` (Liability) and `1310 Input Cess Credit` (Asset).
- **Calculation:** Centralized in `calculateCessPaise()` (`shared/gst.ts`) using integer arithmetic (`Math.round`).
- **Rule:** Cess is excluded for Composition/Unregistered suppliers and for Zero-Rated supplies under LUT/Bond.

## 4. Export & SEZ Zero-Rated Supplies (IGST Act Sec. 16)

- **Types (`export_type`):** `none`, `export_goods`, `export_services`, `sez_unit`, `sez_developer`.
- **GST Modes (`export_gst_mode`):**
  - `lut_bond`: Zero-rated without payment of IGST (0% GST & 0% Cess charged).
  - `igst_paid`: Zero-rated with payment of IGST (IGST computed and posted to `Output GST Payable`).
- **Metadata & Validation (`validateExportSupply()`):** Tracks `shipping_bill_no`, `shipping_bill_date`, `export_currency`, `exchange_rate` (> 0), and `recipient_country`. Forces inter-state supply classification (`96` Other Territory / Export).

## 5. Composition Scheme Section 10(2A) & Tax Reversals

- Composition taxpayers (`gst_registration_type === 'composition'`) cannot collect output GST/Cess, cannot claim ITC, and are restricted on inter-state outward supplies.
- Cancelling/reversing any posted invoice, note, or RCM settlement generates a balanced compensating reversal journal via `JournalDal`, leaving original posted history immutable.

## 6. Known Scope Boundaries

- GSTR-1 / GSTR-3B JSON export schemas and GSTN API / E-Invoice / E-Way Bill integrations are explicitly deferred to Phase 8.3.3+.
