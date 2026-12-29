const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const {
  computeGstinCheckDigit,
  determineSupplyType,
  validateHsnSac,
} = require('../dist-electron/shared/gst');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.3.1.1: Composition rules, UTGST vs SGST, POS override reason, HSN/SAC & GST journal reconciliation', async () => {
  // 1. UTGST vs SGST classification
  assert.equal(determineSupplyType({ supplierStateCode: '04', placeOfSupplyStateCode: '04', registrationType: 'regular' }).taxScheme, 'cgst_utgst');
  assert.equal(determineSupplyType({ supplierStateCode: '07', placeOfSupplyStateCode: '07', registrationType: 'regular' }).taxScheme, 'cgst_sgst');
  assert.equal(determineSupplyType({ supplierStateCode: '97', placeOfSupplyStateCode: '97', registrationType: 'regular' }).taxScheme, 'cgst_utgst');

  // 2. Configurable HSN/SAC validation
  assert.equal(validateHsnSac('84', 'product', 2).valid, true);
  assert.equal(validateHsnSac('84', 'product', 4).valid, false);
  assert.equal(validateHsnSac('9954', 'service').valid, true);
  assert.equal(validateHsnSac('9954', 'service').formatOnly, true);

  // 3. Composition Taxpayer Rules
  const tmpComp = makeTmpDir('billing-p8311-comp-');
  try {
    const dm = await DatabaseManager.create(tmpComp);
    const active = dm.getActiveCompany();
    const gstin = '29AABCU9603R1Z' + computeGstinCheckDigit('29AABCU9603R1Z');
    dm.updateCompany({
      id: active.id,
      gst_registration_type: 'composition',
      gstin,
      state_code: '29',
    });

    const kaCust = dm.masters.saveParty({ name: 'KA Buyer', type: 'customer', state_code: '29' });
    const mhCust = dm.masters.saveParty({ name: 'MH Buyer', type: 'customer', state_code: '27' });
    const supp = dm.masters.saveParty({ name: 'KA Vendor', type: 'supplier', state_code: '29' });
    const prod = dm.masters.saveItem({ type: 'product', name: 'Widget', sale_price: 1000, purchase_price: 500, opening_stock: 0 });

    // Outward sale with GST > 0 rejected
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_date: '2026-12-01',
        party_id: kaCust.id,
        items: [{ item_id: prod.id, description: 'Widget', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 180, line_total: 1180 }],
      });
    }, /cannot charge GST/i);

    // Inter-state outward sale rejected for composition
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_date: '2026-12-01',
        party_id: mhCust.id,
        items: [{ item_id: prod.id, description: 'Widget', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 }],
      });
    }, /inter-state outward supplies/i);

    // Purchase with GST by composition dealer capitalizes GST into Inventory Asset & WAC (0 Input GST Credit)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: supp.id,
      items: [{ item_id: prod.id, description: 'Widget', qty: 2, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 180, line_total: 1180 }],
    });
    assert.equal(dm.inventory.getItemAvgCost(prod.id), 590); // 1180 / 2 = 590

    const tbComp = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(tbComp.is_balanced, true);
    const inGstComp = tbComp.rows.find((r) => r.name === 'Input GST Credit');
    assert.equal((inGstComp?.closing_debit ?? 0) - (inGstComp?.closing_credit ?? 0), 0);
    assert.equal(dm.reports.getReconciliationDiagnostics().overall_status, 'passed');

    // Intra-state Bill of Supply succeeds
    const bos = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-02',
      party_id: kaCust.id,
      items: [{ item_id: prod.id, description: 'Widget', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 }],
    });
    assert.equal(bos.tax_amount, 0);
    dm.close();
  } finally {
    fs.rmSync(tmpComp, { recursive: true, force: true });
  }

  // 4. Regular Taxpayer: Place of Supply Override Reason, UTGST, Line/Header Sum & Reversal
  const tmpReg = makeTmpDir('billing-p8311-reg-');
  try {
    const dm = await DatabaseManager.create(tmpReg);
    const active = dm.getActiveCompany();
    const chdGstin = '04AABCU9603R1Z' + computeGstinCheckDigit('04AABCU9603R1Z');
    dm.updateCompany({
      id: active.id,
      gst_registration_type: 'regular',
      gstin: chdGstin,
      state_code: '04', // Chandigarh (UTGST)
    });

    const chdCust = dm.masters.saveParty({ name: 'CHD Client', type: 'customer', state_code: '04' });
    const prod = dm.masters.saveItem({ type: 'product', name: 'Server', sale_price: 10000, purchase_price: 5000, opening_stock: 10 });

    // POS override away from party state without reason rejected
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_date: '2026-12-03',
        party_id: chdCust.id,
        place_of_supply_state_code: '27',
        items: [{ item_id: prod.id, description: 'Server', qty: 1, unit_price: 10000, discount_percent: 0, tax_rate_id: null, tax_amount: 1800, line_total: 11800 }],
      });
    }, /override reason is required/i);

    // UTGST sale (04 -> 04)
    const utSale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-03',
      party_id: chdCust.id,
      items: [{ item_id: prod.id, description: 'Server', qty: 1, unit_price: 10000, discount_percent: 0, tax_rate_id: null, tax_amount: 1800, line_total: 11800 }],
    });
    assert.equal(utSale.cgst_amount, 900);
    assert.equal(utSale.utgst_amount, 900);
    assert.equal(utSale.sgst_amount, 0);
    assert.equal(utSale.cgst_amount + utSale.utgst_amount, utSale.items[0].cgst_amount + utSale.items[0].utgst_amount);

    // POS override with reason succeeds & persists
    const ovSale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-04',
      party_id: chdCust.id,
      place_of_supply_state_code: '27',
      pos_override_reason: 'Site installation in Maharashtra',
      items: [{ item_id: prod.id, description: 'Server', qty: 1, unit_price: 10000, discount_percent: 0, tax_rate_id: null, tax_amount: 1800, line_total: 11800 }],
    });
    assert.equal(ovSale.supply_type, 'inter_state');
    assert.equal(ovSale.igst_amount, 1800);
    assert.equal(ovSale.pos_override_reason, 'Site installation in Maharashtra');

    // Cancel ovSale -> Output GST Payable drops back to 1800 (only utSale remains)
    dm.transactions.cancelTransaction(ovSale.id, 'Cancelled order');
    const tb = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(tb.is_balanced, true);
    const outGst = tb.rows.find((r) => r.name === 'Output GST Payable');
    assert.equal(outGst.closing_credit - outGst.closing_debit, 1800);

    dm.close();
    const dm2 = await DatabaseManager.create(tmpReg);
    assert.equal(dm2.transactions.getTransactionDetail(ovSale.id).pos_override_reason, 'Site installation in Maharashtra');
    dm2.close();
  } finally {
    fs.rmSync(tmpReg, { recursive: true, force: true });
  }
});
