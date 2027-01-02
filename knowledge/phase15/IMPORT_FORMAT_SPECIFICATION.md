# Phase 15.0: CSV & Excel Import Format Specification

**Supported Formats:** `.csv` (UTF-8 / UTF-8 BOM / Unicode / Tamil) and `.xlsx` (ExcelJS, first worksheet, macros & external formulas are not executed).  
**Limits:** Max file size `25 MB`; empty rows ignored; duplicate headers normalized (`Header (2)`).

## 1. Parties Import (`parties`)
| App Field | Required | Rules & Defaults |
|---|---|---|
| `name` | Yes | Trimmed non-empty string (supports Unicode/Tamil) |
| `type` | No | `customer`, `supplier`, or `both` (defaults to `customer`) |
| `phone`, `email`, `address`, `shipping_address` | No | Text strings |
| `gstin` | No | Validated with Mod-36 checksum (`validateGstin`) |
| `state` | No | 2-digit Indian state code or state name (`INDIAN_STATES`); inferred from GSTIN if omitted |
| `credit_limit` | No | Non-negative number (`>= 0`) |
| `opening_balance` | No | Non-negative number (`>= 0`) |
| `balance_type` | No | `receivable` or `payable` (defaults from `type`) |
| `opening_date` | No | `YYYY-MM-DD` calendar date; checked against locked accounting periods |

## 2. Items Import (`items`)
| App Field | Required | Rules & Defaults |
|---|---|---|
| `name` | Yes | Trimmed non-empty string (supports Unicode/Tamil) |
| `type` | No | `product` or `service` (defaults to `product`) |
| `sku` | No | SKU / Barcode string |
| `hsn_sac` | No | Validated via `validateHsnSac` (4, 6, or 8 digits) |
| `unit` | No | Defaults to `PCS` (product) / `NOS` (service) |
| `tax_rate` | No | Must match an existing `tax_rates` entry (e.g. `18`, `18%`, `GST 18%`) |
| `purchase_price`, `sale_price` | No | Non-negative numbers |
| `opening_stock` | No | Non-negative number (`0` required for `service`) |
| `opening_stock_value` | No | Non-negative number; derives unit cost when `purchase_price` is `0` |
| `opening_date` | No | `YYYY-MM-DD`; checked against locked periods |
| `warehouse` | No | Matches existing warehouse name or code; defaults to `Main Warehouse` |

## 3. Opening Balances Import (`opening_balances`)
| App Field | Required | Rules |
|---|---|---|
| `entry_type` | Yes | `customer_receivable`, `supplier_payable`, `cash`, `bank`, `inventory` |
| `name` | Conditional | Required for party, bank, and inventory entries |
| `amount` | Yes | Must be `> 0` |
| `qty` | Conditional | Required `> 0` for `inventory` |
| `warehouse` | No | Optional warehouse for `inventory` |
| `as_of_date` | No | `YYYY-MM-DD`; checked against locked periods |
