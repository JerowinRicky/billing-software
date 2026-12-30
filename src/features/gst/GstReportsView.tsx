import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Lock, Printer, RefreshCw, Upload } from 'lucide-react';
import type {
  GstReturnBundle,
  GstReturnPeriodInput,
  GstReturnPrepRecord,
  ReturnPeriodMode,
} from '@shared/gstReports';
import type {
  Gst2bPreviewResult,
  Gst2bReconStatus,
  Gst2bReconciliationSummary,
  ItcEligibilityDecision,
} from '@shared/gstr2b';

interface GstReportsViewProps {
  currency: string;
}

function fmt(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

function downloadBlob(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function escapeXml(v: string | number): string {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function GstReportsView({ currency }: GstReportsViewProps) {
  const now = new Date();
  const [periodMode, setPeriodMode] = useState<ReturnPeriodMode>('monthly');
  const [year, setYear] = useState<number>(now.getFullYear());
  const [monthOrQuarter, setMonthOrQuarter] = useState<number>(now.getMonth() + 1);
  const [activeTab, setActiveTab] = useState<'gstr1' | 'gstr3b' | 'reconciliation' | 'gstr2b'>('gstr1');
  const [bundle, setBundle] = useState<GstReturnBundle | null>(null);
  const [preps, setPreps] = useState<GstReturnPrepRecord[]>([]);
  const [g2bSummary, setG2bSummary] = useState<Gst2bReconciliationSummary | null>(null);
  const [g2bPreview, setG2bPreview] = useState<Gst2bPreviewResult | null>(null);
  const [g2bRawJson, setG2bRawJson] = useState('');
  const [g2bFilename, setG2bFilename] = useState('');
  const [g2bOverwrite, setG2bOverwrite] = useState(false);
  const [g2bFilter, setG2bFilter] = useState<'all' | Gst2bReconStatus>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const periodInput: GstReturnPeriodInput = {
    period_mode: periodMode,
    year,
    month_or_quarter: monthOrQuarter,
  };

  const loadPreparations = useCallback(async () => {
    const list = await window.billingApi.listGstReturnPreparations();
    setPreps(list);
  }, []);

  const handlePrepare = useCallback(async () => {
    setLoading(true);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await window.billingApi.prepareGstReturns(periodInput, true);
      setBundle(res);
      const sum2b = await window.billingApi.getGstr2bSummary(res.period.period_key);
      setG2bSummary(sum2b);
      await loadPreparations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prepare GST returns.');
    } finally {
      setLoading(false);
    }
  }, [periodMode, year, monthOrQuarter, loadPreparations]);

  useEffect(() => {
    void loadPreparations();
  }, [loadPreparations]);

  const handleExportJson = async () => {
    setError(null);
    setInfoMsg(null);
    try {
      const res = await window.billingApi.exportGstr1PortalJson(periodInput);
      downloadBlob(
        `GSTR1_${bundle?.gstr1.gstin || 'UNREG'}_${bundle?.gstr1.fp || 'PERIOD'}_${res.schema_version}.json`,
        res.json_string,
        'application/json'
      );
      setInfoMsg(`Exported GSTR-1 JSON (${res.schema_version}) for manual upload.`);
      await handlePrepare();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export GSTR-1 JSON.');
    }
  };

  const handleExportCsv = () => {
    if (!bundle) return;
    const rows: string[] = [
      'Section,Document/POS,Date,GSTIN,Taxable,CGST,SGST_UTGST,IGST,Cess,Total',
    ];
    for (const grp of bundle.gstr1.b2b) {
      for (const inv of grp.invoices) {
        rows.push(
          `B2B,${inv.inum},${inv.idt},${grp.ctin},${inv.txval},${inv.cgst},${inv.sgst + inv.utgst},${inv.igst},${inv.cess},${inv.val}`
        );
      }
    }
    for (const inv of bundle.gstr1.b2cl) {
      rows.push(`B2CL,${inv.inum},${inv.idt},,${inv.txval},0,0,${inv.igst},${inv.cess},${inv.val}`);
    }
    for (const row of bundle.gstr1.b2cs) {
      rows.push(
        `B2CS,${row.sply_ty}-${row.pos} (${row.rate_percent}%),,,,${row.txval},${row.cgst},${row.sgst + row.utgst},${row.igst},${row.cess},${row.val}`
      );
    }
    for (const e of bundle.gstr1.exp) {
      rows.push(`EXP-${e.exp_typ},${e.inum},${e.idt},,${e.txval},0,0,${e.igst},${e.cess},${e.val}`);
    }
    for (const n of [...bundle.gstr1.cdnr, ...bundle.gstr1.cdnur]) {
      rows.push(
        `${n.ctin ? 'CDNR' : 'CDNUR'}-${n.ntty},${n.nt_num},${n.nt_dt},${n.ctin},${n.txval},${n.cgst},${n.sgst + n.utgst},${n.igst},${n.cess},${n.val}`
      );
    }
    downloadBlob(`GSTR1_${bundle.period.period_key}.csv`, rows.join('\n'), 'text/csv');
  };

  const handleExportExcel = () => {
    if (!bundle) return;
    const g3 = bundle.gstr3b;
    const t3Rows = [
      g3.table3_1.a_outward_taxable,
      g3.table3_1.b_zero_rated,
      g3.table3_1.c_nil_exempt,
      g3.table3_1.d_inward_rcm,
      g3.table3_1.e_non_gst,
    ];
    const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="GSTR-3B Summary">
  <Table>
   <Row><Cell><Data ss:Type="String">Section</Data></Cell><Cell><Data ss:Type="String">Description</Data></Cell><Cell><Data ss:Type="String">Taxable</Data></Cell><Cell><Data ss:Type="String">IGST</Data></Cell><Cell><Data ss:Type="String">CGST</Data></Cell><Cell><Data ss:Type="String">SGST/UTGST</Data></Cell><Cell><Data ss:Type="String">Cess</Data></Cell></Row>
   ${t3Rows
     .map(
       (r) =>
         `<Row><Cell><Data ss:Type="String">${escapeXml(r.code)}</Data></Cell><Cell><Data ss:Type="String">${escapeXml(r.description)}</Data></Cell><Cell><Data ss:Type="Number">${r.txval}</Data></Cell><Cell><Data ss:Type="Number">${r.iamt}</Data></Cell><Cell><Data ss:Type="Number">${r.camt}</Data></Cell><Cell><Data ss:Type="Number">${r.samt}</Data></Cell><Cell><Data ss:Type="Number">${r.csamt}</Data></Cell></Row>`
     )
     .join('')}
  </Table>
 </Worksheet>
 <Worksheet ss:Name="GSTR-1 HSN">
  <Table>
   <Row><Cell><Data ss:Type="String">HSN/SAC</Data></Cell><Cell><Data ss:Type="String">UQC</Data></Cell><Cell><Data ss:Type="String">Qty</Data></Cell><Cell><Data ss:Type="String">Taxable</Data></Cell><Cell><Data ss:Type="String">IGST</Data></Cell><Cell><Data ss:Type="String">CGST</Data></Cell><Cell><Data ss:Type="String">SGST</Data></Cell><Cell><Data ss:Type="String">Cess</Data></Cell><Cell><Data ss:Type="String">Total</Data></Cell></Row>
   ${bundle.gstr1.hsn
     .map(
       (h) =>
         `<Row><Cell><Data ss:Type="String">${escapeXml(h.hsn_sc)}</Data></Cell><Cell><Data ss:Type="String">${escapeXml(h.uqc)}</Data></Cell><Cell><Data ss:Type="Number">${h.qty}</Data></Cell><Cell><Data ss:Type="Number">${h.txval}</Data></Cell><Cell><Data ss:Type="Number">${h.iamt}</Data></Cell><Cell><Data ss:Type="Number">${h.camt}</Data></Cell><Cell><Data ss:Type="Number">${h.samt}</Data></Cell><Cell><Data ss:Type="Number">${h.csamt}</Data></Cell><Cell><Data ss:Type="Number">${h.val}</Data></Cell></Row>`
     )
     .join('')}
  </Table>
 </Worksheet>
</Workbook>`;
    downloadBlob(`GST_Returns_${bundle.period.period_key}.xls`, xml, 'application/vnd.ms-excel');
  };

  const handleLockPeriod = async () => {
    if (!bundle) return;
    await window.billingApi.lockGstPeriod(bundle.period.period_key, 'Locked after return review');
    await handlePrepare();
  };

  return (
    <div className="view-shell">
      <div className="toolbar">
        <div>
          <h2 className="section-title">GST Return Preparation (GSTR-1 &amp; GSTR-3B)</h2>
          <p className="muted" style={{ fontSize: 12 }}>
            Offline return preparation &amp; reconciliation from posted ledgers. Manual GST Portal review required.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select
            className="select-input"
            value={periodMode}
            onChange={(e) => {
              const m = e.target.value as ReturnPeriodMode;
              setPeriodMode(m);
              setMonthOrQuarter(1);
            }}
          >
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly (QRMP)</option>
          </select>
          <input
            type="number"
            className="text-input"
            style={{ width: 84 }}
            value={year}
            onChange={(e) => setYear(Number(e.target.value) || now.getFullYear())}
          />
          {periodMode === 'monthly' ? (
            <select
              className="select-input"
              value={monthOrQuarter}
              onChange={(e) => setMonthOrQuarter(Number(e.target.value))}
            >
              {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                <option key={m} value={m}>
                  Month {String(m).padStart(2, '0')}
                </option>
              ))}
            </select>
          ) : (
            <select
              className="select-input"
              value={monthOrQuarter}
              onChange={(e) => setMonthOrQuarter(Number(e.target.value))}
            >
              <option value={1}>Q1 (Apr–Jun)</option>
              <option value={2}>Q2 (Jul–Sep)</option>
              <option value={3}>Q3 (Oct–Dec)</option>
              <option value={4}>Q4 (Jan–Mar)</option>
            </select>
          )}
          <button className="btn btn-primary" onClick={() => void handlePrepare()} disabled={loading}>
            <RefreshCw size={14} /> {loading ? 'Preparing...' : 'Prepare Returns'}
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {infoMsg && (
        <div className="card" style={{ padding: 10, marginBottom: 10, borderColor: '#16a34a', color: '#166534' }}>
          {infoMsg}
        </div>
      )}

      {bundle && (
        <>
          <div className="card" style={{ padding: 12, marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <strong>Period: {bundle.period.label}</strong>
              <span className="muted">({bundle.period.from_date} to {bundle.period.to_date})</span>
              <span className="badge">Status: {bundle.prep_status.replace(/_/g, ' ').toUpperCase()}</span>
              {bundle.is_period_locked && (
                <span className="badge">
                  <Lock size={12} /> Period Locked
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn" onClick={() => void handleExportJson()}>
                <Download size={14} /> GSTR-1 JSON
              </button>
              <button className="btn" onClick={handleExportCsv}>
                <Download size={14} /> CSV
              </button>
              <button className="btn" onClick={handleExportExcel}>
                <FileSpreadsheet size={14} /> Excel
              </button>
              <button className="btn" onClick={() => window.print()}>
                <Printer size={14} /> Print / PDF
              </button>
              {!bundle.is_period_locked && (
                <button className="btn" onClick={() => void handleLockPeriod()}>
                  <Lock size={14} /> Lock Period
                </button>
              )}
            </div>
          </div>

          {bundle.issues.length > 0 && (
            <div className="card" style={{ padding: 12, marginBottom: 12 }}>
              <strong>Validation Errors &amp; Warnings ({bundle.issues.length})</strong>
              <ul style={{ margin: '6px 0 0 18px', fontSize: 12 }}>
                {bundle.issues.map((iss, idx) => (
                  <li key={idx} style={{ color: iss.severity === 'error' ? '#dc2626' : '#b45309' }}>
                    <strong>[{iss.severity.toUpperCase()}] {iss.code}:</strong> {iss.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="tab-bar" style={{ marginBottom: 12 }}>
            <button className={`tab-btn ${activeTab === 'gstr1' ? 'active' : ''}`} onClick={() => setActiveTab('gstr1')}>
              GSTR-1 (Outward)
            </button>
            <button className={`tab-btn ${activeTab === 'gstr3b' ? 'active' : ''}`} onClick={() => setActiveTab('gstr3b')}>
              GSTR-3B (Summary &amp; ITC)
            </button>
            <button className={`tab-btn ${activeTab === 'reconciliation' ? 'active' : ''}`} onClick={() => setActiveTab('reconciliation')}>
              Reconciliation Dashboard
            </button>
            <button className={`tab-btn ${activeTab === 'gstr2b' ? 'active' : ''}`} onClick={() => setActiveTab('gstr2b')}>
              GSTR-2B Import &amp; ITC
            </button>
          </div>

          {activeTab === 'gstr1' && (
            <div style={{ display: 'grid', gap: 12 }}>
              <div className="card" style={{ padding: 12 }}>
                <strong>GSTR-1 Summary Totals</strong>
                <div style={{ display: 'flex', gap: 18, marginTop: 8, flexWrap: 'wrap', fontSize: 13 }}>
                  <span>Taxable: <strong>{fmt(bundle.gstr1.totals.txval, currency)}</strong></span>
                  <span>CGST: <strong>{fmt(bundle.gstr1.totals.cgst, currency)}</strong></span>
                  <span>SGST/UTGST: <strong>{fmt(bundle.gstr1.totals.sgst + bundle.gstr1.totals.utgst, currency)}</strong></span>
                  <span>IGST: <strong>{fmt(bundle.gstr1.totals.igst, currency)}</strong></span>
                  <span>Cess: <strong>{fmt(bundle.gstr1.totals.cess, currency)}</strong></span>
                  <span>Total: <strong>{fmt(bundle.gstr1.totals.val, currency)}</strong></span>
                </div>
              </div>

              <div className="card" style={{ padding: 12 }}>
                <strong>B2B ({bundle.gstr1.b2b.length} Parties) · B2CL ({bundle.gstr1.b2cl.length}) · B2CS ({bundle.gstr1.b2cs.length}) · EXP ({bundle.gstr1.exp.length}) · CDNR ({bundle.gstr1.cdnr.length}) · CDNUR ({bundle.gstr1.cdnur.length})</strong>
                <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  Commercial credit notes excluded from GST reduction: {bundle.gstr1.commercial_notes.length}.
                  {bundle.gstr1.hsn_bifurcated && ` · HSN Bifurcated (May 2025+): B2B (${bundle.gstr1.hsn_b2b.length}), B2C (${bundle.gstr1.hsn_b2c.length}).`}
                </p>
                <p className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                  Deferred sections (not included): {bundle.gstr1.deferred_sections.join('; ')}.
                </p>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>HSN/SAC</th>
                      <th>UQC</th>
                      <th className="num">Qty</th>
                      <th className="num">Taxable</th>
                      <th className="num">IGST</th>
                      <th className="num">CGST</th>
                      <th className="num">SGST/UTGST</th>
                      <th className="num">Cess</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bundle.gstr1.hsn.length === 0 ? (
                      <tr><td colSpan={8} className="empty-cell">No HSN outward summary records for this period.</td></tr>
                    ) : (
                      bundle.gstr1.hsn.map((h, i) => (
                        <tr key={i}>
                          <td>{h.hsn_sc}</td>
                          <td>{h.uqc}</td>
                          <td className="num">{h.qty}</td>
                          <td className="num">{fmt(h.txval, currency)}</td>
                          <td className="num">{fmt(h.iamt, currency)}</td>
                          <td className="num">{fmt(h.camt, currency)}</td>
                          <td className="num">{fmt(h.samt, currency)}</td>
                          <td className="num">{fmt(h.csamt, currency)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Document Series (Table 13)</th>
                      <th>From</th>
                      <th>To</th>
                      <th className="num">Total</th>
                      <th className="num">Cancelled</th>
                      <th className="num">Net Issued</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bundle.gstr1.doc_iss.length === 0 ? (
                      <tr><td colSpan={6} className="empty-cell">No documents issued in this period.</td></tr>
                    ) : (
                      bundle.gstr1.doc_iss.map((d, i) => (
                        <tr key={i}>
                          <td>{d.doc_type}</td>
                          <td>{d.from_num}</td>
                          <td>{d.to_num}</td>
                          <td className="num">{d.totnum}</td>
                          <td className="num">{d.cancel}</td>
                          <td className="num">{d.net_issue}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'gstr3b' && (
            <div style={{ display: 'grid', gap: 12 }}>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Table 3.1 / Table 4</th>
                      <th>Description</th>
                      <th className="num">Taxable</th>
                      <th className="num">IGST</th>
                      <th className="num">CGST</th>
                      <th className="num">SGST/UTGST</th>
                      <th className="num">Cess</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      bundle.gstr3b.table3_1.a_outward_taxable,
                      bundle.gstr3b.table3_1.b_zero_rated,
                      bundle.gstr3b.table3_1.c_nil_exempt,
                      bundle.gstr3b.table3_1.d_inward_rcm,
                      bundle.gstr3b.table3_1.e_non_gst,
                      bundle.gstr3b.table4.a2_import_services_rcm,
                      bundle.gstr3b.table4.a3_inward_rcm_eligible,
                      bundle.gstr3b.table4.a5_all_other_itc,
                      bundle.gstr3b.table4.b1_permanent_reversals,
                      bundle.gstr3b.table4.b2_other_reversals,
                      bundle.gstr3b.table4.b_itc_reversed,
                      bundle.gstr3b.table4.c_net_itc,
                      bundle.gstr3b.table4.d1_reclaimed_itc,
                      bundle.gstr3b.table4.d2_ineligible_itc,
                    ].map((r) => (
                      <tr key={r.code}>
                        <td><strong>{r.code}</strong></td>
                        <td>{r.description}</td>
                        <td className="num">{fmt(r.txval, currency)}</td>
                        <td className="num">{fmt(r.iamt, currency)}</td>
                        <td className="num">{fmt(r.camt, currency)}</td>
                        <td className="num">{fmt(r.samt, currency)}</td>
                        <td className="num">{fmt(r.csamt, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="card" style={{ padding: 12 }}>
                <strong>Table 6 — Payment of Tax &amp; Cash Ledger Status ({bundle.gstr3b.table6.portal_verification_status} · ITC: {bundle.gstr3b.table4.itc_verification_status})</strong>
                <div style={{ display: 'flex', gap: 18, marginTop: 8, flexWrap: 'wrap', fontSize: 13 }}>
                  <span>Total Liability: <strong>{fmt(bundle.gstr3b.table6.tax_liability.total, currency)}</strong></span>
                  <span>Net Eligible ITC: <strong>{fmt(bundle.gstr3b.table6.eligible_itc.total, currency)}</strong></span>
                  <span>RCM Cash Required: <strong>{fmt(bundle.gstr3b.table6.rcm_cash_required.total, currency)}</strong></span>
                  <span>Cash Ledger Deposits: <strong>{fmt(bundle.gstr3b.table6.cash_ledger_deposits.total, currency)}</strong></span>
                  <span>RCM Offsets Recorded: <strong>{fmt(bundle.gstr3b.table6.rcm_offsets_recorded.total, currency)}</strong></span>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'reconciliation' && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Section</th>
                    <th>Check</th>
                    <th className="num">Books</th>
                    <th className="num">Return</th>
                    <th className="num">Diff</th>
                    <th>Status</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {bundle.reconciliation.map((r, idx) => (
                    <tr key={idx}>
                      <td><strong>{r.section}</strong></td>
                      <td>{r.label}</td>
                      <td className="num">{fmt(r.book_amount, currency)}</td>
                      <td className="num">{fmt(r.return_amount, currency)}</td>
                      <td className="num">{fmt(r.difference, currency)}</td>
                      <td>
                        <span className="badge">
                          {r.status === 'matched' ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />} {r.status}
                        </span>
                      </td>
                      <td style={{ fontSize: 12 }}>{r.notes} (Txns: {r.drill_down_txn_ids.length})</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'gstr2b' && (
            <div style={{ display: 'grid', gap: 12 }}>
              <div className="card" style={{ padding: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <strong>Import Official GSTR-2B JSON ({bundle.period.period_key})</strong>
                    <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      Supports GST Portal GSTR-2B JSON format. Preview before importing; never auto-marks ITC eligible without review.
                    </p>
                  </div>
                  <label className="btn btn-primary" style={{ cursor: 'pointer' }}>
                    <Upload size={14} /> Select GSTR-2B JSON
                    <input
                      type="file"
                      accept=".json,application/json"
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setError(null);
                        setInfoMsg(null);
                        try {
                          const text = await file.text();
                          const prev = await window.billingApi.previewGstr2bJson({
                            raw_json: text,
                            expected_period_key: bundle.period.period_key,
                          });
                          setG2bRawJson(text);
                          setG2bFilename(file.name);
                          setG2bPreview(prev);
                        } catch (err) {
                          setG2bPreview(null);
                          setError(err instanceof Error ? err.message : 'Failed to parse GSTR-2B JSON.');
                        }
                      }}
                    />
                  </label>
                </div>

                {g2bPreview && (
                  <div className="card" style={{ padding: 10, marginTop: 10, background: 'rgba(148,163,184,0.08)' }}>
                    <strong>Import Preview: {g2bFilename}</strong>
                    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, marginTop: 6 }}>
                      <span>GSTIN: <strong>{g2bPreview.gstin}</strong></span>
                      <span>Period: <strong>{g2bPreview.period_key}</strong></span>
                      <span>Docs: <strong>{g2bPreview.total_docs}</strong></span>
                      <span>Duplicates: <strong>{g2bPreview.duplicate_docs}</strong></span>
                      <span>Rejected: <strong>{g2bPreview.rejected_docs}</strong></span>
                      <span>Taxable: <strong>{fmt(g2bPreview.totals.taxable, currency)}</strong></span>
                    </div>
                    {g2bPreview.unsupported_sections.length > 0 && (
                      <div style={{ fontSize: 12, color: '#b45309', marginTop: 4 }}>
                        Unsupported sections skipped: {g2bPreview.unsupported_sections.join(', ')}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 8 }}>
                      <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <input
                          type="checkbox"
                          checked={g2bOverwrite}
                          onChange={(e) => setG2bOverwrite(e.target.checked)}
                        />
                        Supersede existing import for {g2bPreview.period_key}
                      </label>
                      <button
                        className="btn btn-primary"
                        onClick={async () => {
                          setError(null);
                          try {
                            const res = await window.billingApi.importGstr2bJson({
                              raw_json: g2bRawJson,
                              source_filename: g2bFilename,
                              expected_period_key: bundle.period.period_key,
                              overwrite_existing: g2bOverwrite,
                            });
                            setG2bSummary(res.summary);
                            setG2bPreview(null);
                            setInfoMsg(`Imported ${res.import_record.total_docs} GSTR-2B document(s) for ${bundle.period.period_key}.`);
                            await handlePrepare();
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to import GSTR-2B.');
                          }
                        }}
                      >
                        Confirm &amp; Import
                      </button>
                      <button className="btn" onClick={() => setG2bPreview(null)}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>

              {g2bSummary && g2bSummary.imports.length > 0 && (
                <>
                  <div className="card" style={{ padding: 12 }}>
                    <strong>ITC Reconciliation Summary</strong>
                    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12, marginTop: 6 }}>
                      <span>GSTR-2B Total: <strong>{fmt(g2bSummary.itc_summary.imported_gstr2b_itc, currency)}</strong></span>
                      <span>Portal Available: <strong>{fmt(g2bSummary.itc_summary.portal_available_itc, currency)}</strong></span>
                      <span>Portal Unavailable: <strong>{fmt(g2bSummary.itc_summary.portal_unavailable_itc, currency)}</strong></span>
                      <span>IMS Rejected: <strong>{fmt(g2bSummary.itc_summary.ims_rejected_itc, currency)}</strong></span>
                      <span>Books Tax: <strong>{fmt(g2bSummary.itc_summary.book_purchase_tax, currency)}</strong></span>
                      <span>Matched ITC: <strong>{fmt(g2bSummary.itc_summary.matched_itc, currency)}</strong></span>
                      <span>Pending Review: <strong>{fmt(g2bSummary.itc_summary.pending_review_itc, currency)}</strong></span>
                      <span>Claimed: <strong>{fmt(g2bSummary.itc_summary.claimed_itc, currency)}</strong></span>
                      <span>Blocked/Ineligible: <strong>{fmt(g2bSummary.itc_summary.blocked_or_ineligible_itc, currency)}</strong></span>
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <select
                        className="select-input"
                        value={g2bFilter}
                        onChange={(e) => setG2bFilter(e.target.value as 'all' | Gst2bReconStatus)}
                      >
                        <option value="all">All Statuses ({g2bSummary.rows.length})</option>
                        <option value="matched">Matched ({g2bSummary.counts.matched})</option>
                        <option value="matched_with_difference">Matched w/ Diff ({g2bSummary.counts.matched_with_difference})</option>
                        <option value="missing_in_books">Missing in Books ({g2bSummary.counts.missing_in_books})</option>
                        <option value="missing_in_gstr2b">Missing in GSTR-2B ({g2bSummary.counts.missing_in_gstr2b})</option>
                        <option value="possible_match">Possible Match ({g2bSummary.counts.possible_match})</option>
                        <option value="amended_document">Amended ({g2bSummary.counts.amended_document})</option>
                        <option value="ineligible_itc">Ineligible ({g2bSummary.counts.ineligible_itc})</option>
                      </select>
                      <button
                        className="btn"
                        onClick={() => {
                          const csv = [
                            'Status,Section,SupplierGSTIN,DocNo,DocDate,2B_Taxable,Book_Taxable,2B_IGST,2B_CGST,2B_SGST,2B_Cess,Eligibility',
                            ...g2bSummary.rows.map((r) =>
                              `${r.recon_status},${r.section},${r.supplier_gstin},${r.doc_number},${r.doc_date},${r.gstr2b_taxable},${r.book_taxable},${r.gstr2b_igst},${r.gstr2b_cgst},${r.gstr2b_sgst},${r.gstr2b_cess},${r.eligibility_decision}`
                            ),
                          ].join('\n');
                          downloadBlob(`GSTR2B_Recon_${bundle.period.period_key}.csv`, csv, 'text/csv');
                        }}
                      >
                        <Download size={14} /> Export Recon CSV
                      </button>
                    </div>
                  </div>

                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Status</th>
                          <th>Supplier / GSTIN</th>
                          <th>Document</th>
                          <th className="num">2B Taxable</th>
                          <th className="num">Book Taxable</th>
                          <th className="num">Tax Diff</th>
                          <th>ITC Eligibility Decision</th>
                        </tr>
                      </thead>
                      <tbody>
                        {g2bSummary.rows
                          .filter((r) => g2bFilter === 'all' || r.recon_status === g2bFilter)
                          .map((r) => (
                            <tr key={r.id}>
                              <td>
                                <span className="badge">{r.recon_status}</span>
                                {r.ims_status !== 'not_specified' && (
                                  <div className="muted" style={{ fontSize: 10, marginTop: 2 }}>
                                    IMS: {r.ims_status} ({r.portal_itc_category})
                                  </div>
                                )}
                                {r.recon_status === 'possible_match' && r.candidate_txn_ids.length > 0 && (
                                  <button
                                    className="btn"
                                    style={{ padding: '2px 6px', fontSize: 10, marginTop: 4 }}
                                    onClick={async () => {
                                      try {
                                        const updated = await window.billingApi.confirmGstr2bMatch(r.id, r.candidate_txn_ids[0]);
                                        setG2bSummary(updated);
                                        await handlePrepare();
                                      } catch (err) {
                                        setError(err instanceof Error ? err.message : 'Failed to confirm match.');
                                      }
                                    }}
                                  >
                                    Confirm Match #{r.candidate_txn_ids[0]}
                                  </button>
                                )}
                              </td>
                              <td style={{ fontSize: 12 }}>
                                <div>{r.supplier_name || '—'}</div>
                                <div className="muted">{r.supplier_gstin}</div>
                              </td>
                              <td style={{ fontSize: 12 }}>
                                <div>{r.section.toUpperCase()} · {r.doc_number}</div>
                                <div className="muted">{r.doc_date}</div>
                              </td>
                              <td className="num">{fmt(r.gstr2b_taxable, currency)}</td>
                              <td className="num">{fmt(r.book_taxable, currency)}</td>
                              <td className="num">{fmt(r.igst_diff + r.cgst_diff + r.sgst_diff + r.cess_diff, currency)}</td>
                              <td>
                                <select
                                  className="select-input"
                                  value={r.eligibility_decision}
                                  onChange={async (e) => {
                                    const dec = e.target.value as ItcEligibilityDecision;
                                    try {
                                      const updated = await window.billingApi.setGstr2bEligibility({
                                        recon_id: r.id,
                                        decision: dec,
                                        reason: `Reviewed in UI (${dec})`,
                                        claimed_in_period: bundle.period.period_key,
                                      });
                                      setG2bSummary(updated);
                                      await handlePrepare();
                                    } catch (err) {
                                      setError(err instanceof Error ? err.message : 'Failed to update eligibility.');
                                    }
                                  }}
                                >
                                  <option value="pending_review">Pending Review</option>
                                  <option value="eligible">Potentially Eligible</option>
                                  <option value="claimed">Claimed in Period</option>
                                  <option value="blocked_17_5">Blocked u/s 17(5)</option>
                                  <option value="ineligible">Ineligible</option>
                                  <option value="reversed">Reversed</option>
                                </select>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}

      {preps.length > 0 && (
        <div className="card" style={{ padding: 12, marginTop: 14 }}>
          <strong>Prepared Return History</strong>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6, fontSize: 12 }}>
            {preps.map((p) => (
              <span key={p.id} className="badge">
                {p.return_type} · {p.period_key} · {p.status}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
