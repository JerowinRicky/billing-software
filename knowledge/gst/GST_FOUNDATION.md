# VyaparFlow GST Foundation & Tax Calculation Engine

## 1. Data Model (Schema v9 + Company Registry)

- **Company Registry (`companies` in `registry.sqlite`):**
  - `gst_registration_type`: `'regular' | 'composition' | 'unregistered'`
  - `gstin`: 15-character uppercase GSTIN (empty when `unregistered`)
  - `registered_name`, `state_code`, `state_name`, `registration_address`, `gst_registration_status`
- **Items & Transaction Lines (`items`, `transaction_items`):**
  - `tax_classification`: `'taxable' | 'exempt' | 'nil_rated' | 'non_gst' | 'zero_rated'`
  - `hsn_sac`: Goods HSN (4/6/8 digits) or Services SAC (`99xxxx`)
  - `cgst_paise`, `sgst_paise`, `utgst_paise`, `igst_paise` stored in integer paise per line and invoice header.
- **Transactions (`transactions`):**
  - `place_of_supply_state_code`: 2-digit Indian GST state/UT code
  - `supply_type`: `'intra_state' | 'inter_state'`

## 2. GSTIN Format & Checksum Validation (`shared/gst.ts`)

- `validateGstin()` validates:
  1. Exact 15-character length.
  2. Structural regex: `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$`.
  3. 2-digit state/UT code against `INDIAN_STATES` (36 States/UTs + `97` Other Territory).
  4. Official Mod-36 check-digit calculation over characters `0..13` matching character `14`.
- **Important Legal Distinction:** `validateGstin()` performs offline **format and checksum validation only** (`formatOnly: true`). It does not verify active registration status with the GSTN portal.

## 3. Tax Calculation Engine (`calculateGstInvoice` in `shared/gst.ts`)

- All monetary math uses **integer paise** (`1 INR = 100 paise`) and basis points (`rate * 100`).
- **Line Discount:** `lineDiscPaise = Math.round((grossPaise * discountPercent) / 100)`.
- **Invoice-Level Discount Allocation:** Allocated proportionally across lines by `netAfterLineDisc` using largest-remainder paise reconciliation so `SUM(line.invoiceDiscountPaise) === invoiceDiscountPaise`.
- **Tax-Exclusive (`without_tax`):** `taxPaise = Math.round((taxablePaise * rateBps) / 10000)`.
- **Tax-Inclusive (`with_tax`):** `taxablePaise = Math.round((netAmount * 10000) / (10000 + rateBps))`, `taxPaise = netAmount - taxablePaise`.
- **Place of Supply & Supply Type (`determineSupplyType`):**
  - If `registrationType` is `'unregistered'` or `'composition'`: `taxScheme = 'none'` (0% tax charged).
  - If `supplierStateCode !== placeOfSupplyStateCode`: `supplyType = 'inter_state'`, `taxScheme = 'igst'` (`igstPaise = taxPaise`).
  - If intra-state in a Union Territory without legislature (`04` Chandigarh, `26` DNH&DD, `31` Lakshadweep, `35` A&N Islands, `38` Ladakh, `97` Other Territory): `taxScheme = 'cgst_utgst'` (`cgstPaise = floor(taxPaise / 2)`, `utgstPaise = taxPaise - cgstPaise`).
  - Otherwise intra-state: `taxScheme = 'cgst_sgst'` (`cgstPaise = floor(taxPaise / 2)`, `sgstPaise = taxPaise - cgstPaise`).

## 4. Tax Classifications

| Classification | Tax Charged | Reporting Distinction |
|---|---|---|
| `taxable` | Standard GST rate (0–28%) | Taxable outward/inward supplies |
| `exempt` | 0% | Exempt supplies under Section 11 / notifications |
| `nil_rated` | 0% | Goods/services attracting 0% rate in GST tariff |
| `non_gst` | 0% | Supplies outside GST scope (e.g., petroleum, alcohol) |
| `zero_rated` | 0% (without LUT/payment) | Exports & SEZ supplies under Section 16 IGST Act |

## 5. Accounting Entries & Known Limitations

- Output GST posts to `Output GST Payable` (`2300`) and Input GST posts to `Input GST Credit` (`1300`) in balanced `journal_entries`.
- **Known Limitations:**
  - Reverse Charge Mechanism (RCM), Cess, TCS/TDS, and E-Invoice/E-Waybill JSON/API generation are deferred to subsequent phases.
  - Place of supply currently resolves from explicit selection, party state code, or company state code; specialized Section 12/13 IGST Act overrides (e.g. immovable property location) require manual Place of Supply selection.
