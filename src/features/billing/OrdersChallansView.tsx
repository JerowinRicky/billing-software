import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowRightCircle,
  Ban,
  Eye,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Company,
  DocumentConversionContext,
  Item,
  Party,
  TaxRate,
  Transaction,
  TransactionItemInput,
  TxnStatus,
  Warehouse,
} from '@shared/types';
import { InvoicePrintModal } from '../../components/InvoicePrintModal';

export type OrderChallanMode = 'purchase_order' | 'sale_order' | 'delivery_challan';

interface OrdersChallansViewProps {
  mode: OrderChallanMode;
  company: Company;
  currency: string;
  onDataChanged: () => void;
}

interface DraftLine {
  item_id: number | null;
  description: string;
  qty: string;
  unit_price: string;
  discount_percent: string;
  tax_rate_id: number | null;
}

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

function getStatusBadge(mode: OrderChallanMode, status: TxnStatus): { label: string; cls: string } {
  if (status === 'draft') return { label: 'Draft', cls: 'bg-slate-100 text-slate-700' };
  if (status === 'cancelled') return { label: 'Cancelled', cls: 'bg-red-100 text-red-700' };
  if (status === 'partial') {
    return {
      label: mode === 'purchase_order' ? 'Partially Received' : mode === 'sale_order' ? 'Partially Delivered' : 'Partially Invoiced',
      cls: 'bg-amber-100 text-amber-800',
    };
  }
  if (status === 'completed' || status === 'converted') {
    return {
      label: mode === 'delivery_challan' ? 'Invoiced' : 'Completed',
      cls: 'bg-emerald-100 text-emerald-700',
    };
  }
  if (mode === 'delivery_challan') {
    return { label: 'Delivered', cls: 'bg-blue-100 text-blue-700' };
  }
  return { label: 'Open', cls: 'bg-blue-100 text-blue-700' };
}

export function OrdersChallansView({
  mode,
  company,
  currency,
  onDataChanged,
}: OrdersChallansViewProps) {
  const [docs, setDocs] = useState<Transaction[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TxnStatus>('all');
  const [partyFilter, setPartyFilter] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Create / Edit modal
  const [showFormModal, setShowFormModal] = useState(false);
  const [editId, setEditId] = useState<number | undefined>(undefined);
  const [docNumber, setDocNumber] = useState('');
  const [docDate, setDocDate] = useState(new Date().toISOString().slice(0, 10));
  const [expectedDate, setExpectedDate] = useState('');
  const [partyId, setPartyId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Detail modal
  const [detailCtx, setDetailCtx] = useState<DocumentConversionContext | null>(null);

  // Print modal
  const [printDetail, setPrintDetail] = useState<DocumentConversionContext['parent'] | null>(null);

  // Convert modal
  const [convertCtx, setConvertCtx] = useState<DocumentConversionContext | null>(null);
  const [convertTarget, setConvertTarget] = useState<'purchase' | 'delivery_challan' | 'sale'>('sale');
  const [convertDate, setConvertDate] = useState(new Date().toISOString().slice(0, 10));
  const [convertWarehouseId, setConvertWarehouseId] = useState('');
  const [convertNotes, setConvertNotes] = useState('');
  const [convertQtys, setConvertQtys] = useState<Record<number, string>>({});

  // Cancel modal
  const [cancelTarget, setCancelTarget] = useState<Transaction | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const meta = useMemo(() => {
    if (mode === 'purchase_order') {
      return {
        title: 'Purchase Orders',
        singular: 'Purchase Order',
        partyLabel: 'Supplier',
        dateLabel: 'Order Date',
        expectedLabel: 'Expected Delivery',
      };
    }
    if (mode === 'sale_order') {
      return {
        title: 'Sales Orders',
        singular: 'Sales Order',
        partyLabel: 'Customer',
        dateLabel: 'Order Date',
        expectedLabel: 'Expected Delivery',
      };
    }
    return {
      title: 'Delivery Challans',
      singular: 'Delivery Challan',
      partyLabel: 'Customer',
      dateLabel: 'Delivery Date',
      expectedLabel: 'Due / Ref Date',
    };
  }, [mode]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [txnList, partyList, itemList, taxList, whList] = await Promise.all([
        window.billingApi.listTransactions([mode], { limit: 200, offset: 0 }),
        window.billingApi.listParties(),
        window.billingApi.listItems(),
        window.billingApi.listTaxRates(),
        window.billingApi.listWarehouses(false),
      ]);
      setDocs(txnList);
      setParties(partyList);
      setItems(itemList);
      setTaxRates(taxList);
      setWarehouses(whList);
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const relevantParties = useMemo(() => {
    if (mode === 'purchase_order') {
      return parties.filter((p) => p.type === 'supplier' || p.type === 'both');
    }
    return parties.filter((p) => p.type === 'customer' || p.type === 'both');
  }, [mode, parties]);

  const defaultWarehouseId = useMemo(() => {
    const def = warehouses.find((w) => w.is_default) ?? warehouses[0];
    return def ? String(def.id) : '';
  }, [warehouses]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (partyFilter && String(d.party_id ?? '') !== partyFilter) return false;
      if (warehouseFilter && String(d.warehouse_id ?? '') !== warehouseFilter) return false;
      if (fromDate && d.txn_date < fromDate) return false;
      if (toDate && d.txn_date > toDate) return false;
      if (!q) return true;
      return (
        d.txn_number.toLowerCase().includes(q) ||
        (d.party_name ?? '').toLowerCase().includes(q) ||
        d.notes.toLowerCase().includes(q)
      );
    });
  }, [docs, search, statusFilter, partyFilter, warehouseFilter, fromDate, toDate]);

  const calcLine = useCallback(
    (line: DraftLine) => {
      const qty = Math.max(0, Number(line.qty) || 0);
      const rate = Math.max(0, Number(line.unit_price) || 0);
      const disc = Math.min(100, Math.max(0, Number(line.discount_percent) || 0));
      const base = qty * rate * (1 - disc / 100);
      const taxRate = taxRates.find((t) => t.id === line.tax_rate_id)?.rate_percent ?? 0;
      const tax = Math.round(base * (taxRate / 100) * 100) / 100;
      const total = Math.round((base + tax) * 100) / 100;
      return { tax, total };
    },
    [taxRates]
  );

  const formTotals = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    let total = 0;
    for (const l of lines) {
      const c = calcLine(l);
      subtotal += c.total - c.tax;
      tax += c.tax;
      total += c.total;
    }
    return {
      subtotal: Math.round(subtotal * 100) / 100,
      tax: Math.round(tax * 100) / 100,
      total: Math.round(total * 100) / 100,
    };
  }, [lines, calcLine]);

  const openCreateModal = async () => {
    setError(null);
    setEditId(undefined);
    const nextNum = await window.billingApi.getNextTxnNumber(mode);
    setDocNumber(nextNum);
    setDocDate(new Date().toISOString().slice(0, 10));
    setExpectedDate('');
    setPartyId(relevantParties[0] ? String(relevantParties[0].id) : '');
    setWarehouseId(defaultWarehouseId);
    setNotes('');
    setTerms('');
    setLines([
      {
        item_id: items[0]?.id ?? null,
        description: items[0]?.name ?? '',
        qty: '1',
        unit_price: String(
          mode === 'purchase_order' ? (items[0]?.purchase_price ?? 0) : (items[0]?.sale_price ?? 0)
        ),
        discount_percent: '0',
        tax_rate_id: items[0]?.tax_rate_id ?? taxRates[0]?.id ?? null,
      },
    ]);
    setShowFormModal(true);
  };

  const openEditModal = async (txnId: number) => {
    setError(null);
    const detail = await window.billingApi.getTransactionDetail(txnId);
    setEditId(detail.id);
    setDocNumber(detail.txn_number);
    setDocDate(detail.txn_date);
    setExpectedDate(detail.due_date ?? '');
    setPartyId(detail.party_id ? String(detail.party_id) : '');
    setWarehouseId(detail.warehouse_id ? String(detail.warehouse_id) : defaultWarehouseId);
    setNotes(detail.notes ?? '');
    setTerms(detail.terms ?? '');
    setLines(
      detail.items.map((it) => ({
        item_id: it.item_id,
        description: it.description,
        qty: String(it.qty),
        unit_price: String(it.unit_price),
        discount_percent: String(it.discount_percent),
        tax_rate_id: it.tax_rate_id,
      }))
    );
    setShowFormModal(true);
  };

  const handleItemSelect = (idx: number, nextItemId: string) => {
    const it = items.find((x) => x.id === Number(nextItemId));
    setLines((prev) =>
      prev.map((line, i) => {
        if (i !== idx) return line;
        if (!it) return { ...line, item_id: null };
        return {
          ...line,
          item_id: it.id,
          description: it.name,
          unit_price: String(mode === 'purchase_order' ? it.purchase_price : it.sale_price),
          tax_rate_id: it.tax_rate_id ?? line.tax_rate_id,
        };
      })
    );
  };

  const saveDocument = async (asDraft: boolean, publishDraft = false) => {
    if (submitting) return;
    setError(null);
    if (!partyId) {
      setError(`Please select a ${meta.partyLabel.toLowerCase()}.`);
      return;
    }
    const validLines: TransactionItemInput[] = lines
      .filter((l) => Number(l.qty) > 0 && l.description.trim())
      .map((l) => {
        const c = calcLine(l);
        return {
          item_id: l.item_id,
          description: l.description.trim(),
          qty: Number(l.qty),
          unit_price: Number(l.unit_price) || 0,
          discount_percent: Number(l.discount_percent) || 0,
          tax_rate_id: l.tax_rate_id,
          tax_amount: c.tax,
          line_total: c.total,
        };
      });

    if (validLines.length === 0) {
      setError('Add at least one item with a positive quantity.');
      return;
    }

    setSubmitting(true);
    try {
      if (editId) {
        await window.billingApi.updateOrderOrChallan({
          id: editId,
          txn_type: mode,
          txn_date: docDate,
          due_date: expectedDate || null,
          warehouse_id: warehouseId ? Number(warehouseId) : null,
          party_id: Number(partyId),
          notes,
          terms,
          is_draft: asDraft,
          publish: publishDraft,
          items: validLines,
        });
      } else {
        await window.billingApi.createTransaction({
          txn_type: mode,
          txn_number: docNumber.trim() || undefined,
          txn_date: docDate,
          due_date: expectedDate || null,
          warehouse_id: warehouseId ? Number(warehouseId) : null,
          party_id: Number(partyId),
          notes,
          terms,
          is_draft: asDraft,
          items: validLines,
        });
      }
      setShowFormModal(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save document.');
    } finally {
      setSubmitting(false);
    }
  };

  const openDetailModal = async (txnId: number) => {
    setError(null);
    const ctx = await window.billingApi.getDocumentConversionContext(txnId);
    setDetailCtx(ctx);
  };

  const openConvertModal = async (txnId: number, target: 'purchase' | 'delivery_challan' | 'sale') => {
    setError(null);
    const ctx = await window.billingApi.getDocumentConversionContext(txnId);
    setConvertCtx(ctx);
    setConvertTarget(target);
    setConvertDate(new Date().toISOString().slice(0, 10));
    setConvertWarehouseId(
      ctx.parent.warehouse_id ? String(ctx.parent.warehouse_id) : defaultWarehouseId
    );
    setConvertNotes(`Converted from ${ctx.parent.txn_number}`);
    const initialQtys: Record<number, string> = {};
    for (const l of ctx.lines) {
      initialQtys[l.parent_item_id] = l.remaining_qty > 0 ? String(l.remaining_qty) : '0';
    }
    setConvertQtys(initialQtys);
  };

  const handleConfirmConvert = async (e: FormEvent) => {
    e.preventDefault();
    if (!convertCtx || submitting) return;
    setError(null);

    const selectedLines = convertCtx.lines
      .map((l) => ({
        line: l,
        qty: Number(convertQtys[l.parent_item_id] ?? 0),
      }))
      .filter((x) => x.qty > 0);

    if (selectedLines.length === 0) {
      setError('Enter a positive conversion quantity for at least one line.');
      return;
    }

    for (const x of selectedLines) {
      if (x.qty > x.line.remaining_qty + 1e-6) {
        setError(`Quantity for "${x.line.description}" exceeds remaining (${x.line.remaining_qty}).`);
        return;
      }
    }

    const txnItems: TransactionItemInput[] = [];
    const sourceLinks: Array<{
      line_index: number;
      parent_txn_id: number;
      parent_item_id: number;
      converted_qty: number;
    }> = [];

    selectedLines.forEach((x, idx) => {
      const base = x.qty * x.line.unit_price * (1 - x.line.discount_percent / 100);
      const tax = Math.round(base * (x.line.tax_rate_percent / 100) * 100) / 100;
      const total = Math.round((base + tax) * 100) / 100;
      txnItems.push({
        item_id: x.line.item_id,
        description: x.line.description,
        qty: x.qty,
        unit_price: x.line.unit_price,
        discount_percent: x.line.discount_percent,
        tax_rate_id: x.line.tax_rate_id,
        tax_amount: tax,
        line_total: total,
      });
      sourceLinks.push({
        line_index: idx,
        parent_txn_id: convertCtx.parent.id,
        parent_item_id: x.line.parent_item_id,
        converted_qty: x.qty,
      });
    });

    setSubmitting(true);
    try {
      await window.billingApi.createTransaction({
        txn_type: convertTarget,
        txn_date: convertDate,
        warehouse_id: convertWarehouseId ? Number(convertWarehouseId) : null,
        party_id: convertCtx.parent.party_id,
        notes: convertNotes,
        items: txnItems,
        source_links: sourceLinks,
      });
      setConvertCtx(null);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Conversion failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmCancel = async (e: FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await window.billingApi.cancelTransaction(cancelTarget.id, cancelReason.trim());
      setCancelTarget(null);
      setCancelReason('');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel document.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{meta.title}</h1>
          <p className="text-sm text-slate-500">
            {mode === 'purchase_order'
              ? 'Create supplier orders and record partial or full goods receipts.'
              : mode === 'sale_order'
                ? 'Manage customer orders and fulfill via delivery challans or sales invoices.'
                : 'Issue delivery challans (deducts inventory without revenue/AR) and invoice them later.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void openCreateModal()}
          className="btn-primary inline-flex items-center gap-1.5"
        >
          <Plus size={16} />
          New {meta.singular}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Filters */}
      <div className="card grid grid-cols-1 gap-3 p-3 md:grid-cols-6">
        <div className="relative md:col-span-2">
          <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${meta.singular.toLowerCase()} #, party...`}
            className="input-field pl-8"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | TxnStatus)}
          className="select-input"
        >
          <option value="all">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="open">{mode === 'delivery_challan' ? 'Delivered' : 'Open'}</option>
          <option value="partial">Partial</option>
          <option value={mode === 'delivery_challan' ? 'converted' : 'completed'}>
            {mode === 'delivery_challan' ? 'Invoiced' : 'Completed'}
          </option>
          <option value="cancelled">Cancelled</option>
        </select>
        <select
          value={partyFilter}
          onChange={(e) => setPartyFilter(e.target.value)}
          className="select-input"
        >
          <option value="">All {meta.partyLabel}s</option>
          {relevantParties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          value={warehouseFilter}
          onChange={(e) => setWarehouseFilter(e.target.value)}
          className="select-input"
        >
          <option value="">All Warehouses</option>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="input-field"
            title="From Date"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="input-field"
            title="To Date"
          />
        </div>
      </div>

      {/* Table */}
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
            <tr>
              <th className="px-3 py-2.5">Doc #</th>
              <th className="px-3 py-2.5">{meta.dateLabel}</th>
              <th className="px-3 py-2.5">{meta.partyLabel}</th>
              <th className="px-3 py-2.5">Warehouse</th>
              <th className="px-3 py-2.5 text-right">Amount</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  Loading {meta.title.toLowerCase()}...
                </td>
              </tr>
            ) : filteredDocs.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  No {meta.title.toLowerCase()} found.
                </td>
              </tr>
            ) : (
              filteredDocs.map((d) => {
                const badge = getStatusBadge(mode, d.status);
                const canEdit =
                  d.status === 'draft' ||
                  (mode !== 'delivery_challan' && d.status === 'open');
                const canConvert =
                  d.status !== 'draft' &&
                  d.status !== 'cancelled' &&
                  d.status !== 'completed' &&
                  d.status !== 'converted';
                const canCancel =
                  d.status !== 'cancelled' &&
                  d.status !== 'completed' &&
                  d.status !== 'converted';

                return (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-medium text-slate-900">{d.txn_number}</td>
                    <td className="px-3 py-2.5 text-slate-600">{d.txn_date}</td>
                    <td className="px-3 py-2.5 text-slate-800">{d.party_name || '-'}</td>
                    <td className="px-3 py-2.5 text-slate-600">{d.warehouse_name || 'Main Warehouse'}</td>
                    <td className="px-3 py-2.5 text-right font-medium text-slate-900">
                      {formatMoney(d.total_amount, currency)}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openDetailModal(d.id)}
                          className="rounded p-1 text-slate-600 hover:bg-slate-100"
                          title="View Details"
                        >
                          <Eye size={15} />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => void openEditModal(d.id)}
                            className="rounded p-1 text-slate-600 hover:bg-slate-100"
                            title="Edit"
                          >
                            <Pencil size={15} />
                          </button>
                        )}
                        {canConvert && mode === 'purchase_order' && (
                          <button
                            type="button"
                            onClick={() => void openConvertModal(d.id, 'purchase')}
                            className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                          >
                            <ArrowRightCircle size={13} />
                            Receive Goods
                          </button>
                        )}
                        {canConvert && mode === 'sale_order' && (
                          <>
                            <button
                              type="button"
                              onClick={() => void openConvertModal(d.id, 'delivery_challan')}
                              className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100"
                            >
                              <ArrowRightCircle size={13} />
                              Challan
                            </button>
                            <button
                              type="button"
                              onClick={() => void openConvertModal(d.id, 'sale')}
                              className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                            >
                              <ArrowRightCircle size={13} />
                              Invoice
                            </button>
                          </>
                        )}
                        {canConvert && mode === 'delivery_challan' && (
                          <button
                            type="button"
                            onClick={() => void openConvertModal(d.id, 'sale')}
                            className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                          >
                            <ArrowRightCircle size={13} />
                            Create Invoice
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            void window.billingApi.getTransactionDetail(d.id).then(setPrintDetail);
                          }}
                          className="rounded p-1 text-slate-600 hover:bg-slate-100"
                          title="Print"
                        >
                          <Printer size={15} />
                        </button>
                        {canCancel && (
                          <button
                            type="button"
                            onClick={() => {
                              setCancelTarget(d);
                              setCancelReason('');
                            }}
                            className="rounded p-1 text-red-600 hover:bg-red-50"
                            title="Cancel"
                          >
                            <Ban size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Create / Edit Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h2 className="text-base font-semibold text-slate-900">
                {editId ? `Edit ${meta.singular} (${docNumber})` : `New ${meta.singular}`}
              </h2>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Doc Number</label>
                  <input
                    type="text"
                    value={docNumber}
                    onChange={(e) => setDocNumber(e.target.value)}
                    disabled={Boolean(editId)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">{meta.dateLabel}</label>
                  <input
                    type="date"
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">{meta.expectedLabel}</label>
                  <input
                    type="date"
                    value={expectedDate}
                    onChange={(e) => setExpectedDate(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Warehouse</label>
                  <select
                    value={warehouseId}
                    onChange={(e) => setWarehouseId(e.target.value)}
                    className="select-input"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{meta.partyLabel} *</label>
                <select
                  value={partyId}
                  onChange={(e) => setPartyId(e.target.value)}
                  className="select-input"
                >
                  <option value="">Select {meta.partyLabel}</option>
                  {relevantParties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Line Items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase text-slate-600">Line Items</span>
                  <button
                    type="button"
                    onClick={() =>
                      setLines((prev) => [
                        ...prev,
                        {
                          item_id: items[0]?.id ?? null,
                          description: items[0]?.name ?? '',
                          qty: '1',
                          unit_price: String(
                            mode === 'purchase_order'
                              ? (items[0]?.purchase_price ?? 0)
                              : (items[0]?.sale_price ?? 0)
                          ),
                          discount_percent: '0',
                          tax_rate_id: items[0]?.tax_rate_id ?? taxRates[0]?.id ?? null,
                        },
                      ])
                    }
                    className="text-xs font-medium text-blue-600 hover:underline"
                  >
                    + Add Line
                  </button>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-2 py-2">Item</th>
                        <th className="px-2 py-2">Description</th>
                        <th className="w-20 px-2 py-2 text-right">Qty</th>
                        <th className="w-24 px-2 py-2 text-right">Rate</th>
                        <th className="w-20 px-2 py-2 text-right">Disc %</th>
                        <th className="w-28 px-2 py-2">GST</th>
                        <th className="w-24 px-2 py-2 text-right">Total</th>
                        <th className="w-8 px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lines.map((l, idx) => {
                        const c = calcLine(l);
                        return (
                          <tr key={idx}>
                            <td className="p-1.5">
                              <select
                                value={l.item_id ?? ''}
                                onChange={(e) => handleItemSelect(idx, e.target.value)}
                                className="select-input text-xs"
                              >
                                <option value="">Custom</option>
                                {items.map((it) => (
                                  <option key={it.id} value={it.id}>
                                    {it.name} ({it.type === 'service' ? 'Svc' : 'Prod'})
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={l.description}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, description: e.target.value } : row
                                    )
                                  )
                                }
                                className="input-field text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                min="0.001"
                                step="any"
                                value={l.qty}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, qty: e.target.value } : row))
                                  )
                                }
                                className="input-field text-right text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={l.unit_price}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, unit_price: e.target.value } : row
                                    )
                                  )
                                }
                                className="input-field text-right text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="any"
                                value={l.discount_percent}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, discount_percent: e.target.value } : row
                                    )
                                  )
                                }
                                className="input-field text-right text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <select
                                value={l.tax_rate_id ?? ''}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? {
                                            ...row,
                                            tax_rate_id: e.target.value ? Number(e.target.value) : null,
                                          }
                                        : row
                                    )
                                  )
                                }
                                className="select-input text-xs"
                              >
                                {taxRates.map((tr) => (
                                  <option key={tr.id} value={tr.id}>
                                    {tr.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-1.5 text-right font-medium text-slate-800">
                              {formatMoney(c.total, currency)}
                            </td>
                            <td className="p-1.5 text-center">
                              {lines.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLines((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-red-500 hover:text-red-700"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Notes</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Terms & Conditions</label>
                  <textarea
                    rows={2}
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                    className="input-field"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-6 rounded-lg bg-slate-50 px-4 py-2 text-sm">
                <span>Subtotal: {formatMoney(formTotals.subtotal, currency)}</span>
                <span>Tax: {formatMoney(formTotals.tax, currency)}</span>
                <span className="font-semibold text-slate-900">
                  Total: {formatMoney(formTotals.total, currency)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void saveDocument(true, false)}
                className="btn-secondary"
              >
                Save as Draft
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void saveDocument(false, Boolean(editId))}
                className="btn-primary"
              >
                {mode === 'delivery_challan' ? 'Save & Deliver' : 'Save & Open'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detail & History Modal */}
      {detailCtx && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h2 className="text-base font-semibold text-slate-900">
                {detailCtx.parent.txn_number} — {detailCtx.parent.party_name || 'Walk-in'}
              </h2>
              <button
                type="button"
                onClick={() => setDetailCtx(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
              <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 md:grid-cols-4">
                <div>
                  <div className="text-xs text-slate-500">Date</div>
                  <div className="font-medium">{detailCtx.parent.txn_date}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Warehouse</div>
                  <div className="font-medium">{detailCtx.parent.warehouse_name || 'Main Warehouse'}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Status</div>
                  <div className="font-medium">{getStatusBadge(mode, detailCtx.parent.status).label}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Total</div>
                  <div className="font-semibold">{formatMoney(detailCtx.parent.total_amount, currency)}</div>
                </div>
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase text-slate-600">Item Fulfillment</h3>
                <table className="w-full border border-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2 text-right">Ordered / Delivered</th>
                      <th className="px-3 py-2 text-right">Fulfilled / Invoiced</th>
                      <th className="px-3 py-2 text-right">Remaining</th>
                      <th className="px-3 py-2 text-right">Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detailCtx.lines.map((l) => (
                      <tr key={l.parent_item_id}>
                        <td className="px-3 py-2 font-medium">{l.description}</td>
                        <td className="px-3 py-2 text-right">{l.ordered_qty}</td>
                        <td className="px-3 py-2 text-right text-emerald-700">{l.converted_qty}</td>
                        <td className="px-3 py-2 text-right text-amber-700">{l.remaining_qty}</td>
                        <td className="px-3 py-2 text-right">{formatMoney(l.unit_price, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase text-slate-600">Linked Child Documents</h3>
                {detailCtx.linked_children.length === 0 ? (
                  <p className="text-xs text-slate-500">No linked receipts, challans, or invoices yet.</p>
                ) : (
                  <table className="w-full border border-slate-200 text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Doc #</th>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detailCtx.linked_children.map((c) => (
                        <tr key={c.id}>
                          <td className="px-3 py-2 font-medium">{c.txn_number}</td>
                          <td className="px-3 py-2 uppercase">{c.txn_type.replace('_', ' ')}</td>
                          <td className="px-3 py-2">{c.txn_date}</td>
                          <td className="px-3 py-2 text-right">{c.converted_qty}</td>
                          <td className="px-3 py-2 text-right">{formatMoney(c.total_amount, currency)}</td>
                          <td className="px-3 py-2 capitalize">{c.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => {
                  setPrintDetail(detailCtx.parent);
                }}
                className="btn-secondary inline-flex items-center gap-1"
              >
                <Printer size={14} />
                Print
              </button>
              <button type="button" onClick={() => setDetailCtx(null)} className="btn-primary">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Convert Modal */}
      {convertCtx && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handleConfirmConvert(e)}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h2 className="text-base font-semibold text-slate-900">
                Convert {convertCtx.parent.txn_number} →{' '}
                {convertTarget === 'purchase'
                  ? 'Purchase Bill'
                  : convertTarget === 'delivery_challan'
                    ? 'Delivery Challan'
                    : 'Sale Invoice'}
              </h2>
              <button
                type="button"
                onClick={() => setConvertCtx(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Document Date</label>
                  <input
                    type="date"
                    value={convertDate}
                    onChange={(e) => setConvertDate(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Warehouse</label>
                  <select
                    value={convertWarehouseId}
                    onChange={(e) => setConvertWarehouseId(e.target.value)}
                    className="select-input"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <table className="w-full border border-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Item</th>
                    <th className="px-3 py-2 text-right">Ordered</th>
                    <th className="px-3 py-2 text-right">Remaining</th>
                    <th className="w-28 px-3 py-2 text-right">Convert Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {convertCtx.lines.map((l) => (
                    <tr key={l.parent_item_id}>
                      <td className="px-3 py-2 font-medium">{l.description}</td>
                      <td className="px-3 py-2 text-right">{l.ordered_qty}</td>
                      <td className="px-3 py-2 text-right">{l.remaining_qty}</td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min="0"
                          max={l.remaining_qty}
                          step="any"
                          disabled={l.remaining_qty <= 0}
                          value={convertQtys[l.parent_item_id] ?? '0'}
                          onChange={(e) =>
                            setConvertQtys((prev) => ({ ...prev, [l.parent_item_id]: e.target.value }))
                          }
                          className="input-field text-right text-xs"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Notes</label>
                <input
                  type="text"
                  value={convertNotes}
                  onChange={(e) => setConvertNotes(e.target.value)}
                  className="input-field"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button type="button" onClick={() => setConvertCtx(null)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="btn-primary">
                Confirm Conversion
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Confirmation Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handleConfirmCancel(e)}
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl"
          >
            <h2 className="text-base font-semibold text-slate-900">
              Cancel {cancelTarget.txn_number}
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              This preserves the historical record and records compensating reversals where applicable.
            </p>
            <div className="mt-3">
              <label className="mb-1 block text-xs font-medium text-slate-600">Reason</label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Optional cancellation reason"
                className="input-field"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setCancelTarget(null)} className="btn-secondary">
                Close
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700"
              >
                Confirm Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Print Modal */}
      {printDetail && (
        <InvoicePrintModal
          company={company}
          detail={printDetail}
          onClose={() => setPrintDetail(null)}
        />
      )}
    </div>
  );
}
