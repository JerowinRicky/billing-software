# UI Component Inventory — VyaparApp (Reference)

> **Evidence Basis:** Live `Index1.html` screenshot (`vyapar-live-home.png`) + `app.asar` `components/*` and `packages/vyp-ui` bundle inventory.

## 1. Shell & Navigation Components
- **Top Window Menu Bar:** Brand mark, `Company | Help | Versions | Shortcuts | Refresh`, support contact strip, window controls.
- **Sub-Header Bar:** Sidebar collapse toggle, business-name status indicator (`Enter Business Name`).
- **Sidebar Navigation (`#15192c`):**
  - Quick-search pill (`Open Reports` / `Open Anything (Ctrl+F)`)
  - Expandable accordion nav items (`Parties`, `Sale`, `Purchase & Expense`, `Grow Your Business`, `Cash & Bank`, `Sync, Share & Backup`, `Utilities`)
  - Quick-create `+` trigger on `Items`
  - Trial/Subscription card + bottom `My Company >` switcher

## 2. Shared Data & Utility Components (from `app.asar`)
- **Data Grids:** `ag-grid-community` (v22.1.1) for large tabular reports and transaction lists
- **PDF & Print Preview:** `PreviewPdfDialog_tsx` + `NumberOfCopiesPopUp_tsx`
- **Design System Package:** `packages/vyp-ui` (`dist/esm/index.js`) + `styles/scss/_themes.scss` + `bootstrap-grid.min.css`
- **Dialogs & Feedback:** `FullPageFallback`, `loader/index_tsx`, `CustomDropdown`, `DummyStepperComponent`, `DevOptionsDialog`, `Carousel`
