import { useState } from 'react';
import type {
  BulkItemPatch,
  BulkItemPreviewResult,
  BulkPriceChange,
  ItemCategory,
  TaxRate,
} from '@shared/types';
import { CheckCircle2, X } from 'lucide-react';

interface BulkEditItemsModalProps {
  selectedIds: number[];
  categories: ItemCategory[];
  taxRates: TaxRate[];
  onClose: () => void;
  onApplied: () => void;
}

export function BulkEditItemsModal({
  selectedIds,
  categories,
  taxRates,
  onClose,
  onApplied,
}: BulkEditItemsModalProps) {
  const [applySale, setApplySale] = useState(false);
  const [saleMode, setSaleMode] = useState<BulkPriceChange['mode']>('set');
  const [saleVal, setSaleVal] = useState('0');

  const [applyPurchase, setApplyPurchase] = useState(false);
  const [purchaseMode, setPurchaseMode] = useState<BulkPriceChange['mode']>('set');
  const [purchaseVal, setPurchaseVal] = useState('0');

  const [applyTax, setApplyTax] = useState(false);
  const [taxRateId, setTaxRateId] = useState<string>('');

  const [applyHsn, setApplyHsn] = useState(false);
  const [hsnSac, setHsnSac] = useState('');

  const [applyCategory, setApplyCategory] = useState(false);
  const [categoryId, setCategoryId] = useState<string>('');

  const [applyUnit, setApplyUnit] = useState(false);
  const [unit, setUnit] = useState('PCS');

  const [applyStatus, setApplyStatus] = useState(false);
  const [isActive, setIsActive] = useState(true);

  const [applyReorder, setApplyReorder] = useState(false);
  const [minStock, setMinStock] = useState('0');

  const [genMissingBarcodes, setGenMissingBarcodes] = useState(false);

  const [applyDesc, setApplyDesc] = useState(false);
  const [description, setDescription] = useState('');

  const [preview, setPreview] = useState<BulkItemPreviewResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildPatch = (): BulkItemPatch => {
    const patch: BulkItemPatch = {};
    if (applySale) patch.sale_price = { mode: saleMode, value: Number(saleVal) };
    if (applyPurchase) patch.purchase_price = { mode: purchaseMode, value: Number(purchaseVal) };
    if (applyTax) patch.tax_rate_id = taxRateId ? Number(taxRateId) : null;
    if (applyHsn) patch.hsn_sac = hsnSac;
    if (applyCategory) patch.category_id = categoryId ? Number(categoryId) : null;
    if (applyUnit) patch.unit = unit;
    if (applyStatus) patch.is_active = isActive;
    if (applyReorder) patch.min_stock = Number(minStock);
    if (genMissingBarcodes) patch.generate_missing_barcodes = true;
    if (applyDesc) patch.description = description;
    return patch;
  };

  const handlePreview = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.billingApi.previewBulkItemUpdate(selectedIds, buildPatch());
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (!preview || preview.errorCount > 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await window.billingApi.executeBulkItemUpdate(selectedIds, buildPatch());
      onApplied();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk update failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 780 }}>
        <div className="modal-header">
          <strong>Bulk Edit Items ({selectedIds.length} selected)</strong>
          <button className="btn" disabled={busy} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
          {error && <div className="error-banner">{error}</div>}

          {!preview ? (
            <>
              <p style={{ margin: 0, color: '#64748b' }}>
                Select fields to update. Changes apply only to item masters and never alter historical invoices, stock movements, or COGS.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={applySale} onChange={(e) => setApplySale(e.target.checked)} />
                    Selling Price
                  </label>
                  {applySale && (
                    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                      <select value={saleMode} onChange={(e) => setSaleMode(e.target.value as BulkPriceChange['mode'])}>
                        <option value="set">Set Exact (₹)</option>
                        <option value="percent_inc">Increase (%)</option>
                        <option value="percent_dec">Decrease (%)</option>
                      </select>
                      <input type="number" step="0.01" value={saleVal} onChange={(e) => setSaleVal(e.target.value)} style={{ flex: 1 }} />
                    </div>
                  )}
                </div>

                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={applyPurchase} onChange={(e) => setApplyPurchase(e.target.checked)} />
                    Purchase Price
                  </label>
                  {applyPurchase && (
                    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                      <select value={purchaseMode} onChange={(e) => setPurchaseMode(e.target.value as BulkPriceChange['mode'])}>
                        <option value="set">Set Exact (₹)</option>
                        <option value="percent_inc">Increase (%)</option>
                        <option value="percent_dec">Decrease (%)</option>
                      </select>
                      <input type="number" step="0.01" value={purchaseVal} onChange={(e) => setPurchaseVal(e.target.value)} style={{ flex: 1 }} />
                    </div>
                  )}
                </div>

                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={applyTax} onChange={(e) => setApplyTax(e.target.checked)} />
                    Tax Rate
                  </label>
                  {applyTax && (
                    <select value={taxRateId} onChange={(e) => setTaxRateId(e.target.value)} style={{ width: '100%', marginTop: 6 }}>
                      <option value="">None</option>
                      {taxRates.map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                  )}
                </div>

                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={applyHsn} onChange={(e) => setApplyHsn(e.target.checked)} />
                    HSN / SAC
                  </label>
                  {applyHsn && (
                    <input value={hsnSac} onChange={(e) => setHsnSac(e.target.value)} placeholder="e.g. 85176290" style={{ width: '100%', marginTop: 6 }} />
                  )}
                </div>

                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={applyCategory} onChange={(e) => setApplyCategory(e.target.checked)} />
                    Category
                  </label>
                  {applyCategory && (
                    <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} style={{ width: '100%', marginTop: 6 }}>
                      <option value="">None</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  )}
                </div>

                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={applyUnit} onChange={(e) => setApplyUnit(e.target.checked)} />
                    Unit
                  </label>
                  {applyUnit && (
                    <input value={unit} onChange={(e) => setUnit(e.target.value)} style={{ width: '100%', marginTop: 6 }} />
                  )}
                </div>

                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={applyStatus} onChange={(e) => setApplyStatus(e.target.checked)} />
                    Active / Inactive Status
                  </label>
                  {applyStatus && (
                    <select value={isActive ? 'active' : 'inactive'} onChange={(e) => setIsActive(e.target.value === 'active')} style={{ width: '100%', marginTop: 6 }}>
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  )}
                </div>

                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={applyReorder} onChange={(e) => setApplyReorder(e.target.checked)} />
                    Reorder Level (Min Stock)
                  </label>
                  {applyReorder && (
                    <input type="number" step="0.01" value={minStock} onChange={(e) => setMinStock(e.target.value)} style={{ width: '100%', marginTop: 6 }} />
                  )}
                </div>

                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={genMissingBarcodes} onChange={(e) => setGenMissingBarcodes(e.target.checked)} />
                    Generate Missing Barcodes
                  </label>
                </div>

                <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <input type="checkbox" checked={applyDesc} onChange={(e) => setApplyDesc(e.target.checked)} />
                    Item Description
                  </label>
                  {applyDesc && (
                    <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description..." style={{ width: '100%', marginTop: 6 }} />
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={onClose}>Cancel</button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handlePreview()}>
                  Preview Changes
                </button>
              </div>
            </>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 12 }}>
                <span>Selected: <strong>{preview.totalSelected}</strong></span>
                <span style={{ color: '#16a34a' }}>Valid: <strong>{preview.validCount}</strong></span>
                <span style={{ color: '#dc2626' }}>Errors: <strong>{preview.errorCount}</strong></span>
              </div>
              <div className="table-wrap" style={{ maxHeight: 280, overflow: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Changes (Current → Proposed)</th>
                      <th>Validation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.slice(0, 100).map((r) => (
                      <tr key={r.itemId}>
                        <td>{r.itemName}</td>
                        <td>
                          {r.changes.length === 0
                            ? 'No changes'
                            : r.changes.map((c) => `${c.field}: ${c.current} → ${c.proposed}`).join(' | ')}
                        </td>
                        <td style={{ color: r.errors.length > 0 ? '#dc2626' : '#16a34a' }}>
                          {r.errors.length > 0 ? r.errors.join('; ') : 'OK'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <button type="button" className="btn" disabled={busy} onClick={() => setPreview(null)}>
                  Back
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || preview.errorCount > 0}
                  onClick={() => void handleApply()}
                >
                  <CheckCircle2 size={15} /> {busy ? 'Applying...' : 'Confirm & Apply'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
