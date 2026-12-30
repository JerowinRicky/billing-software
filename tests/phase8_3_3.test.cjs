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

test('Phase 8.3.3: GSTR-1, GSTR-3B, HSN, Doc Series, Exports, Reconciliation, Period Locking & Persistence', async () => {
  const tmpDir = makeTmpDir('billing-p833-');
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
    const regCust = dm.masters.saveParty({
      name: 'MH Registered Buyer',
      type: 'customer',
      state_code: '27',
      gstin: regCustGstin,
    });
    const unregLocal = dm.masters.saveParty({
      name: 'KA Walk-in',
      type: 'customer',
      state_code: '29',
    });
    const unregInter = dm.masters.saveParty({
      name: 'TN Consumer',
      type: 'customer',
      state_code: '33',
    });
    const supp = dm.masters.saveParty({
      name: 'KA Supplier',
      type: 'supplier',
      state_code: '29',
    });

    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const prod = dm.masters.saveItem({
      type: 'product',
      name: 'Taxable Widget',
      hsn_sac: '8471',
      unit: 'PCS',
      sale_price: 1000,
      purchase_price: 500,
      tax_rate_id: tax18.id,
      cess_mode: 'percent',
      cess_rate_percent: 5,
      opening_stock: 0,
    });
    const exemptItem = dm.masters.saveItem({
      type: 'product',
      name: 'Exempt Goods',
      hsn_sac: '1001',
      unit: 'KGS',
      sale_price: 500,
      purchase_price: 300,
      tax_classification: 'exempt',
      opening_stock: 0,
    });
    const svc = dm.masters.saveItem({
      type: 'service',
      name: 'GTA Transport',
      hsn_sac: '9965',
      unit: 'NOS',
      sale_price: 0,
      purchase_price: 2000,
      tax_rate_id: tax18.id,
    });

    // Purchase stock + forward-charge ITC
    const pur = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: supp.id,
      items: [{
        item_id: prod.id,
        description: 'Taxable Widget',
        qty: 300,
        unit_price: 500,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 27000,
        cess_amount: 7500,
        line_total: 184500,
      }],
    });
    // Purchase return reducing ITC (Table 4B)
    dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_date: '2026-12-02',
      party_id: supp.id,
      items: [{
        item_id: prod.id,
        description: 'Return 10 units',
        qty: 10,
        unit_price: 500,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 900,
        cess_amount: 250,
        line_total: 6150,
      }],
    });

    // 1. B2B inter-state invoice (MH registered)
    const b2bSale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-11-15',
      party_id: regCust.id,
      items: [{
        item_id: prod.id,
        description: 'Taxable Widget',
        qty: 10,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 1800,
        cess_amount: 500,
        line_total: 12300,
      }],
    });

    // 2. B2CL (> ₹1L inter-state unregistered) in Dec 2026
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-05',
      party_id: unregInter.id,
      items: [{
        item_id: prod.id,
        description: 'Taxable Widget',
        qty: 100,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 18000,
        cess_amount: 5000,
        line_total: 123000,
      }],
    });

    // 3. B2CS (intra-state unregistered) in Dec 2026
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-06',
      party_id: unregLocal.id,
      items: [{
        item_id: prod.id,
        description: 'Taxable Widget',
        qty: 5,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 900,
        cess_amount: 250,
        line_total: 6150,
      }],
    });

    // 4. Zero-rated Export under LUT/Bond
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-07',
      party_id: unregInter.id,
      export_type: 'export_goods',
      export_gst_mode: 'lut_bond',
      shipping_bill_no: 'SB-7788',
      shipping_bill_date: '2026-12-07',
      export_currency: 'USD',
      exchange_rate: 84,
      recipient_country: 'United States',
      items: [{
        item_id: prod.id,
        description: 'Export Widget',
        qty: 2,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: null,
        tax_amount: 0,
        line_total: 2000,
      }],
    });

    // 5. SEZ Supply with IGST
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-08',
      party_id: regCust.id,
      export_type: 'sez_unit',
      export_gst_mode: 'igst_paid',
      items: [{
        item_id: prod.id,
        description: 'SEZ Supply',
        qty: 4,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 720,
        line_total: 4720,
      }],
    });

    // 6. Exempt outward supply
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-09',
      party_id: unregLocal.id,
      items: [{
        item_id: exemptItem.id,
        description: 'Exempt Goods',
        qty: 2,
        unit_price: 500,
        discount_percent: 0,
        tax_rate_id: null,
        tax_amount: 0,
        line_total: 1000,
      }],
    });

    // 7. Previous-period GST Credit Note + Commercial Credit Note
    dm.transactions.createTransaction({
      txn_type: 'credit_note',
      txn_date: '2026-12-10',
      party_id: regCust.id,
      note_direction: 'sale',
      note_reason: 'post_sale_discount',
      credit_note_tax_mode: 'gst_tax_adjust',
      original_txn_id: b2bSale.id,
      recipient_itc_reversed: true,
      itc_reversal_ref: 'IMS-DEC-01',
      items: [{
        item_id: prod.id,
        description: 'Post-sale discount',
        qty: 1,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 180,
        cess_amount: 50,
        line_total: 1230,
      }],
    });
    dm.transactions.createTransaction({
      txn_type: 'credit_note',
      txn_date: '2026-12-11',
      party_id: regCust.id,
      note_direction: 'sale',
      note_reason: 'price_correction',
      credit_note_tax_mode: 'commercial_no_tax',
      original_txn_id: b2bSale.id,
      items: [{
        item_id: prod.id,
        description: 'Commercial Credit Note',
        qty: 1,
        unit_price: 500,
        discount_percent: 0,
        tax_rate_id: null,
        tax_amount: 0,
        line_total: 500,
      }],
    });

    // 8. Cancelled invoice (excluded from tax totals, counted in doc_iss.cancel)
    const cancelInv = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-12',
      party_id: unregLocal.id,
      items: [{
        item_id: prod.id,
        description: 'Cancelled',
        qty: 1,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 180,
        line_total: 1180,
      }],
    });
    dm.transactions.cancelTransaction(cancelInv.id, 'Duplicate');

    // 9. RCM inward supply + partial Electronic Cash Ledger deposit & offset
    const rcmBill = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-12',
      party_id: supp.id,
      is_rcm: true,
      rcm_rule_code: 'RCM-GTA-5',
      rcm_itc_eligible: true,
      items: [{
        item_id: svc.id,
        description: 'GTA Transport',
        qty: 1,
        unit_price: 2000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 360,
        line_total: 2360,
      }],
    });
    const cashAccId = dm.journal.getAccountIdByName('Cash in Hand');
    dm.transactions.depositGstCashLedger({
      deposit_date: '2026-12-15',
      account_id: cashAccId,
      challan_no: 'PMT06-DEC-01',
      cgst_amount: 180,
      sgst_amount: 180,
    });
    // Partial RCM offset (200 of 360) -> only 200 ITC appears in GSTR-3B Table 4(A)(3)!
    dm.transactions.offsetRcmLiability({
      transaction_id: rcmBill.id,
      offset_date: '2026-12-16',
      tax_period: '2026-12',
      amount: 200,
      reference_no: 'DEC-OFF-1',
    });

    // Prepare Monthly Dec 2026 Returns
    const decBundle = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2026, month_or_quarter: 12 }, true);
    assert.equal(decBundle.period.fp, '122026');
    assert.equal(decBundle.gstr1.b2cl.length, 1);
    assert.equal(decBundle.gstr1.b2cs.length, 1);
    assert.equal(decBundle.gstr1.exp.length, 1);
    assert.equal(decBundle.gstr1.b2b.length, 1); // SEZ supply under B2B SEWP
    assert.equal(decBundle.gstr1.b2b[0].invoices[0].inv_typ, 'SEWP');
    assert.equal(decBundle.gstr1.cdnr.length, 1);
    assert.equal(decBundle.gstr1.commercial_notes.length, 1);
    assert.equal(decBundle.gstr1.nil.length, 1);
    assert.ok(decBundle.gstr1.hsn.length >= 2);
    assert.ok(decBundle.gstr1.doc_iss.some((d) => d.cancel === 1));
    assert.ok(decBundle.issues.some((i) => i.code === 'PREVIOUS_PERIOD_NOTE'));

    // GSTR-3B assertions
    assert.equal(decBundle.gstr3b.table3_1.d_inward_rcm.camt + decBundle.gstr3b.table3_1.d_inward_rcm.samt, 360);
    assert.equal(decBundle.gstr3b.table4.a3_inward_rcm_eligible.camt + decBundle.gstr3b.table4.a3_inward_rcm_eligible.samt, 200);
    assert.equal(decBundle.gstr3b.table4.a5_all_other_itc.camt + decBundle.gstr3b.table4.a5_all_other_itc.samt, 27000);
    assert.equal(decBundle.gstr3b.table4.b_itc_reversed.camt + decBundle.gstr3b.table4.b_itc_reversed.samt, 900);
    assert.equal(decBundle.gstr3b.table4.c_net_itc.csamt, 7250); // 7500 - 250
    assert.equal(decBundle.gstr3b.table6.portal_verification_status, 'user_recorded_unverified');

    // Reconciliation: GSTR-1 vs GSTR-3B matched!
    const g1Vs3b = decBundle.reconciliation.find((r) => r.section === 'GSTR-1 vs GSTR-3B');
    assert.equal(g1Vs3b.status, 'matched');

    // Quarterly Q3 (Oct-Dec 2026) includes Nov B2B + Dec supplies
    const q3Bundle = dm.gstReports.prepareReturns({ period_mode: 'quarterly', year: 2026, month_or_quarter: 3 }, true);
    assert.equal(q3Bundle.period.from_date, '2026-10-01');
    assert.equal(q3Bundle.period.to_date, '2026-12-31');
    assert.equal(q3Bundle.gstr1.b2b[0].invoices.length, 2);

    // GSTR-1 Portal JSON validation & export
    const jsonOut = dm.gstReports.exportGstr1PortalJson({ period_mode: 'monthly', year: 2026, month_or_quarter: 12 });
    assert.equal(jsonOut.schema_version, 'unverified_local_draft');
    assert.equal(jsonOut.schema_verification_status, 'unverified_local_draft');
    assert.ok(jsonOut.byte_size > 0 && jsonOut.byte_size <= 5 * 1024 * 1024);
    assert.equal(jsonOut.payload.gstin, compGstin);
    assert.equal(jsonOut.payload.fp, '122026');

    // Period locking & restart persistence
    dm.gstReports.lockPeriod('2026-12', 'Reviewed');
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    assert.equal(dm.gstReports.isPeriodLocked('2026-12'), true);
    const preps = dm.gstReports.listPreparations();
    assert.ok(preps.some((p) => p.period_key === '2026-12' && p.status === 'exported'));
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
