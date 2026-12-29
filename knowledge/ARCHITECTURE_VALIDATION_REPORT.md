# VyaparFlow Architecture Validation Report (Final Consistency Spec)

> **Status:** Pre-Implementation Architecture & Consistency Specification  
> **Scope:** Grounded in [schema.ts](file:///C:/Projects/billing/electron/db/schema.ts), [database.ts](file:///C:/Projects/billing/electron/db/database.ts), and [transactionsDal.ts](file:///C:/Projects/billing/electron/db/transactionsDal.ts).  
> **Legend:** `Verified` (observed in source/live app) | `Recommended` (proposed design) | `Needs Decision` (requires explicit approval) | `Not Implemented` (not yet in code).

---

## 1. Final Architecture Decision Register

| ID | Area | Decision | Status |
|---|---|---|---|
| **ADR-01** | Monetary & Cost Precision | `INTEGER` paise (`*_paise`, `1 INR = 100`) for money; `INTEGER` milli-units (`qty_milli`, `1 unit = 1,000`) for qty; `INTEGER` micros (`*_micros`, `1 INR = 1,000,000`) for unit costs | `Recommended` |
| **ADR-02** | Inventory Accounting | Perpetual inventory (`Inventory Asset` + `Cost of Goods Sold`) using Weighted-Average Costing (WAC) | `Recommended` |
| **ADR-03** | Advances | Separate **`Customer Advances`** (`liability`) and **`Supplier Advances`** (`asset`) accounts; unallocated advances never sit as negative AR/AP | `Recommended` |
| **ADR-04** | Payments & Cheques | `payments` + `payment_allocations` are authoritative; cheque fields live on `payments`; clearing via `Cheques in Hand` (`asset`) & `Cheques Issued (PDC)` (`liability`) | `Recommended` |
| **ADR-05** | Document Conversion | `document_links` + `stock_movements(source_event_key TEXT NOT NULL UNIQUE)` (supports multiple partial deliveries, multiple warehouses, and compensating reversals); **no** `stock_posted` boolean | `Approved` |
| **ADR-06** | Journal Integrity | Immutable `journal_entries` header + `ledger_entries` lines; edits/cancellations post reversing journals (`reversed_journal_id UNIQUE`) | `Recommended` |
| **ADR-07** | SQLite Persistence | Single-writer IPC mutex + `openSync`/`writeSync`/`fsyncSync`/`closeSync` to `.tmp` → `.bak` → `renameSync` (Windows retry) + in-memory reload on failure | `Recommended` |
| **ADR-08** | Invoice-Level Discount | Eligible invoice discounts allocated proportionally before GST calculation, subject to applicable Indian GST requirements | `Approved` |
| **ADR-09** | Card / UPI Clearing | Support both direct bank posting and clearing-account settlement for Card/UPI payments | `Approved` |
| **ADR-10** | Linked Invoice Edits | Draft documents are editable; posted documents require controlled reversal and replacement for financial/inventory-impacting changes | `Approved` |

---

## 2. Accounting Architecture & Journal Posting Reference (`Recommended` / `Not Implemented`)

### 2.1 Full Chart of Accounts
| Account | `group_type` | Purpose |
|---|---|---|
| `Cash in Hand` | `asset` | Physical cash |
| `Bank Account` | `asset` | Default/linked bank accounts |
| `Cheques in Hand` | `asset` | Uncleared received cheques |
| `Accounts Receivable` | `asset` | Customer sub-ledger (`party_id`) |
| `Supplier Advances` | `asset` | Unallocated advances paid to suppliers (`party_id`) |
| `Inventory Asset` | `asset` | Perpetual stock valuation |
| `Input GST Credit` | `asset` | GST paid on purchases |
| `Accounts Payable` | `liability` | Supplier sub-ledger (`party_id`) |
| `Customer Advances` | `liability` | Unallocated advances received from customers (`party_id`) |
| `Cheques Issued (PDC)` | `liability` | Uncleared issued cheques |
| `Output GST Payable` | `liability` | GST collected on sales |
| `Owner Capital` | `equity` | Owner equity |
| `Opening Balance Equity` | `equity` | Offset for migrated/initial opening balances |
| `Sales Account` | `income` | Taxable sales revenue |
| `Purchase Account` | `expense` | Non-inventory / service purchases |
| `Cost of Goods Sold` | `expense` | Perpetual COGS on product sales |
| `Operating Expenses` | `expense` | Standalone business expenses |
| `Inventory Adjustment` | `expense` | Stock adjustments & shrinkage |
| `Rounding Off` | `expense` | Invoice paise round-off differences |

### 2.2 Journal Schema & Immutability
```sql
CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_date TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN (
    'transaction', 'payment', 'stock_adjustment', 'opening_balance', 'reversal'
  )),
  source_id INTEGER NOT NULL,
  narration TEXT NOT NULL DEFAULT '',
  is_reversal INTEGER NOT NULL DEFAULT 0,
  reversed_journal_id INTEGER UNIQUE REFERENCES journal_entries(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```
- **Atomic Validation:** Before `COMMIT`, DAL asserts `SUM(debit_paise) === SUM(credit_paise)` and `COUNT(lines) >= 2`.
- **Duplicate-Reversal Prevention:** `reversed_journal_id UNIQUE` prevents any journal from being reversed twice.
- **No Double-Counting Opening Balances:** Opening balances are posted **once** via `source_type = 'opening_balance'` against `Opening Balance Equity`. All Trial Balance, Balance Sheet, Party, and Account balances derive **solely** from `ledger_entries`.

### 2.3 Complete Journal Posting Reference (`paise = INR * 100`)
| # | Event | Debit (`paise`) | Credit (`paise`) |
|---|---|---|---|
| 1 | **Credit Sale** (`₹1,000` + `₹180` GST, COGS `₹700`) | `Accounts Receivable`: `118000` (`party_id`)<br>`Cost of Goods Sold`: `70000` | `Sales Account`: `100000`<br>`Output GST Payable`: `18000`<br>`Inventory Asset`: `70000` |
| 2 | **Cash Sale** (same, paid `₹1,180` Cash) | *(Sale #1)* + `Cash in Hand`: `118000` | *(Sale #1)* + `Accounts Receivable`: `118000` (`party_id`) |
| 3 | **Credit Purchase** (`₹1,000` + `₹180` GST, product) | `Inventory Asset`: `100000`<br>`Input GST Credit`: `18000` | `Accounts Payable`: `118000` (`party_id`) |
| 4 | **Cash Purchase** (same, paid `₹1,180` Bank) | *(Purchase #3)* + `Accounts Payable`: `118000` (`party_id`) | *(Purchase #3)* + `Bank Account`: `118000` |
| 5 | **Payment In (Allocated)** (`₹500` UPI) | `Bank Account`: `50000` | `Accounts Receivable`: `50000` (`party_id`) |
| 6 | **Customer Advance Received** (`₹500` Cash) | `Cash in Hand`: `50000` | `Customer Advances`: `50000` (`party_id`) |
| 7 | **Allocate Customer Advance** (`₹500` → Invoice) | `Customer Advances`: `50000` (`party_id`) | `Accounts Receivable`: `50000` (`party_id`) |
| 8 | **Payment Out (Allocated)** (`₹500` Cash) | `Accounts Payable`: `50000` (`party_id`) | `Cash in Hand`: `50000` |
| 9 | **Supplier Advance Paid** (`₹500` Bank) | `Supplier Advances`: `50000` (`party_id`) | `Bank Account`: `50000` |
| 10 | **Allocate Supplier Advance** (`₹500` → Bill) | `Accounts Payable`: `50000` (`party_id`) | `Supplier Advances`: `50000` (`party_id`) |
| 11 | **Expense** (`₹300` Cash) | `Operating Expenses`: `30000` | `Cash in Hand`: `30000` |
| 12 | **Sales Return** (`₹1,000` + `₹180` GST, COGS `₹700`) | `Sales Account`: `100000`, `Output GST Payable`: `18000`, `Inventory Asset`: `70000` | `Accounts Receivable`: `118000` (`party_id`), `Cost of Goods Sold`: `70000` |
| 13 | **Purchase Return** (`₹1,000` + `₹180` GST) | `Accounts Payable`: `118000` (`party_id`) | `Inventory Asset`: `100000`, `Input GST Credit`: `18000` |
| 14 | **Bank Transfer** (Cash → Bank `₹2,000`) | `Bank Account`: `200000` | `Cash in Hand`: `200000` |
| 15 | **Stock Adjustment** (`-2` units @ `₹150`) | `Inventory Adjustment`: `30000` | `Inventory Asset`: `30000` |
| 16 | **Incoming Cheque** (`Open` → `Cleared` / `Bounced`) | *Open:* `Cheques in Hand`: `118000`<br>*Cleared:* `Bank Account`: `118000`<br>*Bounced:* `Accounts Receivable`: `118000` | *Open:* `Accounts Receivable`: `118000`<br>*Cleared:* `Cheques in Hand`: `118000`<br>*Bounced:* `Cheques in Hand`: `118000` |
| 17 | **Outgoing Cheque** (`Open` → `Cleared` / `Bounced`) | *Open:* `Accounts Payable`: `118000`<br>*Cleared:* `Cheques Issued (PDC)`: `118000`<br>*Bounced:* `Cheques Issued (PDC)`: `118000` | *Open:* `Cheques Issued (PDC)`: `118000`<br>*Cleared:* `Bank Account`: `118000`<br>*Bounced:* `Accounts Payable`: `118000` |
| 18 | **Customer Refund** (`₹500` Bank) | `Customer Advances` (or `Accounts Receivable`): `50000` | `Bank Account`: `50000` |

---

## 3. Payment & Cheque Lifecycle Reference (`Recommended`)

```mermaid
stateDiagram-v2
    [*] --> Cleared: Cash / Bank / UPI / Card
    [*] --> ChequeOpen: Cheque (in or out)
    ChequeOpen --> Cleared: Clear Cheque
    ChequeOpen --> Bounced: Bounce Cheque
    Bounced --> ChequeOpen: Reissue New Payment (replaces_payment_id)
    Cleared --> Reversed: Reverse / Refund
```
- **Over-allocation Guard:** `SUM(allocated_paise for payment_id) <= payment.amount_paise`; `allocated_paise <= invoice.balance_due_paise`.
- **Cache Reconciliation:** `transactions.paid_paise = COALESCE((SELECT SUM(pa.allocated_paise) FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id WHERE pa.transaction_id = transactions.id AND p.cheque_status NOT IN ('bounced', 'reversed')), 0)`.

---

## 4. Inventory, `document_links` & Costing Reference (`Recommended`)

### 4.1 `document_links` & `stock_movements`
```sql
CREATE TABLE IF NOT EXISTS document_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_txn_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  parent_item_id INTEGER NOT NULL REFERENCES transaction_items(id) ON DELETE RESTRICT,
  child_txn_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  child_item_id INTEGER NOT NULL REFERENCES transaction_items(id) ON DELETE CASCADE,
  converted_qty_milli INTEGER NOT NULL CHECK (converted_qty_milli > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (parent_item_id, child_item_id)
);
```
- `ON DELETE RESTRICT` on `parent_txn_id`/`parent_item_id` prevents deleting a `Sale Order` or `Delivery Challan` while child invoices exist.
- `stock_movements` uses `source_event_key TEXT NOT NULL UNIQUE` (e.g., `issue:<child_item_id>:wh:<warehouse_id>`, `partial:<link_id>`, `reversal:<orig_movement_id>`) and `warehouse_id INTEGER` (nullable default warehouse), supporting multiple partial deliveries, multiple warehouses, and compensating reversals without duplicate processing.

### 4.2 Fixed-Point Quantity & WAC Formulas
- **Scales:** `qty_milli` (`1 unit = 1,000`), `avg_cost_micros` (`1 INR = 1,000,000` micros).
- **COGS:** `cogs_paise = Math.round((qty_milli * avg_cost_micros) / 10_000_000)`.
- **Purchase Update:** `new_avg_cost_micros = old_stock_milli <= 0 ? unit_cost_micros : Math.round(((old_stock_milli * old_avg_cost_micros) + (qty_milli * unit_cost_micros)) / (old_stock_milli + qty_milli))`.
- **Sales Return:** Restores stock at original invoice line's `Math.round((cogs_paise * 10_000_000) / orig_qty_milli)` (or current `avg_cost_micros` if unlinked).
- **Backdated Edits:** Replay `stock_movements` ordered by `(movement_date ASC, id ASC)` to recompute `current_stock_milli` and `avg_cost_micros`.

---

## 5. Tax Calculation & GST Notes (`Recommended` / `Needs Decision`)
- Under Indian GST (Section 15, CGST Act), pre-agreed/invoice-time discounts are deducted from taxable value; post-supply discounts require Credit Notes with recipient ITC reversal. **Exact statutory compliance requires CA/legal validation before claiming GST readiness.**
- **Tax-Exclusive:** `taxable_paise = gross_paise - line_disc_paise - alloc_inv_disc_paise`; `tax_paise = Math.round(taxable_paise * rate_bps / 10000)`.
- **Tax-Inclusive:** `line_total_paise = gross_paise - line_disc_paise - alloc_inv_disc_paise`; `taxable_paise = Math.round(line_total_paise * 10000 / (10000 + rate_bps))`; `tax_paise = line_total_paise - taxable_paise`.
- **CGST/SGST Residual:** `cgst_paise = Math.floor(tax_paise / 2)`, `sgst_paise = tax_paise - cgst_paise`.

---

## 6. Schema Relationships & Migration Plan (v2 → v3 → v4)

### 6.1 Relationship Diagram
```mermaid
erDiagram
    parties ||--o{ transactions : has
    parties ||--o{ payments : makes
    accounts ||--o{ ledger_entries : posts
    accounts ||--o| bank_accounts : backs
    journal_entries ||--|{ ledger_entries : groups
    transactions ||--|{ transaction_items : contains
    transactions ||--o{ payment_allocations : receives
    payments ||--o{ payment_allocations : allocates
    items ||--o{ transaction_items : referenced_in
    items ||--o{ stock_movements : tracks
    transaction_items ||--o{ stock_movements : posts
    transaction_items ||--o{ document_links : converts
```

### 6.2 Single-Purpose Migration Sequence
- **Every DB Open:** Execute `PRAGMA foreign_keys = ON;` and `PRAGMA integrity_check;`.
- **v2 (Settings & Master Extensions):** `app_settings`, `txn_sequences (txn_type, fy_key, prefix, next_num, PRIMARY KEY(txn_type, fy_key))`, non-monetary `parties`/`items` columns.
- **v3 (Single Atomic Upgrade — Paise + Double-Entry + Payments + Document Links):**
  1. Copy `.sqlite` → `.pre_v3.bak`.
  2. `PRAGMA foreign_keys = OFF; BEGIN TRANSACTION;`
  3. Create `journal_entries`, `bank_accounts`, `payments`, `payment_allocations`, `document_links`, `migration_discrepancies`.
  4. Rebuild `accounts`, `parties`, `items`, `transactions`, `transaction_items`, `stock_movements`, `ledger_entries` converting all `REAL` money columns via `CAST(ROUND(col * 100) AS INTEGER)` and `unit_cost` via `CAST(ROUND(unit_cost * 1000000) AS INTEGER)`.
  5. Generate `Opening Balance` journals and log any legacy `parties.current_balance` mismatch into `migration_discrepancies` (never silently overwrite).
  6. `COMMIT; PRAGMA foreign_keys = ON; PRAGMA foreign_key_check; PRAGMA integrity_check;`. On failure, restore `.pre_v3.bak`.
- **v4 (Audit & FY Lock):** `audit_logs` + `fiscal_years (fy_key, start_date, end_date, is_closed)`.

---

## 7. SQLite Persistence & Failure-Injection Tests (`Recommended`)

```ts
const fd = fs.openSync(tmpPath, 'w');
try {
  fs.writeSync(fd, buf);
  fs.fsyncSync(fd);
} finally {
  fs.closeSync(fd);
}
```
1. **Serialized Mutation Queue:** `withWriteLock(fn)` serializes all IPC writes.
2. **Swap Sequence:** Write `.tmp` (`fsyncSync` + `closeSync`) → verify `statSync(tmpPath).size > 0` → copy `dbPath` to `.bak` → `renameSync(tmpPath, dbPath)` (3 retries @ `50ms` for Windows `EPERM`/`EBUSY`).
3. **In-Memory Rollback:** If persistence fails, reload `activeCompanyDb` from `.bak`/disk before rejecting the IPC call; never return success before `renameSync` completes.
4. **Failure-Injection Tests:** (a) Mock `renameSync` `EPERM` → verify in-memory DB rolls back; (b) Truncate `.sqlite` with valid `.bak` → verify startup `PRAGMA integrity_check` recovers from `.bak`.
