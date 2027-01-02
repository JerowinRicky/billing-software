# Phase 11: Synthetic Business Test Scenarios

**Company:** `Kaveri Traders Pvt Ltd` (Regular GST, `29AABCK1234F1Z5`, State `29` Karnataka, FY `2026-27`)  
**Secondary UT Company (UTGST):** `UT Traders` (Regular GST, `04AABCU1234F1Z2`, State `04` Chandigarh)

## 1. Opening Balances & Inventory (`2026-04-01`)
- **Customer `C1` (`Bengaluru Retail Mart`, `29`):** Opening Receivable = `₹5,000.00` (`500000` paise)
- **Supplier `S1` (`Mysore Electronics`, `29`):** Opening Payable = `₹3,000.00` (`300000` paise)
- **Item `I1` (`Router X1`, HSN `85176290`, 18% GST):** `10` units @ `₹1,000.00` = `₹10,000.00` (`WH-MAIN`)
- **Item `I4` (`Organic Rice 5kg`, HSN `10063020`, Exempt 0%):** `20` units @ `₹200.00` = `₹4,000.00` (`WH-MAIN`)
- **Opening Balance Equity / Net Opening:**
  - `Accounts Receivable` (`1100`): `+₹5,000.00`
  - `Inventory Asset` (`1200`): `+₹14,000.00`
  - `Accounts Payable` (`2100`): `+₹3,000.00`
  - `Owner's Capital / Opening Equity` (`3000`): `+₹16,000.00` (`5000 + 14000 - 3000`)

## 2. Transaction Scenario Ledger (Core Accounting Company)

| ID | Date | Type | Party | Item / Qty | Taxable (₹) | GST / Cess (₹) | Total (₹) | Payment / Action |
|---|---|---|---|---|---:|---:|---:|---|
| `P-01` | `2026-04-05` | Purchase (Credit) | `S1` (`29`) | `I1` x 10 @ ₹1,200 (after 0% disc) | 12,000.00 | 2,160.00 (CGST 1,080 + SGST 1,080) | 14,160.00 | Credit; `I1` WAC -> `(10*1000 + 10*1200)/20 = ₹1,100` |
| `S-01` | `2026-04-06` | Sale (Credit, B2B Intra) | `C1` (`29`) | `I1` x 5 @ ₹2,000 + `I3` x 1 @ ₹500 | 10,500.00 | 1,890.00 (CGST 945 + SGST 945) | 12,390.00 | COGS = `5 * 1,100 = ₹5,500.00`; `I1` qty = `15` |
| `P-02` | `2026-04-03` | Backdated Purchase | `S2` (`27`) | `I1` x 10 @ ₹800 | 8,000.00 | 1,440.00 (IGST) | 9,440.00 | Entered *after* `S-01`: WAC on `2026-04-05` becomes `(10*1000 + 10*800 + 10*1200)/30 = ₹1,000`; Historical COGS adj for `S-01` = `-₹500.00` (5*1,000 vs 5*1,100) |
| `S-02` | `2026-04-08` | Sale (Cash, B2C) | `C4` (`29`) | `I4` x 5 @ ₹300 (Exempt) | 1,500.00 | 0.00 | 1,500.00 | Paid `₹1,500.00` Cash; COGS = `5 * 200 = ₹1,000.00` |
| `S-03` | `2026-04-09` | Sale (Credit, Inter IGST, Line+Inv Disc) | `C2` (`33`) | `I1` x 2 @ ₹2,000 (10% line disc = ₹3,600; ₹200 inv disc -> ₹3,400) | 3,400.00 | 612.00 (IGST) | 4,012.00 | COGS = `2 * 1,000 = ₹2,000.00`; `I1` qty = `23` |
| `PAY-1` | `2026-04-10` | Payment In (Multi-Invoice) | `C1` | — | — | — | 6,000.00 | Allocated `₹5,000` to `S-01` (or `₹6,000` to `S-01` leaving `₹6,390` due) |
| `ADV-1` | `2026-04-11` | Customer Advance | `C1` | — | — | — | 2,000.00 | Unallocated advance `₹2,000` -> `₹1,000` allocated to `S-01` on `2026-04-12` |
| `SR-01` | `2026-04-13` | Sale Return (linked `S-01`) | `C1` | `I1` x 1 @ ₹2,000 | 2,000.00 | 360.00 (CGST 180 + SGST 180) | 2,360.00 | Restores `I1` qty `24`; reverses COGS `₹1,000.00` |
| `PR-01` | `2026-04-14` | Purchase Return (linked `P-01`) | `S1` | `I1` x 2 @ ₹1,200 | 2,400.00 | 432.00 (CGST 216 + SGST 216) | 2,832.00 | Carrying cost removed = `2 * 1,000 = ₹2,000.00`; PPV = `₹400.00` Cr `Purchase Account` |
| `P-RCM` | `2026-04-15` | RCM Purchase (`RCM-GTA-5`) | `S3` (`29`) | Service ₹2,000 (5% RCM) | 2,000.00 | 100.00 (RCM CGST 50 + SGST 50) | 2,000.00 | Supplier payable `₹2,000`; RCM Liability `₹100`; Electronic Cash Ledger deposit `₹100` & offset `₹100` releases `₹100` Input GST |
| `EXP-1` | `2026-04-16` | Purchase (Ineligible Sec 17(5)) | `S1` | Service ₹1,000 (18% blocked) | 1,000.00 | 180.00 (Capitalized) | 1,180.00 | Total `₹1,180` debited to Purchase/Expense; `₹0` Input GST Credit |
| `S-EXP` | `2026-04-17` | Export of Goods (LUT) | `C5` (`US`) | `I1` x 2 @ ₹2,500 | 5,000.00 | 0.00 (LUT) | 5,000.00 | COGS = `2 * 1,000 = ₹2,000.00`; `I1` qty = `20` |
| `S-CESS`| `2026-04-18` | Sale with Cess (`I5`) | `C1` | `I5` x 2 @ ₹100 (28% GST + 12% Cess) | 200.00 | 56.00 GST + 24.00 Cess | 280.00 | Output Cess `2310` = `₹24.00` |
| `TRF-1` | `2026-04-19` | Warehouse Transfer | — | `I1` x 5 (`WH-MAIN` -> `WH-BLR`) | — | — | — | Total `I1` unchanged (`20`); `WH-MAIN` = 15, `WH-BLR` = 5 |
| `BATCH` | `2026-04-20` | Batch & FEFO (`I2`) | `S1` / `C1` | Batch B1 (exp `2026-06-30`, 5 @ ₹100), Batch B2 (exp `2026-12-31`, 5 @ ₹120); Sale 7 units | — | — | — | FEFO consumes 5 from B1 + 2 from B2 (3 left in B2) |
