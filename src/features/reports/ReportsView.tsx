import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, AlertTriangle, Search } from 'lucide-react';
import { buildCsvReport } from '@shared/csv';
import type {
  Account,
  AccountingPeriod,
  AgingReport,
  AuditLogEntry,
  BalanceSheetReport,
  CashFlowReport,
  DueDateRegisterRow,
  FinancialYearSummaryReport,
  GeneralLedgerReport,
  GstSummaryReport,
  Item,
  ItemBatch,
  OrderRegisterRow,
  Party,
  PartyOutstandingRow,
  PaymentMode,
  PaymentRegisterRow,
  PendingInvoicingRow,
  ProfitAndLossReport,
  ReconciliationReport,
  ReorderRule,
  ReportFilter,
  StockAdjustment,
  StockCountSession,
  StockMovementReportRow,
  StockSummaryRow,
  StockTransfer,
  Transaction,
  TrialBalanceReport,
  TxnStatus,
  TxnType,
  Warehouse,
  WarehouseStockRow,
  WarehouseValuationRow,
} from '@shared/types';

interface ReportsViewProps {
  currency: string;
}

type ReportId =
  | 'daybook'
  | 'general_ledger'
  | 'trial_balance'
  | 'profit_loss'
  | 'balance_sheet'
  | 'cash_flow'
  | 'party_outstanding'
  | 'payment_register'
  | 'sales_register'
  | 'purchase_register'
  | 'expense_summary'
  | 'stock_summary'
  | 'stock_movements'
  | 'warehouse_stock'
  | 'transfer_register'
  | 'stock_adj_register'
  | 'count_variance'
  | 'damaged_register'
  | 'expired_register'
  | 'reorder_recs'
  | 'batch_summary'
  | 'expiry_forecast'
  | 'warehouse_valuation'
  | 'po_register'
  | 'so_register'
  | 'dc_register'
  | 'pending_po'
  | 'pending_so'
  | 'pending_deliveries'
  | 'pending_invoicing'
  | 'receivables_aging'
  | 'payables_aging'
  | 'due_date_register'
  | 'fy_summary'
  | 'diagnostics'
  | 'gst';

const FINANCIAL_REPORTS: Array<{ id: ReportId; label: string }> = [
  { id: 'daybook', label: 'Day Book' },
  { id: 'general_ledger', label: 'General Ledger' },
  { id: 'trial_balance', label: 'Trial Balance' },
  { id: 'profit_loss', label: 'Profit & Loss' },
  { id: 'balance_sheet', label: 'Balance Sheet' },
  { id: 'cash_flow', label: 'Cash Flow Statement' },
  { id: 'fy_summary', label: 'Financial Year Summary' },
  { id: 'diagnostics', label: 'Integrity & Audit' },
  { id: 'gst', label: 'GST (GSTR-1 / 3B)' },
];

const OPERATIONAL_REPORTS: Array<{ id: ReportId; label: string }> = [
  { id: 'party_outstanding', label: 'Party Outstanding' },
  { id: 'receivables_aging', label: 'Receivables Aging' },
  { id: 'payables_aging', label: 'Payables Aging' },
  { id: 'due_date_register', label: 'Due Date Register' },
  { id: 'payment_register', label: 'Payment Register' },
  { id: 'sales_register', label: 'Sales Register' },
  { id: 'purchase_register', label: 'Purchase Register' },
  { id: 'expense_summary', label: 'Expense Summary' },
  { id: 'stock_summary', label: 'Stock Summary' },
  { id: 'stock_movements', label: 'Stock Movements' },
  { id: 'warehouse_stock', label: 'Warehouse Stock Summary' },
  { id: 'warehouse_valuation', label: 'Warehouse-wise Inventory Valuation' },
  { id: 'transfer_register', label: 'Transfer Register' },
  { id: 'stock_adj_register', label: 'Stock Adjustment Register' },
  { id: 'count_variance', label: 'Physical Stock Count Variance' },
  { id: 'damaged_register', label: 'Damaged Stock Register' },
  { id: 'expired_register', label: 'Expired Stock Register' },
  { id: 'reorder_recs', label: 'Reorder Recommendations' },
  { id: 'batch_summary', label: 'Batch Stock Summary' },
  { id: 'expiry_forecast', label: 'Expiry Forecast' },
  { id: 'po_register', label: 'Purchase Order Register' },
  { id: 'so_register', label: 'Sales Order Register' },
  { id: 'dc_register', label: 'Delivery Challan Register' },
  { id: 'pending_po', label: 'Pending Purchase Orders' },
  { id: 'pending_so', label: 'Pending Sales Orders' },
  { id: 'pending_deliveries', label: 'Pending Deliveries' },
  { id: 'pending_invoicing', label: 'Pending Invoicing' },
];

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function ReportsView({ currency }: ReportsViewProps) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;

  const [activeReport, setActiveReport] = useState<ReportId>('daybook');
  const [fromDate, setFromDate] = useState(monthStart);
  const [toDate, setToDate] = useState(today);
  const [partyId, setPartyId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [itemId, setItemId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [txnType, setTxnType] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');

  const [parties, setParties] = useState<Party[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Report data states
  const [daybook, setDaybook] = useState<Transaction[]>([]);
  const [generalLedger, setGeneralLedger] = useState<GeneralLedgerReport | null>(null);
  const [trialBalance, setTrialBalance] = useState<TrialBalanceReport | null>(null);
  const [profitLoss, setProfitLoss] = useState<ProfitAndLossReport | null>(null);
  const [balanceSheet, setBalanceSheet] = useState<BalanceSheetReport | null>(null);
  const [cashFlow, setCashFlow] = useState<CashFlowReport | null>(null);
  const [partyOutstanding, setPartyOutstanding] = useState<PartyOutstandingRow[]>([]);
  const [paymentRegister, setPaymentRegister] = useState<PaymentRegisterRow[]>([]);
  const [salesRegister, setSalesRegister] = useState<Transaction[]>([]);
  const [purchaseRegister, setPurchaseRegister] = useState<Transaction[]>([]);
  const [expenseSummary, setExpenseSummary] = useState<Transaction[]>([]);
  const [stockSummary, setStockSummary] = useState<StockSummaryRow[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementReportRow[]>([]);
  const [gstReport, setGstReport] = useState<GstSummaryReport | null>(null);
  const [agingReport, setAgingReport] = useState<AgingReport | null>(null);
  const [dueDateRows, setDueDateRows] = useState<DueDateRegisterRow[]>([]);
  const [fySummary, setFySummary] = useState<FinancialYearSummaryReport | null>(null);
  const [periods, setPeriods] = useState<AccountingPeriod[]>([]);
  const [selectedFyKey, setSelectedFyKey] = useState('');
  const [reconciliation, setReconciliation] = useState<ReconciliationReport | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [warehouseStock, setWarehouseStock] = useState<WarehouseStockRow[]>([]);
  const [transferRegister, setTransferRegister] = useState<StockTransfer[]>([]);
  const [orderRows, setOrderRows] = useState<OrderRegisterRow[]>([]);
  const [pendingInvoicingRows, setPendingInvoicingRows] = useState<PendingInvoicingRow[]>([]);
  const [adjRegisterRows, setAdjRegisterRows] = useState<StockAdjustment[]>([]);
  const [countSessions, setCountSessions] = useState<StockCountSession[]>([]);
  const [reorderRows, setReorderRows] = useState<ReorderRule[]>([]);
  const [batchRows, setBatchRows] = useState<ItemBatch[]>([]);
  const [whValRows, setWhValRows] = useState<WarehouseValuationRow[]>([]);

  useEffect(() => {
    void Promise.all([
      window.billingApi.listParties(),
      window.billingApi.listAccounts(),
      window.billingApi.listItems(),
      window.billingApi.listAccountingPeriods(),
      window.billingApi.getSettings(),
      window.billingApi.listWarehouses(true),
    ]).then(([p, a, i, per, cfg, whs]) => {
      setParties(p);
      setAccounts(a);
      setItems(i);
      setPeriods(per);
      setSelectedFyKey(cfg.active_fy_key || per[0]?.fy_key || '');
      setWarehouses(whs);
    });
  }, []);

  const loadActiveReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    setExportNotice(null);
    const filter: ReportFilter = {
      fromDate,
      toDate,
      partyId: partyId ? Number(partyId) : undefined,
      accountId: accountId ? Number(accountId) : undefined,
      itemId: itemId ? Number(itemId) : undefined,
      warehouseId: warehouseId ? Number(warehouseId) : undefined,
      txnType: (txnType || undefined) as TxnType | undefined,
      paymentMode: (paymentMode || undefined) as PaymentMode | undefined,
      status: (statusFilter || undefined) as TxnStatus | 'all' | undefined,
    };

    try {
      switch (activeReport) {
        case 'daybook':
          setDaybook(await window.billingApi.getDaybookReport(filter));
          break;
        case 'general_ledger':
          setGeneralLedger(await window.billingApi.getGeneralLedgerReport(filter));
          break;
        case 'trial_balance':
          setTrialBalance(await window.billingApi.getTrialBalanceReport({ fromDate, toDate }));
          break;
        case 'profit_loss':
          setProfitLoss(await window.billingApi.getProfitAndLossReport({ fromDate, toDate }));
          break;
        case 'balance_sheet':
          setBalanceSheet(await window.billingApi.getBalanceSheetReport(toDate));
          break;
        case 'cash_flow':
          setCashFlow(await window.billingApi.getCashFlowReport({ fromDate, toDate }));
          break;
        case 'party_outstanding':
          setPartyOutstanding(await window.billingApi.getPartyOutstandingReport(filter));
          break;
        case 'payment_register':
          setPaymentRegister(await window.billingApi.getPaymentRegisterReport(filter));
          break;
        case 'sales_register':
          setSalesRegister(await window.billingApi.getSalesRegisterReport(filter));
          break;
        case 'purchase_register':
          setPurchaseRegister(await window.billingApi.getPurchaseRegisterReport(filter));
          break;
        case 'expense_summary':
          setExpenseSummary(await window.billingApi.getExpenseSummaryReport(filter));
          break;
        case 'stock_summary':
          setStockSummary(await window.billingApi.getStockSummaryReport(filter));
          break;
        case 'stock_movements':
          setStockMovements(await window.billingApi.getStockMovementsReport(filter));
          break;
        case 'warehouse_stock':
          setWarehouseStock(
            await window.billingApi.getWarehouseStockSummary(
              warehouseId ? Number(warehouseId) : undefined
            )
          );
          break;
        case 'transfer_register':
          setTransferRegister(await window.billingApi.listStockTransfers());
          break;
        case 'stock_adj_register':
        case 'damaged_register':
        case 'expired_register': {
          const allAdj = await window.billingApi.listStockAdjustments();
          const filtered = allAdj.filter((a) => {
            if (fromDate && a.adjustment_date < fromDate) return false;
            if (toDate && a.adjustment_date > toDate) return false;
            if (warehouseId && a.warehouse_id !== Number(warehouseId)) return false;
            if (activeReport === 'damaged_register') return a.reason.toLowerCase().includes('damaged');
            if (activeReport === 'expired_register') return a.reason.toLowerCase().includes('expired');
            return true;
          });
          setAdjRegisterRows(filtered);
          break;
        }
        case 'count_variance': {
          const list = await window.billingApi.listStockCounts();
          const details = await Promise.all(list.map((c) => window.billingApi.getStockCountDetail(c.id)));
          setCountSessions(details);
          break;
        }
        case 'reorder_recs': {
          const rules = await window.billingApi.listReorderRules(warehouseId ? Number(warehouseId) : undefined);
          setReorderRows(rules.filter((r) => r.alert_status !== 'ok'));
          break;
        }
        case 'batch_summary':
        case 'expiry_forecast': {
          const bList = await window.billingApi.listItemBatches({
            warehouseId: warehouseId ? Number(warehouseId) : undefined,
          });
          setBatchRows(
            activeReport === 'expiry_forecast'
              ? bList.filter((b) => b.expiry_date !== '')
              : bList
          );
          break;
        }
        case 'warehouse_valuation':
          setWhValRows(
            await window.billingApi.getWarehouseValuationReport(
              warehouseId ? Number(warehouseId) : undefined
            )
          );
          break;
        case 'po_register':
          setOrderRows(await window.billingApi.getOrderRegisterReport('purchase_order', filter));
          break;
        case 'so_register':
          setOrderRows(await window.billingApi.getOrderRegisterReport('sale_order', filter));
          break;
        case 'dc_register':
          setOrderRows(await window.billingApi.getOrderRegisterReport('delivery_challan', filter));
          break;
        case 'pending_po': {
          const allPo = await window.billingApi.getOrderRegisterReport('purchase_order', filter);
          setOrderRows(
            allPo.filter((r) => r.status !== 'draft' && r.status !== 'cancelled' && r.remaining_qty > 0)
          );
          break;
        }
        case 'pending_so':
        case 'pending_deliveries': {
          const allSo = await window.billingApi.getOrderRegisterReport('sale_order', filter);
          setOrderRows(
            allSo.filter((r) => r.status !== 'draft' && r.status !== 'cancelled' && r.remaining_qty > 0)
          );
          break;
        }
        case 'pending_invoicing':
          setPendingInvoicingRows(await window.billingApi.getPendingInvoicingReport(filter));
          break;
        case 'receivables_aging':
          setAgingReport(
            await window.billingApi.getAgingReport(
              'customer',
              toDate,
              partyId ? Number(partyId) : undefined
            )
          );
          break;
        case 'payables_aging':
          setAgingReport(
            await window.billingApi.getAgingReport(
              'supplier',
              toDate,
              partyId ? Number(partyId) : undefined
            )
          );
          break;
        case 'due_date_register':
          setDueDateRows(await window.billingApi.getDueDateRegister(filter));
          break;
        case 'fy_summary':
          if (selectedFyKey) {
            setFySummary(await window.billingApi.getFinancialYearSummary(selectedFyKey));
          }
          break;
        case 'diagnostics': {
          const [rec, logs] = await Promise.all([
            window.billingApi.getReconciliationReport(),
            window.billingApi.listAuditLogs(100),
          ]);
          setReconciliation(rec);
          setAuditLogs(logs);
          break;
        }
        case 'gst':
          setGstReport(await window.billingApi.getGstReport({ fromDate, toDate }));
          break;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load report.');
    } finally {
      setLoading(false);
    }
  }, [activeReport, fromDate, toDate, partyId, accountId, itemId, warehouseId, txnType, paymentMode, statusFilter, selectedFyKey]);

  useEffect(() => {
    void loadActiveReport();
  }, [loadActiveReport]);

  const q = search.trim().toLowerCase();

  const filteredDaybook = daybook.filter(
    (t) =>
      !q ||
      t.txn_number.toLowerCase().includes(q) ||
      (t.party_name || '').toLowerCase().includes(q) ||
      t.txn_type.toLowerCase().includes(q)
  );
  const filteredPartyOut = partyOutstanding.filter(
    (p) => !q || p.party_name.toLowerCase().includes(q)
  );
  const filteredPayments = paymentRegister.filter(
    (p) =>
      !q ||
      p.payment_number.toLowerCase().includes(q) ||
      p.party_name.toLowerCase().includes(q) ||
      p.account_name.toLowerCase().includes(q)
  );
  const filteredSales = salesRegister.filter(
    (t) => !q || t.txn_number.toLowerCase().includes(q) || (t.party_name || '').toLowerCase().includes(q)
  );
  const filteredPurchases = purchaseRegister.filter(
    (t) => !q || t.txn_number.toLowerCase().includes(q) || (t.party_name || '').toLowerCase().includes(q)
  );
  const filteredExpenses = expenseSummary.filter(
    (t) => !q || t.txn_number.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q)
  );
  const filteredStock = stockSummary.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || s.sku.toLowerCase().includes(q)
  );
  const filteredMovements = stockMovements.filter(
    (m) => !q || m.item_name.toLowerCase().includes(q) || m.movement_kind.toLowerCase().includes(q)
  );

  const handleExportCsv = async () => {
    let filename = `${activeReport}_${fromDate}_${toDate}`;
    let csv = '';

    if (activeReport === 'daybook') {
      csv = buildCsvReport(
        ['Date', 'Voucher #', 'Type', 'Party', 'Total', 'Paid', 'Balance', 'Status'],
        filteredDaybook.map((t) => [
          t.txn_date,
          t.txn_number,
          t.txn_type,
          t.party_name || 'Walk-in / Cash',
          t.total_amount,
          t.paid_amount,
          t.balance_due,
          t.status,
        ])
      );
    } else if (activeReport === 'general_ledger' && generalLedger) {
      csv = buildCsvReport(
        ['Date', 'Journal #', 'Account', 'Party', 'Description', 'Debit', 'Credit', 'Running Balance'],
        generalLedger.lines.map((l) => [
          l.entry_date,
          l.journal_id,
          l.account_name,
          l.party_name,
          l.narration,
          l.debit,
          l.credit,
          l.running_balance,
        ])
      );
    } else if (activeReport === 'trial_balance' && trialBalance) {
      csv = buildCsvReport(
        ['Code', 'Account', 'Group', 'Open Dr', 'Open Cr', 'Period Dr', 'Period Cr', 'Close Dr', 'Close Cr'],
        [
          ...trialBalance.rows.map((r) => [
            r.code,
            r.name,
            r.group_type,
            r.opening_debit,
            r.opening_credit,
            r.period_debit,
            r.period_credit,
            r.closing_debit,
            r.closing_credit,
          ]),
          [
            '',
            'TOTAL',
            '',
            trialBalance.total_opening_debit,
            trialBalance.total_opening_credit,
            trialBalance.total_period_debit,
            trialBalance.total_period_credit,
            trialBalance.total_closing_debit,
            trialBalance.total_closing_credit,
          ],
        ]
      );
    } else if (activeReport === 'profit_loss' && profitLoss) {
      csv = buildCsvReport(
        ['Line Item', 'Amount'],
        [
          ['Period', `${profitLoss.fromDate} to ${profitLoss.toDate}`],
          ['Revenue (Gross)', profitLoss.revenue],
          ['Less: Sales Returns', profitLoss.sales_returns],
          ['Net Revenue', profitLoss.net_revenue],
          ['Direct Costs (Purchases)', profitLoss.direct_costs],
          ['Cost of Goods Sold (COGS)', profitLoss.cost_of_goods_sold],
          ['Gross Profit', profitLoss.gross_profit],
          ['Other Income', profitLoss.other_income],
          ['Operating Expenses', profitLoss.operating_expenses],
          ['Net Profit / Loss', profitLoss.net_profit],
        ]
      );
    } else if (activeReport === 'balance_sheet' && balanceSheet) {
      filename = `balance_sheet_${toDate}`;
      csv = buildCsvReport(
        ['Section', 'Code', 'Account', 'Amount'],
        [
          ...balanceSheet.assets.map((a) => ['Asset', a.code, a.name, a.amount]),
          ['Asset', '', 'Total Assets', balanceSheet.total_assets],
          ...balanceSheet.liabilities.map((l) => ['Liability', l.code, l.name, l.amount]),
          ['Liability', '', 'Total Liabilities', balanceSheet.total_liabilities],
          ...balanceSheet.equity.map((eq) => ['Equity', eq.code, eq.name, eq.amount]),
          ['Equity', '', 'Current Period Profit', balanceSheet.current_period_profit],
          ['Equity', '', 'Total Equity', balanceSheet.total_equity],
        ]
      );
    } else if (activeReport === 'cash_flow' && cashFlow) {
      csv = buildCsvReport(
        ['Cash Flow Component', 'Amount'],
        [
          ['Period', `${cashFlow.fromDate} to ${cashFlow.toDate}`],
          ['Opening Cash & Bank', cashFlow.opening_cash_and_bank],
          ['Inflows from Customers', cashFlow.inflows_from_customers],
          ['Outflows to Suppliers & Expenses', cashFlow.outflows_to_suppliers_and_expenses],
          ['Other Inflows', cashFlow.other_inflows],
          ['Other Outflows', cashFlow.other_outflows],
          ['Net Cash Movement', cashFlow.net_cash_flow],
          ['Closing Cash & Bank', cashFlow.closing_cash_and_bank],
        ]
      );
    } else if (activeReport === 'party_outstanding') {
      filename = `party_outstanding_${today}`;
      csv = buildCsvReport(
        ['Party', 'Type', 'Receivable Due', 'Payable Due', 'Customer Advance', 'Supplier Advance', 'Net Outstanding'],
        filteredPartyOut.map((p) => [
          p.party_name,
          p.party_type,
          p.receivable_due,
          p.payable_due,
          p.customer_advance,
          p.supplier_advance,
          p.net_outstanding,
        ])
      );
    } else if (activeReport === 'payment_register') {
      csv = buildCsvReport(
        ['Date', 'Payment #', 'Direction', 'Mode', 'Party', 'Account', 'Amount', 'Allocated', 'Unallocated', 'Status'],
        filteredPayments.map((p) => [
          p.payment_date,
          p.payment_number,
          p.direction,
          p.payment_mode,
          p.party_name,
          p.account_name,
          p.amount,
          p.allocated_amount,
          p.unallocated_amount,
          p.cheque_status,
        ])
      );
    } else if (activeReport === 'sales_register') {
      csv = buildCsvReport(
        ['Date', 'Invoice #', 'Type', 'Customer', 'Taxable', 'GST', 'Total', 'Paid', 'Outstanding', 'Status'],
        filteredSales.map((t) => [
          t.txn_date,
          t.txn_number,
          t.txn_type,
          t.party_name || 'Walk-in / Cash',
          t.subtotal - t.discount_amount,
          t.tax_amount,
          t.total_amount,
          t.paid_amount,
          t.balance_due,
          t.status,
        ])
      );
    } else if (activeReport === 'purchase_register') {
      csv = buildCsvReport(
        ['Date', 'Bill #', 'Type', 'Supplier', 'Taxable', 'GST', 'Total', 'Paid', 'Outstanding', 'Status'],
        filteredPurchases.map((t) => [
          t.txn_date,
          t.txn_number,
          t.txn_type,
          t.party_name || 'Walk-in / Cash',
          t.subtotal - t.discount_amount,
          t.tax_amount,
          t.total_amount,
          t.paid_amount,
          t.balance_due,
          t.status,
        ])
      );
    } else if (activeReport === 'expense_summary') {
      csv = buildCsvReport(
        ['Date', 'Voucher #', 'Description', 'Amount', 'Status'],
        filteredExpenses.map((t) => [t.txn_date, t.txn_number, t.notes || 'Expense', t.total_amount, t.status])
      );
    } else if (activeReport === 'stock_summary') {
      filename = `stock_summary_${today}`;
      csv = buildCsvReport(
        ['Item', 'SKU', 'HSN', 'Unit', 'Qty', 'Avg Cost', 'Stock Value'],
        filteredStock.map((s) => [s.name, s.sku, s.hsn_sac, s.unit, s.current_stock, s.purchase_price, s.stock_value])
      );
    } else if (activeReport === 'stock_movements') {
      csv = buildCsvReport(
        ['Date', 'Item', 'Warehouse', 'Kind', 'Qty Delta', 'Unit Cost', 'Value', 'Ref'],
        filteredMovements.map((m) => [
          m.movement_date,
          m.item_name,
          m.warehouse_name,
          m.movement_kind,
          m.qty_delta,
          m.unit_cost,
          m.total_value,
          m.source_id ? `${m.source_type} #${m.source_id}` : m.source_type,
        ])
      );
    } else if (activeReport === 'receivables_aging' || activeReport === 'payables_aging') {
      if (agingReport) {
        filename = `${activeReport}_${toDate}`;
        csv = buildCsvReport(
          ['Party', 'Not Due', '1-30 Days', '31-60 Days', '61-90 Days', '> 90 Days', 'Total Outstanding'],
          [
            ...agingReport.rows.map((r) => [
              r.party_name,
              r.not_due,
              r.days_1_30,
              r.days_31_60,
              r.days_61_90,
              r.above_90,
              r.total_outstanding,
            ]),
            [
              'TOTAL',
              agingReport.totals.not_due,
              agingReport.totals.days_1_30,
              agingReport.totals.days_31_60,
              agingReport.totals.days_61_90,
              agingReport.totals.above_90,
              agingReport.totals.total_outstanding,
            ],
          ]
        );
      }
    } else if (activeReport === 'due_date_register') {
      csv = buildCsvReport(
        ['Type', 'Number', 'Date', 'Due Date', 'Terms', 'Party', 'Days Overdue', 'Total', 'Paid', 'Balance'],
        dueDateRows.map((r) => [
          r.txn_type,
          r.txn_number,
          r.txn_date,
          r.due_date || '',
          r.payment_terms,
          r.party_name,
          r.days_overdue,
          r.total_amount,
          r.paid_amount,
          r.balance_due,
        ])
      );
    } else if (activeReport === 'fy_summary' && fySummary) {
      filename = `fy_summary_${fySummary.period.fy_key}`;
      csv = buildCsvReport(
        ['Metric', 'Value'],
        [
          ['Financial Year', `${fySummary.period.label} (${fySummary.period.start_date} to ${fySummary.period.end_date})`],
          ['Status', fySummary.period.is_locked ? 'Locked' : 'Open'],
          ['Net Revenue', fySummary.profit_and_loss.net_revenue],
          ['COGS', fySummary.profit_and_loss.cost_of_goods_sold],
          ['Gross Profit', fySummary.profit_and_loss.gross_profit],
          ['Operating Expenses', fySummary.profit_and_loss.operating_expenses],
          ['Net Profit', fySummary.profit_and_loss.net_profit],
          ['Total Assets', fySummary.balance_sheet.total_assets],
          ['Total Liabilities', fySummary.balance_sheet.total_liabilities],
          ['Total Equity', fySummary.balance_sheet.total_equity],
        ]
      );
    } else if (activeReport === 'warehouse_stock') {
      filename = `warehouse_stock_${today}`;
      csv = buildCsvReport(
        ['Warehouse', 'Code', 'Item', 'SKU', 'Unit', 'Qty', 'Avg Cost', 'Stock Value', 'Alert'],
        warehouseStock.map((r) => [
          r.warehouse_name,
          r.warehouse_code,
          r.item_name,
          r.sku,
          r.unit,
          r.qty,
          r.avg_cost,
          r.stock_value,
          r.is_negative_stock ? 'Negative' : r.is_out_of_stock ? 'Out of Stock' : r.is_low_stock ? 'Low Stock' : 'OK',
        ])
      );
    } else if (activeReport === 'transfer_register') {
      csv = buildCsvReport(
        ['Date', 'Transfer #', 'Item', 'From Warehouse', 'To Warehouse', 'Qty', 'Status'],
        transferRegister.map((t) => [
          t.transfer_date,
          t.transfer_number,
          t.item_name,
          t.from_warehouse_name,
          t.to_warehouse_name,
          t.qty,
          t.status,
        ])
      );
    } else if (
      activeReport === 'po_register' ||
      activeReport === 'so_register' ||
      activeReport === 'dc_register' ||
      activeReport === 'pending_po' ||
      activeReport === 'pending_so' ||
      activeReport === 'pending_deliveries'
    ) {
      csv = buildCsvReport(
        ['Date', 'Doc #', 'Party', 'Warehouse', 'Ordered/Delivered Qty', 'Fulfilled Qty', 'Remaining Qty', 'Amount', 'Status'],
        orderRows.map((r) => [
          r.txn_date,
          r.txn_number,
          r.party_name,
          r.warehouse_name,
          r.ordered_qty,
          r.fulfilled_qty,
          r.remaining_qty,
          r.total_amount,
          r.status,
        ])
      );
    } else if (activeReport === 'pending_invoicing') {
      csv = buildCsvReport(
        ['Date', 'Challan #', 'Customer', 'Warehouse', 'Delivered Qty', 'Invoiced Qty', 'Pending Qty', 'Amount', 'Status'],
        pendingInvoicingRows.map((r) => [
          r.challan_date,
          r.challan_number,
          r.party_name,
          r.warehouse_name,
          r.delivered_qty,
          r.invoiced_qty,
          r.remaining_qty,
          r.total_amount,
          r.status,
        ])
      );
    } else if (
      activeReport === 'stock_adj_register' ||
      activeReport === 'damaged_register' ||
      activeReport === 'expired_register'
    ) {
      csv = buildCsvReport(
        ['Date', 'Doc #', 'Warehouse', 'Item', 'Kind', 'Qty', 'Value', 'Reason', 'Status'],
        adjRegisterRows.map((a) => [
          a.adjustment_date, a.adjustment_number, a.warehouse_name, a.item_name, a.adjustment_kind, a.qty, a.value_amount, a.reason, a.status,
        ])
      );
    } else if (activeReport === 'count_variance') {
      csv = buildCsvReport(
        ['Count #', 'Date', 'Warehouse', 'Item', 'System Qty', 'Counted Qty', 'Variance Qty', 'Variance Value', 'Status'],
        countSessions.flatMap((c) =>
          (c.items ?? []).filter((l) => l.variance_qty !== 0).map((l) => [
            c.count_number, c.count_date, c.warehouse_name, l.item_name, l.system_qty, l.counted_qty ?? '', l.variance_qty, l.variance_value, c.status,
          ])
        )
      );
    } else if (activeReport === 'reorder_recs') {
      csv = buildCsvReport(
        ['Item', 'Warehouse', 'Current Qty', 'Reorder Level', 'Suggested Order', 'Supplier', 'Alert'],
        reorderRows.map((r) => [r.item_name, r.warehouse_name, r.current_qty, r.reorder_level, r.suggested_order_qty, r.preferred_supplier_name, r.alert_status])
      );
    } else if (activeReport === 'batch_summary' || activeReport === 'expiry_forecast') {
      csv = buildCsvReport(
        ['Batch #', 'Item', 'Warehouse', 'Mfg Date', 'Expiry Date', 'Days Left', 'Remaining Qty', 'Unit Cost'],
        batchRows.map((b) => [b.batch_number, b.item_name, b.warehouse_name, b.mfg_date, b.expiry_date, b.days_to_expiry ?? '', b.remaining_qty, b.unit_cost])
      );
    } else if (activeReport === 'warehouse_valuation') {
      csv = buildCsvReport(
        ['Code', 'Warehouse', 'Active Items', 'Total Qty', 'Total Value'],
        whValRows.map((w) => [w.warehouse_code, w.warehouse_name, w.item_count, w.total_qty, w.total_value])
      );
    } else if (activeReport === 'gst' && gstReport) {
      csv = buildCsvReport(
        ['Date', 'Invoice #', 'Type', 'Party', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
        gstReport.outwardInvoices.map((r) => [
          r.txn_date,
          r.txn_number,
          r.txn_type,
          r.party_name,
          r.party_gstin,
          r.taxable_value,
          r.cgst,
          r.sgst,
          r.igst,
          r.total_amount,
        ])
      );
    }

    if (!csv) return;
    const res = await window.billingApi.exportCsvFile(filename, csv);
    if (res.saved && res.filePath) {
      setExportNotice(`Exported CSV to ${res.filePath}`);
    }
  };

  const showFromDate =
    activeReport !== 'balance_sheet' &&
    activeReport !== 'stock_summary' &&
    activeReport !== 'party_outstanding' &&
    activeReport !== 'receivables_aging' &&
    activeReport !== 'payables_aging' &&
    activeReport !== 'fy_summary' &&
    activeReport !== 'diagnostics' &&
    activeReport !== 'warehouse_stock';
  const showToDate =
    activeReport !== 'stock_summary' &&
    activeReport !== 'party_outstanding' &&
    activeReport !== 'fy_summary' &&
    activeReport !== 'diagnostics' &&
    activeReport !== 'warehouse_stock';
  const showPartyFilter =
    activeReport === 'daybook' ||
    activeReport === 'general_ledger' ||
    activeReport === 'party_outstanding' ||
    activeReport === 'payment_register' ||
    activeReport === 'sales_register' ||
    activeReport === 'purchase_register' ||
    activeReport === 'receivables_aging' ||
    activeReport === 'payables_aging' ||
    activeReport === 'due_date_register' ||
    activeReport === 'po_register' ||
    activeReport === 'so_register' ||
    activeReport === 'dc_register' ||
    activeReport === 'pending_po' ||
    activeReport === 'pending_so' ||
    activeReport === 'pending_deliveries' ||
    activeReport === 'pending_invoicing';
  const showStatusFilter =
    activeReport === 'daybook' || activeReport === 'sales_register' || activeReport === 'purchase_register';

  const activeLabel =
    [...FINANCIAL_REPORTS, ...OPERATIONAL_REPORTS].find((r) => r.id === activeReport)?.label || 'Report';

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '230px minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
      <div className="card" style={{ padding: 12 }}>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#64748b', marginBottom: 6 }}>
          Financial Reports
        </div>
        <div style={{ display: 'grid', gap: 4, marginBottom: 14 }}>
          {FINANCIAL_REPORTS.map((r) => (
            <button
              key={r.id}
              className={`btn ${activeReport === r.id ? 'btn-primary' : ''}`}
              style={{ justifyContent: 'flex-start', textAlign: 'left' }}
              onClick={() => setActiveReport(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#64748b', marginBottom: 6 }}>
          Operational Reports
        </div>
        <div style={{ display: 'grid', gap: 4 }}>
          {OPERATIONAL_REPORTS.map((r) => (
            <button
              key={r.id}
              className={`btn ${activeReport === r.id ? 'btn-primary' : ''}`}
              style={{ justifyContent: 'flex-start', textAlign: 'left' }}
              onClick={() => setActiveReport(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="card" style={{ minWidth: 0 }}>
        <div className="toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>{activeLabel}</h2>
            <div style={{ fontSize: 12, color: '#64748b' }}>
              {showFromDate ? `${fromDate} to ${toDate}` : showToDate ? `As of ${toDate}` : 'Current Snapshot'}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {showFromDate && (
              <input
                type="date"
                className="select-input"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            )}
            {showToDate && (
              <input
                type="date"
                className="select-input"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            )}
            {activeReport === 'fy_summary' && (
              <select
                className="select-input"
                value={selectedFyKey}
                onChange={(e) => setSelectedFyKey(e.target.value)}
              >
                {periods.map((p) => (
                  <option key={p.fy_key} value={p.fy_key}>
                    {p.label} ({p.start_date} to {p.end_date})
                  </option>
                ))}
              </select>
            )}
            {activeReport === 'general_ledger' && (
              <select
                className="select-input"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
              >
                <option value="">All Accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </option>
                ))}
              </select>
            )}
            {showPartyFilter && (
              <select
                className="select-input"
                value={partyId}
                onChange={(e) => setPartyId(e.target.value)}
              >
                <option value="">All Parties</option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            {activeReport === 'daybook' && (
              <select
                className="select-input"
                value={txnType}
                onChange={(e) => setTxnType(e.target.value)}
              >
                <option value="">All Types</option>
                <option value="sale">Sale</option>
                <option value="sale_return">Sale Return</option>
                <option value="purchase">Purchase</option>
                <option value="purchase_return">Purchase Return</option>
                <option value="expense">Expense</option>
                <option value="estimate">Estimate</option>
              </select>
            )}
            {activeReport === 'payment_register' && (
              <select
                className="select-input"
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
              >
                <option value="">All Modes</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank</option>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
                <option value="cheque">Cheque</option>
              </select>
            )}
            {(activeReport === 'stock_summary' ||
              activeReport === 'stock_movements' ||
              activeReport === 'warehouse_stock') && (
              <select
                className="select-input"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
              >
                <option value="">All Warehouses</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            )}
            {(activeReport === 'stock_summary' || activeReport === 'stock_movements') && (
              <select
                className="select-input"
                value={itemId}
                onChange={(e) => setItemId(e.target.value)}
              >
                <option value="">All Products</option>
                {items
                  .filter((i) => i.type === 'product')
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
              </select>
            )}
            {showStatusFilter && (
              <select
                className="select-input"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">Posted Only</option>
                <option value="all">Include Cancelled</option>
                <option value="open">Open</option>
                <option value="partial">Partial</option>
                <option value="paid">Paid</option>
                <option value="cancelled">Cancelled Only</option>
              </select>
            )}
            <div className="search-box">
              <Search size={14} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter rows..."
              />
            </div>
            <button className="btn" onClick={() => void handleExportCsv()}>
              <Download size={14} /> Export CSV
            </button>
          </div>
        </div>

        {error && <div className="error-banner">{error}</div>}
        {exportNotice && (
          <div style={{ padding: '8px 12px', background: '#ecfdf5', color: '#065f46', borderRadius: 6, marginBottom: 10, fontSize: 13 }}>
            {exportNotice}
          </div>
        )}
        {loading && <div style={{ padding: 12, color: '#64748b' }}>Loading report...</div>}

        {!loading && activeReport === 'daybook' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Voucher #</th>
                  <th>Type</th>
                  <th>Party</th>
                  <th className="num">Total</th>
                  <th className="num">Paid</th>
                  <th className="num">Balance</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredDaybook.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="empty-cell">No vouchers in this date range.</td>
                  </tr>
                ) : (
                  filteredDaybook.map((t) => (
                    <tr key={t.id}>
                      <td>{t.txn_date}</td>
                      <td style={{ fontWeight: 600 }}>{t.txn_number}</td>
                      <td><span className="badge">{t.txn_type.replace('_', ' ')}</span></td>
                      <td>{t.party_name || 'Walk-in / Cash'}</td>
                      <td className="num">{formatMoney(t.total_amount, currency)}</td>
                      <td className="num">{formatMoney(t.paid_amount, currency)}</td>
                      <td className="num">{formatMoney(t.balance_due, currency)}</td>
                      <td><span className={`badge badge-${t.status}`}>{t.status}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'general_ledger' && generalLedger && (
          <div>
            <div style={{ display: 'flex', gap: 16, marginBottom: 12, flexWrap: 'wrap' }}>
              <div className="meta-row"><span className="meta-key">Account</span><strong>{generalLedger.account_name}</strong></div>
              <div className="meta-row"><span className="meta-key">Opening Balance</span><strong>{formatMoney(generalLedger.opening_balance, currency)}</strong></div>
              <div className="meta-row"><span className="meta-key">Closing Balance</span><strong>{formatMoney(generalLedger.closing_balance, currency)}</strong></div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Journal #</th>
                    <th>Account</th>
                    <th>Description</th>
                    <th className="num">Debit</th>
                    <th className="num">Credit</th>
                    <th className="num">Running Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {generalLedger.lines.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="empty-cell">No ledger entries in this period.</td>
                    </tr>
                  ) : (
                    generalLedger.lines.map((l) => (
                      <tr key={l.id}>
                        <td>{l.entry_date}</td>
                        <td>#{l.journal_id}</td>
                        <td>{l.account_name}</td>
                        <td>{l.narration}</td>
                        <td className="num">{formatMoney(l.debit, currency)}</td>
                        <td className="num">{formatMoney(l.credit, currency)}</td>
                        <td className="num" style={{ fontWeight: 600 }}>{formatMoney(l.running_balance, currency)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && activeReport === 'trial_balance' && trialBalance && (
          <div>
            <div style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
              {trialBalance.is_balanced ? (
                <span style={{ color: '#059669', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <CheckCircle2 size={16} /> Trial Balance Reconciled (Debits = Credits)
                </span>
              ) : (
                <span style={{ color: '#dc2626', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <AlertTriangle size={16} /> Trial Balance Out of Balance
                </span>
              )}
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Account Name</th>
                    <th className="num">Open Dr</th>
                    <th className="num">Open Cr</th>
                    <th className="num">Period Dr</th>
                    <th className="num">Period Cr</th>
                    <th className="num">Close Dr</th>
                    <th className="num">Close Cr</th>
                  </tr>
                </thead>
                <tbody>
                  {trialBalance.rows.map((r) => (
                    <tr key={r.account_id}>
                      <td>{r.code}</td>
                      <td>{r.name}</td>
                      <td className="num">{formatMoney(r.opening_debit, currency)}</td>
                      <td className="num">{formatMoney(r.opening_credit, currency)}</td>
                      <td className="num">{formatMoney(r.period_debit, currency)}</td>
                      <td className="num">{formatMoney(r.period_credit, currency)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatMoney(r.closing_debit, currency)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatMoney(r.closing_credit, currency)}</td>
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 700, background: '#f8fafc' }}>
                    <td colSpan={2}>Total</td>
                    <td className="num">{formatMoney(trialBalance.total_opening_debit, currency)}</td>
                    <td className="num">{formatMoney(trialBalance.total_opening_credit, currency)}</td>
                    <td className="num">{formatMoney(trialBalance.total_period_debit, currency)}</td>
                    <td className="num">{formatMoney(trialBalance.total_period_credit, currency)}</td>
                    <td className="num">{formatMoney(trialBalance.total_closing_debit, currency)}</td>
                    <td className="num">{formatMoney(trialBalance.total_closing_credit, currency)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && activeReport === 'profit_loss' && profitLoss && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Profit &amp; Loss Component</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Revenue (Gross Sales)</td><td className="num">{formatMoney(profitLoss.revenue, currency)}</td></tr>
                <tr><td>Less: Sales Returns</td><td className="num">{formatMoney(profitLoss.sales_returns, currency)}</td></tr>
                <tr style={{ fontWeight: 600 }}><td>Net Revenue</td><td className="num">{formatMoney(profitLoss.net_revenue, currency)}</td></tr>
                <tr><td>Direct Costs (Purchases)</td><td className="num">{formatMoney(profitLoss.direct_costs, currency)}</td></tr>
                <tr><td>Cost of Goods Sold (COGS)</td><td className="num">{formatMoney(profitLoss.cost_of_goods_sold, currency)}</td></tr>
                <tr style={{ fontWeight: 600 }}><td>Gross Profit</td><td className="num">{formatMoney(profitLoss.gross_profit, currency)}</td></tr>
                <tr><td>Other Income</td><td className="num">{formatMoney(profitLoss.other_income, currency)}</td></tr>
                <tr><td>Operating Expenses</td><td className="num">{formatMoney(profitLoss.operating_expenses, currency)}</td></tr>
                <tr style={{ fontWeight: 700, background: '#f8fafc' }}>
                  <td>Net Profit / Loss</td>
                  <td className="num">{formatMoney(profitLoss.net_profit, currency)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'balance_sheet' && balanceSheet && (
          <div>
            <div style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
              {balanceSheet.is_balanced ? (
                <span style={{ color: '#059669', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <CheckCircle2 size={16} /> Assets = Liabilities + Equity ({formatMoney(balanceSheet.total_assets, currency)})
                </span>
              ) : (
                <span style={{ color: '#dc2626', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <AlertTriangle size={16} /> Balance Sheet Mismatch
                </span>
              )}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th colSpan={2}>Assets</th></tr>
                  </thead>
                  <tbody>
                    {balanceSheet.assets.map((a) => (
                      <tr key={a.account_id}><td>{a.code} · {a.name}</td><td className="num">{formatMoney(a.amount, currency)}</td></tr>
                    ))}
                    <tr style={{ fontWeight: 700, background: '#f8fafc' }}>
                      <td>Total Assets</td><td className="num">{formatMoney(balanceSheet.total_assets, currency)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th colSpan={2}>Liabilities &amp; Equity</th></tr>
                  </thead>
                  <tbody>
                    {balanceSheet.liabilities.map((l) => (
                      <tr key={l.account_id}><td>{l.code} · {l.name}</td><td className="num">{formatMoney(l.amount, currency)}</td></tr>
                    ))}
                    <tr style={{ fontWeight: 600 }}><td>Total Liabilities</td><td className="num">{formatMoney(balanceSheet.total_liabilities, currency)}</td></tr>
                    {balanceSheet.equity.map((eq) => (
                      <tr key={eq.account_id}><td>{eq.code} · {eq.name}</td><td className="num">{formatMoney(eq.amount, currency)}</td></tr>
                    ))}
                    <tr><td>Current Period Profit / Loss</td><td className="num">{formatMoney(balanceSheet.current_period_profit, currency)}</td></tr>
                    <tr style={{ fontWeight: 700, background: '#f8fafc' }}>
                      <td>Total Liabilities + Equity</td>
                      <td className="num">{formatMoney(balanceSheet.total_liabilities + balanceSheet.total_equity, currency)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {!loading && activeReport === 'cash_flow' && cashFlow && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Cash Flow Component</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Opening Cash &amp; Bank Balance</td><td className="num">{formatMoney(cashFlow.opening_cash_and_bank, currency)}</td></tr>
                <tr><td>Inflows from Customers &amp; Receipts</td><td className="num">{formatMoney(cashFlow.inflows_from_customers, currency)}</td></tr>
                <tr><td>Outflows to Suppliers &amp; Expenses</td><td className="num">{formatMoney(cashFlow.outflows_to_suppliers_and_expenses, currency)}</td></tr>
                <tr><td>Other Inflows</td><td className="num">{formatMoney(cashFlow.other_inflows, currency)}</td></tr>
                <tr><td>Other Outflows</td><td className="num">{formatMoney(cashFlow.other_outflows, currency)}</td></tr>
                <tr style={{ fontWeight: 600 }}><td>Net Cash Movement</td><td className="num">{formatMoney(cashFlow.net_cash_flow, currency)}</td></tr>
                <tr style={{ fontWeight: 700, background: '#f8fafc' }}>
                  <td>Closing Cash &amp; Bank Balance</td>
                  <td className="num">{formatMoney(cashFlow.closing_cash_and_bank, currency)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'party_outstanding' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Party</th>
                  <th>Type</th>
                  <th className="num">Receivable Due</th>
                  <th className="num">Payable Due</th>
                  <th className="num">Cust Advance</th>
                  <th className="num">Supp Advance</th>
                  <th className="num">Net Outstanding</th>
                </tr>
              </thead>
              <tbody>
                {filteredPartyOut.length === 0 ? (
                  <tr><td colSpan={7} className="empty-cell">No parties found.</td></tr>
                ) : (
                  filteredPartyOut.map((p) => (
                    <tr key={p.party_id}>
                      <td style={{ fontWeight: 600 }}>{p.party_name}</td>
                      <td>{p.party_type}</td>
                      <td className="num">{formatMoney(p.receivable_due, currency)}</td>
                      <td className="num">{formatMoney(p.payable_due, currency)}</td>
                      <td className="num">{formatMoney(p.customer_advance, currency)}</td>
                      <td className="num">{formatMoney(p.supplier_advance, currency)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatMoney(p.net_outstanding, currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'payment_register' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Payment #</th>
                  <th>Party</th>
                  <th>Mode</th>
                  <th>Account</th>
                  <th className="num">Amount</th>
                  <th className="num">Allocated</th>
                  <th className="num">Unallocated</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredPayments.length === 0 ? (
                  <tr><td colSpan={9} className="empty-cell">No payments in this period.</td></tr>
                ) : (
                  filteredPayments.map((p) => (
                    <tr key={p.id}>
                      <td>{p.payment_date}</td>
                      <td style={{ fontWeight: 600 }}>{p.payment_number}</td>
                      <td>{p.party_name}</td>
                      <td>{p.payment_mode.toUpperCase()}</td>
                      <td>{p.account_name}</td>
                      <td className="num">{formatMoney(p.amount, currency)}</td>
                      <td className="num">{formatMoney(p.allocated_amount, currency)}</td>
                      <td className="num">{formatMoney(p.unallocated_amount, currency)}</td>
                      <td><span className="badge">{p.cheque_status}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'sales_register' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Invoice #</th>
                  <th>Customer</th>
                  <th className="num">Taxable</th>
                  <th className="num">GST</th>
                  <th className="num">Total</th>
                  <th className="num">Paid</th>
                  <th className="num">Outstanding</th>
                </tr>
              </thead>
              <tbody>
                {filteredSales.length === 0 ? (
                  <tr><td colSpan={8} className="empty-cell">No sales in this period.</td></tr>
                ) : (
                  filteredSales.map((t) => (
                    <tr key={t.id}>
                      <td>{t.txn_date}</td>
                      <td style={{ fontWeight: 600 }}>{t.txn_number}</td>
                      <td>{t.party_name || 'Walk-in / Cash'}</td>
                      <td className="num">{formatMoney(t.subtotal - t.discount_amount, currency)}</td>
                      <td className="num">{formatMoney(t.tax_amount, currency)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatMoney(t.total_amount, currency)}</td>
                      <td className="num">{formatMoney(t.paid_amount, currency)}</td>
                      <td className="num">{formatMoney(t.balance_due, currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'purchase_register' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Bill #</th>
                  <th>Supplier</th>
                  <th className="num">Taxable</th>
                  <th className="num">GST</th>
                  <th className="num">Total</th>
                  <th className="num">Paid</th>
                  <th className="num">Outstanding</th>
                </tr>
              </thead>
              <tbody>
                {filteredPurchases.length === 0 ? (
                  <tr><td colSpan={8} className="empty-cell">No purchases in this period.</td></tr>
                ) : (
                  filteredPurchases.map((t) => (
                    <tr key={t.id}>
                      <td>{t.txn_date}</td>
                      <td style={{ fontWeight: 600 }}>{t.txn_number}</td>
                      <td>{t.party_name || 'Walk-in / Cash'}</td>
                      <td className="num">{formatMoney(t.subtotal - t.discount_amount, currency)}</td>
                      <td className="num">{formatMoney(t.tax_amount, currency)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatMoney(t.total_amount, currency)}</td>
                      <td className="num">{formatMoney(t.paid_amount, currency)}</td>
                      <td className="num">{formatMoney(t.balance_due, currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'expense_summary' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Voucher #</th>
                  <th>Account / Description</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredExpenses.length === 0 ? (
                  <tr><td colSpan={5} className="empty-cell">No expenses in this period.</td></tr>
                ) : (
                  filteredExpenses.map((t) => (
                    <tr key={t.id}>
                      <td>{t.txn_date}</td>
                      <td style={{ fontWeight: 600 }}>{t.txn_number}</td>
                      <td>{t.notes || 'Operating Expenses'}</td>
                      <td className="num">{formatMoney(t.total_amount, currency)}</td>
                      <td><span className={`badge badge-${t.status}`}>{t.status}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'stock_summary' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>SKU</th>
                  <th>Unit</th>
                  <th className="num">Qty</th>
                  <th className="num">Avg Cost</th>
                  <th className="num">Stock Value</th>
                </tr>
              </thead>
              <tbody>
                {filteredStock.length === 0 ? (
                  <tr><td colSpan={6} className="empty-cell">No product items found.</td></tr>
                ) : (
                  filteredStock.map((s) => (
                    <tr key={s.id}>
                      <td style={{ fontWeight: 600 }}>{s.name}</td>
                      <td>{s.sku || '—'}</td>
                      <td>{s.unit}</td>
                      <td className="num">{s.current_stock}</td>
                      <td className="num">{formatMoney(s.purchase_price, currency)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatMoney(s.stock_value, currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'stock_movements' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Item</th>
                  <th>Warehouse</th>
                  <th>Movement</th>
                  <th className="num">Qty Delta</th>
                  <th className="num">Unit Cost</th>
                  <th className="num">Value</th>
                  <th>Reference</th>
                </tr>
              </thead>
              <tbody>
                {filteredMovements.length === 0 ? (
                  <tr><td colSpan={8} className="empty-cell">No stock movements in this period.</td></tr>
                ) : (
                  filteredMovements.map((m) => (
                    <tr key={m.id}>
                      <td>{m.movement_date}</td>
                      <td style={{ fontWeight: 600 }}>{m.item_name}</td>
                      <td>{m.warehouse_name}</td>
                      <td><span className="badge">{m.movement_kind}</span></td>
                      <td className="num">{m.qty_delta}</td>
                      <td className="num">{formatMoney(m.unit_cost, currency)}</td>
                      <td className="num">{formatMoney(m.total_value, currency)}</td>
                      <td>{m.source_id ? `${m.source_type} #${m.source_id}` : m.source_type}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && (activeReport === 'receivables_aging' || activeReport === 'payables_aging') && agingReport && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Party</th>
                  <th className="num">Not Due</th>
                  <th className="num">1–30 Days</th>
                  <th className="num">31–60 Days</th>
                  <th className="num">61–90 Days</th>
                  <th className="num">&gt; 90 Days</th>
                  <th className="num">Total Outstanding</th>
                </tr>
              </thead>
              <tbody>
                {agingReport.rows.length === 0 ? (
                  <tr><td colSpan={7} className="empty-cell">No outstanding balances as of {agingReport.asOfDate}.</td></tr>
                ) : (
                  <>
                    {agingReport.rows.map((r, idx) => (
                      <tr key={r.party_id ?? `walkin-${idx}`}>
                        <td style={{ fontWeight: 600 }}>{r.party_name}</td>
                        <td className="num">{formatMoney(r.not_due, currency)}</td>
                        <td className="num">{formatMoney(r.days_1_30, currency)}</td>
                        <td className="num">{formatMoney(r.days_31_60, currency)}</td>
                        <td className="num">{formatMoney(r.days_61_90, currency)}</td>
                        <td className="num">{formatMoney(r.above_90, currency)}</td>
                        <td className="num" style={{ fontWeight: 600 }}>{formatMoney(r.total_outstanding, currency)}</td>
                      </tr>
                    ))}
                    <tr style={{ fontWeight: 700, background: '#f8fafc' }}>
                      <td>Total</td>
                      <td className="num">{formatMoney(agingReport.totals.not_due, currency)}</td>
                      <td className="num">{formatMoney(agingReport.totals.days_1_30, currency)}</td>
                      <td className="num">{formatMoney(agingReport.totals.days_31_60, currency)}</td>
                      <td className="num">{formatMoney(agingReport.totals.days_61_90, currency)}</td>
                      <td className="num">{formatMoney(agingReport.totals.above_90, currency)}</td>
                      <td className="num">{formatMoney(agingReport.totals.total_outstanding, currency)}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'due_date_register' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Number</th>
                  <th>Date</th>
                  <th>Due Date</th>
                  <th>Party</th>
                  <th className="num">Days Overdue</th>
                  <th className="num">Total</th>
                  <th className="num">Paid</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {dueDateRows.length === 0 ? (
                  <tr><td colSpan={9} className="empty-cell">No open credit invoices in this period.</td></tr>
                ) : (
                  dueDateRows.map((r) => (
                    <tr key={r.id}>
                      <td><span className="badge">{r.txn_type}</span></td>
                      <td style={{ fontWeight: 600 }}>{r.txn_number}</td>
                      <td>{r.txn_date}</td>
                      <td>{r.due_date || '—'}</td>
                      <td>{r.party_name}</td>
                      <td className="num" style={{ color: r.days_overdue > 0 ? '#dc2626' : undefined, fontWeight: r.days_overdue > 0 ? 600 : 400 }}>
                        {r.days_overdue > 0 ? `${r.days_overdue}d` : '—'}
                      </td>
                      <td className="num">{formatMoney(r.total_amount, currency)}</td>
                      <td className="num">{formatMoney(r.paid_amount, currency)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatMoney(r.balance_due, currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'fy_summary' && fySummary && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <div className="meta-row"><span className="meta-key">Period</span><strong>{fySummary.period.label} ({fySummary.period.start_date} to {fySummary.period.end_date})</strong></div>
              <div className="meta-row"><span className="meta-key">Status</span><strong>{fySummary.period.is_locked ? 'Locked' : 'Open'}</strong></div>
              <div className="meta-row"><span className="meta-key">Outside-Period Transactions</span><strong>{fySummary.outside_period_txn_count}</strong></div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Financial Year Summary Metric</th><th className="num">Amount</th></tr>
                </thead>
                <tbody>
                  <tr><td>Net Revenue</td><td className="num">{formatMoney(fySummary.profit_and_loss.net_revenue, currency)}</td></tr>
                  <tr><td>Cost of Goods Sold</td><td className="num">{formatMoney(fySummary.profit_and_loss.cost_of_goods_sold, currency)}</td></tr>
                  <tr><td>Gross Profit</td><td className="num">{formatMoney(fySummary.profit_and_loss.gross_profit, currency)}</td></tr>
                  <tr><td>Operating Expenses</td><td className="num">{formatMoney(fySummary.profit_and_loss.operating_expenses, currency)}</td></tr>
                  <tr style={{ fontWeight: 700 }}><td>Net Profit / Loss</td><td className="num">{formatMoney(fySummary.profit_and_loss.net_profit, currency)}</td></tr>
                  <tr><td>Closing Cash &amp; Bank</td><td className="num">{formatMoney(fySummary.cash_flow.closing_cash_and_bank, currency)}</td></tr>
                  <tr><td>Total Assets (as of {fySummary.period.end_date})</td><td className="num">{formatMoney(fySummary.balance_sheet.total_assets, currency)}</td></tr>
                  <tr><td>Total Liabilities + Equity</td><td className="num">{formatMoney(fySummary.balance_sheet.total_liabilities + fySummary.balance_sheet.total_equity, currency)}</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && activeReport === 'diagnostics' && reconciliation && (
          <div style={{ display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {reconciliation.overall_status === 'passed' ? (
                <span style={{ color: '#059669', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <CheckCircle2 size={16} /> All 11 Accounting &amp; Inventory Integrity Checks Passed
                </span>
              ) : (
                <span style={{ color: '#dc2626', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <AlertTriangle size={16} /> Reconciliation Status: {reconciliation.overall_status.toUpperCase()}
                </span>
              )}
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Check</th>
                    <th>Status</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {reconciliation.checks.map((c) => (
                    <tr key={c.id}>
                      <td style={{ fontWeight: 600 }}>{c.title}</td>
                      <td>
                        <span className={`badge ${c.status === 'passed' ? 'badge-paid' : 'badge-cancelled'}`}>
                          {c.status}
                        </span>
                      </td>
                      <td>{c.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <strong style={{ fontSize: 14 }}>Immutable Audit Trail (Latest 100 Events)</strong>
              <div className="table-wrap" style={{ marginTop: 8 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>Entity</th>
                      <th>Action</th>
                      <th>Reason / Ref</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.length === 0 ? (
                      <tr><td colSpan={4} className="empty-cell">No audit events recorded yet.</td></tr>
                    ) : (
                      auditLogs.map((a) => (
                        <tr key={a.id}>
                          <td>{a.created_at}</td>
                          <td>{a.entity_type}{a.entity_id ? ` #${a.entity_id}` : ''}</td>
                          <td><span className="badge">{a.action}</span></td>
                          <td>{a.reason || (a.ref_type ? `${a.ref_type} #${a.ref_id}` : '—')}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {!loading && activeReport === 'warehouse_stock' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Warehouse</th>
                  <th>Item</th>
                  <th>SKU</th>
                  <th className="num">Qty</th>
                  <th className="num">Avg Cost</th>
                  <th className="num">Stock Value</th>
                  <th>Alert</th>
                </tr>
              </thead>
              <tbody>
                {warehouseStock.length === 0 ? (
                  <tr><td colSpan={7} className="empty-cell">No warehouse stock rows.</td></tr>
                ) : (
                  warehouseStock.map((r) => (
                    <tr key={`${r.warehouse_id}-${r.item_id}`}>
                      <td>{r.warehouse_name} ({r.warehouse_code})</td>
                      <td style={{ fontWeight: 600 }}>{r.item_name}</td>
                      <td>{r.sku || '—'}</td>
                      <td className="num">{r.qty} {r.unit}</td>
                      <td className="num">{formatMoney(r.avg_cost, currency)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatMoney(r.stock_value, currency)}</td>
                      <td>
                        {r.is_negative_stock ? 'Negative' : r.is_out_of_stock ? 'Out of Stock' : r.is_low_stock ? 'Low Stock' : 'OK'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'transfer_register' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Transfer #</th>
                  <th>Item</th>
                  <th>From Warehouse</th>
                  <th>To Warehouse</th>
                  <th className="num">Qty</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {transferRegister.length === 0 ? (
                  <tr><td colSpan={7} className="empty-cell">No stock transfers found.</td></tr>
                ) : (
                  transferRegister.map((t) => (
                    <tr key={t.id}>
                      <td>{t.transfer_date}</td>
                      <td style={{ fontWeight: 600 }}>{t.transfer_number}</td>
                      <td>{t.item_name}</td>
                      <td>{t.from_warehouse_name}</td>
                      <td>{t.to_warehouse_name}</td>
                      <td className="num">{t.qty}</td>
                      <td><span className="badge">{t.status}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading &&
          (activeReport === 'po_register' ||
            activeReport === 'so_register' ||
            activeReport === 'dc_register' ||
            activeReport === 'pending_po' ||
            activeReport === 'pending_so' ||
            activeReport === 'pending_deliveries') && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Doc #</th>
                    <th>Party</th>
                    <th>Warehouse</th>
                    <th className="num">Ordered Qty</th>
                    <th className="num">Fulfilled Qty</th>
                    <th className="num">Remaining Qty</th>
                    <th className="num">Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {orderRows.length === 0 ? (
                    <tr><td colSpan={9} className="empty-cell">No records found.</td></tr>
                  ) : (
                    orderRows.map((r) => (
                      <tr key={r.id}>
                        <td>{r.txn_date}</td>
                        <td style={{ fontWeight: 600 }}>{r.txn_number}</td>
                        <td>{r.party_name}</td>
                        <td>{r.warehouse_name}</td>
                        <td className="num">{r.ordered_qty}</td>
                        <td className="num">{r.fulfilled_qty}</td>
                        <td className="num">{r.remaining_qty}</td>
                        <td className="num">{formatMoney(r.total_amount, currency)}</td>
                        <td><span className="badge">{r.status}</span></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

        {!loading && activeReport === 'pending_invoicing' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Challan #</th>
                  <th>Customer</th>
                  <th>Warehouse</th>
                  <th className="num">Delivered Qty</th>
                  <th className="num">Invoiced Qty</th>
                  <th className="num">Pending Qty</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {pendingInvoicingRows.length === 0 ? (
                  <tr><td colSpan={9} className="empty-cell">No delivery challans pending invoicing.</td></tr>
                ) : (
                  pendingInvoicingRows.map((r) => (
                    <tr key={r.challan_id}>
                      <td>{r.challan_date}</td>
                      <td style={{ fontWeight: 600 }}>{r.challan_number}</td>
                      <td>{r.party_name}</td>
                      <td>{r.warehouse_name}</td>
                      <td className="num">{r.delivered_qty}</td>
                      <td className="num">{r.invoiced_qty}</td>
                      <td className="num">{r.remaining_qty}</td>
                      <td className="num">{formatMoney(r.total_amount, currency)}</td>
                      <td><span className="badge">{r.status}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading &&
          (activeReport === 'stock_adj_register' ||
            activeReport === 'damaged_register' ||
            activeReport === 'expired_register') && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th><th>Doc #</th><th>Warehouse</th><th>Item</th><th>Kind</th>
                    <th className="num">Qty</th><th className="num">Value</th><th>Reason</th><th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {adjRegisterRows.length === 0 ? (
                    <tr><td colSpan={9} className="empty-cell">No records found.</td></tr>
                  ) : (
                    adjRegisterRows.map((a) => (
                      <tr key={a.id}>
                        <td>{a.adjustment_date}</td>
                        <td style={{ fontWeight: 600 }}>{a.adjustment_number}</td>
                        <td>{a.warehouse_name}</td>
                        <td>{a.item_name}</td>
                        <td>{a.adjustment_kind}</td>
                        <td className="num">{a.qty}</td>
                        <td className="num">{formatMoney(a.value_amount, currency)}</td>
                        <td>{a.reason}</td>
                        <td><span className="badge">{a.status}</span></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

        {!loading && activeReport === 'count_variance' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Count #</th><th>Date</th><th>Warehouse</th><th>Item</th>
                  <th className="num">System</th><th className="num">Counted</th><th className="num">Variance</th><th className="num">Value</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {countSessions.flatMap((c) => (c.items ?? []).filter((l) => l.variance_qty !== 0).map((l) => (
                  <tr key={`${c.id}-${l.item_id}`}>
                    <td style={{ fontWeight: 600 }}>{c.count_number}</td>
                    <td>{c.count_date}</td>
                    <td>{c.warehouse_name}</td>
                    <td>{l.item_name}</td>
                    <td className="num">{l.system_qty}</td>
                    <td className="num">{l.counted_qty ?? '-'}</td>
                    <td className="num">{l.variance_qty}</td>
                    <td className="num">{formatMoney(l.variance_value, currency)}</td>
                    <td><span className="badge">{c.status}</span></td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'reorder_recs' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th><th>Warehouse</th><th className="num">Current</th><th className="num">Reorder At</th>
                  <th className="num">Suggested Order</th><th>Supplier</th><th>Alert</th>
                </tr>
              </thead>
              <tbody>
                {reorderRows.length === 0 ? (
                  <tr><td colSpan={7} className="empty-cell">No reorder alerts right now.</td></tr>
                ) : (
                  reorderRows.map((r) => (
                    <tr key={r.id}>
                      <td style={{ fontWeight: 600 }}>{r.item_name}</td>
                      <td>{r.warehouse_name}</td>
                      <td className="num">{r.current_qty}</td>
                      <td className="num">{r.reorder_level}</td>
                      <td className="num">{r.suggested_order_qty}</td>
                      <td>{r.preferred_supplier_name || '-'}</td>
                      <td><span className="badge">{r.alert_status}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && (activeReport === 'batch_summary' || activeReport === 'expiry_forecast') && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Batch #</th><th>Item</th><th>Warehouse</th><th>Mfg Date</th><th>Expiry Date</th>
                  <th className="num">Days Left</th><th className="num">Remaining</th><th className="num">Unit Cost</th>
                </tr>
              </thead>
              <tbody>
                {batchRows.length === 0 ? (
                  <tr><td colSpan={8} className="empty-cell">No batches found.</td></tr>
                ) : (
                  batchRows.map((b) => (
                    <tr key={b.id}>
                      <td style={{ fontWeight: 600 }}>{b.batch_number}</td>
                      <td>{b.item_name}</td>
                      <td>{b.warehouse_name}</td>
                      <td>{b.mfg_date || '-'}</td>
                      <td>{b.expiry_date || '-'}</td>
                      <td className="num">{b.days_to_expiry ?? '-'}</td>
                      <td className="num">{b.remaining_qty}</td>
                      <td className="num">{formatMoney(b.unit_cost, currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'warehouse_valuation' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th><th>Warehouse</th><th className="num">Items</th><th className="num">Total Qty</th><th className="num">Total Value</th>
                </tr>
              </thead>
              <tbody>
                {whValRows.map((w) => (
                  <tr key={w.warehouse_id}>
                    <td style={{ fontWeight: 600 }}>{w.warehouse_code}</td>
                    <td>{w.warehouse_name}</td>
                    <td className="num">{w.item_count}</td>
                    <td className="num">{w.total_qty}</td>
                    <td className="num">{formatMoney(w.total_value, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && activeReport === 'gst' && gstReport && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Invoice #</th>
                  <th>Type</th>
                  <th>Party</th>
                  <th className="num">Taxable</th>
                  <th className="num">CGST</th>
                  <th className="num">SGST</th>
                  <th className="num">IGST</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {gstReport.outwardInvoices.length === 0 ? (
                  <tr><td colSpan={9} className="empty-cell">No GST outward supplies in this period.</td></tr>
                ) : (
                  gstReport.outwardInvoices.map((r) => (
                    <tr key={r.id}>
                      <td>{r.txn_date}</td>
                      <td style={{ fontWeight: 600 }}>{r.txn_number}</td>
                      <td>{r.txn_type}</td>
                      <td>{r.party_name}</td>
                      <td className="num">{formatMoney(r.taxable_value, currency)}</td>
                      <td className="num">{formatMoney(r.cgst, currency)}</td>
                      <td className="num">{formatMoney(r.sgst, currency)}</td>
                      <td className="num">{formatMoney(r.igst, currency)}</td>
                      <td className="num">{formatMoney(r.total_amount, currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
