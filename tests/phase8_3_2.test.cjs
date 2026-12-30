const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const {
  calculateCessPaise,
  computeGstinCheckDigit,
  validateExportSupply,
} = require('../dist-electron/shared/gst');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function getAccountBalanceByCode(dm, code) {
  const tb = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
  const row = tb.rows.find((r) => r.code === code);
  if (!row) return 0;
  return row.normal_balance === 'debit'
    ? Math.round((row.closing_debit - row.closing_credit) * 100) / 100
    : Math.round((row.closing_credit - row.closing_debit) * 100) / 100;
}

test('Phase 8.3.2: Credit/Debit Notes, RCM, Compensation Cess, Export/SEZ & Reconciliation', async () => {
  const tmpDir = makeTmpDir('billing-p832-');
  try {
    let dm = await DatabaseManager.create(tmpDir);
    const active = dm.getActiveCompany();
    const gstin = '29AABCU9603R1Z' + computeGstinCheckDigit('29AABCU9603R1Z');
    dm.updateCompany({
      id: active.id,
      gst_registration_type: 'regular',
      gstin,
      state_code: '29',
    });

    // 1. Seeded RCM rules & Chart of Accounts
    const rules = dm.transactions.listRcmRules();
    assert.ok(rules.length >= 6, 'Expected at least 6 seeded CBIC RCM rules');
    assert.ok(rules.some((r) => r.rule_code === 'RCM-GTA-5'));

    // 2. Unit test calculateCessPaise & validateExportSupply
    assert.equal(calculateCessPaise({ qtyMilli: 2000, taxablePaise: 100000, cessMode: 'percent', cessRatePercent: 12 }), 12000);
    assert.equal(calculateCessPaise({ qtyMilli: 3000, taxablePaise: 100000, cessMode: 'per_unit', cessPerUnitPaise: 500 }), 1500);
    assert.equal(calculateCessPaise({ qtyMilli: 2000, taxablePaise: 100000, cessMode: 'both', cessRatePercent: 10, cessPerUnitPaise: 250 }), 10500);
    assert.equal(validateExportSupply({ exportType: 'export_goods', exportGstMode: 'lut_bond', recipientCountry: 'India' }).valid, false);
    assert.equal(validateExportSupply({ exportType: 'export_goods', exportGstMode: 'lut_bond', recipientCountry: 'United States' }).valid, true);

    const cust = dm.masters.saveParty({ name: 'KA Customer', type: 'customer', state_code: '29' });
    const supp = dm.masters.saveParty({ name: 'KA Supplier', type: 'supplier', state_code: '29' });
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    // 3. Cess-enabled product + opening stock via purchase
    const cessProd = dm.masters.saveItem({
      type: 'product',
      name: 'Aerated Beverage',
      sale_price: 1000,
      purchase_price: 600,
      tax_rate_id: tax18.id,
      tax_classification: 'taxable',
      cess_mode: 'both',
      cess_rate_percent: 12,
      cess_per_unit: 5,
      opening_stock: 0,
    });
    assert.equal(cessProd.cess_mode, 'both');
    assert.equal(cessProd.cess_rate_percent, 12);
    assert.equal(cessProd.cess_per_unit, 5);

    // Purchase 10 units @ 600 = 6000; GST 18% = 1080; Cess = 12% of 6000 (720) + 10*5 (50) = 770; Total = 7850
    const pur = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: supp.id,
      items: [{
        item_id: cessProd.id,
        description: 'Aerated Beverage',
        qty: 10,
        unit_price: 600,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 1080,
        cess_amount: 770,
        line_total: 7850,
      }],
    });
    assert.equal(pur.cess_amount, 770);
    assert.equal(pur.total_amount, 7850);
    assert.equal(getAccountBalanceByCode(dm, '1310'), 770); // Input Cess Credit

    // Sale 4 units @ 1000 = 4000; GST 18% = 720; Cess = 12% of 4000 (480) + 4*5 (20) = 500; Total = 5220
    const sale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-02',
      party_id: cust.id,
      items: [{
        item_id: cessProd.id,
        description: 'Aerated Beverage',
        qty: 4,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 720,
        cess_amount: 500,
        line_total: 5220,
      }],
    });
    assert.equal(sale.cess_amount, 500);
    assert.equal(getAccountBalanceByCode(dm, '2310'), 500); // Output Cess Payable

    // 4. Sales Credit Note (price correction, affect_inventory: false)
    const saleDetail = dm.transactions.getTransactionDetail(sale.id);
    const cnNoStock = dm.transactions.createTransaction({
      txn_type: 'credit_note',
      txn_date: '2026-12-03',
      party_id: cust.id,
      note_direction: 'sale',
      note_reason: 'price_correction',
      tax_incidence_not_passed: true,
      affect_inventory: false,
      notes: `Ref: ${sale.txn_number}`,
      items: [{
        item_id: cessProd.id,
        description: 'Price Reduction',
        qty: 1,
        unit_price: 200,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 36,
        cess_amount: 0,
        line_total: 236,
      }],
    });
    assert.equal(cnNoStock.txn_type, 'credit_note');
    assert.ok(cnNoStock.txn_number.startsWith('CN-'));
    // Stock must still be 10 - 4 = 6
    assert.equal(dm.masters.listItems().find((i) => i.id === cessProd.id).current_stock, 6);

    // Linked Sales Credit Note WITH inventory restoration
    const cnStock = dm.transactions.createTransaction({
      txn_type: 'credit_note',
      txn_date: '2026-12-04',
      party_id: cust.id,
      note_direction: 'sale',
      note_reason: 'goods_return',
      tax_incidence_not_passed: true,
      affect_inventory: true,
      source_links: [{
        line_index: 0,
        parent_txn_id: sale.id,
        parent_item_id: saleDetail.items[0].id,
        converted_qty: 1,
      }],
      items: [{
        item_id: cessProd.id,
        description: 'Returned Unit',
        qty: 1,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 180,
        cess_amount: 125,
        line_total: 1305,
      }],
    });
    assert.equal(cnStock.status, 'open');
    assert.equal(dm.masters.listItems().find((i) => i.id === cessProd.id).current_stock, 7);

    // Standalone Sales Debit Note & Purchase-side Credit/Debit Notes
    const dnSale = dm.transactions.createTransaction({
      txn_type: 'debit_note',
      txn_date: '2026-12-05',
      party_id: cust.id,
      note_direction: 'sale',
      note_reason: 'price_correction',
      tax_incidence_not_passed: true,
      affect_inventory: false,
      items: [{ item_id: null, description: 'Freight recovery', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 90, line_total: 590 }],
    });
    assert.ok(dnSale.txn_number.startsWith('DN-'));

    const cnPur = dm.transactions.createTransaction({
      txn_type: 'credit_note',
      txn_date: '2026-12-05',
      party_id: supp.id,
      note_direction: 'purchase',
      note_reason: 'price_correction',
      affect_inventory: false,
      items: [{ item_id: null, description: 'Supplier discount', qty: 1, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 36, line_total: 236 }],
    });
    assert.equal(cnPur.note_direction, 'purchase');

    // 5. RCM Purchase (ITC eligible) + RCM Settlement
    const svc = dm.masters.saveItem({ type: 'service', name: 'GTA Freight', sale_price: 0, purchase_price: 2000, tax_rate_id: tax18.id });
    const rcmPur = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-06',
      party_id: supp.id,
      is_rcm: true,
      rcm_rule_code: 'RCM-GTA-5',
      rcm_itc_eligible: true,
      items: [{ item_id: svc.id, description: 'GTA Freight', qty: 1, unit_price: 2000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 100, line_total: 2100 }],
    });
    assert.equal(rcmPur.is_rcm, true);
    // Supplier balance due is taxable only (2000), NOT 2100
    assert.equal(rcmPur.balance_due, 2000);
    // RCM GST Payable (2320) = 100 rupees
    assert.equal(getAccountBalanceByCode(dm, '2320'), 100);
    // RCM ITC Clearing (1320) holds 100 rupees pending cash settlement
    assert.equal(getAccountBalanceByCode(dm, '1320'), 100);

    // Over-settlement rejected
    const cashAccId = dm.journal.getAccountIdByName('Cash in Hand');
    assert.throws(() => {
      dm.transactions.settleRcmLiability({
        transaction_id: rcmPur.id,
        payment_date: '2026-12-07',
        account_id: cashAccId,
        amount: 150,
      });
    }, /exceeds remaining RCM liability/i);

    const settled = dm.transactions.settleRcmLiability({
      transaction_id: rcmPur.id,
      payment_date: '2026-12-07',
      account_id: cashAccId,
      amount: 100,
      reference_no: 'PMT-03-CHALLAN-1',
    });
    assert.equal(settled.rcm_settled_amount, 100);
    assert.equal(getAccountBalanceByCode(dm, '2320'), 0);
    assert.equal(getAccountBalanceByCode(dm, '1320'), 0);

    // RCM Purchase (ITC ineligible)
    const rcmIneligible = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-08',
      party_id: supp.id,
      is_rcm: true,
      rcm_rule_code: 'RCM-RENT-MOTOR',
      rcm_itc_eligible: false,
      items: [{ item_id: svc.id, description: 'Cab Hire', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 50, line_total: 1050 }],
    });
    assert.equal(rcmIneligible.rcm_itc_eligible, false);
    assert.equal(getAccountBalanceByCode(dm, '2320'), 50);

    // 6. Export & SEZ Zero-Rated Supplies
    // LUT/Bond export must reject GST > 0
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_date: '2026-12-09',
        party_id: cust.id,
        export_type: 'export_goods',
        export_gst_mode: 'lut_bond',
        shipping_bill_no: 'SB-9001',
        export_currency: 'USD',
        exchange_rate: 84,
        recipient_country: 'United States',
        items: [{ item_id: cessProd.id, description: 'Export', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
      });
    }, /LUT\/Bond/i);

    const expLut = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-09',
      party_id: cust.id,
      export_type: 'export_goods',
      export_gst_mode: 'lut_bond',
      shipping_bill_no: 'SB-9001',
      shipping_bill_date: '2026-12-09',
      export_currency: 'USD',
      exchange_rate: 84,
      recipient_country: 'United States',
      items: [{ item_id: cessProd.id, description: 'Export Beverage', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, cess_amount: 0, line_total: 1000 }],
    });
    assert.equal(expLut.export_type, 'export_goods');
    assert.equal(expLut.shipping_bill_no, 'SB-9001');
    assert.equal(expLut.supply_type, 'inter_state');

    const sezIgst = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-10',
      party_id: cust.id,
      export_type: 'sez_unit',
      export_gst_mode: 'igst_paid',
      shipping_bill_no: 'SEZ-101',
      export_currency: 'INR',
      exchange_rate: 1,
      recipient_country: 'India (SEZ)',
      items: [{ item_id: cessProd.id, description: 'SEZ Supply', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, cess_amount: 0, line_total: 1180 }],
    });
    assert.equal(sezIgst.export_gst_mode, 'igst_paid');
    assert.equal(sezIgst.tax_amount, 180);

    // 7. Cancel/Reverse a Credit Note & verify reconciliation diagnostics
    dm.transactions.deleteTransaction(cnNoStock.id);
    const diag = dm.reports.getReconciliationDiagnostics();
    const failedChecks = diag.checks.filter((c) => c.status !== 'passed');
    assert.equal(failedChecks.length, 0, `Diagnostics failed: ${JSON.stringify(failedChecks)}`);
    assert.equal(diag.checks.length, 13);

    // 8. Persistence across DB close & reopen
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    const reloadedRcm = dm.transactions.getTransactionDetail(rcmPur.id);
    assert.equal(reloadedRcm.is_rcm, true);
    assert.equal(reloadedRcm.rcm_settled_amount, 100);
    const reloadedExp = dm.transactions.getTransactionDetail(expLut.id);
    assert.equal(reloadedExp.shipping_bill_no, 'SB-9001');
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
