# VyaparFlow Product Scope Decisions (Phase 13.0)

**Date:** 2026-12-30

| Feature | Decision | Rationale |
|---|---|---|
| **Backup & Restore UI (`UtilitiesView`)** | **Implemented before pilot** | P0 operational necessity; implemented and verified in Phase 13.0. |
| **CSV/Excel Import (Parties, Items, Opening Stock)** | **Implement after pilot (P1)** | High-risk opening stock & GSTIN validation; implementation design finalized in `NEXT_PHASE_ROADMAP.md` (Phase 14/15). |
| **Year-End Closing Automation** | **Implement after pilot (P1)** | Requires independent CA/accounting review of retained-earnings transfer & carry-forward rules; design finalized in `NEXT_PHASE_ROADMAP.md`. |
| **Multi-Firm, Help/Shortcuts, Proforma, Bill-Wise/Item/Party P&L, Discount Report, GSTR-9, Loan Accounts, Passcode Lock, Bulk Item Update, Barcode Generator** | **Implement after pilot (P2)** | Non-blocking for controlled single-firm pilot; scheduled post-pilot based on pilot feedback. |
| **Dedicated POS, Zoom/Scale, Tally Import/Export** | **Defer** | Separate workflow / low pilot priority. |
| **Cloud Sync, Cloud Backup, Multi-User RBAC, Grow Your Business Tools** | **Permanently exclude from current local-first desktop scope** | Requires cloud backend, auth infrastructure, and external marketing APIs outside VyaparFlow 0.x local-first architecture. |
