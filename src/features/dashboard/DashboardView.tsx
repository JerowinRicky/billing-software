import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  PackagePlus,
  Receipt,
  TrendingUp,
  User,
} from 'lucide-react';
import type {
  Company,
  DashboardAnalytics,
  DashboardSummary,
  NavSection,
  TrendGranularity,
} from '@shared/types';

interface DashboardViewProps {
  summary: DashboardSummary | null;
  company: Company | null;
  onCreated: () => void;
  onNavigate: (section: NavSection) => void;
}

type DatePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'prev_month'
  | 'this_fy'
  | 'prev_fy'
  | 'custom';

function formatDateLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getPresetRange(preset: DatePreset): { fromDate: string; toDate: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();

  if (preset === 'today') {
    const s = formatDateLocal(now);
    return { fromDate: s, toDate: s };
  }
  if (preset === 'yesterday') {
    const yest = new Date(y, m, d - 1);
    const s = formatDateLocal(yest);
    return { fromDate: s, toDate: s };
  }
  if (preset === 'this_week') {
    const dayOfWeek = now.getDay();
    const diffToMon = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const mon = new Date(y, m, d - diffToMon);
    return { fromDate: formatDateLocal(mon), toDate: formatDateLocal(now) };
  }
  if (preset === 'this_month') {
    return { fromDate: formatDateLocal(new Date(y, m, 1)), toDate: formatDateLocal(now) };
  }
  if (preset === 'prev_month') {
    const first = new Date(y, m - 1, 1);
    const last = new Date(y, m, 0);
    return { fromDate: formatDateLocal(first), toDate: formatDateLocal(last) };
  }
  if (preset === 'this_fy') {
    const fyStartYear = m >= 3 ? y : y - 1;
    return {
      fromDate: `${fyStartYear}-04-01`,
      toDate: `${fyStartYear + 1}-03-31`,
    };
  }
  if (preset === 'prev_fy') {
    const fyStartYear = (m >= 3 ? y : y - 1) - 1;
    return {
      fromDate: `${fyStartYear}-04-01`,
      toDate: `${fyStartYear + 1}-03-31`,
    };
  }
  return { fromDate: formatDateLocal(new Date(y, m, 1)), toDate: formatDateLocal(now) };
}

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

interface BarSeriesProps {
  title: string;
  data: Array<{ label: string; a: number; b: number }>;
  labelA: string;
  labelB: string;
  colorA: string;
  colorB: string;
  currency: string;
}

function DualBarChart({
  title,
  data,
  labelA,
  labelB,
  colorA,
  colorB,
  currency,
}: BarSeriesProps) {
  const maxVal = Math.max(1, ...data.flatMap((d) => [Math.abs(d.a), Math.abs(d.b)]));
  return (
    <div className="card" style={{ padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <strong style={{ fontSize: 14 }}>{title}</strong>
        <div style={{ display: 'flex', gap: 12, fontSize: 11, color: '#475569' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 8, background: colorA, borderRadius: 2 }} /> {labelA}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 8, background: colorB, borderRadius: 2 }} /> {labelB}
          </span>
        </div>
      </div>
      {data.length === 0 ? (
        <div style={{ padding: '24px 0', textAlign: 'center', color: '#94a3b8', fontSize: 13 }}>
          No activity in selected date range.
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, height: 140, overflowX: 'auto', paddingBottom: 6 }}>
          {data.map((d) => {
            const hA = Math.max(4, Math.round((Math.max(0, d.a) / maxVal) * 105));
            const hB = Math.max(4, Math.round((Math.max(0, d.b) / maxVal) * 105));
            return (
              <div
                key={d.label}
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 46, flex: 1 }}
                title={`${d.label}\n${labelA}: ${formatMoney(d.a, currency)}\n${labelB}: ${formatMoney(d.b, currency)}`}
              >
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 112 }}>
                  <div style={{ width: 14, height: hA, background: colorA, borderRadius: '3px 3px 0 0' }} />
                  <div style={{ width: 14, height: hB, background: colorB, borderRadius: '3px 3px 0 0' }} />
                </div>
                <span style={{ fontSize: 10, color: '#64748b', marginTop: 4 }}>{d.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DashboardView({
  summary,
  company,
  onCreated,
  onNavigate,
}: DashboardViewProps) {
  const initialRange = getPresetRange('this_month');
  const [preset, setPreset] = useState<DatePreset>('this_month');
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [granularity, setGranularity] = useState<TrendGranularity>('monthly');
  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showQuickSale, setShowQuickSale] = useState(false);

  // Quick First Sale onboarding state
  const [invoiceNumber, setInvoiceNumber] = useState('INV-0001');
  const [invoiceDate, setInvoiceDate] = useState(formatDateLocal(new Date()));
  const [customerName, setCustomerName] = useState('');
  const [itemName, setItemName] = useState('');
  const [qty, setQty] = useState('1');
  const [invoiceAmount, setInvoiceAmount] = useState('');
  const [received, setReceived] = useState('0');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await window.billingApi.getDashboardAnalytics({
        fromDate,
        toDate,
        granularity,
      });
      setAnalytics(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard analytics.');
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, granularity]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, summary?.counts.transactions]);

  useEffect(() => {
    void window.billingApi.getNextTxnNumber('sale').then(setInvoiceNumber);
  }, [summary?.counts.transactions]);

  const handlePresetChange = (nextPreset: DatePreset) => {
    setPreset(nextPreset);
    if (nextPreset !== 'custom') {
      const r = getPresetRange(nextPreset);
      setFromDate(r.fromDate);
      setToDate(r.toDate);
    }
  };

  const currency = company?.currency || 'INR';
  const totalAmt = Math.max(0, Number(invoiceAmount) || 0);
  const receivedAmt = Math.min(totalAmt, Math.max(0, Number(received) || 0));
  const balanceDue = Math.max(0, totalAmt - receivedAmt);
  const subTotal = Math.round((totalAmt / 1.18) * 100) / 100;
  const totalGst = Math.round((totalAmt - subTotal) * 100) / 100;
  const halfGst = Math.round((totalGst / 2) * 100) / 100;

  const fillSampleItem = () => {
    if (!itemName) setItemName('Sample Product');
    if (!qty || Number(qty) <= 0) setQty('1');
    if (!invoiceAmount || Number(invoiceAmount) <= 0) setInvoiceAmount('1180');
  };

  const handleQuickCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || totalAmt <= 0) return;
    setSaving(true);
    setToast(null);
    try {
      const existingParties = await window.billingApi.listParties();
      let party = existingParties.find(
        (p) => p.name.toLowerCase() === customerName.trim().toLowerCase()
      );
      if (!party) {
        party = await window.billingApi.saveParty({
          name: customerName.trim(),
          type: 'customer',
          state_code: company?.state_code || '29',
        });
      }

      const qtyNum = Math.max(1, Number(qty) || 1);
      const unitSub = Math.round((subTotal / qtyNum) * 100) / 100;

      await window.billingApi.createTransaction({
        txn_type: 'sale',
        txn_number: invoiceNumber,
        txn_date: invoiceDate,
        party_id: party.id,
        paid_amount: receivedAmt,
        items: [
          {
            item_id: null,
            description: itemName.trim() || 'General Sale Item',
            qty: qtyNum,
            unit_price: unitSub,
            discount_percent: 0,
            tax_rate_id: null,
            tax_amount: totalGst,
            line_total: totalAmt,
          },
        ],
      });

      setToast(`Created ${invoiceNumber} for ${party.name}`);
      setCustomerName('');
      setItemName('');
      setInvoiceAmount('');
      setReceived('0');
      onCreated();
    } finally {
      setSaving(false);
    }
  };

  const pKpi = analytics?.period_kpis;
  const cBal = analytics?.current_balances;
  const alerts = analytics?.alerts;
  const inv = analytics?.inventory_overview;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {/* Date Range & Granularity Controls */}
      <div className="card" style={{ padding: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <TrendingUp size={17} color="#2563eb" />
            <strong style={{ fontSize: 15 }}>Business Analytics</strong>
            <select
              className="select-input"
              value={preset}
              onChange={(e) => handlePresetChange(e.target.value as DatePreset)}
            >
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="this_week">This Week</option>
              <option value="this_month">This Month</option>
              <option value="prev_month">Previous Month</option>
              <option value="this_fy">This Financial Year</option>
              <option value="prev_fy">Previous Financial Year</option>
              <option value="custom">Custom Date Range</option>
            </select>
            <input
              type="date"
              className="select-input"
              value={fromDate}
              onChange={(e) => {
                setPreset('custom');
                setFromDate(e.target.value);
              }}
            />
            <span style={{ fontSize: 12, color: '#64748b' }}>to</span>
            <input
              type="date"
              className="select-input"
              value={toDate}
              onChange={(e) => {
                setPreset('custom');
                setToDate(e.target.value);
              }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <select
              className="select-input"
              value={granularity}
              onChange={(e) => setGranularity(e.target.value as TrendGranularity)}
            >
              <option value="daily">Daily Trend</option>
              <option value="weekly">Weekly Trend</option>
              <option value="monthly">Monthly Trend</option>
            </select>
            <button className="btn" onClick={() => setShowQuickSale((v) => !v)}>
              {showQuickSale ? 'Hide Quick Sale' : '+ Quick First Sale'}
            </button>
          </div>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {loading && !analytics && <div className="card" style={{ padding: 16 }}>Loading analytics...</div>}

      {analytics && pKpi && cBal && alerts && inv && (
        <>
          {/* Selected Period Activity KPIs */}
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#64748b', marginBottom: 6 }}>
              Selected Period Activity ({fromDate} to {toDate})
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10 }}>
              <div className="card kpi-compact" onClick={() => onNavigate('sales')}>
                <div className="kpi-label">Total Sales</div>
                <div className="kpi-value" style={{ color: '#2563eb' }}>{formatMoney(pKpi.total_sales, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('sales')}>
                <div className="kpi-label">Sales Returns</div>
                <div className="kpi-value" style={{ color: '#d97706' }}>{formatMoney(pKpi.sales_returns, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('reports')}>
                <div className="kpi-label">Net Sales</div>
                <div className="kpi-value" style={{ color: '#16a34a' }}>{formatMoney(pKpi.net_sales, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('purchases')}>
                <div className="kpi-label">Total Purchases</div>
                <div className="kpi-value">{formatMoney(pKpi.total_purchases, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('expenses')}>
                <div className="kpi-label">Total Expenses</div>
                <div className="kpi-value" style={{ color: '#e11d48' }}>{formatMoney(pKpi.total_expenses, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('payments')}>
                <div className="kpi-label">Amount Received</div>
                <div className="kpi-value" style={{ color: '#059669' }}>{formatMoney(pKpi.amount_received, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('payments')}>
                <div className="kpi-label">Amount Paid</div>
                <div className="kpi-value">{formatMoney(pKpi.amount_paid, currency)}</div>
              </div>
            </div>
          </div>

          {/* Current Balances (As of Today) */}
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#64748b', marginBottom: 6 }}>
              Current Balances (As of Today)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
              <div className="card kpi-compact" onClick={() => onNavigate('parties')}>
                <div className="kpi-label">Customer Outstanding</div>
                <div className="kpi-value" style={{ color: '#16a34a' }}>{formatMoney(cBal.customer_outstanding, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('parties')}>
                <div className="kpi-label">Supplier Outstanding</div>
                <div className="kpi-value" style={{ color: '#e11d48' }}>{formatMoney(cBal.supplier_outstanding, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('cash_bank')}>
                <div className="kpi-label">Cash in Hand</div>
                <div className="kpi-value">{formatMoney(cBal.cash_in_hand, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('cash_bank')}>
                <div className="kpi-label">Bank Balance</div>
                <div className="kpi-value">{formatMoney(cBal.bank_balance, currency)}</div>
              </div>
              <div className="card kpi-compact" onClick={() => onNavigate('items')}>
                <div className="kpi-label">Current Stock Value</div>
                <div className="kpi-value">{formatMoney(cBal.current_stock_value, currency)}</div>
              </div>
            </div>
          </div>

          {/* Performance Charts */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
            <DualBarChart
              title="Sales vs. Purchases Trend"
              data={analytics.trends.map((t) => ({ label: t.bucket, a: t.sales, b: t.purchases }))}
              labelA="Net Sales"
              labelB="Net Purchases"
              colorA="#2563eb"
              colorB="#64748b"
              currency={currency}
            />
            <DualBarChart
              title="Revenue vs. Expenses & COGS"
              data={analytics.trends.map((t) => ({ label: t.bucket, a: t.revenue, b: t.expenses }))}
              labelA="Revenue"
              labelB="COGS + OpEx"
              colorA="#16a34a"
              colorB="#e11d48"
              currency={currency}
            />
            <DualBarChart
              title="Payment Collection vs. Receivables Change"
              data={analytics.trends.map((t) => ({ label: t.bucket, a: t.collections, b: Math.max(0, t.receivables_change) }))}
              labelA="Collected"
              labelB="Net AR Increase"
              colorA="#059669"
              colorB="#d97706"
              currency={currency}
            />
          </div>

          {/* Sales Breakdown, Inventory Overview, and Business Alerts */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
            <div className="card" style={{ padding: 14 }}>
              <strong style={{ fontSize: 14 }}>Top Customers (Selected Period)</strong>
              <table className="data-table" style={{ marginTop: 8 }}>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th className="num">Invoices</th>
                    <th className="num">Net Sales</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.top_customers.length === 0 ? (
                    <tr><td colSpan={3} className="empty-cell">No sales in selected period.</td></tr>
                  ) : (
                    analytics.top_customers.map((c, idx) => (
                      <tr key={c.party_id ?? `walkin-${idx}`}>
                        <td>{c.party_name}</td>
                        <td className="num">{c.invoice_count}</td>
                        <td className="num" style={{ fontWeight: 600 }}>{formatMoney(c.sales_amount, currency)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="card" style={{ padding: 14 }}>
              <strong style={{ fontSize: 14 }}>Inventory Overview</strong>
              <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                <div className="meta-row"><span>Total Products</span><strong>{inv.total_products}</strong></div>
                <div className="meta-row"><span>Stock Valuation</span><strong>{formatMoney(inv.stock_value, currency)}</strong></div>
                <div className="meta-row"><span>Low-Stock Items</span><strong style={{ color: inv.low_stock_count > 0 ? '#d97706' : undefined }}>{inv.low_stock_count}</strong></div>
                <div className="meta-row"><span>Out-of-Stock Items</span><strong style={{ color: inv.out_of_stock_count > 0 ? '#e11d48' : undefined }}>{inv.out_of_stock_count}</strong></div>
                {inv.negative_stock_count > 0 && (
                  <div className="meta-row"><span>Negative Stock Items</span><strong style={{ color: '#e11d48' }}>{inv.negative_stock_count}</strong></div>
                )}
              </div>
            </div>

            <div className="card" style={{ padding: 14 }}>
              <strong style={{ fontSize: 14 }}>Business Alerts</strong>
              <div style={{ display: 'grid', gap: 6, marginTop: 10 }}>
                <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onNavigate('parties')}>
                  <span>Customers with Outstanding ({alerts.customers_with_outstanding_count})</span>
                  <strong>{formatMoney(alerts.customers_with_outstanding_amount, currency)}</strong>
                </button>
                <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onNavigate('parties')}>
                  <span>Suppliers with Outstanding ({alerts.suppliers_with_outstanding_count})</span>
                  <strong>{formatMoney(alerts.suppliers_with_outstanding_amount, currency)}</strong>
                </button>
                <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onNavigate('reports')}>
                  <span style={{ color: alerts.overdue_receivables_count > 0 ? '#dc2626' : undefined }}>
                    Overdue Receivables ({alerts.overdue_receivables_count})
                  </span>
                  <strong style={{ color: alerts.overdue_receivables_count > 0 ? '#dc2626' : undefined }}>
                    {formatMoney(alerts.overdue_receivables_amount, currency)}
                  </strong>
                </button>
                <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onNavigate('reports')}>
                  <span style={{ color: alerts.overdue_payables_count > 0 ? '#d97706' : undefined }}>
                    Overdue Payables ({alerts.overdue_payables_count})
                  </span>
                  <strong>{formatMoney(alerts.overdue_payables_amount, currency)}</strong>
                </button>
                <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onNavigate('sales')}>
                  <span>Unpaid / Partial Invoices ({alerts.unpaid_partial_invoices_count})</span>
                  <strong>{formatMoney(alerts.unpaid_partial_invoices_amount, currency)}</strong>
                </button>
                <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onNavigate('items')}>
                  <span>Low / Out-of-Stock Products</span>
                  <strong>{alerts.low_stock_count} low · {alerts.out_of_stock_count} out</strong>
                </button>
                <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onNavigate('cash_bank')}>
                  <span>Pending Cheques ({alerts.pending_cheques_count})</span>
                  <strong>{formatMoney(alerts.pending_cheques_amount, currency)}</strong>
                </button>
                {alerts.negative_stock_count > 0 && (
                  <button className="btn" style={{ justifyContent: 'space-between', color: '#dc2626' }} onClick={() => onNavigate('items')}>
                    <span>Negative Stock Detected ({alerts.negative_stock_allowed ? 'Allowed' : 'Blocked'})</span>
                    <strong>{alerts.negative_stock_count} items</strong>
                  </button>
                )}
                <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onNavigate('reports')}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {alerts.accounting_balanced ? <CheckCircle2 size={14} color="#059669" /> : <AlertTriangle size={14} color="#dc2626" />}
                    Accounting Ledger Status
                  </span>
                  <strong style={{ color: alerts.accounting_balanced ? '#059669' : '#dc2626' }}>
                    {alerts.accounting_balanced ? 'Balanced' : 'Unbalanced'}
                  </strong>
                </button>
                {(analytics.reorder_alerts?.length ?? 0) > 0 && (
                  <div style={{ marginTop: 6, borderTop: '1px solid #e2e8f0', paddingTop: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#b45309', marginBottom: 4 }}>
                      Warehouse Reorder Alerts ({analytics.reorder_alerts!.length})
                    </div>
                    <div style={{ display: 'grid', gap: 4 }}>
                      {analytics.reorder_alerts!.slice(0, 5).map((ra) => (
                        <button
                          key={ra.id}
                          className="btn"
                          style={{ justifyContent: 'space-between', fontSize: 12, padding: '6px 8px' }}
                          onClick={() => onNavigate('reorder_management')}
                        >
                          <span>
                            {ra.warehouse_name}: <strong>{ra.item_name}</strong> (Cur {ra.current_qty} / Min {ra.min_stock} / Reorder {ra.reorder_level})
                          </span>
                          <strong style={{ color: '#b45309' }}>Order {ra.suggested_order_qty}</strong>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* First-Sale Onboarding (preserved when 0 transactions or toggled) */}
      {(showQuickSale || summary?.counts.transactions === 0) && (
        <div className="split-hero">
          <div className="card">
            <h2 style={{ margin: '0 0 4px', fontSize: 18 }}>
              Enter details to make your first Sale
            </h2>
            <p style={{ margin: '0 0 18px', fontSize: 13, color: '#64748b' }}>
              Create an invoice in less than a minute
            </p>

            {toast && (
              <div
                style={{
                  marginBottom: 14,
                  padding: '9px 12px',
                  borderRadius: 8,
                  background: '#ecfdf5',
                  color: '#065f46',
                  fontSize: 13,
                }}
              >
                {toast}
              </div>
            )}

            <form onSubmit={(e) => void handleQuickCreate(e)}>
              <div className="form-grid" style={{ marginBottom: 14 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <FileText size={15} color="#2563eb" /> Invoice Details :
                  </div>
                  <div className="field" style={{ marginBottom: 10 }}>
                    <span>Invoice Number</span>
                    <input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} required />
                  </div>
                  <div className="field">
                    <span>Invoice Date</span>
                    <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
                  </div>
                </div>

                <div>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <User size={15} color="#2563eb" /> Bill To :
                  </div>
                  <div className="field" style={{ marginBottom: 10 }}>
                    <span>Customer Name *</span>
                    <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Enter customer name" required />
                  </div>
                  <div className="field">
                    <span>Item Description</span>
                    <input value={itemName} onChange={(e) => setItemName(e.target.value)} placeholder="e.g. Consulting / Product" />
                  </div>
                </div>
              </div>

              <button type="button" className="btn-dashed" onClick={fillSampleItem}>
                <PackagePlus size={16} /> Add Sample Item
              </button>

              <div style={{ marginTop: 16 }}>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Receipt size={15} color="#2563eb" /> Invoice Calculation :
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, alignItems: 'center', marginBottom: 10 }}>
                  <span style={{ fontSize: 13 }}>Invoice Amount *</span>
                  <input type="number" step="0.01" className="cell-input" value={invoiceAmount} onChange={(e) => setInvoiceAmount(e.target.value)} placeholder="0.00" required />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, alignItems: 'center', marginBottom: 12 }}>
                  <span style={{ fontSize: 13 }}>Received</span>
                  <input type="number" step="0.01" className="cell-input" value={received} onChange={(e) => setReceived(e.target.value)} />
                </div>
                <div className="balance-pill">
                  <span>Balance</span>
                  <span>{formatMoney(balanceDue, currency)}</span>
                </div>
              </div>

              <div style={{ marginTop: 16, display: 'flex', justifyContent: 'center' }}>
                <button type="submit" className="btn btn-primary" disabled={saving} style={{ padding: '10px 26px', fontSize: 14 }}>
                  <Receipt size={15} /> {saving ? 'Creating...' : 'Create Invoice'}
                </button>
              </div>
            </form>
          </div>

          <div className="card" style={{ background: '#f8fafc' }}>
            <div style={{ textAlign: 'center', fontWeight: 600, fontSize: 13, marginBottom: 12, color: '#334155' }}>
              Live Tax Invoice Preview
            </div>
            <div className="invoice-preview">
              <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 16, marginBottom: 12 }}>TAX INVOICE</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 12 }}>
                <div>
                  <div style={{ fontWeight: 600 }}>Bill To</div>
                  <div>{customerName.trim() || 'Customer Name'}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 600 }}>Invoice Details</div>
                  <div style={{ color: '#4f46e5' }}>Invoice No. {invoiceNumber}</div>
                  <div>Date : {invoiceDate}</div>
                </div>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>#</th><th>Item name</th><th>Qty</th><th>Price/Unit</th><th>GST</th><th>Amt</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>1</td><td>{itemName.trim() || 'Sample Item'}</td><td>{qty}</td>
                    <td>{formatMoney(subTotal, currency)}</td><td>{formatMoney(totalGst, currency)}</td><td>{formatMoney(totalAmt, currency)}</td>
                  </tr>
                </tbody>
              </table>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14, fontSize: 12 }}>
                <div style={{ width: 220 }}>
                  <div className="meta-row"><span>Sub Total</span><span>{formatMoney(subTotal, currency)}</span></div>
                  <div className="meta-row"><span>SGST@9%</span><span>{formatMoney(halfGst, currency)}</span></div>
                  <div className="meta-row"><span>CGST@9%</span><span>{formatMoney(halfGst, currency)}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', background: '#6d28d9', color: '#fff', padding: '5px 8px', borderRadius: 4, fontWeight: 700, marginTop: 4 }}>
                    <span>Total</span><span>{formatMoney(totalAmt, currency)}</span>
                  </div>
                  <div className="meta-row" style={{ marginTop: 4, fontWeight: 600 }}>
                    <span>Balance Due</span><span>{formatMoney(balanceDue, currency)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
