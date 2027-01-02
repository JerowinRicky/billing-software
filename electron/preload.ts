import { contextBridge, ipcRenderer } from 'electron';
import type {
  ActivateDesktopLicenseInput,
  AdjustStockInput,
  AllocateAdvanceInput,
  AppSettings,
  BillingApi,
  AssignLegacyBatchesInput,
  CreateCompanyInput,
  CreateStockCountInput,
  CreateStockTransferInput,
  CreateTaxRateInput,
  CreateTransactionInput,
  DashboardAnalyticsFilter,
  DateRangeFilter,
  RecordPaymentInput,
  RefundAdvanceInput,
  ReportFilter,
  SaveBankAccountInput,
  SaveItemBatchInput,
  SaveItemInput,
  SavePartyInput,
  SaveReorderRuleInput,
  SaveStockAdjustmentInput,
  SaveWarehouseInput,
  StockAdjustmentKind,
  StockCountStatus,
  TxnType,
  UpdateCompanyInput,
  UpdateOrderChallanInput,
} from '../shared/types';

// Inlined from ../shared/ipc-channels because Electron's sandboxed preload
// environment cannot require relative local modules at runtime.
const IPC_CHANNELS = {
  APP_INFO: 'app:info',
  COMPANY_LIST: 'company:list',
  COMPANY_ACTIVE: 'company:active',
  COMPANY_CREATE: 'company:create',
  COMPANY_UPDATE: 'company:update',
  COMPANY_SWITCH: 'company:switch',
  DASHBOARD_SUMMARY: 'dashboard:summary',
  TAX_LIST: 'tax:list',
  TAX_CREATE: 'tax:create',
  PARTY_LIST: 'party:list',
  PARTY_SAVE: 'party:save',
  PARTY_DELETE: 'party:delete',
  PARTY_LEDGER: 'party:ledger',
  CATEGORY_LIST: 'category:list',
  CATEGORY_CREATE: 'category:create',
  ITEM_LIST: 'item:list',
  ITEM_SAVE: 'item:save',
  ITEM_DELETE: 'item:delete',
  ITEM_ASSIGN_CODE: 'item:assignCode',
  ITEM_LIST_PAGE: 'item:listPage',
  ITEM_LIST_FILTERED_IDS: 'item:listFilteredIds',
  ITEM_GENERATE_BARCODE: 'item:generateBarcode',
  ITEM_BULK_PREVIEW: 'item:bulkPreview',
  ITEM_BULK_EXECUTE: 'item:bulkExecute',
  ITEM_ADJUST_STOCK: 'item:adjustStock',
  ITEM_STOCK_MOVEMENTS: 'item:stockMovements',
  TXN_LIST: 'txn:list',
  TXN_LIST_PAGE: 'txn:listPage',
  TXN_DETAIL: 'txn:detail',
  TXN_NEXT_NUMBER: 'txn:nextNumber',
  TXN_CREATE: 'txn:create',
  TXN_UPDATE_DOC: 'txn:updateDoc',
  TXN_CANCEL: 'txn:cancel',
  TXN_CONVERSION_CONTEXT: 'txn:conversionContext',
  TXN_CONVERT_ESTIMATE: 'txn:convertEstimate',
  TXN_DELETE: 'txn:delete',
  TXN_ELIGIBLE_FOR_RETURN: 'txn:eligibleForReturn',
  TXN_RETURN_CONTEXT: 'txn:returnContext',
  PRINT_EXPORT_PDF: 'print:exportPdf',
  EXPORT_CSV: 'export:csv',
  BACKUP_EXPORT: 'backup:export',
  BACKUP_PICK_AND_INSPECT: 'backup:pickAndInspect',
  BACKUP_RESTORE: 'backup:restore',
  IMPORT_PICK_AND_PARSE: 'import:pickAndParse',
  IMPORT_VALIDATE: 'import:validate',
  IMPORT_EXECUTE: 'import:execute',
  REPORT_DAYBOOK: 'report:daybook',
  REPORT_STOCK_SUMMARY: 'report:stockSummary',
  REPORT_GST: 'report:gst',
  REPORT_FINANCIAL: 'report:financial',
  REPORT_GENERAL_LEDGER: 'report:generalLedger',
  REPORT_TRIAL_BALANCE: 'report:trialBalance',
  REPORT_PROFIT_LOSS: 'report:profitLoss',
  REPORT_BALANCE_SHEET: 'report:balanceSheet',
  REPORT_CASH_FLOW: 'report:cashFlow',
  REPORT_SALES_REGISTER: 'report:salesRegister',
  REPORT_PURCHASE_REGISTER: 'report:purchaseRegister',
  REPORT_PARTY_OUTSTANDING: 'report:partyOutstanding',
  REPORT_STOCK_MOVEMENTS: 'report:stockMovements',
  REPORT_EXPENSE_SUMMARY: 'report:expenseSummary',
  REPORT_PAYMENT_REGISTER: 'report:paymentRegister',
  REPORT_ORDER_REGISTER: 'report:orderRegister',
  REPORT_PENDING_INVOICING: 'report:pendingInvoicing',
  REPORT_DASHBOARD_ANALYTICS: 'report:dashboardAnalytics',
  REPORT_AGING: 'report:aging',
  REPORT_DUE_DATE_REGISTER: 'report:dueDateRegister',
  REPORT_FY_SUMMARY: 'report:fySummary',
  PERIOD_LIST: 'period:list',
  PERIOD_CREATE: 'period:create',
  PERIOD_LOCK: 'period:lock',
  PERIOD_UNLOCK: 'period:unlock',
  PERIOD_AUDIT_LOGS: 'period:auditLogs',
  REPORT_RECONCILIATION: 'report:reconciliation',
  AUDIT_LIST: 'audit:list',
  WAREHOUSE_LIST: 'warehouse:list',
  WAREHOUSE_SAVE: 'warehouse:save',
  WAREHOUSE_DEACTIVATE: 'warehouse:deactivate',
  WAREHOUSE_DELETE: 'warehouse:delete',
  WAREHOUSE_ITEM_STOCK: 'warehouse:itemStock',
  WAREHOUSE_STOCK_SUMMARY: 'warehouse:stockSummary',
  TRANSFER_LIST: 'transfer:list',
  TRANSFER_CREATE: 'transfer:create',
  TRANSFER_REVERSE: 'transfer:reverse',
  ADJ_LIST: 'adj:list',
  ADJ_SAVE: 'adj:save',
  ADJ_POST: 'adj:post',
  ADJ_REVERSE: 'adj:reverse',
  COUNT_LIST: 'count:list',
  COUNT_DETAIL: 'count:detail',
  COUNT_CREATE: 'count:create',
  COUNT_UPDATE_LINES: 'count:updateLines',
  COUNT_POST: 'count:post',
  COUNT_RECOUNT: 'count:recount',
  COUNT_CANCEL: 'count:cancel',
  COUNT_REVERSE: 'count:reverse',
  BATCH_UNBATCHED_LIST: 'batch:unbatchedList',
  BATCH_ASSIGN_LEGACY: 'batch:assignLegacy',
  REORDER_LIST: 'reorder:list',
  REORDER_SAVE: 'reorder:save',
  BATCH_LIST: 'batch:list',
  BATCH_CREATE: 'batch:create',
  BATCH_MOVEMENTS: 'batch:movements',
  REPORT_WAREHOUSE_VALUATION: 'report:warehouseValuation',
  RCM_RULE_LIST: 'rcm:ruleList',
  RCM_SETTLE: 'rcm:settle',
  RCM_SETTLEMENT_LIST: 'rcm:settlementList',
  RCM_SETTLEMENT_REVERSE: 'rcm:settlementReverse',
  GST_CASH_DEPOSIT: 'gstCash:deposit',
  GST_CASH_DEPOSIT_LIST: 'gstCash:depositList',
  GST_CASH_DEPOSIT_REVERSE: 'gstCash:depositReverse',
  GST_CASH_BALANCE: 'gstCash:balance',
  LICENSE_GET_STATUS: 'license:getStatus',
  LICENSE_ACTIVATE: 'license:activate',
  LICENSE_REFRESH: 'license:refresh',
  LICENSE_DEACTIVATE: 'license:deactivate',
  RCM_OFFSET: 'rcm:offset',
  GST_RETURN_PREPARE: 'gstReturn:prepare',
  GST_RETURN_LIST: 'gstReturn:list',
  GST_RETURN_EXPORT_JSON: 'gstReturn:exportJson',
  GST_RETURN_LOCK_PERIOD: 'gstReturn:lockPeriod',
  GST2B_PREVIEW: 'gst2b:preview',
  GST2B_IMPORT: 'gst2b:import',
  GST2B_RECONCILE: 'gst2b:reconcile',
  GST2B_GET_SUMMARY: 'gst2b:getSummary',
  GST2B_CONFIRM_MATCH: 'gst2b:confirmMatch',
  GST2B_SET_ELIGIBILITY: 'gst2b:setEligibility',
  GST2B_RECORD_CLAIM: 'gst2b:recordClaim',
  GST2B_LIST_CLAIMS: 'gst2b:listClaims',
  GST2B_ITC_ACCOUNTING_RECON: 'gst2b:itcAccountingRecon',
  SETTINGS_GET: 'settings:get',
  SETTINGS_SAVE: 'settings:save',
  ACCOUNT_LIST: 'account:list',
  JOURNAL_LIST: 'journal:list',
  MIGRATION_DISCREPANCIES: 'migration:discrepancies',
  BANK_LIST: 'bank:list',
  BANK_SAVE: 'bank:save',
  PAYMENT_LIST: 'payment:list',
  PAYMENT_DETAIL: 'payment:detail',
  PAYMENT_RECORD: 'payment:record',
  ADVANCE_SUMMARY: 'advance:summary',
  ADVANCE_ALLOCATE: 'advance:allocate',
  ADVANCE_REFUND: 'advance:refund',
  CHEQUE_CLEAR: 'cheque:clear',
  CHEQUE_BOUNCE: 'cheque:bounce',
  PAYMENT_REVERSE: 'payment:reverse',
} as const;

const billingApi: BillingApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_INFO),
  listCompanies: () => ipcRenderer.invoke(IPC_CHANNELS.COMPANY_LIST),
  getActiveCompany: () => ipcRenderer.invoke(IPC_CHANNELS.COMPANY_ACTIVE),
  createCompany: (input: CreateCompanyInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.COMPANY_CREATE, input),
  updateCompany: (input: UpdateCompanyInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.COMPANY_UPDATE, input),
  switchCompany: (companyId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.COMPANY_SWITCH, companyId),
  getDashboardSummary: () => ipcRenderer.invoke(IPC_CHANNELS.DASHBOARD_SUMMARY),
  listTaxRates: () => ipcRenderer.invoke(IPC_CHANNELS.TAX_LIST),
  createTaxRate: (input: CreateTaxRateInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.TAX_CREATE, input),
  listParties: () => ipcRenderer.invoke(IPC_CHANNELS.PARTY_LIST),
  saveParty: (input: SavePartyInput) => ipcRenderer.invoke(IPC_CHANNELS.PARTY_SAVE, input),
  deleteParty: (partyId: number) => ipcRenderer.invoke(IPC_CHANNELS.PARTY_DELETE, partyId),
  getPartyLedger: (partyId: number) => ipcRenderer.invoke(IPC_CHANNELS.PARTY_LEDGER, partyId),
  listCategories: () => ipcRenderer.invoke(IPC_CHANNELS.CATEGORY_LIST),
  createCategory: (name: string) => ipcRenderer.invoke(IPC_CHANNELS.CATEGORY_CREATE, name),
  listItems: () => ipcRenderer.invoke(IPC_CHANNELS.ITEM_LIST),
  saveItem: (input: SaveItemInput) => ipcRenderer.invoke(IPC_CHANNELS.ITEM_SAVE, input),
  deleteItem: (itemId: number) => ipcRenderer.invoke(IPC_CHANNELS.ITEM_DELETE, itemId),
  assignItemCode: () => ipcRenderer.invoke(IPC_CHANNELS.ITEM_ASSIGN_CODE),
  listItemsPage: (filter?: unknown) => ipcRenderer.invoke(IPC_CHANNELS.ITEM_LIST_PAGE, filter),
  listFilteredItemIds: (filter?: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.ITEM_LIST_FILTERED_IDS, filter),
  generateItemBarcode: () => ipcRenderer.invoke(IPC_CHANNELS.ITEM_GENERATE_BARCODE),
  previewBulkItemUpdate: (itemIds: number[], patch: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.ITEM_BULK_PREVIEW, itemIds, patch),
  executeBulkItemUpdate: (itemIds: number[], patch: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.ITEM_BULK_EXECUTE, itemIds, patch),
  adjustStock: (input: AdjustStockInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.ITEM_ADJUST_STOCK, input),
  getStockMovements: (itemId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.ITEM_STOCK_MOVEMENTS, itemId),
  listTransactions: (txnTypes?: TxnType[], opts?: { limit?: number; offset?: number; search?: string; fromDate?: string; toDate?: string }) =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_LIST, txnTypes, opts),
  listTransactionsPage: (txnTypes?: TxnType[], opts?: { limit?: number; offset?: number; search?: string; fromDate?: string; toDate?: string }) =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_LIST_PAGE, txnTypes, opts),
  getTransactionDetail: (txnId: number) => ipcRenderer.invoke(IPC_CHANNELS.TXN_DETAIL, txnId),
  getNextTxnNumber: (txnType: TxnType) =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_NEXT_NUMBER, txnType),
  createTransaction: (input: CreateTransactionInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_CREATE, input),
  updateOrderOrChallan: (input: UpdateOrderChallanInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_UPDATE_DOC, input),
  cancelTransaction: (txnId: number, reason?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_CANCEL, txnId, reason),
  getDocumentConversionContext: (parentTxnId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_CONVERSION_CONTEXT, parentTxnId),
  convertEstimateToSale: (estimateId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_CONVERT_ESTIMATE, estimateId),
  deleteTransaction: (txnId: number) => ipcRenderer.invoke(IPC_CHANNELS.TXN_DELETE, txnId),
  listEligibleSalesForReturn: () =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_ELIGIBLE_FOR_RETURN),
  getSaleReturnContext: (saleTxnId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.TXN_RETURN_CONTEXT, saleTxnId),
  exportCurrentPdf: (suggestedName: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRINT_EXPORT_PDF, suggestedName),
  exportCsvFile: (suggestedName: string, csvContent: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.EXPORT_CSV, suggestedName, csvContent),
  exportBackup: () => ipcRenderer.invoke(IPC_CHANNELS.BACKUP_EXPORT),
  pickAndInspectBackup: () => ipcRenderer.invoke(IPC_CHANNELS.BACKUP_PICK_AND_INSPECT),
  restoreBackup: (filePath: string, opts?: { allowDifferentCompany?: boolean }) =>
    ipcRenderer.invoke(IPC_CHANNELS.BACKUP_RESTORE, filePath, opts),
  pickAndParseImportFile: () => ipcRenderer.invoke(IPC_CHANNELS.IMPORT_PICK_AND_PARSE),
  validateImportRows: (input: unknown) => ipcRenderer.invoke(IPC_CHANNELS.IMPORT_VALIDATE, input),
  executeImport: (input: unknown) => ipcRenderer.invoke(IPC_CHANNELS.IMPORT_EXECUTE, input),
  getDaybookReport: (filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_DAYBOOK, filter),
  getStockSummaryReport: (filter?: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_STOCK_SUMMARY, filter),
  getGstReport: (filter: DateRangeFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_GST, filter),
  getFinancialReport: (filter: DateRangeFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_FINANCIAL, filter),
  getGeneralLedgerReport: (filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_GENERAL_LEDGER, filter),
  getTrialBalanceReport: (filter: DateRangeFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_TRIAL_BALANCE, filter),
  getProfitAndLossReport: (filter: DateRangeFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_PROFIT_LOSS, filter),
  getBalanceSheetReport: (asOfDate: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_BALANCE_SHEET, asOfDate),
  getCashFlowReport: (filter: DateRangeFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_CASH_FLOW, filter),
  getSalesRegisterReport: (filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_SALES_REGISTER, filter),
  getPurchaseRegisterReport: (filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_PURCHASE_REGISTER, filter),
  getPartyOutstandingReport: (filter?: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_PARTY_OUTSTANDING, filter),
  getStockMovementsReport: (filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_STOCK_MOVEMENTS, filter),
  getExpenseSummaryReport: (filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_EXPENSE_SUMMARY, filter),
  getPaymentRegisterReport: (filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_PAYMENT_REGISTER, filter),
  getOrderRegisterReport: (txnType: 'purchase_order' | 'sale_order' | 'delivery_challan', filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_ORDER_REGISTER, txnType, filter),
  getPendingInvoicingReport: (filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_PENDING_INVOICING, filter),
  getDashboardAnalytics: (filter: DashboardAnalyticsFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_DASHBOARD_ANALYTICS, filter),
  getAgingReport: (partyType: 'customer' | 'supplier', asOfDate: string, partyId?: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_AGING, partyType, asOfDate, partyId),
  getDueDateRegister: (filter: ReportFilter) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_DUE_DATE_REGISTER, filter),
  getFinancialYearSummary: (fyKey: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_FY_SUMMARY, fyKey),
  listAccountingPeriods: () => ipcRenderer.invoke(IPC_CHANNELS.PERIOD_LIST),
  createAccountingPeriod: (input: {
    fy_key: string;
    label: string;
    start_date: string;
    end_date: string;
  }) => ipcRenderer.invoke(IPC_CHANNELS.PERIOD_CREATE, input),
  lockAccountingPeriod: (fyKey: string, reason: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PERIOD_LOCK, fyKey, reason),
  unlockAccountingPeriod: (fyKey: string, reason: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PERIOD_UNLOCK, fyKey, reason),
  listPeriodAuditLogs: (fyKey?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PERIOD_AUDIT_LOGS, fyKey),
  getReconciliationReport: () =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_RECONCILIATION),
  listAuditLogs: (limit?: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.AUDIT_LIST, limit),
  listWarehouses: (includeInactive?: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.WAREHOUSE_LIST, includeInactive),
  saveWarehouse: (input: SaveWarehouseInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.WAREHOUSE_SAVE, input),
  deactivateWarehouse: (warehouseId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.WAREHOUSE_DEACTIVATE, warehouseId),
  deleteWarehouse: (warehouseId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.WAREHOUSE_DELETE, warehouseId),
  getWarehouseStock: (itemId: number, warehouseId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.WAREHOUSE_ITEM_STOCK, itemId, warehouseId),
  getWarehouseStockSummary: (warehouseId?: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.WAREHOUSE_STOCK_SUMMARY, warehouseId),
  listStockTransfers: () =>
    ipcRenderer.invoke(IPC_CHANNELS.TRANSFER_LIST),
  createStockTransfer: (input: CreateStockTransferInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.TRANSFER_CREATE, input),
  reverseStockTransfer: (transferId: number, reverseDate: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TRANSFER_REVERSE, transferId, reverseDate),
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  saveSettings: (input: Partial<AppSettings>) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SAVE, input),
  listAccounts: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_LIST),
  listJournals: () => ipcRenderer.invoke(IPC_CHANNELS.JOURNAL_LIST),
  listMigrationDiscrepancies: () =>
    ipcRenderer.invoke(IPC_CHANNELS.MIGRATION_DISCREPANCIES),
  listBankAccounts: () => ipcRenderer.invoke(IPC_CHANNELS.BANK_LIST),
  saveBankAccount: (input: SaveBankAccountInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.BANK_SAVE, input),
  listPayments: () => ipcRenderer.invoke(IPC_CHANNELS.PAYMENT_LIST),
  getPaymentDetail: (paymentId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.PAYMENT_DETAIL, paymentId),
  recordPayment: (input: RecordPaymentInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.PAYMENT_RECORD, input),
  getPartyAdvanceSummary: (partyId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADVANCE_SUMMARY, partyId),
  allocatePartyAdvance: (input: AllocateAdvanceInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADVANCE_ALLOCATE, input),
  refundPartyAdvance: (input: RefundAdvanceInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADVANCE_REFUND, input),
  clearCheque: (paymentId: number, clearDate: string, bankAccountId?: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.CHEQUE_CLEAR, paymentId, clearDate, bankAccountId),
  bounceCheque: (paymentId: number, bounceDate: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CHEQUE_BOUNCE, paymentId, bounceDate),
  reversePayment: (paymentId: number, reverseDate: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PAYMENT_REVERSE, paymentId, reverseDate),
  listStockAdjustments: (kind?: StockAdjustmentKind) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADJ_LIST, kind),
  saveStockAdjustment: (input: SaveStockAdjustmentInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADJ_SAVE, input),
  postStockAdjustment: (adjustmentId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADJ_POST, adjustmentId),
  reverseStockAdjustment: (adjustmentId: number, reverseDate: string, reason?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADJ_REVERSE, adjustmentId, reverseDate, reason),
  listStockCounts: () => ipcRenderer.invoke(IPC_CHANNELS.COUNT_LIST),
  getStockCountDetail: (countId: number) => ipcRenderer.invoke(IPC_CHANNELS.COUNT_DETAIL, countId),
  createStockCount: (input: CreateStockCountInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.COUNT_CREATE, input),
  updateStockCountLines: (
    countId: number,
    lines: Array<{ item_id: number; counted_qty: number | null; notes?: string }>,
    status?: StockCountStatus
  ) => ipcRenderer.invoke(IPC_CHANNELS.COUNT_UPDATE_LINES, countId, lines, status),
  postStockCount: (countId: number, forceOverwrite?: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.COUNT_POST, countId, forceOverwrite),
  recountStockCount: (countId: number) => ipcRenderer.invoke(IPC_CHANNELS.COUNT_RECOUNT, countId),
  cancelStockCount: (countId: number) => ipcRenderer.invoke(IPC_CHANNELS.COUNT_CANCEL, countId),
  reverseStockCount: (countId: number, reverseDate: string, reason?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.COUNT_REVERSE, countId, reverseDate, reason),
  listUnbatchedBatchItems: () => ipcRenderer.invoke(IPC_CHANNELS.BATCH_UNBATCHED_LIST),
  assignLegacyOpeningBatches: (input: AssignLegacyBatchesInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.BATCH_ASSIGN_LEGACY, input),
  listReorderRules: (warehouseId?: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.REORDER_LIST, warehouseId),
  saveReorderRule: (input: SaveReorderRuleInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.REORDER_SAVE, input),
  listItemBatches: (filter?: { itemId?: number; warehouseId?: number; includeEmpty?: boolean }) =>
    ipcRenderer.invoke(IPC_CHANNELS.BATCH_LIST, filter),
  createItemBatch: (input: SaveItemBatchInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.BATCH_CREATE, input),
  getBatchMovements: (batchId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.BATCH_MOVEMENTS, batchId),
  getWarehouseValuationReport: (warehouseId?: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.REPORT_WAREHOUSE_VALUATION, warehouseId),
  listRcmRules: () => ipcRenderer.invoke(IPC_CHANNELS.RCM_RULE_LIST),
  settleRcmLiability: (input: {
    transaction_id: number;
    payment_date: string;
    account_id: number;
    amount: number;
    reference_no?: string;
    notes?: string;
  }) => ipcRenderer.invoke(IPC_CHANNELS.RCM_SETTLE, input),
  listRcmSettlements: (transactionId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.RCM_SETTLEMENT_LIST, transactionId),
  reverseRcmSettlement: (settlementId: number, reason: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.RCM_SETTLEMENT_REVERSE, settlementId, reason),
  depositGstCashLedger: (input: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST_CASH_DEPOSIT, input),
  listGstCashDeposits: () =>
    ipcRenderer.invoke(IPC_CHANNELS.GST_CASH_DEPOSIT_LIST),
  reverseGstCashDeposit: (depositId: number, reason: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST_CASH_DEPOSIT_REVERSE, depositId, reason),
  getGstCashLedgerBalance: () =>
    ipcRenderer.invoke(IPC_CHANNELS.GST_CASH_BALANCE),
  offsetRcmLiability: (input: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.RCM_OFFSET, input),
  prepareGstReturns: (input: unknown, savePreparation?: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST_RETURN_PREPARE, input, savePreparation),
  listGstReturnPreparations: () =>
    ipcRenderer.invoke(IPC_CHANNELS.GST_RETURN_LIST),
  exportGstr1PortalJson: (input: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST_RETURN_EXPORT_JSON, input),
  lockGstPeriod: (periodKey: string, notes?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST_RETURN_LOCK_PERIOD, periodKey, notes),
  previewGstr2bJson: (params: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST2B_PREVIEW, params),
  importGstr2bJson: (params: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST2B_IMPORT, params),
  getGstr2bSummary: (periodKey: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST2B_GET_SUMMARY, periodKey),
  confirmGstr2bMatch: (reconId: number, purchaseTxnId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST2B_CONFIRM_MATCH, reconId, purchaseTxnId),
  setGstr2bEligibility: (params: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST2B_SET_ELIGIBILITY, params),
  recordGstr2bItcClaim: (params: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST2B_RECORD_CLAIM, params),
  listGstr2bItcClaims: (reconId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST2B_LIST_CLAIMS, reconId),
  getItcAccountingReconciliation: (periodKey?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GST2B_ITC_ACCOUNTING_RECON, periodKey),
  getLicenseStatus: () => ipcRenderer.invoke(IPC_CHANNELS.LICENSE_GET_STATUS),
  activateLicense: (input: ActivateDesktopLicenseInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.LICENSE_ACTIVATE, input),
  refreshLicense: () => ipcRenderer.invoke(IPC_CHANNELS.LICENSE_REFRESH),
  deactivateLicense: (reason?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LICENSE_DEACTIVATE, reason),
};

contextBridge.exposeInMainWorld('billingApi', billingApi);
