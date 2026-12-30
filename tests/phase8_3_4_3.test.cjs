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

test('Phase 8.3.4.3: Supplier Filing Evidence, Cross-FY Amendment Matching, GSTR-3B 4(B)(1)/4(B)(2)/4(D)(1) & ITC Ledger Bridge', async () => {
  const tmpDir = makeTmpDir('billing-p8343-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const active = dm.getActiveCompany();
    dm.getDb().run("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('fy_aware_numbering', 'true')");
    const compGstin = '29AABCU9603R1Z' + computeGstinCheckDigit('29AABCU9603R1Z');
    dm.updateCompany({ id: active.id, gst_registration_type: 'regular', gstin: compGstin, state_code: '29' });

    const supp1Gstin = '29AAACR5055K1Z' + computeGstinCheckDigit('29AAACR5055K1Z');
    const supp2Gstin = '27AABCS1429B1Z' + computeGstinCheckDigit('27AABCS1429B1Z');
    const supp1 = dm.masters.saveParty({ name: 'KA Vendor 1', type: 'supplier', state_code: '29', gstin: supp1Gstin });
    const supp2 = dm.masters.saveParty({ name: 'MH Vendor 2', type: 'supplier', state_code: '27', gstin: supp2Gstin });
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const item = dm.masters.saveItem({
      type: 'product',
      name: 'RM-8343',
      sale_price: 2000,
      purchase_price: 1000,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });

    // 1. March 2026 (FY 2025-26) original purchase INV-001 from supp1 (10000 + 1800 CGST/SGST)
    const marPur1 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-001',
      txn_date: '2026-03-20',
      party_id: supp1.id,
      items: [{ item_id: item.id, description: 'RM', qty: 10, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1800, line_total: 11800 }],
    });

    // Same invoice number INV-001 in April 2026 (FY 2026-27) from supp1 AND from supp2 (IGST)
    const aprPur1 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-001',
      txn_date: '2026-04-05',
      party_id: supp1.id,
      items: [{ item_id: item.id, description: 'RM', qty: 5, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 900, line_total: 5900 }],
    });
    const aprPur2 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-MH-001',
      txn_date: '2026-04-10',
      party_id: supp2.id,
      items: [{ item_id: item.id, description: 'RM', qty: 10, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1800, line_total: 11800 }],
    });

    // Purchase return in April 2026 from supp1 (reduces book ITC by 180: 90 CGST + 90 SGST)
    dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_number: 'PR-APR-01',
      txn_date: '2026-04-18',
      party_id: supp1.id,
      items: [{ item_id: item.id, description: 'RM', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
    });

    // RCM purchase in April 2026 (10000 + 1800 IGST) discharged via Cash Ledger in April 2026
    const rcmPur = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'RCM-APR-01',
      txn_date: '2026-04-12',
      party_id: supp2.id,
      is_rcm: true,
      rcm_rule_code: 'RCM-GTA-5',
      rcm_itc_eligible: true,
      items: [{ item_id: item.id, description: 'RM', qty: 10, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1800, line_total: 11800 }],
    });
    const cashAccId = dm.journal.getAccountIdByName('Cash in Hand');
    dm.transactions.depositGstCashLedger({
      deposit_date: '2026-04-20',
      account_id: cashAccId,
      challan_no: 'PMT06-8343',
      igst_amount: 1800,
    });
    dm.transactions.offsetRcmLiability({
      transaction_id: rcmPur.id,
      offset_date: '2026-04-21',
      tax_period: '2026-04',
      amount: 1800,
      reference_no: 'GSTR3B-APR-RCM',
    });

    // Import March 2026 GSTR-2B containing INV-001 (FY 2025-26) and claim it in 2026-03
    const mar2b = {
      data: {
        gstin: compGstin,
        rtnprd: '032026',
        gendt: '14-04-2026',
        docdata: {
          b2b: [
            {
              ctin: supp1Gstin,
              trdnm: 'KA Vendor 1',
              inv: [
                {
                  inum: 'INV-001',
                  idt: '20-03-2026',
                  val: 11800,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, cgst: 900, sgst: 900, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
              ],
            },
          ],
        },
      },
    };
    const marRes = dm.gstr2b.importGstr2bJson({
      raw_json: JSON.stringify(mar2b),
      source_filename: 'GSTR2B_032026.json',
      expected_period_key: '2026-03',
    });
    const marRow = marRes.summary.rows.find((r) => r.doc_number === 'INV-001');
    assert.equal(marRow.purchase_txn_id, marPur1.id);
    assert.equal(marRow.supplier_filing_evidence, 'present_in_gstr2b');

    dm.gstr2b.recordItcClaim({
      recon_id: marRow.id,
      period_key: '2026-03',
      action_type: 'claim',
      igst_amount: 0,
      cgst_amount: 900,
      sgst_amount: 900,
      cess_amount: 0,
      reason: 'Claimed in Mar 2026',
      rule_ref: 'Sec 16',
    });

    // Import April 2026 GSTR-2B with:
    // - B2BA amending Mar INV-001 -> INV-001A (cross-FY!)
    // - B2B INV-001 from supp1 (Apr) and INV-001 from supp2 (Apr)
    // - Duplicate B2BA INV-001A in same file (flagged duplicate_in_gstr2b)
    // - CDNR credit note PR-APR-01 from supp1
    // - 1 IMS-rejected doc (supplier_filing_evidence = requires_manual_verification)
    const apr2b = {
      data: {
        gstin: compGstin,
        rtnprd: '042026',
        gendt: '14-05-2026',
        docdata: {
          b2ba: [
            {
              ctin: supp1Gstin,
              trdnm: 'KA Vendor 1',
              inv: [
                {
                  inum: 'INV-001A',
                  org_inum: 'INV-001',
                  org_idt: '20-03-2026',
                  idt: '15-04-2026',
                  val: 11800,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, cgst: 900, sgst: 900, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
                {
                  inum: 'INV-001A',
                  org_inum: 'INV-001',
                  org_idt: '20-03-2026',
                  idt: '15-04-2026',
                  val: 11800,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, cgst: 900, sgst: 900, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
              ],
            },
          ],
          b2b: [
            {
              ctin: supp1Gstin,
              trdnm: 'KA Vendor 1',
              inv: [
                {
                  inum: 'INV-001',
                  idt: '05-04-2026',
                  val: 5900,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 5000, cgst: 450, sgst: 450, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
              ],
            },
            {
              ctin: supp2Gstin,
              trdnm: 'MH Vendor 2',
              inv: [
                {
                  inum: 'INV-001',
                  idt: '10-04-2026',
                  val: 11800,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, cgst: 0, sgst: 0, igst: 1800, cess: 0 }, itcavl: 'Y' }],
                },
              ],
            },
          ],
          cdnr: [
            {
              ctin: supp1Gstin,
              trdnm: 'KA Vendor 1',
              nt: [
                {
                  nt_num: 'PR-APR-01',
                  nt_dt: '18-04-2026',
                  ntty: 'C',
                  val: 1180,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, cgst: 90, sgst: 90, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
              ],
            },
          ],
          docRejdata: {
            b2b: [
              {
                ctin: supp2Gstin,
                trdnm: 'MH Vendor 2',
                inv: [
                  {
                    inum: 'INV-IMS-REJ',
                    idt: '19-04-2026',
                    val: 1180,
                    rsn: 'IMS rejected',
                    itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, cgst: 0, sgst: 0, igst: 180, cess: 0 } }],
                  },
                ],
              },
            ],
          },
        },
      },
    };

    const aprRes = dm.gstr2b.importGstr2bJson({
      raw_json: JSON.stringify(apr2b),
      source_filename: 'GSTR2B_042026.json',
      expected_period_key: '2026-04',
    });

    // Repeated import of exact same file is rejected
    assert.throws(
      () =>
        dm.gstr2b.importGstr2bJson({
          raw_json: JSON.stringify(apr2b),
          source_filename: 'GSTR2B_042026_DUP.json',
          expected_period_key: '2026-04',
        }),
      /Duplicate GSTR-2B file import rejected/i
    );

    const amdRow = aprRes.summary.rows.find((r) => r.doc_number === 'INV-001A' && r.recon_status === 'amended_document');
    const dupAmdRow = aprRes.summary.rows.find((r) => r.doc_number === 'INV-001A' && r.recon_status === 'duplicate_in_gstr2b');
    const aprS1Row = aprRes.summary.rows.find((r) => r.doc_number === 'INV-001' && r.supplier_gstin === supp1Gstin);
    const aprS2Row = aprRes.summary.rows.find((r) => r.doc_number === 'INV-001' && r.supplier_gstin === supp2Gstin);
    const imsRejRow = aprRes.summary.rows.find((r) => r.doc_number === 'INV-IMS-REJ');

    assert.ok(amdRow);
    assert.equal(amdRow.purchase_txn_id, marPur1.id); // Cross-FY matched March purchase, NOT April INV-001!
    assert.ok(dupAmdRow);
    assert.equal(aprS1Row.purchase_txn_id, aprPur1.id);
    // Same invoice number INV-001 from supp2 must NOT false-match supp1's INV-001
    assert.equal(aprS2Row.purchase_txn_id, null);
    dm.gstr2b.confirmGstr2bMatch(aprS2Row.id, aprPur2.id);
    assert.equal(imsRejRow.supplier_filing_evidence, 'requires_manual_verification');

    // Duplicate claim on already-claimed March purchase via April amendment row must be blocked
    assert.throws(
      () =>
        dm.gstr2b.recordItcClaim({
          recon_id: amdRow.id,
          period_key: '2026-04',
          action_type: 'claim',
          igst_amount: 0,
          cgst_amount: 900,
          sgst_amount: 900,
          cess_amount: 0,
          reason: 'Duplicate claim via amendment',
          rule_ref: 'Sec 16',
        }),
      /Duplicate ITC claim prevented/i
    );

    // Claim Apr supp1 (450 CGST + 450 SGST) & supp2 (1800 IGST) in 2026-04
    dm.gstr2b.recordItcClaim({
      recon_id: aprS1Row.id,
      period_key: '2026-04',
      action_type: 'claim',
      igst_amount: 0,
      cgst_amount: 450,
      sgst_amount: 450,
      cess_amount: 0,
      reason: 'Apr purchase claim',
      rule_ref: 'Sec 16',
    });
    dm.gstr2b.recordItcClaim({
      recon_id: aprS2Row.id,
      period_key: '2026-04',
      action_type: 'claim',
      igst_amount: 1800,
      cgst_amount: 0,
      sgst_amount: 0,
      cess_amount: 0,
      reason: 'Apr IGST purchase claim',
      rule_ref: 'Sec 16',
    });

    // Permanent reversal u/s Rule 42/43 on aprS1Row (100 CGST + 100 SGST) in 2026-05 -> Table 4(B)(1), CANNOT be reclaimed
    dm.gstr2b.recordItcClaim({
      recon_id: aprS1Row.id,
      period_key: '2026-05',
      action_type: 'reversal',
      igst_amount: 0,
      cgst_amount: 100,
      sgst_amount: 100,
      cess_amount: 0,
      reason: 'Exempt supply proportion',
      rule_ref: 'rule_42_43_exempt',
    });
    assert.throws(
      () =>
        dm.gstr2b.recordItcClaim({
          recon_id: aprS1Row.id,
          period_key: '2026-06',
          action_type: 'reclaim',
          igst_amount: 0,
          cgst_amount: 100,
          sgst_amount: 100,
          cess_amount: 0,
          reason: 'Attempt reclaim of permanent reversal',
          rule_ref: 'Rule 42',
        }),
      /permanent reversals and duplicate reclaims are blocked/i
    );

    // Temporary Rule 37 reversal on aprS2Row (1800 IGST) in 2026-05 -> Table 4(B)(2); Reclaim in 2026-06 -> 4(A)(5) + 4(D)(1)
    dm.gstr2b.recordItcClaim({
      recon_id: aprS2Row.id,
      period_key: '2026-05',
      action_type: 'reversal',
      igst_amount: 1800,
      cgst_amount: 0,
      sgst_amount: 0,
      cess_amount: 0,
      reason: '180-day non-payment',
      rule_ref: 'rule_37_180_days',
    });
    dm.gstr2b.recordItcClaim({
      recon_id: aprS2Row.id,
      period_key: '2026-06',
      action_type: 'reclaim',
      igst_amount: 1800,
      cgst_amount: 0,
      sgst_amount: 0,
      cess_amount: 0,
      reason: 'Supplier paid in June',
      rule_ref: 'Rule 37',
    });

    // Recording the same reclaim twice must be blocked
    assert.throws(
      () =>
        dm.gstr2b.recordItcClaim({
          recon_id: aprS2Row.id,
          period_key: '2026-06',
          action_type: 'reclaim',
          igst_amount: 1800,
          cgst_amount: 0,
          sgst_amount: 0,
          cess_amount: 0,
          reason: 'Duplicate reclaim',
          rule_ref: 'Rule 37',
        }),
      /duplicate\/excess claim prevented|Reclaim exceeds previously temporarily-reversed/i
    );

    // Verify GSTR-3B Table 4(B)(1), 4(B)(2), 4(A)(5), 4(D)(1)
    const may3b = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2026, month_or_quarter: 5 });
    assert.equal(may3b.gstr3b.table4.b1_permanent_reversals.camt + may3b.gstr3b.table4.b1_permanent_reversals.samt, 200);
    assert.equal(may3b.gstr3b.table4.b2_other_reversals.iamt, 1800);
    assert.equal(may3b.gstr3b.table4.b_itc_reversed.camt + may3b.gstr3b.table4.b_itc_reversed.samt + may3b.gstr3b.table4.b_itc_reversed.iamt, 2000);

    const jun3b = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2026, month_or_quarter: 6 });
    assert.equal(jun3b.gstr3b.table4.a5_all_other_itc.iamt, 1800);
    assert.equal(jun3b.gstr3b.table4.d1_reclaimed_itc.iamt, 1800);

    // Verify ITC Ledger Reconciliation Bridge for 2026-04
    const aprRecon = dm.gstr2b.getItcAccountingReconciliation('2026-04');
    const b = aprRecon.bridge;
    assert.equal(b.book_itc.opening_input_gst_balance.total, 1800); // Mar INV-001
    assert.equal(b.book_itc.current_period_eligible_purchase_itc.cgst, 450);
    assert.equal(b.book_itc.current_period_eligible_purchase_itc.sgst, 450);
    assert.equal(b.book_itc.current_period_eligible_purchase_itc.igst, 1800);
    assert.equal(b.book_itc.rcm_itc_recognized_on_discharge.igst, 1800);
    assert.equal(b.book_itc.other_eligible_credits_and_adjustments.total, -180); // PR-APR-01
    assert.equal(b.book_itc.expected_closing_book_itc, 6120); // 1800 + 2700 + 1800 - 180
    assert.equal(b.book_itc.closing_input_gst_ledger_balance.total, 6120);
    assert.equal(b.book_itc.unexplained_difference, 0);

    // SQLite integrity & FK checks
    const db = dm.getDb();
    const fk = db.exec('PRAGMA foreign_key_check;');
    assert.equal(fk.length, 0);
    const integ = db.exec('PRAGMA integrity_check;');
    assert.equal(integ[0].values[0][0], 'ok');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
