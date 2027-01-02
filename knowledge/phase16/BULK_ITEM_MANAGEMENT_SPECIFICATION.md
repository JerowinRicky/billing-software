# Phase 16.0: Bulk Item Management Specification

## 1. Additive Schema Extensions (`electron/db/schema.ts`)
- `items.barcode` (`TEXT NOT NULL DEFAULT ''`, indexed `idx_items_barcode`)
- `items.description` (`TEXT NOT NULL DEFAULT ''`)
- `items.is_active` (`INTEGER NOT NULL DEFAULT 1`)

## 2. Backend Capabilities (`electron/db/mastersDal.ts`)
- `listItemsPage(filter)`: Server-side pagination (`limit`, `offset`) + search (`name`, `sku`, `barcode`, `hsn_sac`), type (`all`, `product`, `service`, `low`), category, and active/inactive filtering.
- `listFilteredItemIds(filter)`: Returns all matching IDs across pages for "Select all filtered".
- `generateItemBarcode()`: Generates unique `890xxxxxxxxx` EAN-style barcodes.
- `previewBulkItemUpdate(itemIds, patch)` & `executeBulkItemUpdate(itemIds, patch)`: Atomic preview + transactionally committed updates for Selling Price (`set`, `percent_inc`, `percent_dec`), Purchase Price, Tax Rate, HSN/SAC, Category, Unit, Active/Inactive, Reorder Level, Barcode generation, and Description.

## 3. Financial & Inventory Safety Rules
- Never alters `transactions`, `transaction_items`, `journal_entries`, `ledger_entries`, `stock_movements`, `avg_cost_micros`, or `current_stock_milli`.
- CSV Export (`Export Selected`, `Export Filtered`, `Template`) outputs Phase 15-compatible headers with `Opening Stock = 0` so re-import never overwrites stock quantities.
