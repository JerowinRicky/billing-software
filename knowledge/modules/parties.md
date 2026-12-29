# Module: Parties — VyaparApp (Live Inspected)

> **Route:** `#/parties/party-details` (`Live Verified`)  
> **Screenshots:**  
> - [parties-list.png](file:///C:/Projects/billing/knowledge/screenshots/parties-list.png)  
> - [parties-create.png](file:///C:/Projects/billing/knowledge/screenshots/parties-create.png)  
> - [parties-create-credit.png](file:///C:/Projects/billing/knowledge/screenshots/parties-create-credit.png)  
> - [parties-create-additional.png](file:///C:/Projects/billing/knowledge/screenshots/parties-create-additional.png)

---

## 1. Navigation & Submenu Structure (`Live Verified`)
Expanding **Parties** in the left sidebar reveals 3 sub-items:
1. `Party Details` (`#/parties/party-details`)
2. `Whatsapp Connect` (`NEW`)
3. `Vyapar Network`

---

## 2. Main Listing Screen (`#/parties/party-details`)
### Empty State (`Live Verified`)
- Heading: **Party Details**
- Subtitle: *"Add your customers and suppliers to manage your business easily. Track payments and grow your business without any hassle!"*
- Center illustration + primary red CTA button: `+ Add Your First Party`

### Populated State (`Not Inspected` — no parties created in live DB to preserve read-only rule)
- Inferred from `app.asar` bundles: split view with searchable party list on the left, selected party summary + transaction ledger table on the right.

---

## 3. Create / Add Party Modal (`Live Verified`)
Triggered by clicking `+ Add Your First Party`.

### Header & Top Row
- **Title:** `Add Party`
- **Top-right icons:** Settings gear (`Open party settings`), Close (`Close Add Party dialog`)
- **Top Fields:**
  - `Party Name *` (`#partyName`, required)
  - `GSTIN` (`#gstin`, with info tooltip icon)
  - `Phone Number` (`#phoneNo`)

### Tab 1: `GST & Address` (`Live Verified`)
- `GST Type` (`#gstTypeDropDown`):
  - `Unregistered/Consumer` (default)
  - `Registered Business - Regular`
  - `Registered Business - Composition`
- `State` (`#search-box-stateDropDown`, searchable dropdown)
- `Email ID` (`#emailId`)
- `Billing Address` (`textarea`, with `Show Detailed Address` toggle + inline `Cancel` / `Save`)
- `Shipping Address`: `+ Enable Shipping Address` toggle

### Tab 2: `Credit & Balance` (`New` badge) (`Live Verified`)
- `Opening Balance` (`#openingBalance`)
- `As Of Date` (`#asOfDate`, defaults to current date `DD/MM/YYYY`)
- `Credit Limit` (with info tooltip): toggle between `No Limit` (default) and `Custom Limit`

### Tab 3: `Additional Fields` (`Live Verified`)
- 4 customizable fields (`Additional Field 1 Name` .. `Additional Field 4 Name`), each with an enable checkbox; Field 4 includes a date format selector (`dd/mm/yy`).

### Footer Actions (`Live Verified`)
- `Save & New` (secondary)
- `Save` (primary blue)

---

## 4. VyaparFlow Gap Notes for Parties
- **Already in VyaparFlow:** Party Name, Type (`customer`/`supplier`/`both`), Phone, Email, GSTIN, State Code, Billing Address, Opening Balance, Credit Limit, Party Ledger view.
- **Missing vs. VyaparApp:** `GST Type` dropdown (`Unregistered/Consumer`, `Registered - Regular`, `Registered - Composition`), `Enable Shipping Address`, `Opening Balance As Of Date`, `No Limit / Custom Limit` toggle, `Additional Fields (1–4)`, `Save & New` button, and `Open party settings` gear.
