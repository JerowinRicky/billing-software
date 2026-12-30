const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { computeGstinCheckDigit } = require('../dist-electron/shared/gst');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.3.4.2: Amendment Matching, ITC Accounting Reconciliation, Rule 37 vs 37A & GSTR-3B Reversal/Reclaim', async () => {
  const tmpDir = makeTmpDir('billing-p8342-');
  try {
    let dm = await DatabaseManager.create(tmpDir);
    const active = dm.getActiveCompany();
    const compGstin = '29AABCU9603R1Z' + computeGstinCheckDigit('29AABCU9603R1Z');
    dm.updateCompany({ id: active.id, gst_registration_type: 'regular', gstin: compGstin, state_code: '29' });

    const suppGstin = '29AAACR5055K1Z' + computeGstinCheckDigit('29AAACR5055K1Z');
    const supp = dm.masters.saveParty({ name: 'KA Vendor', type: 'supplier', state_code: '29', gstin: suppGstin });
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const item = dm.masters.saveItem({
      type: 'product',
      name: 'RM',
      sale_price: 2000,
      purchase_price: 1000,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });

    // Original purchase in Nov 2026: INV-NOV-10 (10000 + 1800 GST)
    const novPur = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-NOV-10',
      txn_date: '2026-11-10',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'RM', qty: 10, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1800, line_total: 11800 }],
    });

    // Purchase in Dec 2026 missing in GSTR-2B -> supplier_filing_evidence must be requires_manual_verification (never auto-Rule 37A!)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-DEC-UNFILED',
      txn_date: '2026-12-05',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'RM', qty: 2, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 360, line_total: 2360 }],
    });

    // Dec 2026 GSTR-2B contains B2BA amending INV-NOV-10 -> INV-NOV-10A (10000 + 1800) + 1 IMS-rejected doc
    const payload = {
      data: {
        gstin: compGstin,
        rtnprd: '122026',
        gendt: '14-01-2027',
        docdata: {
          b2ba: [
            {
              ctin: suppGstin,
              trdnm: 'KA Vendor',
              inv: [
                {
                  inum: 'INV-NOV-10A',
                  org_inum: 'INV-NOV-10',
                  org_idt: '10-11-2026',
                  idt: '10-12-2026',
                  val: 11800,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, cgst: 900, sgst: 900, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
              ],
            },
          ],
          docRejdata: {
            b2b: [
              {
                ctin: suppGstin,
                trdnm: 'KA Vendor',
                inv: [
                  {
                    inum: 'INV-REJ-IMS',
                    idt: '12-12-2026',
                    val: 1180,
                    rsn: 'IMS rejected',
                    itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, cgst: 90, sgst: 90, igst: 0, cess: 0 } }],
                  },
                ],
              },
            ],
          },
        },
      },
    };

    const res = dm.gstr2b.importGstr2bJson({
      raw_json: JSON.stringify(payload),
      source_filename: 'GSTR2B_DEC26_8342.json',
      expected_period_key: '2026-12',
    });

    const amdRow = res.summary.rows.find((r) => r.doc_number === 'INV-NOV-10A');
    assert.equal(amdRow.recon_status, 'amended_document');
    assert.equal(amdRow.purchase_txn_id, novPur.id); // Matched via orig_doc_number!
    assert.equal(amdRow.supplier_filing_evidence, 'present_in_gstr2b');

    const unfiledRow = res.summary.rows.find((r) => r.doc_number === 'INV-DEC-UNFILED');
    assert.equal(unfiledRow.recon_status, 'missing_in_gstr2b');
    assert.equal(unfiledRow.supplier_filing_evidence, 'requires_manual_verification');

    const rejRow = res.summary.rows.find((r) => r.doc_number === 'INV-REJ-IMS');
    assert.equal(rejRow.supplier_filing_evidence, 'requires_manual_verification');
    assert.equal(rejRow.recon_status, 'ineligible_itc');

    // Claim in Dec 2026, Reverse u/s Rule 37A in Jan 2027, Reclaim in Feb 2027
    dm.gstr2b.recordItcClaim({
      recon_id: amdRow.id,
      period_key: '2026-12',
      action_type: 'claim',
      igst_amount: 0,
      cgst_amount: 900,
      sgst_amount: 900,
      cess_amount: 0,
      reason: 'Claimed per GSTR-2B',
      rule_ref: 'Sec 16(2)',
    });
    dm.gstr2b.recordItcClaim({
      recon_id: amdRow.id,
      period_key: '2027-01',
      action_type: 'reversal',
      igst_amount: 0,
      cgst_amount: 900,
      sgst_amount: 900,
      cess_amount: 0,
      reason: 'Supplier GSTR-3B not filed by Nov 30',
      rule_ref: 'Rule 37A',
    });
    dm.gstr2b.recordItcClaim({
      recon_id: amdRow.id,
      period_key: '2027-02',
      action_type: 'reclaim',
      igst_amount: 0,
      cgst_amount: 900,
      sgst_amount: 900,
      cess_amount: 0,
      reason: 'Supplier subsequently filed GSTR-3B',
      rule_ref: 'Rule 37A',
    });

    // GSTR-3B Jan 2027 reflects Rule 37A reversal in Table 4(B); Feb 2027 reflects reclaim in Table 4(A)(5)
    const jan3b = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2027, month_or_quarter: 1 }, true);
    assert.equal(jan3b.gstr3b.table4.b_itc_reversed.camt + jan3b.gstr3b.table4.b_itc_reversed.samt, 1800);
    const feb3b = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2027, month_or_quarter: 2 }, true);
    assert.equal(feb3b.gstr3b.table4.a5_all_other_itc.camt + feb3b.gstr3b.table4.a5_all_other_itc.samt, 1800);

    // ITC Accounting Reconciliation Report
    const recon = dm.gstr2b.getItcAccountingReconciliation();
    assert.equal(recon.portal_available_itc, 1800);
    assert.equal(recon.ims_rejected_itc, 180);
    assert.equal(recon.reversed_itc, 1800);
    assert.equal(recon.reclaimed_itc, 1800);
    assert.equal(recon.remaining_unclaimed_itc, 0);
    assert.equal(recon.input_gst_ledger_balance, 2160); // 1800 (Nov) + 360 (Dec unfiled)
    assert.equal(recon.ledger_vs_claimed_difference, 360);
    assert.equal(recon.discrepancies.length, 1);

    // GST compliance diagnostics + core diagnostics
    const gstDiag = dm.reports.getGstComplianceDiagnostics();
    assert.equal(gstDiag.overall_status, 'passed', JSON.stringify(gstDiag.checks));
    const coreDiag = dm.reports.getReconciliationDiagnostics();
    assert.equal(coreDiag.overall_status, 'passed', JSON.stringify(coreDiag.checks));

    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
