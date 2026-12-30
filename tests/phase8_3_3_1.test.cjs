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

test('Phase 8.3.3.1: B2CL Historical Threshold, May 2025 HSN Bifurcation, GSTR-2B Status, Blocked RCM ITC & JSON Export Guard', async () => {
  const tmpDir = makeTmpDir('billing-p8331-');
  try {
    let dm = await DatabaseManager.create(tmpDir);
    const active = dm.getActiveCompany();
    const compGstin = '29AABCU9603R1Z' + computeGstinCheckDigit('29AABCU9603R1Z');
    dm.updateCompany({
      id: active.id,
      gst_registration_type: 'regular',
      gstin: compGstin,
      state_code: '29',
    });

    const regCustGstin = '27AAACR5055K1Z' + computeGstinCheckDigit('27AAACR5055K1Z');
    const regCust = dm.masters.saveParty({ name: 'MH Reg', type: 'customer', state_code: '27', gstin: regCustGstin });
    const unregInter = dm.masters.saveParty({ name: 'TN Unreg', type: 'customer', state_code: '33' });
    const supp = dm.masters.saveParty({ name: 'KA Vendor', type: 'supplier', state_code: '29' });
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const prod = dm.masters.saveItem({
      type: 'product',
      name: 'Audit Item',
      hsn_sac: '8471',
      unit: 'PCS',
      sale_price: 1000,
      purchase_price: 500,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });
    const svc = dm.masters.saveItem({
      type: 'service',
      name: 'Blocked RCM Svc',
      hsn_sac: '9983',
      unit: 'NOS',
      sale_price: 0,
      purchase_price: 1000,
      tax_rate_id: tax18.id,
    });

    // Opening purchase stock
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2024-07-01',
      party_id: supp.id,
      items: [{ item_id: prod.id, description: 'Audit Item', qty: 1000, unit_price: 500, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 90000, line_total: 590000 }],
    });

    // 1. July 2024 (pre-Aug-2024 ₹2.5L threshold): ₹1,50,000 inter-state unregistered -> B2CS (NOT B2CL)
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2024-07-15',
      party_id: unregInter.id,
      items: [{ item_id: prod.id, description: 'July Inter', qty: 1, unit_price: 127118.64, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 22881.36, line_total: 150000 }],
    });
    const julBundle = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2024, month_or_quarter: 7 }, true);
    assert.equal(julBundle.gstr1.b2cl.length, 0);
    assert.equal(julBundle.gstr1.b2cs.length, 1);

    // 2. Aug 2024 (post-Aug-2024 ₹1L threshold):
    // - Exactly ₹1,00,000 invoice value -> B2CS
    // - ₹90,000 taxable + ₹16,200 GST = ₹1,06,200 invoice value -> B2CL (classified by invoice value!)
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2024-08-10',
      party_id: unregInter.id,
      items: [{ item_id: prod.id, description: 'Exact 1L', qty: 1, unit_price: 84745.76, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 15254.24, line_total: 100000 }],
    });
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2024-08-11',
      party_id: unregInter.id,
      items: [{ item_id: prod.id, description: 'Above 1L by GST', qty: 1, unit_price: 90000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 16200, line_total: 106200 }],
    });
    const augBundle = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2024, month_or_quarter: 8 }, true);
    assert.equal(augBundle.gstr1.b2cl.length, 1);
    assert.equal(augBundle.gstr1.b2cl[0].val, 106200);
    assert.equal(augBundle.gstr1.b2cs.length, 1);
    assert.equal(augBundle.gstr1.b2cs[0].val, 100000);
    assert.equal(augBundle.gstr1.hsn_bifurcated, false);

    // 3. May 2025+: HSN bifurcated into hsn_b2b and hsn_b2c
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2025-05-05',
      party_id: regCust.id,
      items: [{ item_id: prod.id, description: 'B2B May', qty: 2, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 360, line_total: 2360 }],
    });
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2025-05-06',
      party_id: unregInter.id,
      items: [{ item_id: prod.id, description: 'B2C May', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
    });

    // 4. Forward-charge purchase + Blocked RCM ITC (paid via Cash Ledger -> must stay in 4(D), NEVER 4(A)(3)!)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2025-05-02',
      party_id: supp.id,
      items: [{ item_id: prod.id, description: 'May Purchase', qty: 10, unit_price: 500, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 900, line_total: 5900 }],
    });
    const blockedRcm = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2025-05-03',
      party_id: supp.id,
      is_rcm: true,
      rcm_rule_code: 'RCM-INELIG-18',
      rcm_itc_eligible: false,
      items: [{ item_id: svc.id, description: 'Blocked RCM', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
    });
    const cashAccId = dm.journal.getAccountIdByName('Cash in Hand');
    dm.transactions.depositGstCashLedger({
      deposit_date: '2025-05-10',
      account_id: cashAccId,
      challan_no: 'PMT06-MAY25',
      cgst_amount: 90,
      sgst_amount: 90,
    });
    dm.transactions.offsetRcmLiability({
      transaction_id: blockedRcm.id,
      offset_date: '2025-05-11',
      tax_period: '2025-05',
      amount: 180,
      reference_no: 'MAY25-OFF-1',
    });

    const mayBundle = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2025, month_or_quarter: 5 }, true);
    assert.equal(mayBundle.gstr1.hsn_bifurcated, true);
    assert.equal(mayBundle.gstr1.hsn_b2b.length, 1);
    assert.equal(mayBundle.gstr1.hsn_b2c.length, 1);
    assert.ok(mayBundle.gstr1.deferred_sections.length >= 3);
    assert.equal(mayBundle.gstr3b.table4.itc_verification_status, 'books_only_pending_2b_reconciliation');
    assert.equal(mayBundle.gstr3b.table4.a3_inward_rcm_eligible.camt + mayBundle.gstr3b.table4.a3_inward_rcm_eligible.samt, 0);
    assert.equal(mayBundle.gstr3b.table4.d_ineligible_itc.camt + mayBundle.gstr3b.table4.d_ineligible_itc.samt, 180);
    assert.ok(mayBundle.issues.some((i) => i.code === 'GSTR2B_NOT_IMPORTED'));
    assert.ok(mayBundle.issues.some((i) => i.code === 'RCM_USER_RECORDED_UNVERIFIED'));
    assert.ok(mayBundle.reconciliation.some((r) => r.section === 'Purchase Register vs GSTR-2B' && r.status === 'missing_data'));

    const mayJson = dm.gstReports.exportGstr1PortalJson({ period_mode: 'monthly', year: 2025, month_or_quarter: 5 });
    assert.equal(mayJson.schema_verification_status, 'unverified_local_draft');
    assert.ok(Array.isArray(mayJson.payload.hsn.hsn_b2b));
    assert.ok(Array.isArray(mayJson.payload.hsn.hsn_b2c));

    // 5. Invalid Company GSTIN rejects JSON export
    dm.updateCompany({ id: active.id, gstin: '' });
    assert.throws(() => {
      dm.gstReports.exportGstr1PortalJson({ period_mode: 'monthly', year: 2025, month_or_quarter: 5 });
    }, /GSTIN/i);

    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
