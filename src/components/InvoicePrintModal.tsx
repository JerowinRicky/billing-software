import { useEffect, useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import QRCode from 'qrcode';
import {
  buildUpiPaymentUri,
  getInvoiceGstBreakdown,
  numberToIndianWords,
  type PrintLayout,
} from '@shared/invoicePrint';
import type { BankAccount, Company, TransactionDetail } from '@shared/types';

interface InvoicePrintModalProps {
  company: Company;
  detail: TransactionDetail;
  onClose: () => void;
}

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

const TITLES: Record<string, string> = {
  sale: 'TAX INVOICE',
  purchase: 'PURCHASE BILL',
  estimate: 'ESTIMATE / QUOTATION',
  proforma: 'PROFORMA INVOICE',
  sale_order: 'SALE ORDER',
  purchase_order: 'PURCHASE ORDER',
  delivery_challan: 'DELIVERY CHALLAN',
  sale_return: 'CREDIT NOTE (SALE RETURN)',
  purchase_return: 'DEBIT NOTE (PURCHASE RETURN)',
  credit_note: 'CREDIT NOTE',
  debit_note: 'DEBIT NOTE',
  payment_in: 'PAYMENT RECEIPT',
  payment_out: 'PAYMENT VOUCHER',
  expense: 'EXPENSE VOUCHER',
};

function getPaymentStatusLabel(detail: TransactionDetail): string {
  if (detail.status === 'cancelled') return 'CANCELLED / REVERSED';
  if (
    detail.txn_type === 'sale_order' ||
    detail.txn_type === 'purchase_order' ||
    detail.txn_type === 'delivery_challan' ||
    detail.txn_type === 'estimate' ||
    detail.txn_type === 'proforma'
  ) {
    if (detail.status === 'draft') return 'DRAFT';
    if (detail.status === 'completed' || detail.status === 'converted') return 'COMPLETED';
    if (detail.status === 'partial') return 'PARTIAL';
    return detail.txn_type === 'delivery_challan' ? 'DELIVERED' : 'OPEN';
  }
  if (detail.status === 'paid' || detail.balance_due === 0) return 'PAID';
  if (detail.paid_amount > 0) return 'PARTIALLY PAID';
  return 'UNPAID';
}

export function InvoicePrintModal({ company, detail, onClose }: InvoicePrintModalProps) {
  const [layout, setLayout] = useState<PrintLayout>('a4');
  const [bank, setBank] = useState<BankAccount | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [pdfMessage, setPdfMessage] = useState<string | null>(null);

  const gst = getInvoiceGstBreakdown(company, detail);
  const statusLabel = getPaymentStatusLabel(detail);

  useEffect(() => {
    void window.billingApi.listBankAccounts().then((list) => {
      const chosen = list.find((b) => b.is_default) ?? list[0] ?? null;
      setBank(chosen);
    });
  }, []);

  useEffect(() => {
    const isPayableDoc =
      detail.txn_type === 'sale' || detail.txn_type === 'purchase' || detail.txn_type === 'proforma';
    const upiUri =
      isPayableDoc && bank?.upi_id && detail.balance_due > 0 && detail.status !== 'cancelled'
        ? buildUpiPaymentUri({
            upiId: bank.upi_id,
            payeeName: company.name,
            amount: detail.balance_due,
            txnRef: detail.txn_number,
          })
        : null;

    if (!upiUri) {
      setQrDataUrl(null);
      return;
    }

    void QRCode.toDataURL(upiUri, { width: 140, margin: 1 })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(null));
  }, [bank, company.name, detail.balance_due, detail.status, detail.txn_number]);

  const handleExportPdf = async () => {
    const res = await window.billingApi.exportCurrentPdf(detail.txn_number);
    if (res.saved && res.filePath) {
      setPdfMessage(`Saved PDF to ${res.filePath}`);
    }
  };

  const pageCss =
    layout === '58mm'
      ? '@page { size: 58mm auto; margin: 2mm; }'
      : layout === '80mm'
        ? '@page { size: 80mm auto; margin: 3mm; }'
        : '@page { size: A4; margin: 12mm; }';

  return (
    <div className="modal-backdrop print-root" onClick={onClose}>
      <style>{pageCss}</style>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header no-print">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <strong>Print &amp; PDF Preview — {detail.txn_number}</strong>
            <div style={{ display: 'inline-flex', gap: 4 }}>
              <button
                type="button"
                className={`btn ${layout === 'a4' ? 'btn-primary' : ''}`}
                onClick={() => setLayout('a4')}
              >
                A4
              </button>
              <button
                type="button"
                className={`btn ${layout === '80mm' ? 'btn-primary' : ''}`}
                onClick={() => setLayout('80mm')}
              >
                80mm Thermal
              </button>
              <button
                type="button"
                className={`btn ${layout === '58mm' ? 'btn-primary' : ''}`}
                onClick={() => setLayout('58mm')}
              >
                58mm Thermal
              </button>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => void handleExportPdf()}>
              <Download size={15} /> Save PDF
            </button>
            <button className="btn btn-primary" onClick={() => window.print()}>
              <Printer size={15} /> Print
            </button>
            <button className="btn" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        {pdfMessage && (
          <div
            className="no-print"
            style={{
              background: '#dcfce7',
              color: '#166534',
              padding: '8px 12px',
              borderRadius: 8,
              fontSize: 13,
              marginBottom: 12,
            }}
          >
            {pdfMessage}
          </div>
        )}

        <div className={`invoice-paper layout-${layout}`}>
          {detail.status === 'cancelled' && (
            <div className="cancelled-banner">CANCELLED / REVERSED DOCUMENT</div>
          )}

          {layout === 'a4' ? (
            <>
              <div className="invoice-head">
                <div>
                  <h2 style={{ margin: 0, fontSize: 20 }}>{company.name}</h2>
                  {company.address && <div className="inv-muted">{company.address}</div>}
                  <div className="inv-muted">
                    {company.gstin ? `GSTIN: ${company.gstin}` : 'Unregistered'}
                    {company.state_code ? ` · State: ${company.state_code}` : ''}
                    {company.phone ? ` · Ph: ${company.phone}` : ''}
                    {company.email ? ` · ${company.email}` : ''}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 800, fontSize: 16, color: '#e11d48' }}>
                    {detail.txn_type === 'sale' && company.gst_registration_type === 'composition'
                      ? 'BILL OF SUPPLY'
                      : detail.txn_type === 'sale' && company.gst_registration_type === 'unregistered'
                        ? 'BILL / INVOICE'
                        : TITLES[detail.txn_type] || detail.txn_type.toUpperCase()}
                  </div>
                  {detail.txn_type === 'sale' && company.gst_registration_type === 'composition' && (
                    <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                      Composition taxable person, not eligible to collect tax on supplies
                    </div>
                  )}
                  <div style={{ fontSize: 13, marginTop: 4 }}>
                    <strong>No:</strong> {detail.txn_number}
                  </div>
                  <div style={{ fontSize: 13 }}>
                    <strong>Date:</strong> {detail.txn_date}
                  </div>
                  {detail.due_date && (
                    <div style={{ fontSize: 13 }}>
                      <strong>Due Date:</strong> {detail.due_date}
                    </div>
                  )}
                  <div style={{ fontSize: 12, marginTop: 2 }}>
                    <span className="badge">{statusLabel}</span>
                    {detail.is_rcm && (
                      <span className="badge" style={{ marginLeft: 4 }}>
                        REVERSE CHARGE (RCM)
                      </span>
                    )}
                    {detail.export_type && (
                      <span className="badge" style={{ marginLeft: 4 }}>
                        {detail.export_type.replace('_', ' ').toUpperCase()} (
                        {detail.export_gst_mode === 'igst_paid' ? 'IGST PAID' : 'LUT/BOND'})
                      </span>
                    )}
                  </div>
                  {detail.shipping_bill_no && (
                    <div style={{ fontSize: 11, marginTop: 2, color: '#475569' }}>
                      Shipping Bill: {detail.shipping_bill_no}
                      {detail.shipping_bill_date ? ` (${detail.shipping_bill_date})` : ''}
                      {detail.export_currency && detail.export_currency !== 'INR'
                        ? ` · ${detail.export_currency} @ ${detail.exchange_rate}`
                        : ''}
                    </div>
                  )}
                </div>
              </div>

              <div className="invoice-party">
                <div>
                  <div className="inv-label">Bill To</div>
                  <div style={{ fontWeight: 700 }}>{detail.party_name || 'Walk-in / Cash'}</div>
                  {detail.party_address && <div className="inv-muted">{detail.party_address}</div>}
                  {detail.party_gstin && (
                    <div className="inv-muted">
                      GSTIN: {detail.party_gstin}
                      {detail.party_state_code ? ` (State ${detail.party_state_code})` : ''}
                    </div>
                  )}
                  {detail.party_shipping_address && (
                    <div className="inv-muted" style={{ marginTop: 4 }}>
                      <strong>Ship To:</strong> {detail.party_shipping_address}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="inv-label">Place of Supply / Tax Mode</div>
                  <div style={{ fontWeight: 600 }}>
                    {(detail.place_of_supply_state_code || detail.party_state_code)
                      ? `State ${detail.place_of_supply_state_code || detail.party_state_code} · `
                      : ''}
                    {gst.isInterState
                      ? 'Inter-State (IGST)'
                      : gst.isUtgst
                        ? 'Intra-State (CGST + UTGST)'
                        : 'Intra-State (CGST + SGST)'}
                  </div>
                </div>
              </div>

              <table className="data-table" style={{ marginTop: 12 }}>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Item / Description</th>
                    <th>HSN</th>
                    <th className="num">Qty</th>
                    <th className="num">Rate</th>
                    <th className="num">Taxable</th>
                    <th className="num">GST</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.items.map((line, idx) => {
                    const taxable = Math.round((line.line_total - line.tax_amount) * 100) / 100;
                    return (
                      <tr key={line.id}>
                        <td>{idx + 1}</td>
                        <td>{line.item_name || line.description}</td>
                        <td>{line.hsn_sac || '—'}</td>
                        <td className="num">
                          {line.qty} {line.unit || ''}
                        </td>
                        <td className="num">{formatMoney(line.unit_price, company.currency)}</td>
                        <td className="num">{formatMoney(taxable, company.currency)}</td>
                        <td className="num">
                          {formatMoney(line.tax_amount, company.currency)}
                          {line.tax_rate_percent !== undefined ? ` (${line.tax_rate_percent}%)` : ''}
                        </td>
                        <td className="num">{formatMoney(line.line_total, company.currency)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <div className="invoice-totals">
                <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
                  <div style={{ fontSize: 12 }}>
                    <strong>Amount in Words:</strong> {numberToIndianWords(detail.total_amount)}
                  </div>
                  {bank && (
                    <div style={{ fontSize: 12, color: '#334155', display: 'flex', gap: 12, alignItems: 'center' }}>
                      {qrDataUrl && (
                        <img
                          src={qrDataUrl}
                          alt="UPI Payment QR"
                          style={{ width: 92, height: 92, border: '1px solid #e2e8f0', borderRadius: 4 }}
                        />
                      )}
                      <div>
                        <div className="inv-label">Bank &amp; UPI Details</div>
                        <div>
                          <strong>{bank.bank_name || bank.account_name}</strong>
                        </div>
                        {bank.account_number && <div>A/c: {bank.account_number}</div>}
                        {bank.ifsc && <div>IFSC: {bank.ifsc}</div>}
                        {bank.upi_id && <div>UPI: {bank.upi_id}</div>}
                      </div>
                    </div>
                  )}
                  {detail.notes && (
                    <div style={{ fontSize: 12, color: '#475569' }}>
                      <strong>Notes:</strong> {detail.notes}
                    </div>
                  )}
                </div>

                <div className="totals-box">
                  <div className="meta-row">
                    <span className="meta-key">Taxable Value</span>
                    <span>{formatMoney(gst.taxableValue, company.currency)}</span>
                  </div>
                  {gst.isInterState ? (
                    <div className="meta-row">
                      <span className="meta-key">IGST</span>
                      <span>{formatMoney(gst.igst, company.currency)}</span>
                    </div>
                  ) : (
                    <>
                      <div className="meta-row">
                        <span className="meta-key">CGST</span>
                        <span>{formatMoney(gst.cgst, company.currency)}</span>
                      </div>
                      <div className="meta-row">
                        <span className="meta-key">{gst.isUtgst ? 'UTGST' : 'SGST'}</span>
                        <span>{formatMoney(gst.isUtgst ? gst.utgst : gst.sgst, company.currency)}</span>
                      </div>
                    </>
                  )}
                  {(detail.cess_amount ?? 0) > 0 && (
                    <div className="meta-row">
                      <span className="meta-key">Compensation Cess</span>
                      <span>{formatMoney(detail.cess_amount ?? 0, company.currency)}</span>
                    </div>
                  )}
                  {detail.discount_amount > 0 && (
                    <div className="meta-row">
                      <span className="meta-key">Discount</span>
                      <span>-{formatMoney(detail.discount_amount, company.currency)}</span>
                    </div>
                  )}
                  {detail.round_off !== 0 && (
                    <div className="meta-row">
                      <span className="meta-key">Round Off</span>
                      <span>{formatMoney(detail.round_off, company.currency)}</span>
                    </div>
                  )}
                  <div className="meta-row" style={{ fontSize: 15, fontWeight: 700 }}>
                    <span>Grand Total</span>
                    <span>{formatMoney(detail.total_amount, company.currency)}</span>
                  </div>
                  <div className="meta-row">
                    <span className="meta-key">Paid</span>
                    <span>{formatMoney(detail.paid_amount, company.currency)}</span>
                  </div>
                  <div className="meta-row" style={{ fontWeight: 700 }}>
                    <span className="meta-key">Balance Due</span>
                    <span>{formatMoney(detail.balance_due, company.currency)}</span>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="thermal-body">
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontWeight: 700, fontSize: layout === '58mm' ? 13 : 15 }}>
                  {company.name}
                </div>
                {company.address && <div>{company.address}</div>}
                {company.phone && <div>Ph: {company.phone}</div>}
                {company.gstin && <div>GSTIN: {company.gstin}</div>}
                <div className="thermal-divider" />
                <div style={{ fontWeight: 700 }}>
                  {TITLES[detail.txn_type] || detail.txn_type.toUpperCase()}
                </div>
              </div>

              <div className="thermal-row">
                <span>No: {detail.txn_number}</span>
                <span>{detail.txn_date}</span>
              </div>
              {detail.due_date && (
                <div className="thermal-row">
                  <span>Due Date:</span>
                  <span>{detail.due_date}</span>
                </div>
              )}
              <div>Party: {detail.party_name || 'Walk-in'}</div>
              {detail.party_gstin && <div>GSTIN: {detail.party_gstin}</div>}
              <div className="thermal-divider" />

              {detail.items.map((line) => (
                <div key={line.id} style={{ marginBottom: 4 }}>
                  <div style={{ fontWeight: 600 }}>{line.item_name || line.description}</div>
                  <div className="thermal-row">
                    <span>
                      {line.qty} {line.unit || ''} x {formatMoney(line.unit_price, company.currency)}
                      {layout === '80mm' && line.tax_amount > 0
                        ? ` (+GST ${formatMoney(line.tax_amount, company.currency)})`
                        : ''}
                    </span>
                    <span>{formatMoney(line.line_total, company.currency)}</span>
                  </div>
                </div>
              ))}

              <div className="thermal-divider" />
              <div className="thermal-row">
                <span>Taxable</span>
                <span>{formatMoney(gst.taxableValue, company.currency)}</span>
              </div>
              {gst.isInterState ? (
                <div className="thermal-row">
                  <span>IGST</span>
                  <span>{formatMoney(gst.igst, company.currency)}</span>
                </div>
              ) : (
                <>
                  <div className="thermal-row">
                    <span>CGST</span>
                    <span>{formatMoney(gst.cgst, company.currency)}</span>
                  </div>
                  <div className="thermal-row">
                    <span>SGST</span>
                    <span>{formatMoney(gst.sgst, company.currency)}</span>
                  </div>
                </>
              )}
              <div className="thermal-row" style={{ fontWeight: 700, fontSize: layout === '58mm' ? 12 : 13 }}>
                <span>TOTAL ({statusLabel})</span>
                <span>{formatMoney(detail.total_amount, company.currency)}</span>
              </div>
              <div className="thermal-row">
                <span>Paid</span>
                <span>{formatMoney(detail.paid_amount, company.currency)}</span>
              </div>
              <div className="thermal-row" style={{ fontWeight: 700 }}>
                <span>Balance</span>
                <span>{formatMoney(detail.balance_due, company.currency)}</span>
              </div>

              {qrDataUrl && (
                <div style={{ textAlign: 'center', marginTop: 8 }}>
                  <img
                    src={qrDataUrl}
                    alt="UPI Payment QR"
                    style={{ width: layout === '58mm' ? 88 : 110, height: layout === '58mm' ? 88 : 110 }}
                  />
                  <div>Scan to Pay ({bank?.upi_id})</div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
