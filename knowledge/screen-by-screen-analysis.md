# Screen-by-Screen Analysis — VyaparApp (Reference)

> **Note:** Live CDP observation was performed passively (`inspect_electron_page` + `capture_web_screenshot`) without clicking through sub-screens or modifying production data. Screens not directly opened in the live session are noted with their static `app.asar` bundle/HTML evidence.

## 1. User Login (`UIComponent/FTLogin.html`) — *Live Verified*
- **Target ID:** `B314A001BBDBB8BBFF64BB7CE43A8692` (pre-login)
- **Resources:** 109 loaded resources (`FTLogin.css`, `FTLogin.js`, bundled auth scripts)
- **Workflow:** Authenticates the user session and transitions the main Electron window from `FTLogin.html` to `Index1.html`.

## 2. Main Application Shell & Home (`UIComponent/Index1.html`) — *Live Verified*
- **Target ID:** `B314A001BBDBB8BBFF64BB7CE43A8692` (post-login, 2,236 DOM nodes, 145 resources)
- **Top Window Menu Bar:**
  - App mark + `Company`, `Help`, `Versions`, `Shortcuts`, Refresh (`↻`)
  - Center/Right: `Customer Support` phone numbers + `Get Instant Online Support` + window minimize/maximize/close controls
- **Sub-header:**
  - Sidebar collapse button + red status dot + editable/clickable `Enter Business Name`
- **Left Sidebar (`#15192c`):**
  - Top search pill (`Open Reports` / `Open Anything (Ctrl+F)`)
  - 11 navigation groups + trial/premium banner + bottom `My Company >` button
- **Home / First-Sale Split View:**
  - **Left Pane (Form):**
    - Heading: *"Enter details to make your first Sale"* / *"First sale is made in less than a minute on Vyapar"*
    - **Invoice Details:** `Invoice Number` (e.g. `01`), `Invoice Date` (`DD-MM-YYYY`)
    - **Bill To:** `Customer Name*` (required text input)
    - **Items Action:** Dashed blue button `+ Add Sample Item`
    - **Invoice Calculation:** `Invoice Amount*` (`₹ 0.00`), `Received` (`₹ 0.00`)
    - **Balance Bar:** Green-tinted summary row (`Balance ₹ 0.00`)
    - **Primary CTA:** `Create Your First Invoice` (disabled until required fields are filled)
  - **Right Pane (Live Preview):**
    - `Tax Invoice` preview card with `Sample Invoice` ribbon, `Bill To`, `Invoice Details` (`Invoice No. #1`, `Date`), purple-header line-item table (`#`, `Item name`, `Qty`, `Price/Unit`, `GST`, `Amt`), `Amount In Words`, and tax/total summary (`Sub Total`, `SGST@9%`, `CGST@9%`, `Total`, `Balance Due`).

## 3. Additional HTML Entry Points & Feature Screens (`app.asar` Verified)
- `UIComponent/SwitchCompany.html`: Multi-company selector & switcher
- `UIComponent/ForgotPassword.html`: Account password recovery
- `UIComponent/syncTallyData.html`: Tally data import/sync
- `UIComponent/showAnydeskId.html`: Remote support helper
- Feature bundles (`components/items/Items_jsx`, `components/reports/*`, `features/bank-reconciliation`, `components/utilityComponents/previewPdfDialog/PreviewPdfDialog_tsx`): Dedicated views for Items, Reports, Bank Reconciliation, and PDF/Print preview.
