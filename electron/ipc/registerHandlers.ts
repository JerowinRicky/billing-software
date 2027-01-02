import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { IPC_CHANNELS } from '../../shared/ipc-channels';
import type {
  ActivateDesktopLicenseInput,
  AdjustStockInput,
  AllocateAdvanceInput,
  AppSettings,
  AssignLegacyBatchesInput,
  BulkItemPatch,
  CreateCompanyInput,
  CreateStockCountInput,
  CreateStockTransferInput,
  CreateTaxRateInput,
  CreateTransactionInput,
  DashboardAnalyticsFilter,
  DateRangeFilter,
  ItemListFilter,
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
} from '../../shared/types';
import type { DatabaseManager } from '../db/database';
import { parseImportFile } from '../db/importParser';
import type { DesktopLicensingManager } from '../licensing/licensingManager';

export function sanitizeExportFilename(suggestedName: string): string {
  const base = path.basename(String(suggestedName || 'export'));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return cleaned || 'export';
}

export function registerIpcHandlers(
  dbManager: DatabaseManager,
  licensingManager?: DesktopLicensingManager,
): void {
  if (licensingManager) {
    ipcMain.handle(IPC_CHANNELS.LICENSE_GET_STATUS, () => licensingManager.getStatus());
    ipcMain.handle(
      IPC_CHANNELS.LICENSE_ACTIVATE,
      (_e, input: ActivateDesktopLicenseInput) => licensingManager.activate(input),
    );
    ipcMain.handle(IPC_CHANNELS.LICENSE_REFRESH, () => licensingManager.refreshOnline());
    ipcMain.handle(IPC_CHANNELS.LICENSE_DEACTIVATE, (_e, reason?: string) =>
      licensingManager.deactivate(reason),
    );
  }
  ipcMain.handle(IPC_CHANNELS.APP_INFO, () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
  }));

  ipcMain.handle(IPC_CHANNELS.COMPANY_LIST, () => dbManager.listCompanies());
  ipcMain.handle(IPC_CHANNELS.COMPANY_ACTIVE, () => dbManager.getActiveCompany());
  ipcMain.handle(IPC_CHANNELS.COMPANY_CREATE, (_e, input: CreateCompanyInput) =>
    dbManager.withWriteLock(() => dbManager.createCompany(input))
  );
  ipcMain.handle(IPC_CHANNELS.COMPANY_UPDATE, (_e, input: UpdateCompanyInput) =>
    dbManager.withWriteLock(() => dbManager.updateCompany(input))
  );
  ipcMain.handle(IPC_CHANNELS.COMPANY_SWITCH, (_e, companyId: number) =>
    dbManager.withWriteLock(() => dbManager.switchCompany(companyId))
  );
  ipcMain.handle(IPC_CHANNELS.DASHBOARD_SUMMARY, () => dbManager.getDashboardSummary());

  // Tax Rates
  ipcMain.handle(IPC_CHANNELS.TAX_LIST, () => dbManager.masters.listTaxRates());
  ipcMain.handle(IPC_CHANNELS.TAX_CREATE, (_e, input: CreateTaxRateInput) =>
    dbManager.withWriteLock(() => dbManager.masters.createTaxRate(input))
  );

  // Parties
  ipcMain.handle(IPC_CHANNELS.PARTY_LIST, () => dbManager.masters.listParties());
  ipcMain.handle(IPC_CHANNELS.PARTY_SAVE, (_e, input: SavePartyInput) =>
    dbManager.withWriteLock(() => dbManager.masters.saveParty(input))
  );
  ipcMain.handle(IPC_CHANNELS.PARTY_DELETE, (_e, partyId: number) =>
    dbManager.withWriteLock(() => dbManager.masters.deleteParty(partyId))
  );
  ipcMain.handle(IPC_CHANNELS.PARTY_LEDGER, (_e, partyId: number) =>
    dbManager.masters.getPartyLedger(partyId)
  );

  // Categories & Items
  ipcMain.handle(IPC_CHANNELS.CATEGORY_LIST, () => dbManager.masters.listCategories());
  ipcMain.handle(IPC_CHANNELS.CATEGORY_CREATE, (_e, name: string) =>
    dbManager.withWriteLock(() => dbManager.masters.createCategory(name))
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_LIST, () => dbManager.masters.listItems());
  ipcMain.handle(IPC_CHANNELS.ITEM_SAVE, (_e, input: SaveItemInput) =>
    dbManager.withWriteLock(() => dbManager.masters.saveItem(input))
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_DELETE, (_e, itemId: number) =>
    dbManager.withWriteLock(() => dbManager.masters.deleteItem(itemId))
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_ASSIGN_CODE, () => dbManager.masters.assignItemCode());
  ipcMain.handle(IPC_CHANNELS.ITEM_LIST_PAGE, (_e, filter?: ItemListFilter) =>
    dbManager.masters.listItemsPage(filter)
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_LIST_FILTERED_IDS, (_e, filter?: ItemListFilter) =>
    dbManager.masters.listFilteredItemIds(filter)
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_GENERATE_BARCODE, () => dbManager.masters.generateItemBarcode());
  ipcMain.handle(IPC_CHANNELS.ITEM_BULK_PREVIEW, (_e, itemIds: number[], patch: BulkItemPatch) =>
    dbManager.masters.previewBulkItemUpdate(itemIds, patch)
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_BULK_EXECUTE, (_e, itemIds: number[], patch: BulkItemPatch) =>
    dbManager.withWriteLock(() => dbManager.masters.executeBulkItemUpdate(itemIds, patch))
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_ADJUST_STOCK, (_e, input: AdjustStockInput) =>
    dbManager.withWriteLock(() => dbManager.masters.adjustStock(input))
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_STOCK_MOVEMENTS, (_e, itemId: number) =>
    dbManager.masters.getStockMovements(itemId)
  );

  // Transactions
  ipcMain.handle(IPC_CHANNELS.TXN_LIST, (_e, txnTypes?: TxnType[], opts?: { limit?: number; offset?: number; search?: string; fromDate?: string; toDate?: string }) =>
    dbManager.transactions.listTransactions(txnTypes, opts)
  );
  ipcMain.handle(IPC_CHANNELS.TXN_LIST_PAGE, (_e, txnTypes?: TxnType[], opts?: { limit?: number; offset?: number; search?: string; fromDate?: string; toDate?: string }) =>
    dbManager.transactions.listTransactionsPage(txnTypes, opts)
  );
  ipcMain.handle(IPC_CHANNELS.TXN_DETAIL, (_e, txnId: number) =>
    dbManager.transactions.getTransactionDetail(txnId)
  );
  ipcMain.handle(IPC_CHANNELS.TXN_NEXT_NUMBER, (_e, txnType: TxnType) =>
    dbManager.transactions.getNextTxnNumber(txnType)
  );
  ipcMain.handle(IPC_CHANNELS.TXN_CREATE, (_e, input: CreateTransactionInput) => {
    licensingManager?.assertWriteAllowed();
    return dbManager.withWriteLock(() => dbManager.transactions.createTransaction(input));
  });
  ipcMain.handle(IPC_CHANNELS.TXN_UPDATE_DOC, (_e, input: UpdateOrderChallanInput) => {
    licensingManager?.assertWriteAllowed();
    return dbManager.withWriteLock(() => dbManager.transactions.updateOrderOrChallan(input));
  });
  ipcMain.handle(IPC_CHANNELS.TXN_CANCEL, (_e, txnId: number, reason?: string) =>
    dbManager.withWriteLock(() => dbManager.transactions.cancelTransaction(txnId, reason))
  );
  ipcMain.handle(IPC_CHANNELS.TXN_CONVERSION_CONTEXT, (_e, parentTxnId: number) =>
    dbManager.transactions.getDocumentConversionContext(parentTxnId)
  );
  ipcMain.handle(IPC_CHANNELS.TXN_CONVERT_ESTIMATE, (_e, estimateId: number) => {
    licensingManager?.assertWriteAllowed();
    return dbManager.withWriteLock(() => dbManager.transactions.convertEstimateToSale(estimateId));
  });
  ipcMain.handle(IPC_CHANNELS.TXN_DELETE, (_e, txnId: number) =>
    dbManager.withWriteLock(() => dbManager.transactions.deleteTransaction(txnId))
  );
  ipcMain.handle(IPC_CHANNELS.TXN_ELIGIBLE_FOR_RETURN, () =>
    dbManager.transactions.listEligibleSalesForReturn()
  );
  ipcMain.handle(IPC_CHANNELS.TXN_RETURN_CONTEXT, (_e, saleTxnId: number) =>
    dbManager.transactions.getSaleReturnContext(saleTxnId)
  );

  // PDF Export
  ipcMain.handle(IPC_CHANNELS.PRINT_EXPORT_PDF, async (event, suggestedName: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { saved: false };
    const safeName = sanitizeExportFilename(suggestedName);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Export Invoice / Report PDF',
      defaultPath: `${safeName}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return { saved: false };
    const pdfBuffer = await event.sender.printToPDF({ printBackground: true, pageSize: 'A4' });
    fs.writeFileSync(filePath, pdfBuffer);
    return { saved: true, filePath };
  });

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_CSV,
    async (event, suggestedName: string, csvContent: string) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win) return { saved: false };
      if (typeof csvContent !== 'string') throw new Error('Invalid CSV content.');
      const safeName = sanitizeExportFilename(suggestedName);
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Export Report CSV',
        defaultPath: `${safeName}.csv`,
        filters: [{ name: 'CSV File', extensions: ['csv'] }],
      });
      if (canceled || !filePath) return { saved: false };
      fs.writeFileSync(filePath, csvContent, 'utf8');
      return { saved: true, filePath };
    }
  );

  ipcMain.handle(IPC_CHANNELS.BACKUP_EXPORT, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { saved: false };
    const company = dbManager.getActiveCompany();
    const safeName = sanitizeExportFilename(`vyaparflow-backup-${company.name}`);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Save Company Database Backup',
      defaultPath: `${safeName}-${stamp}.sqlite`,
      filters: [{ name: 'SQLite Backup', extensions: ['sqlite', 'db'] }],
    });
    if (canceled || !filePath) return { saved: false };
    const res = await dbManager.withWriteLock(() => dbManager.exportBackupToFile(filePath));
    return { saved: true, ...res };
  });

  ipcMain.handle(IPC_CHANNELS.BACKUP_PICK_AND_INSPECT, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { canceled: true };
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Select VyaparFlow Backup File',
      properties: ['openFile'],
      filters: [{ name: 'SQLite Backup', extensions: ['sqlite', 'db', 'bak'] }],
    });
    if (canceled || !filePaths || filePaths.length === 0) return { canceled: true };
    const filePath = filePaths[0];
    const info = dbManager.inspectBackupFile(filePath);
    return { canceled: false, filePath, info };
  });

  ipcMain.handle(
    IPC_CHANNELS.BACKUP_RESTORE,
    (_e, filePath: string, opts?: { allowDifferentCompany?: boolean }) => {
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw new Error('Backup file path is required.');
      }
      return dbManager.withWriteLock(() => dbManager.restoreBackupFromFile(filePath, opts));
    }
  );

  ipcMain.handle(IPC_CHANNELS.IMPORT_PICK_AND_PARSE, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { canceled: true };
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Select CSV or Excel File to Import',
      properties: ['openFile'],
      filters: [{ name: 'Spreadsheets', extensions: ['csv', 'xlsx'] }],
    });
    if (canceled || !filePaths || filePaths.length === 0) return { canceled: true };
    const file = await parseImportFile(filePaths[0]);
    return { canceled: false, file };
  });

  ipcMain.handle(
    IPC_CHANNELS.IMPORT_VALIDATE,
    (_e, input: Parameters<DatabaseManager['importer']['validateImportRows']>[0]) =>
      dbManager.importer.validateImportRows(input)
  );

  ipcMain.handle(
    IPC_CHANNELS.IMPORT_EXECUTE,
    (_e, input: Parameters<DatabaseManager['importer']['executeImport']>[0]) =>
      dbManager.withWriteLock(() => dbManager.importer.executeImport(input))
  );

  // Reports
  ipcMain.handle(IPC_CHANNELS.REPORT_DAYBOOK, (_e, filter: ReportFilter) =>
    dbManager.reports.getDaybook(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_STOCK_SUMMARY, (_e, filter?: ReportFilter) =>
    dbManager.reports.getStockSummary(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_GST, (_e, filter: DateRangeFilter) =>
    dbManager.reports.getGstReport(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_FINANCIAL, (_e, filter: DateRangeFilter) =>
    dbManager.reports.getFinancialReport(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_GENERAL_LEDGER, (_e, filter: ReportFilter) =>
    dbManager.reports.getGeneralLedger(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_TRIAL_BALANCE, (_e, filter: DateRangeFilter) =>
    dbManager.reports.getTrialBalance(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_PROFIT_LOSS, (_e, filter: DateRangeFilter) =>
    dbManager.reports.getProfitAndLoss(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_BALANCE_SHEET, (_e, asOfDate: string) =>
    dbManager.reports.getBalanceSheet(asOfDate)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_CASH_FLOW, (_e, filter: DateRangeFilter) =>
    dbManager.reports.getCashFlowStatement(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_SALES_REGISTER, (_e, filter: ReportFilter) =>
    dbManager.reports.getSalesRegister(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_PURCHASE_REGISTER, (_e, filter: ReportFilter) =>
    dbManager.reports.getPurchaseRegister(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_PARTY_OUTSTANDING, (_e, filter?: ReportFilter) =>
    dbManager.reports.getPartyOutstanding(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_STOCK_MOVEMENTS, (_e, filter: ReportFilter) =>
    dbManager.reports.getStockMovementsReport(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_EXPENSE_SUMMARY, (_e, filter: ReportFilter) =>
    dbManager.reports.getExpenseSummary(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_PAYMENT_REGISTER, (_e, filter: ReportFilter) =>
    dbManager.reports.getPaymentRegister(filter)
  );
  ipcMain.handle(
    IPC_CHANNELS.REPORT_ORDER_REGISTER,
    (_e, txnType: 'purchase_order' | 'sale_order' | 'delivery_challan', filter: ReportFilter) =>
      dbManager.reports.getOrderRegisterReport(txnType, filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_PENDING_INVOICING, (_e, filter: ReportFilter) =>
    dbManager.reports.getPendingInvoicingReport(filter)
  );
  ipcMain.handle(
    IPC_CHANNELS.REPORT_DASHBOARD_ANALYTICS,
    (_e, filter: DashboardAnalyticsFilter) => dbManager.reports.getDashboardAnalytics(filter)
  );
  ipcMain.handle(
    IPC_CHANNELS.REPORT_AGING,
    (_e, partyType: 'customer' | 'supplier', asOfDate: string, partyId?: number) =>
      dbManager.reports.getAgingReport(partyType, asOfDate, partyId)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_DUE_DATE_REGISTER, (_e, filter: ReportFilter) =>
    dbManager.reports.getDueDateRegister(filter)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_FY_SUMMARY, (_e, fyKey: string) =>
    dbManager.reports.getFinancialYearSummary(fyKey)
  );
  ipcMain.handle(IPC_CHANNELS.PERIOD_LIST, () => dbManager.listAccountingPeriods());
  ipcMain.handle(
    IPC_CHANNELS.PERIOD_CREATE,
    (_e, input: { fy_key: string; label: string; start_date: string; end_date: string }) =>
      dbManager.withWriteLock(() => dbManager.createAccountingPeriod(input))
  );
  ipcMain.handle(IPC_CHANNELS.PERIOD_LOCK, (_e, fyKey: string, reason: string) =>
    dbManager.withWriteLock(() => dbManager.lockAccountingPeriod(fyKey, reason))
  );
  ipcMain.handle(IPC_CHANNELS.PERIOD_UNLOCK, (_e, fyKey: string, reason: string) =>
    dbManager.withWriteLock(() => dbManager.unlockAccountingPeriod(fyKey, reason))
  );
  ipcMain.handle(IPC_CHANNELS.PERIOD_AUDIT_LOGS, (_e, fyKey?: string) =>
    dbManager.listPeriodAuditLogs(fyKey)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_RECONCILIATION, () =>
    dbManager.reports.getReconciliationDiagnostics()
  );
  ipcMain.handle(IPC_CHANNELS.AUDIT_LIST, (_e, limit?: number) =>
    dbManager.journal.listAuditLogs(limit)
  );

  // Warehouses & Stock Transfers
  ipcMain.handle(IPC_CHANNELS.WAREHOUSE_LIST, (_e, includeInactive?: boolean) =>
    dbManager.inventory.listWarehouses(includeInactive)
  );
  ipcMain.handle(IPC_CHANNELS.WAREHOUSE_SAVE, (_e, input: SaveWarehouseInput) =>
    dbManager.withWriteLock(() => dbManager.inventory.saveWarehouse(input))
  );
  ipcMain.handle(IPC_CHANNELS.WAREHOUSE_DEACTIVATE, (_e, warehouseId: number) =>
    dbManager.withWriteLock(() => dbManager.inventory.deactivateWarehouse(warehouseId))
  );
  ipcMain.handle(IPC_CHANNELS.WAREHOUSE_DELETE, (_e, warehouseId: number) =>
    dbManager.withWriteLock(() => dbManager.inventory.deleteWarehouse(warehouseId))
  );
  ipcMain.handle(IPC_CHANNELS.WAREHOUSE_ITEM_STOCK, (_e, itemId: number, warehouseId: number) =>
    dbManager.inventory.getWarehouseStock(itemId, warehouseId)
  );
  ipcMain.handle(IPC_CHANNELS.WAREHOUSE_STOCK_SUMMARY, (_e, warehouseId?: number) =>
    dbManager.reports.getWarehouseStockSummary(warehouseId)
  );
  ipcMain.handle(IPC_CHANNELS.TRANSFER_LIST, () =>
    dbManager.inventory.listStockTransfers()
  );
  ipcMain.handle(IPC_CHANNELS.TRANSFER_CREATE, (_e, input: CreateStockTransferInput) => {
    licensingManager?.assertWriteAllowed();
    return dbManager.withWriteLock(() => dbManager.inventory.createStockTransfer(input));
  });
  ipcMain.handle(IPC_CHANNELS.TRANSFER_REVERSE, (_e, transferId: number, reverseDate: string) =>
    dbManager.withWriteLock(() => dbManager.inventory.reverseStockTransfer(transferId, reverseDate))
  );
  ipcMain.handle(IPC_CHANNELS.ADJ_LIST, (_e, kind?: StockAdjustmentKind) =>
    dbManager.advancedInventory.listStockAdjustments(kind)
  );
  ipcMain.handle(IPC_CHANNELS.ADJ_SAVE, (_e, input: SaveStockAdjustmentInput) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.saveStockAdjustment(input))
  );
  ipcMain.handle(IPC_CHANNELS.ADJ_POST, (_e, adjustmentId: number) => {
    licensingManager?.assertWriteAllowed();
    return dbManager.withWriteLock(() => dbManager.advancedInventory.postStockAdjustment(adjustmentId));
  });
  ipcMain.handle(IPC_CHANNELS.ADJ_REVERSE, (_e, adjustmentId: number, reverseDate: string, reason?: string) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.reverseStockAdjustment(adjustmentId, reverseDate, reason))
  );
  ipcMain.handle(IPC_CHANNELS.COUNT_LIST, () => dbManager.advancedInventory.listStockCounts());
  ipcMain.handle(IPC_CHANNELS.COUNT_DETAIL, (_e, countId: number) =>
    dbManager.advancedInventory.getStockCountDetail(countId)
  );
  ipcMain.handle(IPC_CHANNELS.COUNT_CREATE, (_e, input: CreateStockCountInput) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.createStockCount(input))
  );
  ipcMain.handle(
    IPC_CHANNELS.COUNT_UPDATE_LINES,
    (_e, countId: number, lines: Array<{ item_id: number; counted_qty: number | null; notes?: string }>, status?: StockCountStatus) =>
      dbManager.withWriteLock(() => dbManager.advancedInventory.updateStockCountLines(countId, lines, status))
  );
  ipcMain.handle(IPC_CHANNELS.COUNT_POST, (_e, countId: number, forceOverwrite?: boolean) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.postStockCount(countId, forceOverwrite))
  );
  ipcMain.handle(IPC_CHANNELS.COUNT_RECOUNT, (_e, countId: number) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.recountStockCount(countId))
  );
  ipcMain.handle(IPC_CHANNELS.COUNT_CANCEL, (_e, countId: number) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.cancelStockCount(countId))
  );
  ipcMain.handle(IPC_CHANNELS.COUNT_REVERSE, (_e, countId: number, reverseDate: string, reason?: string) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.reverseStockCount(countId, reverseDate, reason))
  );
  ipcMain.handle(IPC_CHANNELS.BATCH_UNBATCHED_LIST, () =>
    dbManager.advancedInventory.listUnbatchedBatchItems()
  );
  ipcMain.handle(IPC_CHANNELS.BATCH_ASSIGN_LEGACY, (_e, input: AssignLegacyBatchesInput) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.assignLegacyOpeningBatches(input))
  );
  ipcMain.handle(IPC_CHANNELS.REORDER_LIST, (_e, warehouseId?: number) =>
    dbManager.advancedInventory.listReorderRules(warehouseId)
  );
  ipcMain.handle(IPC_CHANNELS.REORDER_SAVE, (_e, input: SaveReorderRuleInput) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.saveReorderRule(input))
  );
  ipcMain.handle(IPC_CHANNELS.BATCH_LIST, (_e, filter?: { itemId?: number; warehouseId?: number; includeEmpty?: boolean }) =>
    dbManager.advancedInventory.listItemBatches(filter)
  );
  ipcMain.handle(IPC_CHANNELS.BATCH_CREATE, (_e, input: SaveItemBatchInput) =>
    dbManager.withWriteLock(() => dbManager.advancedInventory.createItemBatch(input))
  );
  ipcMain.handle(IPC_CHANNELS.BATCH_MOVEMENTS, (_e, batchId: number) =>
    dbManager.advancedInventory.getBatchMovements(batchId)
  );
  ipcMain.handle(IPC_CHANNELS.REPORT_WAREHOUSE_VALUATION, (_e, warehouseId?: number) =>
    dbManager.reports.getWarehouseValuationReport(warehouseId)
  );
  ipcMain.handle(IPC_CHANNELS.RCM_RULE_LIST, () =>
    dbManager.transactions.listRcmRules()
  );
  ipcMain.handle(
    IPC_CHANNELS.RCM_SETTLE,
    (
      _e,
      input: {
        transaction_id: number;
        payment_date: string;
        account_id: number;
        amount: number;
        reference_no?: string;
        notes?: string;
      }
    ) => dbManager.withWriteLock(() => dbManager.transactions.settleRcmLiability(input))
  );
  ipcMain.handle(IPC_CHANNELS.RCM_SETTLEMENT_LIST, (_e, transactionId: number) =>
    dbManager.transactions.listRcmSettlements(transactionId)
  );
  ipcMain.handle(IPC_CHANNELS.RCM_SETTLEMENT_REVERSE, (_e, settlementId: number, reason: string) =>
    dbManager.withWriteLock(() => dbManager.transactions.reverseRcmSettlement(settlementId, reason))
  );
  ipcMain.handle(IPC_CHANNELS.GST_CASH_DEPOSIT, (_e, input: any) =>
    dbManager.withWriteLock(() => dbManager.transactions.depositGstCashLedger(input))
  );
  ipcMain.handle(IPC_CHANNELS.GST_CASH_DEPOSIT_LIST, () =>
    dbManager.transactions.listGstCashDeposits()
  );
  ipcMain.handle(IPC_CHANNELS.GST_CASH_DEPOSIT_REVERSE, (_e, depositId: number, reason: string) =>
    dbManager.withWriteLock(() => dbManager.transactions.reverseGstCashDeposit(depositId, reason))
  );
  ipcMain.handle(IPC_CHANNELS.GST_CASH_BALANCE, () =>
    dbManager.transactions.getGstCashLedgerBalance()
  );
  ipcMain.handle(IPC_CHANNELS.RCM_OFFSET, (_e, input: any) =>
    dbManager.withWriteLock(() => dbManager.transactions.offsetRcmLiability(input))
  );
  ipcMain.handle(IPC_CHANNELS.GST_RETURN_PREPARE, (_e, input: any, savePreparation?: boolean) =>
    dbManager.withWriteLock(() => dbManager.gstReports.prepareReturns(input, savePreparation ?? true))
  );
  ipcMain.handle(IPC_CHANNELS.GST_RETURN_LIST, () =>
    dbManager.gstReports.listPreparations()
  );
  ipcMain.handle(IPC_CHANNELS.GST_RETURN_EXPORT_JSON, (_e, input: any) =>
    dbManager.withWriteLock(() => dbManager.gstReports.exportGstr1PortalJson(input))
  );
  ipcMain.handle(IPC_CHANNELS.GST_RETURN_LOCK_PERIOD, (_e, periodKey: string, notes?: string) =>
    dbManager.withWriteLock(() => dbManager.gstReports.lockPeriod(periodKey, notes))
  );
  ipcMain.handle(IPC_CHANNELS.GST2B_PREVIEW, (_e, params: any) =>
    dbManager.gstr2b.previewGstr2bJson(params)
  );
  ipcMain.handle(IPC_CHANNELS.GST2B_IMPORT, (_e, params: any) =>
    dbManager.withWriteLock(() => dbManager.gstr2b.importGstr2bJson(params))
  );
  ipcMain.handle(IPC_CHANNELS.GST2B_GET_SUMMARY, (_e, periodKey: string) =>
    dbManager.gstr2b.getGstr2bSummary(periodKey)
  );
  ipcMain.handle(IPC_CHANNELS.GST2B_CONFIRM_MATCH, (_e, reconId: number, purchaseTxnId: number) =>
    dbManager.withWriteLock(() => dbManager.gstr2b.confirmGstr2bMatch(reconId, purchaseTxnId))
  );
  ipcMain.handle(IPC_CHANNELS.GST2B_SET_ELIGIBILITY, (_e, params: any) =>
    dbManager.withWriteLock(() => dbManager.gstr2b.setEligibilityDecision(params))
  );
  ipcMain.handle(IPC_CHANNELS.GST2B_RECORD_CLAIM, (_e, params: any) =>
    dbManager.withWriteLock(() => dbManager.gstr2b.recordItcClaim(params))
  );
  ipcMain.handle(IPC_CHANNELS.GST2B_LIST_CLAIMS, (_e, reconId: number) =>
    dbManager.gstr2b.listItcClaims(reconId)
  );
  ipcMain.handle(IPC_CHANNELS.GST2B_ITC_ACCOUNTING_RECON, (_e, periodKey?: string) =>
    dbManager.gstr2b.getItcAccountingReconciliation(periodKey)
  );

  // Settings
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => dbManager.getSettings());
  ipcMain.handle(IPC_CHANNELS.SETTINGS_SAVE, (_e, input: Partial<AppSettings>) =>
    dbManager.withWriteLock(() => dbManager.saveSettings(input))
  );

  // Accounting (v3)
  ipcMain.handle(IPC_CHANNELS.ACCOUNT_LIST, () => dbManager.journal.listAccounts());
  ipcMain.handle(IPC_CHANNELS.JOURNAL_LIST, () => dbManager.journal.listJournals());
  ipcMain.handle(IPC_CHANNELS.MIGRATION_DISCREPANCIES, () =>
    dbManager.journal.listMigrationDiscrepancies()
  );

  // Bank Accounts & Payments (Phase 5C)
  ipcMain.handle(IPC_CHANNELS.BANK_LIST, () => dbManager.payments.listBankAccounts());
  ipcMain.handle(IPC_CHANNELS.BANK_SAVE, (_e, input: SaveBankAccountInput) =>
    dbManager.withWriteLock(() => dbManager.payments.saveBankAccount(input))
  );
  ipcMain.handle(IPC_CHANNELS.PAYMENT_LIST, () => dbManager.payments.listPayments());
  ipcMain.handle(IPC_CHANNELS.PAYMENT_DETAIL, (_e, paymentId: number) =>
    dbManager.payments.getPaymentDetail(paymentId)
  );
  ipcMain.handle(IPC_CHANNELS.PAYMENT_RECORD, (_e, input: RecordPaymentInput) =>
    dbManager.withWriteLock(() => dbManager.payments.recordPayment(input))
  );
  ipcMain.handle(IPC_CHANNELS.ADVANCE_SUMMARY, (_e, partyId: number) =>
    dbManager.payments.getPartyAdvanceSummary(partyId)
  );
  ipcMain.handle(IPC_CHANNELS.ADVANCE_ALLOCATE, (_e, input: AllocateAdvanceInput) =>
    dbManager.withWriteLock(() => dbManager.payments.allocatePartyAdvance(input))
  );
  ipcMain.handle(IPC_CHANNELS.ADVANCE_REFUND, (_e, input: RefundAdvanceInput) =>
    dbManager.withWriteLock(() => dbManager.payments.refundPartyAdvance(input))
  );
  ipcMain.handle(
    IPC_CHANNELS.CHEQUE_CLEAR,
    (_e, paymentId: number, clearDate: string, bankAccountId?: number) =>
      dbManager.withWriteLock(() =>
        dbManager.payments.clearCheque(paymentId, clearDate, bankAccountId)
      )
  );
  ipcMain.handle(IPC_CHANNELS.CHEQUE_BOUNCE, (_e, paymentId: number, bounceDate: string) =>
    dbManager.withWriteLock(() => dbManager.payments.bounceCheque(paymentId, bounceDate))
  );
  ipcMain.handle(IPC_CHANNELS.PAYMENT_REVERSE, (_e, paymentId: number, reverseDate: string) =>
    dbManager.withWriteLock(() => dbManager.payments.reversePayment(paymentId, reverseDate))
  );
}
