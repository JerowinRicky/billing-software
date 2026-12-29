# Module: Sales — VyaparApp (Live Inspected)

> **Screenshots:**  
> - [sales-list.png](file:///C:/Projects/billing/knowledge/screenshots/sales-list.png)  
> - [sales-create.png](file:///C:/Projects/billing/knowledge/screenshots/sales-create.png) (FTU Quick-Sale screen)

---

## 1. Navigation & Submenu Structure (`Live Verified`)
Observed in `Open Anything (Ctrl+F)` and `Sale`:
- `Sale Invoices`
- `Estimate / Quotation`
- `Payment In`
- `Sale Return / Credit Note`
- `Sale Order`
- `Delivery Challan`
- `Vyapar POS`

---

## 2. Sale Invoices Screen (`Live Verified`)
- **Filter Bar:**
  - Period selector (`This Month` dropdown)
  - Date range (`01/12/2026 To 31/12/2026`)
  - Firm selector (`All Firms` dropdown)
  - Top-right actions: `+ Add Sale` (red primary button), Settings gear
- **Summary KPI Card:**
  - `Total Sales Amount` (`₹ 0`, `0% vs last month`)
  - `Received: ₹ 0` | `Balance: ₹ 0`
- **Empty State:**
  - Illustration + *"No Transactions to show / You haven't added any transactions yet."* + `+ Add Sale` button

---

## 3. First-Time-User / Quick Sale (`#/FTU`) (`Live Verified`)
When 0 invoices exist, clicking `Add Sale` routes to `#/FTU`:
- **Invoice Details:** `Invoice Number` (`01`), `Invoice Date`
- **Bill To:** `Customer Name *` (`#partyName`)
- **Items:** `+ Add Sample Item` dashed button
- **Calculation:** `Invoice Amount *` (`#amount`), `Received` (`#received`), green `Balance` bar, `Create Your First Invoice` CTA
- **Live Preview:** Right-hand `Tax Invoice` card (`Sample Invoice` ribbon, purple-header table, `Sub Total`, `Total`, `Balance Due`)
- **Navigation Guard:** Leaving `#/FTU` pops a confirmation dialog (*"You are almost done with your first invoice. Are you sure you want to leave?"* with `Yes, I want to leave` / `No, I Want To Stay`).

---

## 4. VyaparFlow Gap Notes
- **Already in VyaparFlow:** Sale Invoices, Estimates (+ Convert to Sale), Sale Returns, Payment In, Quick Sale + Live Tax Invoice Preview.
- **Missing vs. VyaparApp:** `Sale Order`, `Delivery Challan`, `Vyapar POS`, `This Month` preset filter + `All Firms` filter on Sale Invoices, and `% vs last month` KPI comparison.
