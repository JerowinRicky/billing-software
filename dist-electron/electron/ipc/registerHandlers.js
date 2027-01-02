"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sanitizeExportFilename = sanitizeExportFilename;
exports.registerIpcHandlers = registerIpcHandlers;
const electron_1 = require("electron");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const ipc_channels_1 = require("../../shared/ipc-channels");
const importParser_1 = require("../db/importParser");
function sanitizeExportFilename(suggestedName) {
    const base = node_path_1.default.basename(String(suggestedName || 'export'));
    const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
    return cleaned || 'export';
}
function registerIpcHandlers(dbManager, licensingManager) {
    if (licensingManager) {
        electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.LICENSE_GET_STATUS, () => licensingManager.getStatus());
        electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.LICENSE_ACTIVATE, (_e, input) => licensingManager.activate(input));
        electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.LICENSE_REFRESH, () => licensingManager.refreshOnline());
        electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.LICENSE_DEACTIVATE, (_e, reason) => licensingManager.deactivate(reason));
    }
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.APP_INFO, () => ({
        version: electron_1.app.getVersion(),
        electron: process.versions.electron,
        platform: process.platform,
    }));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COMPANY_LIST, () => dbManager.listCompanies());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COMPANY_ACTIVE, () => dbManager.getActiveCompany());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COMPANY_CREATE, (_e, input) => dbManager.withWriteLock(() => dbManager.createCompany(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COMPANY_UPDATE, (_e, input) => dbManager.withWriteLock(() => dbManager.updateCompany(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COMPANY_SWITCH, (_e, companyId) => dbManager.withWriteLock(() => dbManager.switchCompany(companyId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.DASHBOARD_SUMMARY, () => dbManager.getDashboardSummary());
    // Tax Rates
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TAX_LIST, () => dbManager.masters.listTaxRates());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TAX_CREATE, (_e, input) => dbManager.withWriteLock(() => dbManager.masters.createTaxRate(input)));
    // Parties
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PARTY_LIST, () => dbManager.masters.listParties());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PARTY_SAVE, (_e, input) => dbManager.withWriteLock(() => dbManager.masters.saveParty(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PARTY_DELETE, (_e, partyId) => dbManager.withWriteLock(() => dbManager.masters.deleteParty(partyId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PARTY_LEDGER, (_e, partyId) => dbManager.masters.getPartyLedger(partyId));
    // Categories & Items
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.CATEGORY_LIST, () => dbManager.masters.listCategories());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.CATEGORY_CREATE, (_e, name) => dbManager.withWriteLock(() => dbManager.masters.createCategory(name)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_LIST, () => dbManager.masters.listItems());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_SAVE, (_e, input) => dbManager.withWriteLock(() => dbManager.masters.saveItem(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_DELETE, (_e, itemId) => dbManager.withWriteLock(() => dbManager.masters.deleteItem(itemId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_ASSIGN_CODE, () => dbManager.masters.assignItemCode());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_LIST_PAGE, (_e, filter) => dbManager.masters.listItemsPage(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_LIST_FILTERED_IDS, (_e, filter) => dbManager.masters.listFilteredItemIds(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_GENERATE_BARCODE, () => dbManager.masters.generateItemBarcode());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_BULK_PREVIEW, (_e, itemIds, patch) => dbManager.masters.previewBulkItemUpdate(itemIds, patch));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_BULK_EXECUTE, (_e, itemIds, patch) => dbManager.withWriteLock(() => dbManager.masters.executeBulkItemUpdate(itemIds, patch)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_ADJUST_STOCK, (_e, input) => dbManager.withWriteLock(() => dbManager.masters.adjustStock(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ITEM_STOCK_MOVEMENTS, (_e, itemId) => dbManager.masters.getStockMovements(itemId));
    // Transactions
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_LIST, (_e, txnTypes, opts) => dbManager.transactions.listTransactions(txnTypes, opts));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_LIST_PAGE, (_e, txnTypes, opts) => dbManager.transactions.listTransactionsPage(txnTypes, opts));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_DETAIL, (_e, txnId) => dbManager.transactions.getTransactionDetail(txnId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_NEXT_NUMBER, (_e, txnType) => dbManager.transactions.getNextTxnNumber(txnType));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_CREATE, (_e, input) => {
        licensingManager?.assertWriteAllowed();
        return dbManager.withWriteLock(() => dbManager.transactions.createTransaction(input));
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_UPDATE_DOC, (_e, input) => {
        licensingManager?.assertWriteAllowed();
        return dbManager.withWriteLock(() => dbManager.transactions.updateOrderOrChallan(input));
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_CANCEL, (_e, txnId, reason) => dbManager.withWriteLock(() => dbManager.transactions.cancelTransaction(txnId, reason)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_CONVERSION_CONTEXT, (_e, parentTxnId) => dbManager.transactions.getDocumentConversionContext(parentTxnId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_CONVERT_ESTIMATE, (_e, estimateId) => {
        licensingManager?.assertWriteAllowed();
        return dbManager.withWriteLock(() => dbManager.transactions.convertEstimateToSale(estimateId));
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_DELETE, (_e, txnId) => dbManager.withWriteLock(() => dbManager.transactions.deleteTransaction(txnId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_ELIGIBLE_FOR_RETURN, () => dbManager.transactions.listEligibleSalesForReturn());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TXN_RETURN_CONTEXT, (_e, saleTxnId) => dbManager.transactions.getSaleReturnContext(saleTxnId));
    // PDF Export
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PRINT_EXPORT_PDF, async (event, suggestedName) => {
        const win = electron_1.BrowserWindow.fromWebContents(event.sender);
        if (!win)
            return { saved: false };
        const safeName = sanitizeExportFilename(suggestedName);
        const { canceled, filePath } = await electron_1.dialog.showSaveDialog(win, {
            title: 'Export Invoice / Report PDF',
            defaultPath: `${safeName}.pdf`,
            filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
        });
        if (canceled || !filePath)
            return { saved: false };
        const pdfBuffer = await event.sender.printToPDF({ printBackground: true, pageSize: 'A4' });
        node_fs_1.default.writeFileSync(filePath, pdfBuffer);
        return { saved: true, filePath };
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.EXPORT_CSV, async (event, suggestedName, csvContent) => {
        const win = electron_1.BrowserWindow.fromWebContents(event.sender);
        if (!win)
            return { saved: false };
        if (typeof csvContent !== 'string')
            throw new Error('Invalid CSV content.');
        const safeName = sanitizeExportFilename(suggestedName);
        const { canceled, filePath } = await electron_1.dialog.showSaveDialog(win, {
            title: 'Export Report CSV',
            defaultPath: `${safeName}.csv`,
            filters: [{ name: 'CSV File', extensions: ['csv'] }],
        });
        if (canceled || !filePath)
            return { saved: false };
        node_fs_1.default.writeFileSync(filePath, csvContent, 'utf8');
        return { saved: true, filePath };
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BACKUP_EXPORT, async (event) => {
        const win = electron_1.BrowserWindow.fromWebContents(event.sender);
        if (!win)
            return { saved: false };
        const company = dbManager.getActiveCompany();
        const safeName = sanitizeExportFilename(`vyaparflow-backup-${company.name}`);
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        const { canceled, filePath } = await electron_1.dialog.showSaveDialog(win, {
            title: 'Save Company Database Backup',
            defaultPath: `${safeName}-${stamp}.sqlite`,
            filters: [{ name: 'SQLite Backup', extensions: ['sqlite', 'db'] }],
        });
        if (canceled || !filePath)
            return { saved: false };
        const res = await dbManager.withWriteLock(() => dbManager.exportBackupToFile(filePath));
        return { saved: true, ...res };
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BACKUP_PICK_AND_INSPECT, async (event) => {
        const win = electron_1.BrowserWindow.fromWebContents(event.sender);
        if (!win)
            return { canceled: true };
        const { canceled, filePaths } = await electron_1.dialog.showOpenDialog(win, {
            title: 'Select VyaparFlow Backup File',
            properties: ['openFile'],
            filters: [{ name: 'SQLite Backup', extensions: ['sqlite', 'db', 'bak'] }],
        });
        if (canceled || !filePaths || filePaths.length === 0)
            return { canceled: true };
        const filePath = filePaths[0];
        const info = dbManager.inspectBackupFile(filePath);
        return { canceled: false, filePath, info };
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BACKUP_RESTORE, (_e, filePath, opts) => {
        if (typeof filePath !== 'string' || !filePath.trim()) {
            throw new Error('Backup file path is required.');
        }
        return dbManager.withWriteLock(() => dbManager.restoreBackupFromFile(filePath, opts));
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.IMPORT_PICK_AND_PARSE, async (event) => {
        const win = electron_1.BrowserWindow.fromWebContents(event.sender);
        if (!win)
            return { canceled: true };
        const { canceled, filePaths } = await electron_1.dialog.showOpenDialog(win, {
            title: 'Select CSV or Excel File to Import',
            properties: ['openFile'],
            filters: [{ name: 'Spreadsheets', extensions: ['csv', 'xlsx'] }],
        });
        if (canceled || !filePaths || filePaths.length === 0)
            return { canceled: true };
        const file = await (0, importParser_1.parseImportFile)(filePaths[0]);
        return { canceled: false, file };
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.IMPORT_VALIDATE, (_e, input) => dbManager.importer.validateImportRows(input));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.IMPORT_EXECUTE, (_e, input) => dbManager.withWriteLock(() => dbManager.importer.executeImport(input)));
    // Reports
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_DAYBOOK, (_e, filter) => dbManager.reports.getDaybook(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_STOCK_SUMMARY, (_e, filter) => dbManager.reports.getStockSummary(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_GST, (_e, filter) => dbManager.reports.getGstReport(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_FINANCIAL, (_e, filter) => dbManager.reports.getFinancialReport(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_GENERAL_LEDGER, (_e, filter) => dbManager.reports.getGeneralLedger(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_TRIAL_BALANCE, (_e, filter) => dbManager.reports.getTrialBalance(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_PROFIT_LOSS, (_e, filter) => dbManager.reports.getProfitAndLoss(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_BALANCE_SHEET, (_e, asOfDate) => dbManager.reports.getBalanceSheet(asOfDate));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_CASH_FLOW, (_e, filter) => dbManager.reports.getCashFlowStatement(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_SALES_REGISTER, (_e, filter) => dbManager.reports.getSalesRegister(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_PURCHASE_REGISTER, (_e, filter) => dbManager.reports.getPurchaseRegister(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_PARTY_OUTSTANDING, (_e, filter) => dbManager.reports.getPartyOutstanding(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_STOCK_MOVEMENTS, (_e, filter) => dbManager.reports.getStockMovementsReport(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_EXPENSE_SUMMARY, (_e, filter) => dbManager.reports.getExpenseSummary(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_PAYMENT_REGISTER, (_e, filter) => dbManager.reports.getPaymentRegister(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_ORDER_REGISTER, (_e, txnType, filter) => dbManager.reports.getOrderRegisterReport(txnType, filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_PENDING_INVOICING, (_e, filter) => dbManager.reports.getPendingInvoicingReport(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_DASHBOARD_ANALYTICS, (_e, filter) => dbManager.reports.getDashboardAnalytics(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_AGING, (_e, partyType, asOfDate, partyId) => dbManager.reports.getAgingReport(partyType, asOfDate, partyId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_DUE_DATE_REGISTER, (_e, filter) => dbManager.reports.getDueDateRegister(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_FY_SUMMARY, (_e, fyKey) => dbManager.reports.getFinancialYearSummary(fyKey));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PERIOD_LIST, () => dbManager.listAccountingPeriods());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PERIOD_CREATE, (_e, input) => dbManager.withWriteLock(() => dbManager.createAccountingPeriod(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PERIOD_LOCK, (_e, fyKey, reason) => dbManager.withWriteLock(() => dbManager.lockAccountingPeriod(fyKey, reason)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PERIOD_UNLOCK, (_e, fyKey, reason) => dbManager.withWriteLock(() => dbManager.unlockAccountingPeriod(fyKey, reason)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PERIOD_AUDIT_LOGS, (_e, fyKey) => dbManager.listPeriodAuditLogs(fyKey));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_RECONCILIATION, () => dbManager.reports.getReconciliationDiagnostics());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.AUDIT_LIST, (_e, limit) => dbManager.journal.listAuditLogs(limit));
    // Warehouses & Stock Transfers
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.WAREHOUSE_LIST, (_e, includeInactive) => dbManager.inventory.listWarehouses(includeInactive));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.WAREHOUSE_SAVE, (_e, input) => dbManager.withWriteLock(() => dbManager.inventory.saveWarehouse(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.WAREHOUSE_DEACTIVATE, (_e, warehouseId) => dbManager.withWriteLock(() => dbManager.inventory.deactivateWarehouse(warehouseId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.WAREHOUSE_DELETE, (_e, warehouseId) => dbManager.withWriteLock(() => dbManager.inventory.deleteWarehouse(warehouseId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.WAREHOUSE_ITEM_STOCK, (_e, itemId, warehouseId) => dbManager.inventory.getWarehouseStock(itemId, warehouseId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.WAREHOUSE_STOCK_SUMMARY, (_e, warehouseId) => dbManager.reports.getWarehouseStockSummary(warehouseId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TRANSFER_LIST, () => dbManager.inventory.listStockTransfers());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TRANSFER_CREATE, (_e, input) => {
        licensingManager?.assertWriteAllowed();
        return dbManager.withWriteLock(() => dbManager.inventory.createStockTransfer(input));
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.TRANSFER_REVERSE, (_e, transferId, reverseDate) => dbManager.withWriteLock(() => dbManager.inventory.reverseStockTransfer(transferId, reverseDate)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ADJ_LIST, (_e, kind) => dbManager.advancedInventory.listStockAdjustments(kind));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ADJ_SAVE, (_e, input) => dbManager.withWriteLock(() => dbManager.advancedInventory.saveStockAdjustment(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ADJ_POST, (_e, adjustmentId) => {
        licensingManager?.assertWriteAllowed();
        return dbManager.withWriteLock(() => dbManager.advancedInventory.postStockAdjustment(adjustmentId));
    });
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ADJ_REVERSE, (_e, adjustmentId, reverseDate, reason) => dbManager.withWriteLock(() => dbManager.advancedInventory.reverseStockAdjustment(adjustmentId, reverseDate, reason)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COUNT_LIST, () => dbManager.advancedInventory.listStockCounts());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COUNT_DETAIL, (_e, countId) => dbManager.advancedInventory.getStockCountDetail(countId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COUNT_CREATE, (_e, input) => dbManager.withWriteLock(() => dbManager.advancedInventory.createStockCount(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COUNT_UPDATE_LINES, (_e, countId, lines, status) => dbManager.withWriteLock(() => dbManager.advancedInventory.updateStockCountLines(countId, lines, status)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COUNT_POST, (_e, countId, forceOverwrite) => dbManager.withWriteLock(() => dbManager.advancedInventory.postStockCount(countId, forceOverwrite)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COUNT_RECOUNT, (_e, countId) => dbManager.withWriteLock(() => dbManager.advancedInventory.recountStockCount(countId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COUNT_CANCEL, (_e, countId) => dbManager.withWriteLock(() => dbManager.advancedInventory.cancelStockCount(countId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.COUNT_REVERSE, (_e, countId, reverseDate, reason) => dbManager.withWriteLock(() => dbManager.advancedInventory.reverseStockCount(countId, reverseDate, reason)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BATCH_UNBATCHED_LIST, () => dbManager.advancedInventory.listUnbatchedBatchItems());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BATCH_ASSIGN_LEGACY, (_e, input) => dbManager.withWriteLock(() => dbManager.advancedInventory.assignLegacyOpeningBatches(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REORDER_LIST, (_e, warehouseId) => dbManager.advancedInventory.listReorderRules(warehouseId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REORDER_SAVE, (_e, input) => dbManager.withWriteLock(() => dbManager.advancedInventory.saveReorderRule(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BATCH_LIST, (_e, filter) => dbManager.advancedInventory.listItemBatches(filter));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BATCH_CREATE, (_e, input) => dbManager.withWriteLock(() => dbManager.advancedInventory.createItemBatch(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BATCH_MOVEMENTS, (_e, batchId) => dbManager.advancedInventory.getBatchMovements(batchId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.REPORT_WAREHOUSE_VALUATION, (_e, warehouseId) => dbManager.reports.getWarehouseValuationReport(warehouseId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.RCM_RULE_LIST, () => dbManager.transactions.listRcmRules());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.RCM_SETTLE, (_e, input) => dbManager.withWriteLock(() => dbManager.transactions.settleRcmLiability(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.RCM_SETTLEMENT_LIST, (_e, transactionId) => dbManager.transactions.listRcmSettlements(transactionId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.RCM_SETTLEMENT_REVERSE, (_e, settlementId, reason) => dbManager.withWriteLock(() => dbManager.transactions.reverseRcmSettlement(settlementId, reason)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST_CASH_DEPOSIT, (_e, input) => dbManager.withWriteLock(() => dbManager.transactions.depositGstCashLedger(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST_CASH_DEPOSIT_LIST, () => dbManager.transactions.listGstCashDeposits());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST_CASH_DEPOSIT_REVERSE, (_e, depositId, reason) => dbManager.withWriteLock(() => dbManager.transactions.reverseGstCashDeposit(depositId, reason)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST_CASH_BALANCE, () => dbManager.transactions.getGstCashLedgerBalance());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.RCM_OFFSET, (_e, input) => dbManager.withWriteLock(() => dbManager.transactions.offsetRcmLiability(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST_RETURN_PREPARE, (_e, input, savePreparation) => dbManager.withWriteLock(() => dbManager.gstReports.prepareReturns(input, savePreparation ?? true)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST_RETURN_LIST, () => dbManager.gstReports.listPreparations());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST_RETURN_EXPORT_JSON, (_e, input) => dbManager.withWriteLock(() => dbManager.gstReports.exportGstr1PortalJson(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST_RETURN_LOCK_PERIOD, (_e, periodKey, notes) => dbManager.withWriteLock(() => dbManager.gstReports.lockPeriod(periodKey, notes)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST2B_PREVIEW, (_e, params) => dbManager.gstr2b.previewGstr2bJson(params));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST2B_IMPORT, (_e, params) => dbManager.withWriteLock(() => dbManager.gstr2b.importGstr2bJson(params)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST2B_GET_SUMMARY, (_e, periodKey) => dbManager.gstr2b.getGstr2bSummary(periodKey));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST2B_CONFIRM_MATCH, (_e, reconId, purchaseTxnId) => dbManager.withWriteLock(() => dbManager.gstr2b.confirmGstr2bMatch(reconId, purchaseTxnId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST2B_SET_ELIGIBILITY, (_e, params) => dbManager.withWriteLock(() => dbManager.gstr2b.setEligibilityDecision(params)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST2B_RECORD_CLAIM, (_e, params) => dbManager.withWriteLock(() => dbManager.gstr2b.recordItcClaim(params)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST2B_LIST_CLAIMS, (_e, reconId) => dbManager.gstr2b.listItcClaims(reconId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.GST2B_ITC_ACCOUNTING_RECON, (_e, periodKey) => dbManager.gstr2b.getItcAccountingReconciliation(periodKey));
    // Settings
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.SETTINGS_GET, () => dbManager.getSettings());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.SETTINGS_SAVE, (_e, input) => dbManager.withWriteLock(() => dbManager.saveSettings(input)));
    // Accounting (v3)
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ACCOUNT_LIST, () => dbManager.journal.listAccounts());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.JOURNAL_LIST, () => dbManager.journal.listJournals());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.MIGRATION_DISCREPANCIES, () => dbManager.journal.listMigrationDiscrepancies());
    // Bank Accounts & Payments (Phase 5C)
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BANK_LIST, () => dbManager.payments.listBankAccounts());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.BANK_SAVE, (_e, input) => dbManager.withWriteLock(() => dbManager.payments.saveBankAccount(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PAYMENT_LIST, () => dbManager.payments.listPayments());
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PAYMENT_DETAIL, (_e, paymentId) => dbManager.payments.getPaymentDetail(paymentId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PAYMENT_RECORD, (_e, input) => dbManager.withWriteLock(() => dbManager.payments.recordPayment(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ADVANCE_SUMMARY, (_e, partyId) => dbManager.payments.getPartyAdvanceSummary(partyId));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ADVANCE_ALLOCATE, (_e, input) => dbManager.withWriteLock(() => dbManager.payments.allocatePartyAdvance(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.ADVANCE_REFUND, (_e, input) => dbManager.withWriteLock(() => dbManager.payments.refundPartyAdvance(input)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.CHEQUE_CLEAR, (_e, paymentId, clearDate, bankAccountId) => dbManager.withWriteLock(() => dbManager.payments.clearCheque(paymentId, clearDate, bankAccountId)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.CHEQUE_BOUNCE, (_e, paymentId, bounceDate) => dbManager.withWriteLock(() => dbManager.payments.bounceCheque(paymentId, bounceDate)));
    electron_1.ipcMain.handle(ipc_channels_1.IPC_CHANNELS.PAYMENT_REVERSE, (_e, paymentId, reverseDate) => dbManager.withWriteLock(() => dbManager.payments.reversePayment(paymentId, reverseDate)));
}
