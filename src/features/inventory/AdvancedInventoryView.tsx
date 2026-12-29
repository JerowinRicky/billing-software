import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import type {
  BatchMovementRow,
  Item,
  ItemBatch,
  Party,
  ReorderRule,
  StockAdjustment,
  StockAdjustmentKind,
  StockCountSession,
  UnbatchedStockInfo,
  Warehouse,
} from '@shared/types';

export type AdvancedInvMode =
  | 'stock_adjustments'
  | 'stock_counts'
  | 'stock_writeoffs'
  | 'batch_expiry'
  | 'reorder_management';

interface AdvancedInventoryViewProps {
  mode: AdvancedInvMode;
  currency: string;
  onDataChanged: () => void;
}

const ADJUSTMENT_REASONS = [
  'Opening correction',
  'Physical count correction',
  'Damaged stock',
  'Expired stock',
  'Missing stock',
  'Found stock',
  'Other',
];

const WRITEOFF_REASONS = ['Damaged stock', 'Expired stock', 'Lost / Missing goods', 'Obsolete stock'];

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function AdvancedInventoryView({
  mode,
  currency,
  onDataChanged,
}: AdvancedInventoryViewProps) {
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [suppliers, setSuppliers] = useState<Party[]>([]);
  const [adjustments, setAdjustments] = useState<StockAdjustment[]>([]);
  const [counts, setCounts] = useState<StockCountSession[]>([]);
  const [selectedCount, setSelectedCount] = useState<StockCountSession | null>(null);
  const [countQtyInputs, setCountQtyInputs] = useState<Record<number, string>>({});
  const [batches, setBatches] = useState<ItemBatch[]>([]);
  const [unbatchedItems, setUnbatchedItems] = useState<UnbatchedStockInfo[]>([]);
  const [legacyTarget, setLegacyTarget] = useState<UnbatchedStockInfo | null>(null);
  const [legacyBatchNo, setLegacyBatchNo] = useState('');
  const [legacyExpiry, setLegacyExpiry] = useState('');
  const [legacyQty, setLegacyQty] = useState('');
  const [batchMoves, setBatchMoves] = useState<{ batch: ItemBatch; rows: BatchMovementRow[] } | null>(null);
  const [reorderRules, setReorderRules] = useState<ReorderRule[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Adjustment / Write-off modal
  const [showAdjModal, setShowAdjModal] = useState(false);
  const [adjDate, setAdjDate] = useState(new Date().toISOString().slice(0, 10));
  const [adjWhId, setAdjWhId] = useState('');
  const [adjItemId, setAdjItemId] = useState('');
  const [adjKind, setAdjKind] = useState<StockAdjustmentKind>('increase');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('Physical count correction');
  const [adjRef, setAdjRef] = useState('');
  const [adjNotes, setAdjNotes] = useState('');
  const [adjBatchId, setAdjBatchId] = useState('');

  // Count modal
  const [showCountModal, setShowCountModal] = useState(false);
  const [cntDate, setCntDate] = useState(new Date().toISOString().slice(0, 10));
  const [cntWhId, setCntWhId] = useState('');
  const [cntBy, setCntBy] = useState('');
  const [cntNotes, setCntNotes] = useState('');

  // Batch modal
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [bItemId, setBItemId] = useState('');
  const [bWhId, setBWhId] = useState('');
  const [bNumber, setBNumber] = useState('');
  const [bMfg, setBMfg] = useState('');
  const [bExpiry, setBExpiry] = useState('');
  const [bQty, setBQty] = useState('1');
  const [bCost, setBCost] = useState('');
  const [bNotes, setBNotes] = useState('');

  // Reorder modal
  const [showReorderModal, setShowReorderModal] = useState(false);
  const [rrItemId, setRrItemId] = useState('');
  const [rrWhId, setRrWhId] = useState('');
  const [rrMin, setRrMin] = useState('5');
  const [rrLevel, setRrLevel] = useState('10');
  const [rrPrefQty, setRrPrefQty] = useState('25');
  const [rrMax, setRrMax] = useState('50');
  const [rrSupplierId, setRrSupplierId] = useState('');

  const loadAll = useCallback(async () => {
    const [whs, itms, prts] = await Promise.all([
      window.billingApi.listWarehouses(false),
      window.billingApi.listItems(),
      window.billingApi.listParties(),
    ]);
    const prods = itms.filter((i) => i.type === 'product');
    setWarehouses(whs);
    setItems(prods);
    setSuppliers(prts.filter((p) => p.type === 'supplier' || p.type === 'both'));

    if (mode === 'stock_adjustments') {
      const all = await window.billingApi.listStockAdjustments();
      setAdjustments(all.filter((a) => a.adjustment_kind !== 'write_off'));
    } else if (mode === 'stock_writeoffs') {
      setAdjustments(await window.billingApi.listStockAdjustments('write_off'));
      setBatches(await window.billingApi.listItemBatches());
    } else if (mode === 'stock_counts') {
      setCounts(await window.billingApi.listStockCounts());
    } else if (mode === 'batch_expiry') {
      const [bList, unbList] = await Promise.all([
        window.billingApi.listItemBatches({ includeEmpty: true }),
        window.billingApi.listUnbatchedBatchItems(),
      ]);
      setBatches(bList);
      setUnbatchedItems(unbList);
    } else if (mode === 'reorder_management') {
      setReorderRules(await window.billingApi.listReorderRules());
    }
  }, [mode]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const defWhId = useMemo(() => {
    const d = warehouses.find((w) => w.is_default) ?? warehouses[0];
    return d ? String(d.id) : '';
  }, [warehouses]);

  const openAdjModal = () => {
    setError(null);
    setAdjDate(new Date().toISOString().slice(0, 10));
    setAdjWhId(defWhId);
    setAdjItemId(items[0] ? String(items[0].id) : '');
    setAdjKind(mode === 'stock_writeoffs' ? 'write_off' : 'increase');
    setAdjQty('1');
    setAdjReason(mode === 'stock_writeoffs' ? WRITEOFF_REASONS[0] : ADJUSTMENT_REASONS[1]);
    setAdjRef('');
    setAdjNotes('');
    setAdjBatchId('');
    setShowAdjModal(true);
  };

  const handleSaveAdj = async (postNow: boolean) => {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await window.billingApi.saveStockAdjustment({
        adjustment_date: adjDate,
        warehouse_id: Number(adjWhId),
        item_id: Number(adjItemId),
        adjustment_kind: mode === 'stock_writeoffs' ? 'write_off' : adjKind,
        qty: Number(adjQty),
        reason: adjReason,
        reference_no: adjRef,
        notes: adjNotes,
        batch_id: adjBatchId ? Number(adjBatchId) : null,
        post_immediately: postNow,
      });
      setShowAdjModal(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save adjustment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateCount = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const created = await window.billingApi.createStockCount({
        count_date: cntDate,
        warehouse_id: Number(cntWhId),
        performed_by: cntBy,
        notes: cntNotes,
      });
      setShowCountModal(false);
      await loadAll();
      openCountDetail(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create stock count.');
    } finally {
      setSubmitting(false);
    }
  };

  const openCountDetail = (sc: StockCountSession) => {
    setSelectedCount(sc);
    const map: Record<number, string> = {};
    for (const l of sc.items ?? []) {
      map[l.item_id] = l.counted_qty === null ? '' : String(l.counted_qty);
    }
    setCountQtyInputs(map);
  };

  const handleSaveCountLines = async () => {
    if (!selectedCount || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const payload = (selectedCount.items ?? []).map((l) => ({
        item_id: l.item_id,
        counted_qty: countQtyInputs[l.item_id]?.trim() === '' ? null : Number(countQtyInputs[l.item_id]),
      }));
      const updated = await window.billingApi.updateStockCountLines(selectedCount.id, payload, 'completed');
      openCountDetail(updated);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save count lines.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostCount = async (forceOverwrite = false) => {
    if (!selectedCount || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const posted = await window.billingApi.postStockCount(selectedCount.id, forceOverwrite);
      openCountDetail(posted);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post stock count.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateBatch = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await window.billingApi.createItemBatch({
        item_id: Number(bItemId),
        warehouse_id: Number(bWhId),
        batch_number: bNumber,
        mfg_date: bMfg,
        expiry_date: bExpiry,
        qty: Number(bQty),
        unit_cost: bCost ? Number(bCost) : undefined,
        notes: bNotes,
      });
      setShowBatchModal(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create batch.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveReorder = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await window.billingApi.saveReorderRule({
        item_id: Number(rrItemId),
        warehouse_id: Number(rrWhId),
        min_stock: Number(rrMin) || 0,
        reorder_level: Number(rrLevel) || 0,
        preferred_reorder_qty: Number(rrPrefQty) || 0,
        max_stock: Number(rrMax) || 0,
        preferred_supplier_id: rrSupplierId ? Number(rrSupplierId) : null,
      });
      setShowReorderModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save reorder rule.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {mode === 'stock_adjustments'
              ? 'Stock Adjustments'
              : mode === 'stock_writeoffs'
                ? 'Stock Write-offs (Damaged / Expired)'
                : mode === 'stock_counts'
                  ? 'Physical Stock Counts'
                  : mode === 'batch_expiry'
                    ? 'Batch & Expiry Tracking (FEFO)'
                    : 'Reorder Management'}
          </h1>
        </div>
        {(mode === 'stock_adjustments' || mode === 'stock_writeoffs') && (
          <button type="button" onClick={openAdjModal} className="btn-primary inline-flex items-center gap-1.5">
            <Plus size={16} />
            {mode === 'stock_writeoffs' ? 'New Write-off' : 'New Adjustment'}
          </button>
        )}
        {mode === 'stock_counts' && (
          <button
            type="button"
            onClick={() => {
              setCntDate(new Date().toISOString().slice(0, 10));
              setCntWhId(defWhId);
              setCntBy('');
              setCntNotes('');
              setShowCountModal(true);
            }}
            className="btn-primary inline-flex items-center gap-1.5"
          >
            <Plus size={16} />
            New Stock Count
          </button>
        )}
        {mode === 'batch_expiry' && (
          <div className="flex gap-2">
            {unbatchedItems.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const first = unbatchedItems[0];
                  setLegacyTarget(first);
                  setLegacyBatchNo(`OPEN-${first.item_id}-${first.warehouse_id}`);
                  setLegacyExpiry('');
                  setLegacyQty(String(first.unbatched_qty));
                }}
                className="btn-secondary inline-flex items-center gap-1.5 text-amber-800 border-amber-300 bg-amber-50"
              >
                <AlertTriangle size={15} />
                Convert Unbatched ({unbatchedItems.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setBItemId(items[0] ? String(items[0].id) : '');
                setBWhId(defWhId);
                setBNumber('');
                setBMfg('');
                setBExpiry('');
                setBQty('1');
                setBCost('');
                setBNotes('');
                setShowBatchModal(true);
              }}
              className="btn-primary inline-flex items-center gap-1.5"
            >
              <Plus size={16} />
              Add Batch
            </button>
          </div>
        )}
        {mode === 'reorder_management' && (
          <button
            type="button"
            onClick={() => {
              setRrItemId(items[0] ? String(items[0].id) : '');
              setRrWhId(defWhId);
              setShowReorderModal(true);
            }}
            className="btn-primary inline-flex items-center gap-1.5"
          >
            <Plus size={16} />
            Set Reorder Rule
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      {/* ADJUSTMENTS / WRITE-OFFS TABLE */}
      {(mode === 'stock_adjustments' || mode === 'stock_writeoffs') && (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Doc #</th>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Warehouse</th>
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5">Type</th>
                <th className="px-3 py-2.5 text-right">Qty</th>
                <th className="px-3 py-2.5 text-right">Value</th>
                <th className="px-3 py-2.5">Reason</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {adjustments.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">No records found.</td>
                </tr>
              ) : (
                adjustments.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-medium">{a.adjustment_number}</td>
                    <td className="px-3 py-2.5">{a.adjustment_date}</td>
                    <td className="px-3 py-2.5">{a.warehouse_name}</td>
                    <td className="px-3 py-2.5">{a.item_name}</td>
                    <td className="px-3 py-2.5 capitalize">{a.adjustment_kind.replace('_', ' ')}</td>
                    <td className="px-3 py-2.5 text-right">{a.qty}</td>
                    <td className="px-3 py-2.5 text-right">{formatMoney(a.value_amount, currency)}</td>
                    <td className="px-3 py-2.5">{a.reason}</td>
                    <td className="px-3 py-2.5">
                      <span className="badge">{a.status}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {a.status === 'draft' && (
                        <button
                          type="button"
                          onClick={() => void window.billingApi.postStockAdjustment(a.id).then(() => { void loadAll(); onDataChanged(); })}
                          className="rounded bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                        >
                          Post
                        </button>
                      )}
                      {a.status === 'posted' && (
                        <button
                          type="button"
                          onClick={() => void window.billingApi.reverseStockAdjustment(a.id, new Date().toISOString().slice(0, 10)).then(() => { void loadAll(); onDataChanged(); })}
                          className="inline-flex items-center gap-1 rounded bg-red-50 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                        >
                          <RotateCcw size={12} /> Reverse
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* PHYSICAL STOCK COUNTS */}
      {mode === 'stock_counts' && (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Count #</th>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Warehouse</th>
                <th className="px-3 py-2.5">Performed By</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {counts.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No stock count sessions yet.</td></tr>
              ) : (
                counts.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-medium">{c.count_number}</td>
                    <td className="px-3 py-2.5">{c.count_date}</td>
                    <td className="px-3 py-2.5">{c.warehouse_name}</td>
                    <td className="px-3 py-2.5">{c.performed_by || '-'}</td>
                    <td className="px-3 py-2.5">
                      <span className="badge">{c.status}</span>
                      {c.is_stale && <span className="ml-2 text-xs font-medium text-amber-700">Stale Snapshot</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void window.billingApi.getStockCountDetail(c.id).then(openCountDetail)}
                        className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100"
                      >
                        <ClipboardCheck size={13} /> Open Count
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* BATCH & EXPIRY */}
      {mode === 'batch_expiry' && (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Batch #</th>
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5">Warehouse</th>
                <th className="px-3 py-2.5">Mfg Date</th>
                <th className="px-3 py-2.5">Expiry Date</th>
                <th className="px-3 py-2.5 text-right">Received</th>
                <th className="px-3 py-2.5 text-right">Remaining</th>
                <th className="px-3 py-2.5 text-right">History</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">No batches found.</td></tr>
              ) : (
                batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-medium">{b.batch_number}</td>
                    <td className="px-3 py-2.5">{b.item_name}</td>
                    <td className="px-3 py-2.5">{b.warehouse_name}</td>
                    <td className="px-3 py-2.5">{b.mfg_date || '-'}</td>
                    <td className="px-3 py-2.5">
                      {b.expiry_date || '-'}
                      {b.is_expired && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-700">Expired</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right">{b.received_qty}</td>
                    <td className="px-3 py-2.5 text-right font-medium">{b.remaining_qty}</td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void window.billingApi.getBatchMovements(b.id).then((rows) => setBatchMoves({ batch: b, rows }))}
                        className="rounded p-1 text-slate-600 hover:bg-slate-100"
                      >
                        <Eye size={15} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* REORDER MANAGEMENT */}
      {mode === 'reorder_management' && (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5">Warehouse</th>
                <th className="px-3 py-2.5 text-right">Current</th>
                <th className="px-3 py-2.5 text-right">Min</th>
                <th className="px-3 py-2.5 text-right">Reorder At</th>
                <th className="px-3 py-2.5 text-right">Max</th>
                <th className="px-3 py-2.5 text-right">Suggested Order</th>
                <th className="px-3 py-2.5">Supplier</th>
                <th className="px-3 py-2.5">Alert</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reorderRules.length === 0 ? (
                <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">No reorder rules configured.</td></tr>
              ) : (
                reorderRules.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-medium">{r.item_name}</td>
                    <td className="px-3 py-2.5">{r.warehouse_name}</td>
                    <td className="px-3 py-2.5 text-right">{r.current_qty}</td>
                    <td className="px-3 py-2.5 text-right">{r.min_stock}</td>
                    <td className="px-3 py-2.5 text-right">{r.reorder_level}</td>
                    <td className="px-3 py-2.5 text-right">{r.max_stock}</td>
                    <td className="px-3 py-2.5 text-right font-semibold">{r.suggested_order_qty}</td>
                    <td className="px-3 py-2.5">{r.preferred_supplier_name || '-'}</td>
                    <td className="px-3 py-2.5">
                      {r.alert_status === 'ok' ? (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><CheckCircle2 size={13} /> OK</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                          <AlertTriangle size={12} /> {r.alert_status.replace('_', ' ')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* ADJUSTMENT / WRITE-OFF MODAL */}
      {showAdjModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">{mode === 'stock_writeoffs' ? 'New Stock Write-off' : 'New Stock Adjustment'}</h2>
              <button type="button" onClick={() => setShowAdjModal(false)}><X size={18} /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <label className="mb-1 block text-xs text-slate-600">Date</label>
                <input type="date" value={adjDate} onChange={(e) => setAdjDate(e.target.value)} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Warehouse</label>
                <select value={adjWhId} onChange={(e) => setAdjWhId(e.target.value)} className="select-input">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Item</label>
                <select value={adjItemId} onChange={(e) => setAdjItemId(e.target.value)} className="select-input">
                  {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </div>
              {mode === 'stock_adjustments' && (
                <div>
                  <label className="mb-1 block text-xs text-slate-600">Type</label>
                  <select value={adjKind} onChange={(e) => setAdjKind(e.target.value as StockAdjustmentKind)} className="select-input">
                    <option value="increase">Increase Stock (+)</option>
                    <option value="decrease">Decrease Stock (-)</option>
                  </select>
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs text-slate-600">Quantity</label>
                <input type="number" min="0.001" step="any" value={adjQty} onChange={(e) => setAdjQty(e.target.value)} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Reason</label>
                <select value={adjReason} onChange={(e) => setAdjReason(e.target.value)} className="select-input">
                  {(mode === 'stock_writeoffs' ? WRITEOFF_REASONS : ADJUSTMENT_REASONS).map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
            </div>
            {mode === 'stock_writeoffs' && batches.length > 0 && (
              <div>
                <label className="mb-1 block text-xs text-slate-600">Batch (Optional)</label>
                <select value={adjBatchId} onChange={(e) => setAdjBatchId(e.target.value)} className="select-input">
                  <option value="">None</option>
                  {batches.filter((b) => String(b.item_id) === adjItemId && String(b.warehouse_id) === adjWhId).map((b) => (
                    <option key={b.id} value={b.id}>{b.batch_number} (Rem: {b.remaining_qty})</option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAdjModal(false)} className="btn-secondary">Cancel</button>
              <button type="button" disabled={submitting} onClick={() => void handleSaveAdj(false)} className="btn-secondary">Save Draft</button>
              <button type="button" disabled={submitting} onClick={() => void handleSaveAdj(true)} className="btn-primary">Save & Post</button>
            </div>
          </div>
        </div>
      )}

      {/* NEW STOCK COUNT MODAL */}
      {showCountModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={(e) => void handleCreateCount(e)} className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl space-y-3">
            <h2 className="text-base font-semibold">New Physical Stock Count</h2>
            <div>
              <label className="mb-1 block text-xs text-slate-600">Count Date</label>
              <input type="date" value={cntDate} onChange={(e) => setCntDate(e.target.value)} className="input-field" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-600">Warehouse</label>
              <select value={cntWhId} onChange={(e) => setCntWhId(e.target.value)} className="select-input">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-600">Performed By</label>
              <input type="text" value={cntBy} onChange={(e) => setCntBy(e.target.value)} className="input-field" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowCountModal(false)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={submitting} className="btn-primary">Create Snapshot</button>
            </div>
          </form>
        </div>
      )}

      {/* STOCK COUNT DETAIL MODAL */}
      {selectedCount && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b px-5 py-3">
              <h2 className="text-base font-semibold">{selectedCount.count_number} — {selectedCount.warehouse_name} ({selectedCount.status})</h2>
              <button type="button" onClick={() => setSelectedCount(null)}><X size={18} /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {selectedCount.is_stale && (
                <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800">
                  Warning: Stock movements occurred after this snapshot was taken. Confirm variance resolution carefully before posting.
                </div>
              )}
              <table className="w-full border text-left text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2">Item</th>
                    <th className="px-3 py-2 text-right">System Qty</th>
                    <th className="w-28 px-3 py-2 text-right">Counted Qty</th>
                    <th className="px-3 py-2 text-right">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(selectedCount.items ?? []).map((l) => (
                    <tr key={l.id}>
                      <td className="px-3 py-2 font-medium">{l.item_name}</td>
                      <td className="px-3 py-2 text-right">{l.system_qty}</td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          step="any"
                          disabled={selectedCount.status === 'posted'}
                          value={countQtyInputs[l.item_id] ?? ''}
                          onChange={(e) => setCountQtyInputs((p) => ({ ...p, [l.item_id]: e.target.value }))}
                          className="input-field text-right text-xs"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">{l.variance_qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2 border-t px-5 py-3">
              <button type="button" onClick={() => setSelectedCount(null)} className="btn-secondary">Close</button>
              {selectedCount.status === 'posted' && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    void window.billingApi
                      .reverseStockCount(selectedCount.id, new Date().toISOString().slice(0, 10), 'Reversed from UI')
                      .then((c) => {
                        openCountDetail(c);
                        void loadAll();
                        onDataChanged();
                      });
                  }}
                  className="btn-secondary text-red-700"
                >
                  Reverse Count
                </button>
              )}
              {selectedCount.status !== 'posted' && selectedCount.status !== 'cancelled' && (
                <>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      void window.billingApi.cancelStockCount(selectedCount.id).then((c) => {
                        openCountDetail(c);
                        void loadAll();
                      });
                    }}
                    className="btn-secondary"
                  >
                    Cancel Count
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      void window.billingApi.recountStockCount(selectedCount.id).then((c) => {
                        openCountDetail(c);
                        void loadAll();
                      });
                    }}
                    className="btn-secondary"
                  >
                    Recount Snapshot
                  </button>
                  <button type="button" disabled={submitting} onClick={() => void handleSaveCountLines()} className="btn-secondary">Save Count</button>
                  <button type="button" disabled={submitting} onClick={() => void handlePostCount(Boolean(selectedCount.is_stale))} className="btn-primary">
                    Post Adjustments
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ADD BATCH MODAL */}
      {showBatchModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={(e) => void handleCreateBatch(e)} className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl space-y-3">
            <h2 className="text-base font-semibold">Add Item Batch</h2>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <label className="mb-1 block text-xs text-slate-600">Item</label>
                <select value={bItemId} onChange={(e) => setBItemId(e.target.value)} className="select-input">
                  {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Warehouse</label>
                <select value={bWhId} onChange={(e) => setBWhId(e.target.value)} className="select-input">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Batch Number *</label>
                <input type="text" required value={bNumber} onChange={(e) => setBNumber(e.target.value)} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Quantity *</label>
                <input type="number" min="0.001" step="any" required value={bQty} onChange={(e) => setBQty(e.target.value)} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Mfg Date</label>
                <input type="date" value={bMfg} onChange={(e) => setBMfg(e.target.value)} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Expiry Date</label>
                <input type="date" value={bExpiry} onChange={(e) => setBExpiry(e.target.value)} className="input-field" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowBatchModal(false)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={submitting} className="btn-primary">Create Batch</button>
            </div>
          </form>
        </div>
      )}

      {/* BATCH MOVEMENTS MODAL */}
      {batchMoves && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl rounded-xl bg-white p-5 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Batch {batchMoves.batch.batch_number} Movements</h2>
              <button type="button" onClick={() => setBatchMoves(null)}><X size={18} /></button>
            </div>
            <table className="w-full border text-left text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2 text-right">Qty Delta</th>
                  <th className="px-3 py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {batchMoves.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2">{r.movement_date}</td>
                    <td className="px-3 py-2 text-right">{r.qty_delta}</td>
                    <td className="px-3 py-2">{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REORDER RULE MODAL */}
      {showReorderModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={(e) => void handleSaveReorder(e)} className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl space-y-3">
            <h2 className="text-base font-semibold">Set Reorder Thresholds</h2>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <label className="mb-1 block text-xs text-slate-600">Item</label>
                <select value={rrItemId} onChange={(e) => setRrItemId(e.target.value)} className="select-input">
                  {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Warehouse</label>
                <select value={rrWhId} onChange={(e) => setRrWhId(e.target.value)} className="select-input">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Min Stock</label>
                <input type="number" step="any" value={rrMin} onChange={(e) => setRrMin(e.target.value)} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Reorder Level</label>
                <input type="number" step="any" value={rrLevel} onChange={(e) => setRrLevel(e.target.value)} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Preferred Order Qty</label>
                <input type="number" step="any" value={rrPrefQty} onChange={(e) => setRrPrefQty(e.target.value)} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">Max Stock</label>
                <input type="number" step="any" value={rrMax} onChange={(e) => setRrMax(e.target.value)} className="input-field" />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-xs text-slate-600">Preferred Supplier</label>
                <select value={rrSupplierId} onChange={(e) => setRrSupplierId(e.target.value)} className="select-input">
                  <option value="">None</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowReorderModal(false)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={submitting} className="btn-primary">Save Rule</button>
            </div>
          </form>
        </div>
      )}

      {/* LEGACY UNBATCHED STOCK CONVERSION MODAL */}
      {legacyTarget && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (submitting) return;
              setError(null);
              setSubmitting(true);
              void window.billingApi
                .assignLegacyOpeningBatches({
                  item_id: legacyTarget.item_id,
                  warehouse_id: legacyTarget.warehouse_id,
                  batches: [
                    {
                      batch_number: legacyBatchNo,
                      expiry_date: legacyExpiry,
                      qty: Number(legacyQty),
                    },
                  ],
                })
                .then(() => {
                  setLegacyTarget(null);
                  return loadAll();
                })
                .catch((err) => setError(err instanceof Error ? err.message : 'Conversion failed.'))
                .finally(() => setSubmitting(false));
            }}
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl space-y-3"
          >
            <h2 className="text-base font-semibold">Assign Opening Batch for Unbatched Stock</h2>
            <p className="text-xs text-slate-600">
              {legacyTarget.item_name} @ {legacyTarget.warehouse_name}:{' '}
              <strong>{legacyTarget.unbatched_qty}</strong> unbatched units (total warehouse stock {legacyTarget.warehouse_qty}).
              This assigns existing stock to a batch without duplicating inventory or ledger entries.
            </p>
            <div>
              <label className="mb-1 block text-xs text-slate-600">Batch Number *</label>
              <input type="text" required value={legacyBatchNo} onChange={(e) => setLegacyBatchNo(e.target.value)} className="input-field" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-600">Expiry Date *</label>
              <input type="date" required value={legacyExpiry} onChange={(e) => setLegacyExpiry(e.target.value)} className="input-field" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-600">Quantity to Assign *</label>
              <input type="number" min="0.001" max={legacyTarget.unbatched_qty} step="any" required value={legacyQty} onChange={(e) => setLegacyQty(e.target.value)} className="input-field" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setLegacyTarget(null)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={submitting} className="btn-primary">Assign Opening Batch</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
