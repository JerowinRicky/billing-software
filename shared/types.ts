import type {
  GstReturnBundle,
  GstReturnPeriodInput,
  GstReturnPrepRecord,
} from './gstReports';
import type {
  Gst2bImportRecord,
  Gst2bItcClaimEntry,
  Gst2bPreviewResult,
  Gst2bReconciliationSummary,
  ItcAccountingReconciliationReport,
  ItcEligibilityDecision,
} from './gstr2b';
import type {
  CessMode,
  CreditNoteTaxMode,
  ExportGstMode,
  ExportType,
  GstRegistrationType,
  NoteReason,
  RcmRule,
  SupplyType,
  TaxClassification,
} from './gst';

export type NavSection =
  | 'dashboard'
  | 'parties'
  | 'items'
  | 'warehouses'
  | 'stock_adjustments'
  | 'stock_counts'
  | 'stock_writeoffs'
  | 'batch_expiry'
  | 'reorder_management'
  | 'sales'
  | 'sale_orders'
  | 'delivery_challans'
  | 'purchases'
  | 'purchase_orders'
  | 'estimates'
  | 'payments'
  | 'expenses'
  | 'cash_bank'
  | 'reports'
  | 'gst_reports'
  | 'utilities'
  | 'settings';

export interface Company {
  id: number;
  name: string;
  gstin: string;
  gst_registration_type?: GstRegistrationType;
  registered_name?: string;
  state_name?: string;
  registration_address?: string;
  gst_registration_status?: 'active' | 'inactive' | 'unregistered';
  phone: string;
  email: string;
  address: string;
  state_code: string;
  currency: string;
  fy_start: string;
  db_file: string;
  is_active: boolean;
  created_at: string;
}

export interface CreateCompanyInput {
  name: string;
  gstin?: string;
  gst_registration_type?: GstRegistrationType;
  registered_name?: string;
  state_name?: string;
  registration_address?: string;
  gst_registration_status?: 'active' | 'inactive' | 'unregistered';
  phone?: string;
  email?: string;
  address?: string;
  state_code?: string;
  currency?: string;
  fy_start?: string;
}

export interface UpdateCompanyInput extends Partial<CreateCompanyInput> {
  id: number;
}

export interface TaxRate {
  id: number;
  name: string;
  rate_percent: number;
  cgst_percent: number;
  sgst_percent: number;
  igst_percent: number;
  is_default: boolean;
}

export interface CreateTaxRateInput {
  name: string;
  rate_percent: number;
}

export type PartyType = 'customer' | 'supplier' | 'both';
export type BalanceType = 'receivable' | 'payable';
export type PartyGstType = 'unregistered' | 'regular' | 'composition';

export interface Party {
  id: number;
  name: string;
  type: PartyType;
  phone: string;
  email: string;
  gstin: string;
  gst_type: PartyGstType;
  state_code: string;
  address: string;
  shipping_address: string;
  opening_balance: number;
  balance_type: BalanceType;
  opening_date: string;
  current_balance: number;
  credit_limit: number;
  credit_limit_enabled: boolean;
  default_payment_terms?: PaymentTerms;
  custom_fields_json: string;
  created_at: string;
}

export interface SavePartyInput {
  id?: number;
  name: string;
  type: PartyType;
  phone?: string;
  email?: string;
  gstin?: string;
  gst_type?: PartyGstType;
  state_code?: string;
  address?: string;
  shipping_address?: string;
  opening_balance?: number;
  balance_type?: BalanceType;
  opening_date?: string;
  credit_limit?: number;
  credit_limit_enabled?: boolean;
  default_payment_terms?: PaymentTerms;
  custom_fields_json?: string;
}

export interface LedgerEntry {
  id: number;
  account_id: number | null;
  party_id: number | null;
  transaction_id: number | null;
  entry_date: string;
  debit: number;
  credit: number;
  narration: string;
}

export interface ItemCategory {
  id: number;
  name: string;
  parent_id: number | null;
}

export type ItemType = 'product' | 'service';
export type PriceTaxMode = 'without_tax' | 'with_tax';

export interface Item {
  id: number;
  type: ItemType;
  name: string;
  sku: string;
  barcode: string;
  description: string;
  is_active: boolean;
  hsn_sac: string;
  category_id: number | null;
  category_name?: string;
  unit: string;
  sale_price: number;
  purchase_price: number;
  avg_cost: number;
  price_tax_mode: PriceTaxMode;
  sale_discount_percent: number;
  tax_rate_id: number | null;
  tax_rate_name?: string;
  tax_rate_percent?: number;
  opening_stock: number;
  current_stock: number;
  min_stock: number;
  location: string;
  track_batch_expiry?: boolean;
  tax_classification?: TaxClassification;
  cess_mode?: CessMode;
  cess_rate_percent?: number;
  cess_per_unit?: number;
  created_at: string;
}

export interface SaveItemInput {
  id?: number;
  type: ItemType;
  name: string;
  sku?: string;
  barcode?: string;
  description?: string;
  is_active?: boolean;
  hsn_sac?: string;
  category_id?: number | null;
  unit?: string;
  sale_price?: number;
  purchase_price?: number;
  price_tax_mode?: PriceTaxMode;
  sale_discount_percent?: number;
  tax_rate_id?: number | null;
  opening_stock?: number;
  opening_date?: string;
  opening_warehouse_id?: number | null;
  min_stock?: number;
  location?: string;
  track_batch_expiry?: boolean;
  tax_classification?: TaxClassification;
  cess_mode?: CessMode;
  cess_rate_percent?: number;
  cess_per_unit?: number;
}

export interface ItemListFilter {
  limit?: number;
  offset?: number;
  search?: string;
  type?: 'all' | 'product' | 'service' | 'low';
  categoryId?: number | null;
  status?: 'all' | 'active' | 'inactive';
}

export interface BulkPriceChange {
  mode: 'set' | 'percent_inc' | 'percent_dec';
  value: number;
}

export interface BulkItemPatch {
  sale_price?: BulkPriceChange;
  purchase_price?: BulkPriceChange;
  tax_rate_id?: number | null;
  hsn_sac?: string;
  category_id?: number | null;
  unit?: string;
  is_active?: boolean;
  min_stock?: number;
  barcode?: string;
  generate_missing_barcodes?: boolean;
  description?: string;
}

export interface BulkItemPreviewChange {
  field: string;
  current: string;
  proposed: string;
}

export interface BulkItemPreviewRow {
  itemId: number;
  itemName: string;
  changes: BulkItemPreviewChange[];
  errors: string[];
}

export interface BulkItemPreviewResult {
  totalSelected: number;
  validCount: number;
  errorCount: number;
  rows: BulkItemPreviewRow[];
}

export interface BulkItemExecuteResult {
  updatedCount: number;
  skippedCount: number;
}

export interface AdjustStockInput {
  item_id: number;
  qty_delta: number;
  unit_cost?: number;
  reason: string;
  movement_date?: string;
}

export interface StockMovement {
  id: number;
  item_id: number;
  transaction_id: number | null;
  qty_delta: number;
  unit_cost: number;
  movement_date: string;
  reason: string;
}

import type { ActivateDesktopLicenseInput, DesktopLicenseStatus } from './licensing';
export type {
  ActivateDesktopLicenseInput,
  DesktopLicenseLimits,
  DesktopLicenseStatus,
  LicenseActivationStatus,
  LicenseValidationMode,
} from './licensing';

export type TxnType =
  | 'sale'
  | 'purchase'
  | 'estimate'
  | 'proforma'
  | 'sale_order'
  | 'purchase_order'
  | 'delivery_challan'
  | 'sale_return'
  | 'purchase_return'
  | 'credit_note'
  | 'debit_note'
  | 'payment_in'
  | 'payment_out'
  | 'expense';

export type TxnStatus = 'draft' | 'open' | 'partial' | 'paid' | 'converted' | 'completed' | 'cancelled';

export interface TransactionItemInput {
  item_id: number | null;
  description: string;
  qty: number;
  unit_price: number;
  discount_percent: number;
  tax_rate_id: number | null;
  tax_amount: number;
  line_total: number;
  batch_number?: string;
  mfg_date?: string;
  expiry_date?: string;
  tax_classification?: TaxClassification;
  cgst_amount?: number;
  sgst_amount?: number;
  utgst_amount?: number;
  igst_amount?: number;
  cess_amount?: number;
}

export interface TransactionItem extends TransactionItemInput {
  id: number;
  transaction_id: number;
  item_name?: string;
  unit?: string;
  hsn_sac?: string;
  tax_rate_name?: string;
  tax_rate_percent?: number;
}

export interface CreateTransactionInput {
  txn_type: TxnType;
  txn_number?: string;
  txn_date: string;
  due_date?: string | null;
  payment_terms?: PaymentTerms | string;
  warehouse_id?: number | null;
  party_id: number | null;
  discount_amount?: number;
  round_off?: number;
  paid_amount?: number;
  payment_mode?: PaymentMode;
  payment_account_id?: number;
  notes?: string;
  terms?: string;
  is_draft?: boolean;
  place_of_supply_state_code?: string;
  pos_override_reason?: string;
  note_direction?: 'sale' | 'purchase' | '';
  note_reason?: NoteReason | '';
  credit_note_tax_mode?: CreditNoteTaxMode;
  original_txn_id?: number | null;
  original_supply_fy?: string;
  recipient_itc_reversed?: boolean;
  itc_reversal_ref?: string;
  tax_incidence_not_passed?: boolean;
  affect_inventory?: boolean;
  is_rcm?: boolean;
  rcm_rule_code?: string;
  rcm_itc_eligible?: boolean;
  export_type?: ExportType;
  export_gst_mode?: ExportGstMode;
  lut_bond_ref?: string;
  not_distinct_person?: boolean;
  shipping_bill_no?: string;
  shipping_bill_date?: string;
  export_currency?: string;
  exchange_rate?: number;
  foreign_total_amount?: number;
  recipient_country?: string;
  items: TransactionItemInput[];
  source_links?: Array<{
    line_index: number;
    parent_txn_id: number;
    parent_item_id: number;
    converted_qty: number;
  }>;
}

export interface EligibleSaleForReturn {
  id: number;
  txn_number: string;
  txn_date: string;
  party_id: number | null;
  party_name: string;
  party_state_code: string;
  total_amount: number;
  balance_due: number;
  total_sold_qty: number;
  total_returned_qty: number;
  remaining_returnable_qty: number;
}

export interface SaleReturnLineDetail {
  parent_item_id: number;
  item_id: number | null;
  item_type: ItemType | null;
  description: string;
  original_qty: number;
  returned_qty: number;
  remaining_qty: number;
  unit_price: number;
  discount_percent: number;
  tax_rate_id: number | null;
  tax_rate_name: string;
  tax_rate_percent: number;
  original_taxable: number;
  original_tax_amount: number;
  original_line_total: number;
}

export interface LinkedSaleReturnSummary {
  id: number;
  txn_number: string;
  txn_date: string;
  total_amount: number;
  paid_amount: number;
  balance_due: number;
  status: TxnStatus;
  returned_qty: number;
}

export interface SaleReturnContext {
  invoice: TransactionDetail;
  lines: SaleReturnLineDetail[];
  linked_returns: LinkedSaleReturnSummary[];
}

export interface Transaction {
  id: number;
  txn_type: TxnType;
  txn_number: string;
  txn_date: string;
  due_date?: string | null;
  payment_terms?: string;
  warehouse_id?: number | null;
  party_id: number | null;
  party_name?: string;
  party_gstin?: string;
  party_state_code?: string;
  party_address?: string;
  party_shipping_address?: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  cgst_amount?: number;
  sgst_amount?: number;
  utgst_amount?: number;
  igst_amount?: number;
  cess_amount?: number;
  place_of_supply_state_code?: string;
  pos_override_reason?: string;
  supply_type?: SupplyType;
  note_direction?: 'sale' | 'purchase' | '';
  note_reason?: NoteReason | '';
  credit_note_tax_mode?: CreditNoteTaxMode;
  original_txn_id?: number | null;
  original_supply_fy?: string;
  recipient_registered?: boolean;
  recipient_itc_reversed?: boolean;
  itc_reversal_ref?: string;
  tax_incidence_not_passed?: boolean;
  output_tax_adj_eligible?: boolean;
  ineligibility_reason?: string;
  sec34_rule_version?: string;
  affect_inventory?: boolean;
  is_rcm?: boolean;
  rcm_rule_code?: string;
  rcm_itc_eligible?: boolean;
  rcm_settled_amount?: number;
  export_type?: ExportType;
  export_gst_mode?: ExportGstMode;
  lut_bond_ref?: string;
  shipping_bill_no?: string;
  shipping_bill_date?: string;
  export_currency?: string;
  exchange_rate?: number;
  foreign_total_amount?: number;
  recipient_country?: string;
  round_off: number;
  total_amount: number;
  paid_amount: number;
  balance_due: number;
  status: TxnStatus;
  notes: string;
  terms?: string;
  warehouse_name?: string;
  created_at: string;
}

export interface DocumentConversionLine {
  parent_item_id: number;
  item_id: number | null;
  item_type: ItemType | null;
  description: string;
  ordered_qty: number;
  converted_qty: number;
  remaining_qty: number;
  unit_price: number;
  discount_percent: number;
  tax_rate_id: number | null;
  tax_rate_name: string;
  tax_rate_percent: number;
  unit: string;
  hsn_sac: string;
}

export interface LinkedChildDocSummary {
  id: number;
  txn_type: TxnType;
  txn_number: string;
  txn_date: string;
  total_amount: number;
  status: TxnStatus;
  converted_qty: number;
}

export interface DocumentConversionContext {
  parent: TransactionDetail;
  lines: DocumentConversionLine[];
  linked_children: LinkedChildDocSummary[];
}

export interface UpdateOrderChallanInput extends CreateTransactionInput {
  id: number;
  publish?: boolean;
}

export interface OrderRegisterRow {
  id: number;
  txn_type: TxnType;
  txn_number: string;
  txn_date: string;
  due_date: string | null;
  party_id: number | null;
  party_name: string;
  warehouse_id: number | null;
  warehouse_name: string;
  total_amount: number;
  ordered_qty: number;
  fulfilled_qty: number;
  remaining_qty: number;
  status: TxnStatus;
}

export interface PendingInvoicingRow {
  challan_id: number;
  challan_number: string;
  challan_date: string;
  party_id: number | null;
  party_name: string;
  warehouse_id: number | null;
  warehouse_name: string;
  total_amount: number;
  delivered_qty: number;
  invoiced_qty: number;
  remaining_qty: number;
  status: TxnStatus;
}

export interface TransactionDetail extends Transaction {
  items: TransactionItem[];
}

export type PaymentTerms =
  | ''
  | 'due_on_receipt'
  | 'net_7'
  | 'net_15'
  | 'net_30'
  | 'net_45'
  | 'custom';

export interface AccountingPeriod {
  id: number;
  fy_key: string;
  label: string;
  start_date: string;
  end_date: string;
  is_locked: boolean;
  locked_at: string | null;
}

export interface PeriodAuditLog {
  id: number;
  fy_key: string;
  action: 'create' | 'lock' | 'unlock' | 'set_active';
  reason: string;
  created_at: string;
}

export interface AgingRow {
  party_id: number | null;
  party_name: string;
  not_due: number;
  days_1_30: number;
  days_31_60: number;
  days_61_90: number;
  above_90: number;
  total_outstanding: number;
}

export interface AgingReport {
  party_type: 'customer' | 'supplier';
  asOfDate: string;
  rows: AgingRow[];
  totals: {
    not_due: number;
    days_1_30: number;
    days_31_60: number;
    days_61_90: number;
    above_90: number;
    total_outstanding: number;
  };
}

export interface DueDateRegisterRow {
  id: number;
  txn_type: TxnType;
  txn_number: string;
  txn_date: string;
  due_date: string | null;
  payment_terms: string;
  party_id: number | null;
  party_name: string;
  days_overdue: number;
  total_amount: number;
  paid_amount: number;
  balance_due: number;
  status: TxnStatus;
}

export interface FinancialYearSummaryReport {
  period: AccountingPeriod;
  profit_and_loss: ProfitAndLossReport;
  balance_sheet: BalanceSheetReport;
  cash_flow: CashFlowReport;
  outside_period_txn_count: number;
}

export interface AuditLogEntry {
  id: number;
  entity_type: string;
  entity_id: number | null;
  action: string;
  reason: string;
  before_json: string;
  after_json: string;
  ref_type: string;
  ref_id: number | null;
  created_at: string;
}

export type DiagnosticStatus = 'passed' | 'warning' | 'failed';

export interface ReconciliationCheck {
  id: string;
  title: string;
  status: DiagnosticStatus;
  summary: string;
  affected_ids: number[];
}

export interface ReconciliationReport {
  overall_status: DiagnosticStatus;
  checked_at: string;
  checks: ReconciliationCheck[];
}

export interface Warehouse {
  id: number;
  name: string;
  code: string;
  address: string;
  contact_person: string;
  phone: string;
  description: string;
  is_default: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SaveWarehouseInput {
  id?: number;
  name: string;
  code: string;
  address?: string;
  contact_person?: string;
  phone?: string;
  description?: string;
  is_default?: boolean;
  is_active?: boolean;
}

export interface StockTransfer {
  id: number;
  transfer_number: string;
  transfer_date: string;
  from_warehouse_id: number;
  from_warehouse_name: string;
  to_warehouse_id: number;
  to_warehouse_name: string;
  item_id: number;
  item_name: string;
  qty: number;
  unit_cost: number;
  status: 'completed' | 'reversed';
  notes: string;
  created_at: string;
}

export interface CreateStockTransferInput {
  transfer_number?: string;
  transfer_date: string;
  from_warehouse_id: number;
  to_warehouse_id: number;
  item_id: number;
  qty: number;
  notes?: string;
}

export interface WarehouseStockRow {
  warehouse_id: number;
  warehouse_name: string;
  warehouse_code: string;
  item_id: number;
  item_name: string;
  sku: string;
  unit: string;
  qty: number;
  min_stock: number;
  avg_cost: number;
  stock_value: number;
  is_low_stock: boolean;
  is_out_of_stock: boolean;
  is_negative_stock: boolean;
}

export interface DateRangeFilter {
  fromDate: string;
  toDate: string;
}

export interface ReportFilter extends DateRangeFilter {
  fyKey?: string;
  partyId?: number;
  itemId?: number;
  warehouseId?: number;
  accountId?: number;
  txnType?: TxnType;
  paymentMode?: PaymentMode;
  status?: TxnStatus | 'all';
}

export interface GeneralLedgerLine {
  id: number;
  journal_id: number;
  entry_date: string;
  source_type: string;
  source_id: number | null;
  account_id: number;
  account_code: string;
  account_name: string;
  party_id: number | null;
  party_name: string;
  narration: string;
  debit: number;
  credit: number;
  running_balance: number;
}

export interface GeneralLedgerReport {
  account_id: number | null;
  account_name: string;
  normal_balance: NormalBalance;
  opening_balance: number;
  total_debit: number;
  total_credit: number;
  closing_balance: number;
  lines: GeneralLedgerLine[];
}

export interface TrialBalanceRow {
  account_id: number;
  code: string;
  name: string;
  group_type: AccountGroupType;
  normal_balance: NormalBalance;
  opening_debit: number;
  opening_credit: number;
  period_debit: number;
  period_credit: number;
  closing_debit: number;
  closing_credit: number;
}

export interface TrialBalanceReport {
  fromDate: string;
  toDate: string;
  rows: TrialBalanceRow[];
  total_opening_debit: number;
  total_opening_credit: number;
  total_period_debit: number;
  total_period_credit: number;
  total_closing_debit: number;
  total_closing_credit: number;
  is_balanced: boolean;
}

export interface ProfitAndLossReport {
  fromDate: string;
  toDate: string;
  revenue: number;
  sales_returns: number;
  net_revenue: number;
  direct_costs: number;
  cost_of_goods_sold: number;
  gross_profit: number;
  operating_expenses: number;
  other_income: number;
  net_profit: number;
}

export interface BalanceSheetLine {
  account_id: number;
  code: string;
  name: string;
  amount: number;
}

export interface BalanceSheetReport {
  asOfDate: string;
  assets: BalanceSheetLine[];
  liabilities: BalanceSheetLine[];
  equity: BalanceSheetLine[];
  current_period_profit: number;
  total_assets: number;
  total_liabilities: number;
  total_equity: number;
  is_balanced: boolean;
}

export interface CashFlowReport {
  fromDate: string;
  toDate: string;
  opening_cash_and_bank: number;
  inflows_from_customers: number;
  outflows_to_suppliers_and_expenses: number;
  other_inflows: number;
  other_outflows: number;
  net_cash_flow: number;
  closing_cash_and_bank: number;
}

export interface PartyOutstandingRow {
  party_id: number;
  party_name: string;
  party_type: PartyType;
  receivable_due: number;
  payable_due: number;
  customer_advance: number;
  supplier_advance: number;
  net_outstanding: number;
}

export interface StockMovementReportRow {
  id: number;
  movement_date: string;
  item_id: number;
  item_name: string;
  warehouse_name: string;
  movement_kind: string;
  qty_delta: number;
  unit_cost: number;
  total_value: number;
  source_type: string;
  source_id: number | null;
}

export type TrendGranularity = 'daily' | 'weekly' | 'monthly';

export interface DashboardAnalyticsFilter extends DateRangeFilter {
  granularity?: TrendGranularity;
}

export interface DashboardTrendPoint {
  bucket: string;
  sales: number;
  purchases: number;
  revenue: number;
  expenses: number;
  net_profit: number;
  collections: number;
  receivables_change: number;
}

export interface DashboardTopCustomer {
  party_id: number | null;
  party_name: string;
  invoice_count: number;
  sales_amount: number;
}

export interface DashboardSalesByType {
  txn_type: TxnType;
  count: number;
  amount: number;
}

export interface DashboardAnalytics {
  fromDate: string;
  toDate: string;
  granularity: TrendGranularity;
  period_kpis: {
    total_sales: number;
    total_purchases: number;
    total_expenses: number;
    sales_returns: number;
    net_sales: number;
    amount_received: number;
    amount_paid: number;
  };
  current_balances: {
    customer_outstanding: number;
    supplier_outstanding: number;
    cash_in_hand: number;
    bank_balance: number;
    current_stock_value: number;
  };
  inventory_overview: {
    total_products: number;
    stock_value: number;
    low_stock_count: number;
    out_of_stock_count: number;
    negative_stock_count: number;
  };
  alerts: {
    customers_with_outstanding_count: number;
    customers_with_outstanding_amount: number;
    suppliers_with_outstanding_count: number;
    suppliers_with_outstanding_amount: number;
    low_stock_count: number;
    out_of_stock_count: number;
    negative_stock_count: number;
    negative_stock_allowed: boolean;
    unpaid_partial_invoices_count: number;
    unpaid_partial_invoices_amount: number;
    overdue_receivables_count: number;
    overdue_receivables_amount: number;
    overdue_payables_count: number;
    overdue_payables_amount: number;
    pending_cheques_count: number;
    pending_cheques_amount: number;
    accounting_balanced: boolean;
  };
  trends: DashboardTrendPoint[];
  sales_by_type: DashboardSalesByType[];
  top_customers: DashboardTopCustomer[];
  reorder_alerts?: ReorderRule[];
}

export interface PaymentRegisterRow {
  id: number;
  payment_number: string;
  payment_date: string;
  direction: PaymentDirection;
  payment_mode: PaymentMode;
  party_id: number | null;
  party_name: string;
  account_name: string;
  amount: number;
  allocated_amount: number;
  unallocated_amount: number;
  cheque_status: ChequeStatus;
}

export interface StockSummaryRow {
  id: number;
  name: string;
  sku: string;
  hsn_sac: string;
  unit: string;
  current_stock: number;
  min_stock: number;
  purchase_price: number;
  sale_price: number;
  stock_value: number;
  is_low_stock: boolean;
}

export interface GstInvoiceRow {
  id: number;
  txn_number: string;
  txn_date: string;
  txn_type: TxnType;
  party_name: string;
  party_gstin: string;
  party_state_code: string;
  is_inter_state: boolean;
  taxable_value: number;
  cgst: number;
  sgst: number;
  igst: number;
  total_amount: number;
}

export interface GstSummaryReport {
  outwardInvoices: GstInvoiceRow[];
  inwardBills: GstInvoiceRow[];
  totals: {
    outwardTaxable: number;
    outwardCgst: number;
    outwardSgst: number;
    outwardIgst: number;
    inwardTaxable: number;
    inwardCgst: number;
    inwardSgst: number;
    inwardIgst: number;
    netTaxPayable: number;
  };
}

export interface FinancialSummaryReport {
  salesTotal: number;
  saleReturnsTotal: number;
  netSales: number;
  purchasesTotal: number;
  purchaseReturnsTotal: number;
  netPurchases: number;
  expensesTotal: number;
  closingStockValue: number;
  grossProfit: number;
  netProfit: number;
  receivablesTotal: number;
  payablesTotal: number;
  cashCollected: number;
  cashPaidOut: number;
}

export type AccountGroupType = 'asset' | 'liability' | 'income' | 'expense' | 'equity';
export type NormalBalance = 'debit' | 'credit';

export interface Account {
  id: number;
  code: string;
  name: string;
  group_type: AccountGroupType;
  normal_balance: NormalBalance;
  opening_balance: number;
  current_balance: number;
  is_system: boolean;
}

export interface JournalEntry {
  id: number;
  entry_date: string;
  fy_key: string;
  source_type: 'transaction' | 'payment' | 'stock_adjustment' | 'opening_balance' | 'reversal' | 'advance';
  source_id: number;
  narration: string;
  is_reversal: boolean;
  reversed_journal_id: number | null;
  created_at: string;
}

export interface MigrationDiscrepancy {
  id: number;
  entity_type: string;
  entity_id: number;
  legacy_balance_paise: number;
  computed_balance_paise: number;
  delta_paise: number;
  notes: string;
  created_at: string;
}

export type PaymentMode = 'cash' | 'bank' | 'upi' | 'cheque' | 'card';
export type PaymentDirection = 'in' | 'out' | 'transfer';
export type ChequeStatus = 'open' | 'cleared' | 'bounced' | 'reversed';

export interface BankAccount {
  id: number;
  account_id: number;
  account_name: string;
  bank_name: string;
  account_number: string;
  ifsc: string;
  upi_id: string;
  is_default: boolean;
  current_balance?: number;
}

export interface SaveBankAccountInput {
  id?: number;
  account_name: string;
  bank_name?: string;
  account_number?: string;
  ifsc?: string;
  upi_id?: string;
  is_default?: boolean;
}

export interface PaymentAllocationInput {
  transaction_id: number;
  allocated_amount: number;
}

export interface RecordPaymentInput {
  payment_date: string;
  direction: PaymentDirection;
  party_id?: number | null;
  payment_mode: PaymentMode;
  account_id: number;
  to_account_id?: number | null;
  amount: number;
  reference_no?: string;
  bank_name?: string;
  cheque_no?: string;
  cheque_date?: string;
  replaces_payment_id?: number | null;
  notes?: string;
  allocations?: PaymentAllocationInput[];
}

export interface Payment {
  id: number;
  payment_number: string;
  payment_date: string;
  direction: PaymentDirection;
  party_id: number | null;
  payment_mode: PaymentMode;
  account_id: number;
  to_account_id: number | null;
  amount: number;
  reference_no: string;
  bank_name: string;
  cheque_no: string;
  cheque_date: string;
  cheque_status: ChequeStatus;
  replaces_payment_id: number | null;
  notes: string;
  created_at: string;
}

export interface PaymentAllocationDetail {
  id: number;
  payment_id: number;
  transaction_id: number;
  txn_number: string;
  txn_date: string;
  txn_total: number;
  allocated_amount: number;
}

export interface PaymentDetail extends Payment {
  allocations: PaymentAllocationDetail[];
}

export interface PartyAdvanceSummary {
  customer_advance: number;
  supplier_advance: number;
}

export interface AllocateAdvanceInput {
  party_id: number;
  direction: 'in' | 'out';
  entry_date: string;
  allocations: PaymentAllocationInput[];
  notes?: string;
}

export interface RefundAdvanceInput {
  party_id: number;
  direction: 'in' | 'out';
  account_id: number;
  amount: number;
  entry_date: string;
  notes?: string;
}

export interface AppSettings {
  decimal_places: number;
  stop_negative_stock: boolean;
  default_tax_mode: 'without_tax' | 'with_tax';
  invoice_prefix: string;
  zoom_scale: number;
  fy_start_month: number;
  fy_start_day: number;
  active_fy_key: string;
  fy_aware_numbering: boolean;
}

export interface DashboardSummary {
  company: Company;
  dbPath: string;
  counts: {
    parties: number;
    items: number;
    transactions: number;
    taxRates: number;
  };
  totals: {
    receivable: number;
    payable: number;
    salesThisMonth: number;
    purchasesThisMonth: number;
    lowStockItems: number;
  };
}

export type StockAdjustmentKind = 'increase' | 'decrease' | 'write_off';
export type StockAdjustmentStatus = 'draft' | 'posted' | 'reversed';

export interface StockAdjustment {
  id: number;
  adjustment_number: string;
  adjustment_date: string;
  warehouse_id: number;
  warehouse_name: string;
  item_id: number;
  item_name: string;
  adjustment_kind: StockAdjustmentKind;
  qty: number;
  unit_cost: number;
  value_amount: number;
  reason: string;
  notes: string;
  reference_no: string;
  batch_id: number | null;
  batch_number?: string;
  status: StockAdjustmentStatus;
  journal_id: number | null;
  reversed_by_id: number | null;
  created_at: string;
}

export interface SaveStockAdjustmentInput {
  id?: number;
  adjustment_date: string;
  warehouse_id: number;
  item_id: number;
  adjustment_kind: StockAdjustmentKind;
  qty: number;
  reason: string;
  notes?: string;
  reference_no?: string;
  batch_id?: number | null;
  post_immediately?: boolean;
}

export type StockCountStatus = 'draft' | 'in_progress' | 'completed' | 'posted' | 'cancelled';

export interface StockCountItem {
  id: number;
  count_id: number;
  item_id: number;
  item_name: string;
  sku: string;
  unit: string;
  system_qty: number;
  counted_qty: number | null;
  variance_qty: number;
  unit_cost: number;
  variance_value: number;
  notes: string;
}

export interface StockCountSession {
  id: number;
  count_number: string;
  count_date: string;
  warehouse_id: number;
  warehouse_name: string;
  status: StockCountStatus;
  snapshot_max_movement_id: number;
  is_stale?: boolean;
  performed_by: string;
  notes: string;
  journal_id: number | null;
  created_at: string;
  posted_at: string | null;
  items?: StockCountItem[];
}

export interface CreateStockCountInput {
  count_date: string;
  warehouse_id: number;
  performed_by?: string;
  notes?: string;
  item_ids?: number[];
}

export interface ReorderRule {
  id: number;
  item_id: number;
  item_name: string;
  sku: string;
  warehouse_id: number;
  warehouse_name: string;
  current_qty: number;
  min_stock: number;
  reorder_level: number;
  preferred_reorder_qty: number;
  max_stock: number;
  preferred_supplier_id: number | null;
  preferred_supplier_name: string;
  suggested_order_qty: number;
  alert_status: 'out_of_stock' | 'below_reorder' | 'low_stock' | 'ok';
}

export interface SaveReorderRuleInput {
  item_id: number;
  warehouse_id: number;
  min_stock: number;
  reorder_level: number;
  preferred_reorder_qty: number;
  max_stock: number;
  preferred_supplier_id?: number | null;
}

export interface ItemBatch {
  id: number;
  item_id: number;
  item_name: string;
  sku: string;
  warehouse_id: number;
  warehouse_name: string;
  batch_number: string;
  mfg_date: string;
  expiry_date: string;
  received_qty: number;
  remaining_qty: number;
  unit_cost: number;
  purchase_txn_id: number | null;
  notes: string;
  is_expired: boolean;
  days_to_expiry: number | null;
  created_at: string;
}

export interface SaveItemBatchInput {
  item_id: number;
  warehouse_id: number;
  batch_number: string;
  mfg_date?: string;
  expiry_date?: string;
  qty: number;
  unit_cost?: number;
  movement_date?: string;
  notes?: string;
}

export interface BatchMovementRow {
  id: number;
  batch_id: number;
  batch_number: string;
  qty_delta: number;
  movement_date: string;
  reason: string;
  created_at: string;
}

export interface UnbatchedStockInfo {
  item_id: number;
  item_name: string;
  sku: string;
  warehouse_id: number;
  warehouse_name: string;
  warehouse_qty: number;
  batched_qty: number;
  unbatched_qty: number;
}

export interface AssignLegacyBatchesInput {
  item_id: number;
  warehouse_id: number;
  batches: Array<{
    batch_number: string;
    mfg_date?: string;
    expiry_date: string;
    qty: number;
  }>;
}

export interface WarehouseValuationRow {
  warehouse_id: number;
  warehouse_name: string;
  warehouse_code: string;
  item_count: number;
  total_qty: number;
  total_value: number;
}

export interface BillingApi {
  getAppInfo: () => Promise<{ version: string; electron: string; platform: string }>;
  listCompanies: () => Promise<Company[]>;
  getActiveCompany: () => Promise<Company>;
  createCompany: (input: CreateCompanyInput) => Promise<Company>;
  updateCompany: (input: UpdateCompanyInput) => Promise<Company>;
  switchCompany: (companyId: number) => Promise<Company>;
  getDashboardSummary: () => Promise<DashboardSummary>;
  listTaxRates: () => Promise<TaxRate[]>;
  createTaxRate: (input: CreateTaxRateInput) => Promise<TaxRate>;
  listParties: () => Promise<Party[]>;
  saveParty: (input: SavePartyInput) => Promise<Party>;
  deleteParty: (partyId: number) => Promise<void>;
  getPartyLedger: (partyId: number) => Promise<LedgerEntry[]>;
  listCategories: () => Promise<ItemCategory[]>;
  createCategory: (name: string) => Promise<ItemCategory>;
  listItems: () => Promise<Item[]>;
  saveItem: (input: SaveItemInput) => Promise<Item>;
  deleteItem: (itemId: number) => Promise<void>;
  assignItemCode: () => Promise<string>;
  listItemsPage: (filter?: ItemListFilter) => Promise<{ rows: Item[]; total: number }>;
  listFilteredItemIds: (filter?: ItemListFilter) => Promise<number[]>;
  generateItemBarcode: () => Promise<string>;
  previewBulkItemUpdate: (itemIds: number[], patch: BulkItemPatch) => Promise<BulkItemPreviewResult>;
  executeBulkItemUpdate: (itemIds: number[], patch: BulkItemPatch) => Promise<BulkItemExecuteResult>;
  adjustStock: (input: AdjustStockInput) => Promise<Item>;
  getStockMovements: (itemId: number) => Promise<StockMovement[]>;
  listTransactions: (txnTypes?: TxnType[], opts?: { limit?: number; offset?: number; search?: string; fromDate?: string; toDate?: string }) => Promise<Transaction[]>;
  listTransactionsPage: (txnTypes?: TxnType[], opts?: { limit?: number; offset?: number; search?: string; fromDate?: string; toDate?: string }) => Promise<{ rows: Transaction[]; total: number }>;
  getTransactionDetail: (txnId: number) => Promise<TransactionDetail>;
  getNextTxnNumber: (txnType: TxnType) => Promise<string>;
  createTransaction: (input: CreateTransactionInput) => Promise<TransactionDetail>;
  updateOrderOrChallan: (input: UpdateOrderChallanInput) => Promise<TransactionDetail>;
  cancelTransaction: (txnId: number, reason?: string) => Promise<TransactionDetail>;
  getDocumentConversionContext: (parentTxnId: number) => Promise<DocumentConversionContext>;
  convertEstimateToSale: (estimateId: number) => Promise<TransactionDetail>;
  deleteTransaction: (txnId: number) => Promise<void>;
  listEligibleSalesForReturn: () => Promise<EligibleSaleForReturn[]>;
  getSaleReturnContext: (saleTxnId: number) => Promise<SaleReturnContext>;
  exportCurrentPdf: (suggestedName: string) => Promise<{ saved: boolean; filePath?: string }>;
  exportCsvFile: (
    suggestedName: string,
    csvContent: string
  ) => Promise<{ saved: boolean; filePath?: string }>;
  exportBackup: () => Promise<{ saved: boolean; filePath?: string; sizeBytes?: number; companyName?: string }>;
  pickAndInspectBackup: () => Promise<{
    canceled: boolean;
    filePath?: string;
    info?: {
      sizeBytes: number;
      backupCompanyId: string | null;
      backupCompanyName: string | null;
      partiesCount: number;
      itemsCount: number;
      txnsCount: number;
      matchesActiveCompany: boolean;
    };
  }>;
  restoreBackup: (
    filePath: string,
    opts?: { allowDifferentCompany?: boolean }
  ) => Promise<{
    restoredFrom: string;
    safetyBackupPath: string;
    companyName: string;
    txnsCount: number;
  }>;
  pickAndParseImportFile: () => Promise<{
    canceled: boolean;
    file?: ImportParsedFile;
  }>;
  validateImportRows: (input: {
    entityType: ImportEntityType;
    rows: Array<Record<string, string>>;
    mapping: Record<string, string>;
    duplicateStrategy: ImportDuplicateStrategy;
  }) => Promise<ImportPreviewResult>;
  executeImport: (input: {
    entityType: ImportEntityType;
    rows: Array<Record<string, string>>;
    mapping: Record<string, string>;
    duplicateStrategy: ImportDuplicateStrategy;
  }) => Promise<ImportExecuteResult>;
  getDaybookReport: (filter: ReportFilter) => Promise<Transaction[]>;
  getStockSummaryReport: (filter?: ReportFilter) => Promise<StockSummaryRow[]>;
  getGstReport: (filter: DateRangeFilter) => Promise<GstSummaryReport>;
  getFinancialReport: (filter: DateRangeFilter) => Promise<FinancialSummaryReport>;
  getGeneralLedgerReport: (filter: ReportFilter) => Promise<GeneralLedgerReport>;
  getTrialBalanceReport: (filter: DateRangeFilter) => Promise<TrialBalanceReport>;
  getProfitAndLossReport: (filter: DateRangeFilter) => Promise<ProfitAndLossReport>;
  getBalanceSheetReport: (asOfDate: string) => Promise<BalanceSheetReport>;
  getCashFlowReport: (filter: DateRangeFilter) => Promise<CashFlowReport>;
  getSalesRegisterReport: (filter: ReportFilter) => Promise<Transaction[]>;
  getPurchaseRegisterReport: (filter: ReportFilter) => Promise<Transaction[]>;
  getPartyOutstandingReport: (filter?: ReportFilter) => Promise<PartyOutstandingRow[]>;
  getStockMovementsReport: (filter: ReportFilter) => Promise<StockMovementReportRow[]>;
  getExpenseSummaryReport: (filter: ReportFilter) => Promise<Transaction[]>;
  getPaymentRegisterReport: (filter: ReportFilter) => Promise<PaymentRegisterRow[]>;
  getOrderRegisterReport: (txnType: 'purchase_order' | 'sale_order' | 'delivery_challan', filter: ReportFilter) => Promise<OrderRegisterRow[]>;
  getPendingInvoicingReport: (filter: ReportFilter) => Promise<PendingInvoicingRow[]>;
  getDashboardAnalytics: (filter: DashboardAnalyticsFilter) => Promise<DashboardAnalytics>;
  getAgingReport: (
    partyType: 'customer' | 'supplier',
    asOfDate: string,
    partyId?: number
  ) => Promise<AgingReport>;
  getDueDateRegister: (filter: ReportFilter) => Promise<DueDateRegisterRow[]>;
  getFinancialYearSummary: (fyKey: string) => Promise<FinancialYearSummaryReport>;
  listAccountingPeriods: () => Promise<AccountingPeriod[]>;
  createAccountingPeriod: (input: {
    fy_key: string;
    label: string;
    start_date: string;
    end_date: string;
  }) => Promise<AccountingPeriod>;
  lockAccountingPeriod: (fyKey: string, reason: string) => Promise<AccountingPeriod>;
  unlockAccountingPeriod: (fyKey: string, reason: string) => Promise<AccountingPeriod>;
  listPeriodAuditLogs: (fyKey?: string) => Promise<PeriodAuditLog[]>;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (input: Partial<AppSettings>) => Promise<AppSettings>;
  listAccounts: () => Promise<Account[]>;
  listJournals: () => Promise<JournalEntry[]>;
  listMigrationDiscrepancies: () => Promise<MigrationDiscrepancy[]>;
  listBankAccounts: () => Promise<BankAccount[]>;
  saveBankAccount: (input: SaveBankAccountInput) => Promise<BankAccount>;
  listPayments: () => Promise<Payment[]>;
  getPaymentDetail: (paymentId: number) => Promise<PaymentDetail>;
  recordPayment: (input: RecordPaymentInput) => Promise<Payment>;
  getPartyAdvanceSummary: (partyId: number) => Promise<PartyAdvanceSummary>;
  allocatePartyAdvance: (input: AllocateAdvanceInput) => Promise<PartyAdvanceSummary>;
  refundPartyAdvance: (input: RefundAdvanceInput) => Promise<PartyAdvanceSummary>;
  clearCheque: (paymentId: number, clearDate: string, bankAccountId?: number) => Promise<Payment>;
  bounceCheque: (paymentId: number, bounceDate: string) => Promise<Payment>;
  reversePayment: (paymentId: number, reverseDate: string) => Promise<Payment>;
  getReconciliationReport: () => Promise<ReconciliationReport>;
  listAuditLogs: (limit?: number) => Promise<AuditLogEntry[]>;
  listWarehouses: (includeInactive?: boolean) => Promise<Warehouse[]>;
  saveWarehouse: (input: SaveWarehouseInput) => Promise<Warehouse>;
  deactivateWarehouse: (warehouseId: number) => Promise<Warehouse>;
  deleteWarehouse: (warehouseId: number) => Promise<void>;
  getWarehouseStock: (itemId: number, warehouseId: number) => Promise<number>;
  getWarehouseStockSummary: (warehouseId?: number) => Promise<WarehouseStockRow[]>;
  listStockTransfers: () => Promise<StockTransfer[]>;
  createStockTransfer: (input: CreateStockTransferInput) => Promise<StockTransfer>;
  reverseStockTransfer: (transferId: number, reverseDate: string) => Promise<StockTransfer>;
  listStockAdjustments: (kind?: StockAdjustmentKind) => Promise<StockAdjustment[]>;
  saveStockAdjustment: (input: SaveStockAdjustmentInput) => Promise<StockAdjustment>;
  postStockAdjustment: (adjustmentId: number) => Promise<StockAdjustment>;
  reverseStockAdjustment: (adjustmentId: number, reverseDate: string, reason?: string) => Promise<StockAdjustment>;
  listStockCounts: () => Promise<StockCountSession[]>;
  getStockCountDetail: (countId: number) => Promise<StockCountSession>;
  createStockCount: (input: CreateStockCountInput) => Promise<StockCountSession>;
  updateStockCountLines: (countId: number, lines: Array<{ item_id: number; counted_qty: number | null; notes?: string }>, status?: StockCountStatus) => Promise<StockCountSession>;
  postStockCount: (countId: number, forceOverwrite?: boolean) => Promise<StockCountSession>;
  recountStockCount: (countId: number) => Promise<StockCountSession>;
  cancelStockCount: (countId: number) => Promise<StockCountSession>;
  reverseStockCount: (countId: number, reverseDate: string, reason?: string) => Promise<StockCountSession>;
  listUnbatchedBatchItems: () => Promise<UnbatchedStockInfo[]>;
  assignLegacyOpeningBatches: (input: AssignLegacyBatchesInput) => Promise<ItemBatch[]>;
  listReorderRules: (warehouseId?: number) => Promise<ReorderRule[]>;
  saveReorderRule: (input: SaveReorderRuleInput) => Promise<ReorderRule>;
  listItemBatches: (filter?: { itemId?: number; warehouseId?: number; includeEmpty?: boolean }) => Promise<ItemBatch[]>;
  createItemBatch: (input: SaveItemBatchInput) => Promise<ItemBatch>;
  getBatchMovements: (batchId: number) => Promise<BatchMovementRow[]>;
  getWarehouseValuationReport: (warehouseId?: number) => Promise<WarehouseValuationRow[]>;
  listRcmRules: () => Promise<RcmRule[]>;
  listRcmSettlements: (transactionId: number) => Promise<Array<{
    id: number;
    transaction_id: number;
    payment_date: string;
    account_id: number;
    amount: number;
    cgst_amount: number;
    sgst_amount: number;
    utgst_amount: number;
    igst_amount: number;
    cess_amount: number;
    reference_no: string;
    notes: string;
    is_reversed: boolean;
    reversal_reason: string;
  }>>;
  settleRcmLiability: (input: {
    transaction_id: number;
    payment_date: string;
    account_id: number;
    amount: number;
    reference_no?: string;
    notes?: string;
  }) => Promise<TransactionDetail>;
  reverseRcmSettlement: (settlementId: number, reason: string) => Promise<TransactionDetail>;
  depositGstCashLedger: (input: {
    deposit_date: string;
    account_id: number;
    challan_no: string;
    cin?: string;
    tax_period?: string;
    cgst_amount?: number;
    sgst_amount?: number;
    utgst_amount?: number;
    igst_amount?: number;
    cess_amount?: number;
    notes?: string;
  }) => Promise<{ id: number; total_amount: number }>;
  listGstCashDeposits: () => Promise<Array<{
    id: number;
    deposit_date: string;
    account_id: number;
    challan_no: string;
    cin: string;
    tax_period: string;
    cgst_amount: number;
    sgst_amount: number;
    utgst_amount: number;
    igst_amount: number;
    cess_amount: number;
    total_amount: number;
    is_reversed: boolean;
    reversal_reason: string;
  }>>;
  reverseGstCashDeposit: (depositId: number, reason: string) => Promise<void>;
  getGstCashLedgerBalance: () => Promise<{
    cgst: number;
    sgst: number;
    utgst: number;
    igst: number;
    cess: number;
    total: number;
  }>;
  offsetRcmLiability: (input: {
    transaction_id: number;
    offset_date: string;
    tax_period?: string;
    amount: number;
    reference_no?: string;
    notes?: string;
  }) => Promise<TransactionDetail>;
  prepareGstReturns: (input: GstReturnPeriodInput, savePreparation?: boolean) => Promise<GstReturnBundle>;
  listGstReturnPreparations: () => Promise<GstReturnPrepRecord[]>;
  exportGstr1PortalJson: (input: GstReturnPeriodInput) => Promise<{
    schema_version: string;
    schema_verification_status: 'unverified_local_draft';
    byte_size: number;
    json_string: string;
    payload: Record<string, unknown>;
  }>;
  lockGstPeriod: (periodKey: string, notes?: string) => Promise<void>;
  previewGstr2bJson: (params: { raw_json: string; expected_period_key?: string }) => Promise<Gst2bPreviewResult>;
  importGstr2bJson: (params: {
    raw_json: string;
    source_filename: string;
    expected_period_key?: string;
    overwrite_existing?: boolean;
  }) => Promise<{ import_record: Gst2bImportRecord; summary: Gst2bReconciliationSummary }>;
  getGstr2bSummary: (periodKey: string) => Promise<Gst2bReconciliationSummary>;
  confirmGstr2bMatch: (reconId: number, purchaseTxnId: number) => Promise<Gst2bReconciliationSummary>;
  setGstr2bEligibility: (params: {
    recon_id: number;
    decision: ItcEligibilityDecision;
    reason: string;
    reviewer_note?: string;
    claimed_in_period?: string;
  }) => Promise<Gst2bReconciliationSummary>;
  recordGstr2bItcClaim: (params: {
    recon_id: number;
    period_key: string;
    action_type: 'claim' | 'reversal' | 'reclaim';
    igst_amount: number;
    cgst_amount: number;
    sgst_amount: number;
    cess_amount: number;
    reason: string;
    rule_ref?: string;
  }) => Promise<Gst2bReconciliationSummary>;
  listGstr2bItcClaims: (reconId: number) => Promise<Gst2bItcClaimEntry[]>;
  getItcAccountingReconciliation: (periodKey?: string) => Promise<ItcAccountingReconciliationReport>;
  getLicenseStatus: () => Promise<DesktopLicenseStatus>;
  activateLicense: (input: ActivateDesktopLicenseInput) => Promise<DesktopLicenseStatus>;
  refreshLicense: () => Promise<DesktopLicenseStatus>;
  deactivateLicense: (reason?: string) => Promise<DesktopLicenseStatus>;
}

export type ImportEntityType = 'parties' | 'items' | 'opening_balances';

export type ImportDuplicateStrategy = 'skip' | 'update_safe' | 'new_only';

export interface ImportParsedFile {
  filePath: string;
  fileName: string;
  format: 'csv' | 'xlsx';
  headers: string[];
  duplicateHeaders: string[];
  rows: Array<Record<string, string>>;
  totalRows: number;
}

export interface ImportRowValidation {
  rowNumber: number;
  status: 'valid' | 'invalid' | 'duplicate';
  errors: string[];
  duplicateOf?: string;
  normalized: Record<string, unknown>;
}

export interface ImportPreviewResult {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  rows: ImportRowValidation[];
}

export interface ImportExecuteResult {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  importedRows: number;
  updatedRows: number;
  skippedRows: number;
  errors: Array<{ rowNumber: number; message: string }>;
}
