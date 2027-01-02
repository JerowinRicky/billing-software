import { useMemo, useState } from 'react';
import type {
  ImportDuplicateStrategy,
  ImportEntityType,
  ImportExecuteResult,
  ImportParsedFile,
  ImportPreviewResult,
} from '@shared/types';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload, X } from 'lucide-react';

interface ImportWizardModalProps {
  onClose: () => void;
  onImported: () => void;
}

const FIELD_DEFS: Record<ImportEntityType, Array<{ key: string; label: string; required?: boolean; aliases: string[] }>> = {
  parties: [
    { key: 'name', label: 'Party Name', required: true, aliases: ['name', 'party name', 'customer', 'supplier'] },
    { key: 'type', label: 'Party Type (customer/supplier/both)', aliases: ['type', 'party type'] },
    { key: 'phone', label: 'Phone', aliases: ['phone', 'mobile', 'contact'] },
    { key: 'email', label: 'Email', aliases: ['email', 'e-mail'] },
    { key: 'gstin', label: 'GSTIN', aliases: ['gstin', 'gst no', 'gst'] },
    { key: 'state', label: 'State / Code', aliases: ['state', 'state code', 'place of supply'] },
    { key: 'address', label: 'Billing Address', aliases: ['address', 'billing address'] },
    { key: 'shipping_address', label: 'Shipping Address', aliases: ['shipping address', 'ship to'] },
    { key: 'credit_limit', label: 'Credit Limit', aliases: ['credit limit'] },
    { key: 'opening_balance', label: 'Opening Balance', aliases: ['opening balance', 'opening'] },
    { key: 'balance_type', label: 'Balance Type (receivable/payable)', aliases: ['balance type'] },
    { key: 'opening_date', label: 'Opening Date (YYYY-MM-DD)', aliases: ['opening date', 'as of date'] },
  ],
  items: [
    { key: 'name', label: 'Item Name', required: true, aliases: ['name', 'item name', 'product'] },
    { key: 'type', label: 'Item Type (product/service)', aliases: ['type', 'item type'] },
    { key: 'sku', label: 'SKU / Barcode', aliases: ['sku', 'barcode', 'item code', 'code'] },
    { key: 'hsn_sac', label: 'HSN / SAC', aliases: ['hsn', 'sac', 'hsn/sac', 'hsn_sac'] },
    { key: 'unit', label: 'Unit', aliases: ['unit', 'uom'] },
    { key: 'tax_rate', label: 'Tax Rate (%)', aliases: ['tax', 'tax rate', 'gst', 'gst %'] },
    { key: 'purchase_price', label: 'Purchase Price', aliases: ['purchase price', 'cost'] },
    { key: 'sale_price', label: 'Selling Price', aliases: ['sale price', 'selling price', 'price', 'mrp'] },
    { key: 'opening_stock', label: 'Opening Stock Qty', aliases: ['opening stock', 'stock', 'qty'] },
    { key: 'opening_stock_value', label: 'Opening Stock Value', aliases: ['opening value', 'stock value'] },
    { key: 'opening_date', label: 'Opening Date (YYYY-MM-DD)', aliases: ['opening date'] },
    { key: 'warehouse', label: 'Warehouse', aliases: ['warehouse', 'godown'] },
  ],
  opening_balances: [
    { key: 'entry_type', label: 'Entry Type (customer_receivable/supplier_payable/cash/bank/inventory)', required: true, aliases: ['entry_type', 'entry type', 'type'] },
    { key: 'name', label: 'Party / Item / Bank Name', aliases: ['name', 'account', 'party', 'item'] },
    { key: 'amount', label: 'Amount / Value (₹)', required: true, aliases: ['amount', 'value', 'balance'] },
    { key: 'qty', label: 'Quantity (for inventory)', aliases: ['qty', 'quantity'] },
    { key: 'warehouse', label: 'Warehouse (for inventory)', aliases: ['warehouse'] },
    { key: 'as_of_date', label: 'As-Of Date (YYYY-MM-DD)', aliases: ['as_of_date', 'date', 'opening date'] },
  ],
};

function autoMapHeaders(entityType: ImportEntityType, headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const field of FIELD_DEFS[entityType]) {
    const match = headers.find((h) => {
      const hl = h.trim().toLowerCase();
      return hl === field.key || field.aliases.includes(hl);
    });
    if (match) mapping[field.key] = match;
  }
  return mapping;
}

export function ImportWizardModal({ onClose, onImported }: ImportWizardModalProps) {
  const [step, setStep] = useState<number>(1);
  const [entityType, setEntityType] = useState<ImportEntityType>('parties');
  const [parsed, setParsed] = useState<ImportParsedFile | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [duplicateStrategy, setDuplicateStrategy] = useState<ImportDuplicateStrategy>('skip');
  const [result, setResult] = useState<ImportExecuteResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fields = FIELD_DEFS[entityType];
  const previewSlice = useMemo(() => (parsed ? parsed.rows.slice(0, 8) : []), [parsed]);

  const handlePickFile = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.billingApi.pickAndParseImportFile();
      if (!res.canceled && res.file) {
        setParsed(res.file);
        setMapping(autoMapHeaders(entityType, res.file.headers));
        setPreview(null);
        setStep(3);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read import file.');
    } finally {
      setBusy(false);
    }
  };

  const handleValidate = async () => {
    if (!parsed || busy) return;
    const missingRequired = fields.filter((f) => f.required && !mapping[f.key]);
    if (missingRequired.length > 0) {
      setError(`Please map required column(s): ${missingRequired.map((f) => f.label).join(', ')}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await window.billingApi.validateImportRows({
        entityType,
        rows: parsed.rows,
        mapping,
        duplicateStrategy,
      });
      setPreview(res);
      setStep(5);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExecute = async () => {
    if (!parsed || busy || !preview || preview.invalidRows > 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.billingApi.executeImport({
        entityType,
        rows: parsed.rows,
        mapping,
        duplicateStrategy,
      });
      setResult(res);
      setStep(8);
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadErrors = async () => {
    if (!preview) return;
    const bad = preview.rows.filter((r) => r.status !== 'valid');
    const lines = [
      'Row,Status,Details',
      ...bad.map((r) => {
        const msg = r.status === 'invalid' ? r.errors.join('; ') : r.duplicateOf || 'Duplicate';
        return `${r.rowNumber},${r.status},"${msg.replace(/"/g, '""')}"`;
      }),
    ];
    await window.billingApi.exportCsvFile(`import-errors-${entityType}`, lines.join('\r\n'));
  };

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 820 }}>
        <div className="modal-header">
          <strong>Import Wizard (Step {step} of 8)</strong>
          <button className="btn" disabled={busy} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
          {error && <div className="error-banner">{error}</div>}

          {step === 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong>Step 1: Select Import Type</strong>
              {(['parties', 'items', 'opening_balances'] as ImportEntityType[]).map((t) => (
                <label key={t} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="importEntityType"
                    checked={entityType === t}
                    onChange={() => {
                      setEntityType(t);
                      setParsed(null);
                      setPreview(null);
                    }}
                  />
                  <span>
                    {t === 'parties'
                      ? 'Parties (Customers & Suppliers)'
                      : t === 'items'
                        ? 'Items (Products, Services & Opening Stock)'
                        : 'Opening Balances (AR, AP, Cash, Bank, Inventory)'}
                  </span>
                </label>
              ))}
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-primary" onClick={() => setStep(2)}>
                  Next
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong>Step 2: Select CSV or Excel (.xlsx) File</strong>
              <p style={{ color: '#64748b', margin: 0 }}>
                Supports UTF-8, UTF-8 BOM, Unicode / Tamil text, and Excel `.xlsx` workbooks (macros/formulas are not executed).
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setStep(1)}>
                  Back
                </button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handlePickFile()}>
                  <Upload size={15} /> Choose .csv or .xlsx File
                </button>
              </div>
            </div>
          )}

          {step === 3 && parsed && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong>
                Step 3: Preview Uploaded Data — {parsed.fileName} ({parsed.totalRows} rows)
              </strong>
              {parsed.duplicateHeaders.length > 0 && (
                <div style={{ padding: 8, background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 6, color: '#92400e' }}>
                  <AlertTriangle size={14} /> Duplicate headers normalized: {parsed.duplicateHeaders.join(', ')}
                </div>
              )}
              <div className="table-wrap" style={{ maxHeight: 240, overflow: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      {parsed.headers.map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {previewSlice.map((r, i) => (
                      <tr key={i}>
                        {parsed.headers.map((h) => (
                          <td key={h}>{r[h]}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <button type="button" className="btn" onClick={() => setStep(2)}>
                  Back
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setStep(4)}>
                  Next: Map Columns
                </button>
              </div>
            </div>
          )}

          {step === 4 && parsed && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong>Step 4: Map Spreadsheet Columns</strong>
              <div style={{ maxHeight: 280, overflow: 'auto', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {fields.map((f) => (
                  <label key={f.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>
                      {f.label} {f.required ? '*' : ''}
                    </span>
                    <select
                      value={mapping[f.key] || ''}
                      onChange={(e) => setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    >
                      <option value="">-- Ignore --</option>
                      {parsed.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <button type="button" className="btn" onClick={() => setStep(3)}>
                  Back
                </button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handleValidate()}>
                  Validate Rows
                </button>
              </div>
            </div>
          )}

          {step === 5 && preview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong>Step 5: Validation Results</strong>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <span>Total: <strong>{preview.totalRows}</strong></span>
                <span style={{ color: '#16a34a' }}>Valid: <strong>{preview.validRows}</strong></span>
                <span style={{ color: '#dc2626' }}>Invalid: <strong>{preview.invalidRows}</strong></span>
                <span style={{ color: '#d97706' }}>Duplicates: <strong>{preview.duplicateRows}</strong></span>
              </div>
              {(preview.invalidRows > 0 || preview.duplicateRows > 0) && (
                <>
                  <div className="table-wrap" style={{ maxHeight: 200, overflow: 'auto' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Status</th>
                          <th>Message</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows
                          .filter((r) => r.status !== 'valid')
                          .slice(0, 50)
                          .map((r) => (
                            <tr key={r.rowNumber}>
                              <td>{r.rowNumber}</td>
                              <td>{r.status}</td>
                              <td>{r.status === 'invalid' ? r.errors.join('; ') : r.duplicateOf}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                  <div>
                    <button type="button" className="btn" onClick={() => void handleDownloadErrors()}>
                      <Download size={14} /> Download Error Report
                    </button>
                  </div>
                </>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <button type="button" className="btn" onClick={() => setStep(4)}>
                  Back
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={preview.invalidRows > 0}
                  onClick={() => setStep(6)}
                >
                  Next: Duplicate Handling
                </button>
              </div>
            </div>
          )}

          {step === 6 && preview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong>Step 6: Resolve Duplicate Records ({preview.duplicateRows} detected)</strong>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="radio"
                  name="dupStrategy"
                  checked={duplicateStrategy === 'skip'}
                  onChange={() => setDuplicateStrategy('skip')}
                />
                <span>Skip duplicates (recommended)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="radio"
                  name="dupStrategy"
                  checked={duplicateStrategy === 'update_safe'}
                  onChange={() => setDuplicateStrategy('update_safe')}
                />
                <span>Safe update existing records (never overwrites opening balances, stock, or transactions)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="radio"
                  name="dupStrategy"
                  checked={duplicateStrategy === 'new_only'}
                  onChange={() => setDuplicateStrategy('new_only')}
                />
                <span>Import only new records</span>
              </label>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <button type="button" className="btn" onClick={() => setStep(5)}>
                  Back
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setStep(7)}>
                  Next: Confirm Import
                </button>
              </div>
            </div>
          )}

          {step === 7 && preview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong>Step 7: Confirm Transactional Import</strong>
              <p style={{ margin: 0, color: '#475569' }}>
                Ready to import <strong>{preview.validRows}</strong> new row(s) and handle{' '}
                <strong>{preview.duplicateRows}</strong> duplicate(s) with strategy <code>{duplicateStrategy}</code>.
                All rows execute atomically under the database write lock; any error rolls back the entire batch.
              </p>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <button type="button" className="btn" disabled={busy} onClick={() => setStep(6)}>
                  Back
                </button>
                <button type="button" className="btn btn-primary" disabled={busy || preview.invalidRows > 0} onClick={() => void handleExecute()}>
                  <FileSpreadsheet size={15} /> {busy ? 'Importing...' : 'Confirm & Import'}
                </button>
              </div>
            </div>
          )}

          {step === 8 && result && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#065f46', fontWeight: 600 }}>
                <CheckCircle2 size={18} /> Import Completed Successfully
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                <div>Total: <strong>{result.totalRows}</strong></div>
                <div>Valid: <strong>{result.validRows}</strong></div>
                <div>Invalid: <strong>{result.invalidRows}</strong></div>
                <div>Duplicate: <strong>{result.duplicateRows}</strong></div>
                <div>Imported: <strong>{result.importedRows}</strong></div>
                <div>Updated: <strong>{result.updatedRows}</strong></div>
                <div>Skipped: <strong>{result.skippedRows}</strong></div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-primary" onClick={onClose}>
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
