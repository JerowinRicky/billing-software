# Module: Items & Inventory — VyaparApp (Live Inspected)

> **Screenshots:**  
> - [items-create.png](file:///C:/Projects/billing/knowledge/screenshots/items-create.png) (Add Item — Pricing tab)  
> - [items-create-stock.png](file:///C:/Projects/billing/knowledge/screenshots/items-create-stock.png) (Add Item — Stock tab)

---

## 1. Navigation (`Live Verified`)
- Clicking **Items** (`+`) in the left sidebar opens the **Add Item** full-screen overlay directly when starting with an empty item catalog.

---

## 2. Add Item Screen (`Live Verified`)
### Header & Top Controls
- **Title:** `Add Item`
- **Type Switch:** `Product` / `Service` toggle (`#productToServiceToggle`)
- **Top-right icons:** Item settings gear + Close (`X`)
- **Core Fields:**
  - `Item Name *` (`#itemName`, required)
  - `Item HSN` (`#itemHSN`, with search icon)
  - `Select Unit` button (opens unit selection: primary/secondary unit & conversion)
  - `Add Item Image` button
  - `Category` (`itemCategory`, searchable dropdown)
  - `Item Code` (`#itemCode`, with `Assign Code` auto-generate button)

### Tab 1: `Pricing` (`Live Verified`)
- **Sale Price:**
  - `Sale Price` (`#itemSalePrice`)
  - Tax mode dropdown: `Without Tax` / `With Tax`
  - `Disc. On Sale Price` (`#discountOnSalePrice`) + type dropdown (`Percentage` / `Amount`)
  - `+ Add Wholesale Price` link
- **Purchase Price:**
  - `Purchase Price` (`#itemPurchasePrice`) + tax mode dropdown (`Without Tax` / `With Tax`)
- **Taxes:**
  - `Tax Rate` dropdown (`None`, `GST@0%`, `GST@5%`, etc.)

### Tab 2: `Stock` (`Live Verified`)
- `Opening Quantity` (`#openingQty`)
- `At Price` (`#atPrice`, opening stock unit cost)
- `As Of Date` (`#asOfDate`, defaults to current date `DD/MM/YYYY`)
- `Min Stock To Maintain` (`#minStockToMaintain`)
- `Location` (`#location`, storage rack/bin)

### Footer Actions (`Live Verified`)
- `Save & New` (secondary)
- `Save` (primary)

---

## 3. VyaparFlow Gap Notes for Items
- **Already in VyaparFlow:** Product/Service type, Name, SKU/Code, HSN/SAC, Category, Unit, Sale Price, Purchase Price, Tax Rate, Opening Stock, Min Stock Alert, Stock Adjustment.
- **Missing vs. VyaparApp:** `With Tax / Without Tax` price-mode selector, `Discount on Sale Price` (`%` / `Amount`), `Wholesale Price`, `At Price` & `As Of Date` on opening stock, `Location` field, `Assign Code` auto-generator, `Add Item Image`, and `Save & New`.
