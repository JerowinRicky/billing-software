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

test('Phase 8.3.4.1: FY-Scoped Matching, Zero Tax-Head Tolerance, ECOM/IMS Rejected, Partial Claims, Reversals & Reclaims', async () => {
  const tmpDir = makeTmpDir('billing-p8341-');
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

    // 1. Same invoice number INV-001 in FY 2025-26 vs FY 2026-27 must NOT false-match across FYs!
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-001',
      txn_date: '2026-02-15', // FY 2025-26
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'RM Old FY', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
    });

    // 2. INV-TOL-TEST in FY 2026-27 with 50 paise CGST/SGST tax-head diff -> must be matched_with_difference (not hidden!)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-TOL-TEST',
      txn_date: '2026-12-05',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'RM', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
    });

    // 3. INV-EXACT in FY 2026-27 for partial claim + reversal + reclaim test
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-EXACT',
      txn_date: '2026-12-06',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'RM Exact', qty: 10, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1800, line_total: 11800 }],
    });

    const payload = {
      data: {
        gstin: compGstin,
        rtnprd: '122026',
        gendt: '14-01-2027',
        docdata: {
          b2b: [
            {
              ctin: suppGstin,
              trdnm: 'KA Vendor',
              inv: [
                {
                  inum: 'INV-001',
                  idt: '05-12-2026', // FY 2026-27 -> must NOT auto-match FY 2025-26 INV-001!
                  val: 1180,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, cgst: 90, sgst: 90, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
                {
                  inum: 'INV-TOL-TEST',
                  idt: '05-12-2026',
                  val: 1181,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, cgst: 90.5, sgst: 90.5, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
                {
                  inum: 'INV-EXACT',
                  idt: '06-12-2026',
                  val: 11800,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, cgst: 900, sgst: 900, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
              ],
            },
          ],
          ecom: [
            {
              ctin: suppGstin,
              trdnm: 'ECO Operator',
              inv: [
                {
                  inum: 'ECO-100',
                  idt: '07-12-2026',
                  val: 590,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 500, cgst: 45, sgst: 45, igst: 0, cess: 0 }, itcavl: 'Y' }],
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
                    inum: 'INV-IMS-REJ',
                    idt: '08-12-2026',
                    val: 1180,
                    rsn: 'Rejected in IMS by recipient',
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
      source_filename: 'GSTR2B_DEC26_8341.json',
      expected_period_key: '2026-12',
    });

    const sum = res.summary;
    const inv001Row = sum.rows.find((r) => r.doc_number === 'INV-001');
    assert.equal(inv001Row.recon_status, 'possible_match'); // Cross-FY is possible_match, NOT matched!

    const tolRow = sum.rows.find((r) => r.doc_number === 'INV-TOL-TEST');
    assert.equal(tolRow.recon_status, 'matched_with_difference');
    assert.equal(tolRow.cgst_diff, 0.5);
    assert.equal(tolRow.sgst_diff, 0.5);

    const imsRejRow = sum.rows.find((r) => r.doc_number === 'INV-IMS-REJ');
    assert.equal(imsRejRow.ims_status, 'rejected');
    assert.equal(imsRejRow.portal_itc_category, 'ims_rejected');
    assert.equal(imsRejRow.recon_status, 'ineligible_itc');
    assert.equal(sum.itc_summary.ims_rejected_itc, 180);

    // Cannot claim ITC on IMS-rejected document
    assert.throws(() => {
      dm.gstr2b.recordItcClaim({
        recon_id: imsRejRow.id,
        period_key: '2026-12',
        action_type: 'claim',
        igst_amount: 0,
        cgst_amount: 90,
        sgst_amount: 90,
        cess_amount: 0,
        reason: 'Attempted claim on IMS rejected',
      });
    }, /IMS-rejected/i);

    // Partial claim, Rule 37A reversal, and reclaim across periods on INV-EXACT (900 CGST + 900 SGST)
    const exactRow = sum.rows.find((r) => r.doc_number === 'INV-EXACT');
    dm.gstr2b.recordItcClaim({
      recon_id: exactRow.id,
      period_key: '2026-12',
      action_type: 'claim',
      igst_amount: 0,
      cgst_amount: 450,
      sgst_amount: 450,
      cess_amount: 0,
      reason: 'Partial 50% claim in Dec 2026',
      rule_ref: 'Sec 16(2)',
    });
    // Remaining 50% claimed in Jan 2027
    dm.gstr2b.recordItcClaim({
      recon_id: exactRow.id,
      period_key: '2027-01',
      action_type: 'claim',
      igst_amount: 0,
      cgst_amount: 450,
      sgst_amount: 450,
      cess_amount: 0,
      reason: 'Remaining 50% claim in Jan 2027',
      rule_ref: 'Sec 16(2)',
    });
    // Excess claim blocked per tax head
    assert.throws(() => {
      dm.gstr2b.recordItcClaim({
        recon_id: exactRow.id,
        period_key: '2027-02',
        action_type: 'claim',
        igst_amount: 0,
        cgst_amount: 10,
        sgst_amount: 0,
        cess_amount: 0,
        reason: 'Excess claim',
      });
    }, /exceeds GSTR-2B document/i);

    // Reversal (Rule 37A) + Reclaim
    dm.gstr2b.recordItcClaim({
      recon_id: exactRow.id,
      period_key: '2027-03',
      action_type: 'reversal',
      igst_amount: 0,
      cgst_amount: 450,
      sgst_amount: 450,
      cess_amount: 0,
      reason: 'Rule 37A reversal',
      rule_ref: 'Rule 37A',
    });
    const afterRev = dm.gstr2b.recordItcClaim({
      recon_id: exactRow.id,
      period_key: '2027-04',
      action_type: 'reclaim',
      igst_amount: 0,
      cgst_amount: 450,
      sgst_amount: 450,
      cess_amount: 0,
      reason: 'Reclaimed after supplier GSTR-3B',
      rule_ref: 'Rule 37A',
    });
    const updatedExact = afterRev.rows.find((r) => r.id === exactRow.id);
    assert.equal(updatedExact.claimed_cgst, 900);
    assert.equal(updatedExact.claimed_sgst, 900);

    const claims = dm.gstr2b.listItcClaims(exactRow.id);
    assert.equal(claims.length, 4);

    // Restart persistence
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    assert.equal(dm.gstr2b.listItcClaims(exactRow.id).length, 4);
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
