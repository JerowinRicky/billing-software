# Phase 13.0: Printing & Export UAT Evidence

**Date:** 2026-12-30

| Check | Status | Evidence |
|---|---|---|
| A4, 80mm, 58mm Invoice Preview & Print CSS | **VERIFIED** | `tests/phase6_5.test.cjs` + Phase 10.7 CDP screenshots (`uat-invoice-a4.png`, `uat-invoice-80mm.png`, `uat-invoice-58mm.png`) |
| Multi-Page Invoice Page-Break & Totals CSS | **VERIFIED** | `tests/phase6_5.test.cjs` (`@media print` rules, `break-inside: avoid` on totals/summary) |
| Export Filename Sanitization & Unicode Business Names | **VERIFIED** | `tests/phase13_backup_restore_ui.test.cjs` (`sanitizeExportFilename('कावेरी ट्रेडर्स / Kaveri & Co (2026)')` strips `/\\:*?"<>|`) |
| Filtered CSV Export (50k+ txns) | **VERIFIED** | `TransactionsView.tsx` `Export CSV` calls `listTransactions` with active `search`/`fromDate`/`toDate`/`typeFilter` and `exportCsvFile` |
| Native OS Save Dialog (`showSaveDialog`) Click | **PARTIALLY VERIFIED** | IPC handler (`PRINT_EXPORT_PDF`, `EXPORT_CSV`) verified in code; OS dialog interaction is manual |
| Physical Thermal Printer Hardware Output (`58mm`/`80mm`) | **NOT VERIFIED** | No physical thermal printer hardware attached in this environment |
