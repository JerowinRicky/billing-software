const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { computeGstinCheckDigit } = require('../dist-electron/shared/gst');
const { normalizeDocNo } = require('../dist-electron/electron/db/gstr2bDal');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.3.4: GSTR-2B JSON Import, Matching, ITC Eligibility, Duplicate Claim Guard & GSTR-3B Integration', async () => {
  const tmpDir = makeTmpDir('billing-p834-');
  try {
    let dm = await DatabaseManager.create(tmpDir);
    const active = dm.getActiveCompany();
    const compGstin = '29AABCU9603R1Z' + computeGstinCheckDigit('29AABCU9603R1Z');
    dm.updateCompany({ id: active.id, gst_registration_type: 'regular', gstin: compGstin, state_code: '29' });

    const supp1Gstin = '29AAACR5055K1Z' + computeGstinCheckDigit('29AAACR5055K1Z');
    const supp2Gstin = '27AAACR5055K1Z' + computeGstinCheckDigit('27AAACR5055K1Z');
    const supp1 = dm.masters.saveParty({ name: 'KA Vendor', type: 'supplier', state_code: '29', gstin: supp1Gstin });
    const supp2 = dm.masters.saveParty({ name: 'MH Vendor', type: 'supplier', state_code: '27', gstin: supp2Gstin });
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const item = dm.masters.saveItem({
      type: 'product',
      name: 'Raw Material',
      sale_price: 2000,
      purchase_price: 1000,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });

    // Normalization preserves meaningful separators while trimming & uppercasing
    assert.equal(normalizeDocNo(' inv-001/26 '), 'INV-001/26');

    // Book purchases in Dec 2026:
    // 1. Exact match (INV-101)
    const pExact = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-101',
      txn_date: '2026-12-02',
      party_id: supp1.id,
      items: [{ item_id: item.id, description: 'RM', qty: 10, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1800, line_total: 11800 }],
    });
    // 2. Taxable/Tax mismatch (INV-102: books 5000+900, 2B has 5500+990)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-102',
      txn_date: '2026-12-04',
      party_id: supp2.id,
      items: [{ item_id: item.id, description: 'RM', qty: 5, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 900, line_total: 5900 }],
    });
    // 3. Purchase missing in GSTR-2B (INV-MISSING-2B)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'INV-MISSING-2B',
      txn_date: '2026-12-06',
      party_id: supp1.id,
      items: [{ item_id: item.id, description: 'RM', qty: 2, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 360, line_total: 2360 }],
    });
    // 4. Candidate match (books has SUPP-CAND-99, 2B has SUPP-CAND-99X with same taxable 3000)
    const pCand = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'SUPP-CAND-99',
      txn_date: '2026-12-08',
      party_id: supp1.id,
      items: [{ item_id: item.id, description: 'RM', qty: 3, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 540, line_total: 3540 }],
    });

    // Invalid JSON / wrong GSTIN / wrong period checks
    assert.throws(() => dm.gstr2b.previewGstr2bJson({ raw_json: '{bad' }), /Invalid JSON/i);
    assert.throws(() => dm.gstr2b.previewGstr2bJson({ raw_json: JSON.stringify({ gstin: 'BAD', rtnprd: '122026', docdata: {} }) }), /Invalid or missing GSTIN/i);

    const payload = {
      data: {
        gstin: compGstin,
        rtnprd: '122026',
        gendt: '14-01-2027',
        docdata: {
          b2b: [
            {
              ctin: supp1Gstin,
              trdnm: 'KA Vendor',
              inv: [
                {
                  inum: ' inv-101 ',
                  idt: '02-12-2026',
                  val: 11800,
                  rev: 'N',
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, cgst: 900, sgst: 900, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
                {
                  inum: 'INV-101',
                  idt: '02-12-2026',
                  val: 11800,
                  rev: 'N',
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, cgst: 900, sgst: 900, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
                {
                  inum: 'SUPP-CAND-99X',
                  idt: '08-12-2026',
                  val: 3540,
                  rev: 'N',
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 3000, cgst: 270, sgst: 270, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
                {
                  inum: 'INV-INELIG-2B',
                  idt: '09-12-2026',
                  val: 1180,
                  rev: 'N',
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, cgst: 90, sgst: 90, igst: 0, cess: 0 }, itcavl: 'N' }],
                },
              ],
            },
            {
              ctin: supp2Gstin,
              trdnm: 'MH Vendor',
              inv: [
                {
                  inum: 'INV-102',
                  idt: '04-12-2026',
                  val: 6490,
                  rev: 'N',
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 5500, igst: 990, cgst: 0, sgst: 0, cess: 0 }, itcavl: 'Y' }],
                },
                {
                  inum: 'INV-ONLY-2B',
                  idt: '10-12-2026',
                  val: 1180,
                  rev: 'Y',
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, igst: 180, cgst: 0, sgst: 0, cess: 0 }, itcavl: 'Y' }],
                },
              ],
            },
          ],
          b2ba: [
            {
              ctin: supp1Gstin,
              trdnm: 'KA Vendor',
              inv: [
                {
                  inum: 'INV-AMD-1',
                  org_inum: 'INV-001',
                  idt: '11-12-2026',
                  val: 1180,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, cgst: 90, sgst: 90, igst: 0, cess: 0 } }],
                },
              ],
            },
          ],
          cdnr: [
            {
              ctin: supp1Gstin,
              trdnm: 'KA Vendor',
              nt: [
                {
                  ntnum: 'CN-SUPP-1',
                  ntdt: '12-12-2026',
                  typ: 'C',
                  val: 590,
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 500, cgst: 45, sgst: 45, igst: 0, cess: 0 } }],
                },
              ],
            },
          ],
          impg: [
            {
              portcode: 'INBOM1',
              boen: 'BOE-9001',
              boedt: '13-12-2026',
              val: 11800,
              itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, igst: 1800, cgst: 0, sgst: 0, cess: 0 } }],
            },
          ],
          future_custom_sec: [],
        },
      },
    };
    const rawJson = JSON.stringify(payload);

    // Wrong expected period rejected
    assert.throws(
      () => dm.gstr2b.previewGstr2bJson({ raw_json: rawJson, expected_period_key: '2026-11' }),
      /does not match selected period/i
    );

    const preview = dm.gstr2b.previewGstr2bJson({ raw_json: rawJson, expected_period_key: '2026-12' });
    assert.equal(preview.total_docs, 9);
    assert.equal(preview.duplicate_docs, 1);
    assert.deepEqual(preview.unsupported_sections, ['future_custom_sec']);

    const impRes = dm.gstr2b.importGstr2bJson({
      raw_json: rawJson,
      source_filename: 'GSTR2B_122026.json',
      expected_period_key: '2026-12',
    });

    // Duplicate file import rejected
    assert.throws(
      () => dm.gstr2b.importGstr2bJson({ raw_json: rawJson, source_filename: 'GSTR2B_122026.json' }),
      /Duplicate GSTR-2B file import/i
    );

    const sum = impRes.summary;
    assert.equal(sum.counts.matched, 1);
    assert.equal(sum.counts.matched_with_difference, 1);
    assert.equal(sum.counts.duplicate_in_gstr2b, 1);
    assert.equal(sum.counts.possible_match, 1);
    assert.equal(sum.counts.ineligible_itc, 1);
    assert.equal(sum.counts.amended_document, 1);
    assert.equal(sum.counts.missing_in_books, 3); // INV-ONLY-2B, CN-SUPP-1, BOE-9001
    assert.equal(sum.counts.missing_in_gstr2b, 2); // INV-MISSING-2B + unconfirmed SUPP-CAND-99

    // Matched row still starts in pending_review (never auto-eligible!)
    const exactRow = sum.rows.find((r) => r.recon_status === 'matched');
    assert.equal(exactRow.eligibility_decision, 'pending_review');

    // Manual match confirmation for possible_match
    const candRow = sum.rows.find((r) => r.recon_status === 'possible_match');
    assert.ok(candRow.candidate_txn_ids.includes(pCand.id));
    const afterMatch = dm.gstr2b.confirmGstr2bMatch(candRow.id, pCand.id);
    assert.equal(afterMatch.counts.matched, 2);

    // ITC eligibility decision + duplicate claim guard across periods
    dm.gstr2b.setEligibilityDecision({
      recon_id: exactRow.id,
      decision: 'claimed',
      reason: 'Verified Sec 16 conditions',
      reviewer_note: 'Goods received & invoice valid',
      claimed_in_period: '2026-12',
    });
    const janPayload = JSON.stringify({
      data: {
        gstin: compGstin,
        rtnprd: '012027',
        gendt: '14-02-2027',
        docdata: {
          b2b: [
            {
              ctin: supp1Gstin,
              trdnm: 'KA Vendor',
              inv: [
                {
                  inum: 'INV-101',
                  idt: '02-12-2026',
                  val: 11800,
                  rev: 'N',
                  itms: [{ num: 1, itm_det: { rt: 18, txval: 10000, cgst: 900, sgst: 900, igst: 0, cess: 0 }, itcavl: 'Y' }],
                },
              ],
            },
          ],
        },
      },
    });
    const janImp = dm.gstr2b.importGstr2bJson({
      raw_json: janPayload,
      source_filename: 'GSTR2B_012027.json',
      expected_period_key: '2027-01',
    });
    const janExact = janImp.summary.rows.find((r) => r.doc_number === 'INV-101');
    assert.throws(() => {
      dm.gstr2b.setEligibilityDecision({
        recon_id: janExact.id,
        decision: 'claimed',
        reason: 'Double claim test',
        claimed_in_period: '2027-01',
      });
    }, /already claimed/i);

    // Wait: candRow had pCand.id, exactRow had pExact.id; test duplicate claim on exactRow's purchase
    const afterDecision = dm.gstr2b.setEligibilityDecision({
      recon_id: candRow.id,
      decision: 'blocked_17_5',
      reason: 'Blocked credit u/s 17(5)',
    });
    assert.equal(afterDecision.itc_summary.claimed_itc, 1800);
    assert.ok(afterDecision.itc_summary.blocked_or_ineligible_itc >= 540);

    // GSTR-3B Integration: Purchase Register vs GSTR-2B now populated & GSTR2B_PENDING_REVIEW warning present
    const g3bBundle = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2026, month_or_quarter: 12 }, true);
    const recon2b = g3bBundle.reconciliation.find((r) => r.section === 'Purchase Register vs GSTR-2B');
    assert.notEqual(recon2b.status, 'missing_data');
    assert.ok(g3bBundle.issues.some((i) => i.code === 'GSTR2B_PENDING_REVIEW'));

    // Restart persistence
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    const reloaded = dm.gstr2b.getGstr2bSummary('2026-12');
    assert.equal(reloaded.imports.length, 1);
    assert.equal(reloaded.itc_summary.claimed_itc, 1800);
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
