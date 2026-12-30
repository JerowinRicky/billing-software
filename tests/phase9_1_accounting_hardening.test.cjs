const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function approxEq(actual, expected, eps = 0.02) {
  assert.ok(Math.abs(actual - expected) <= eps, `Expected ${actual} ≈ ${expected}`);
}

test('Phase 9.1: Opening Stock Date, Party Opening Balance Direction Switch, and AR/AP Control Reconciliation', async () => {
  const tmpDir = makeTmpDir('billing-p91-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    // 1. Opening Stock Date validation & chronological replay
    assert.throws(() => {
      dm.masters.saveItem({
        type: 'product',
        name: 'Bad Date Item',
        purchase_price: 100,
        opening_stock: 5,
        opening_date: '2026-02-30',
      });
    }, /not a valid calendar date/i);

    assert.throws(() => {
      dm.masters.saveItem({
        type: 'product',
        name: 'Bad Fmt Item',
        purchase_price: 100,
        opening_stock: 5,
        opening_date: '01-04-2026',
      });
    }, /YYYY-MM-DD/i);

    const wh2 = dm.inventory.saveWarehouse({ name: 'Secondary WH', code: 'WH02' });
    const item = dm.masters.saveItem({
      type: 'product',
      name: 'Replay Product',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      opening_stock: 10,
      opening_date: '2026-04-01',
      opening_warehouse_id: wh2.id,
    });
    assert.equal(dm.inventory.getWarehouseStock(item.id, wh2.id), 10);

    // Batch-tracked opening stock
    const batchItem = dm.masters.saveItem({
      type: 'product',
      name: 'Batch Opening Item',
      sale_price: 150,
      purchase_price: 80,
      opening_stock: 4,
      opening_date: '2026-04-01',
      track_batch_expiry: true,
    });
    assert.equal(dm.inventory.getWarehouseStock(batchItem.id, null), 4);

    const supp = dm.masters.saveParty({
      name: 'Vendor One',
      type: 'supplier',
      state_code: '29',
      opening_balance: 2000,
      balance_type: 'payable',
      opening_date: '2026-04-01',
    });
    const cust = dm.masters.saveParty({
      name: 'Customer One',
      type: 'customer',
      state_code: '29',
      opening_balance: 5000,
      balance_type: 'receivable',
      opening_date: '2026-04-01',
    });

    // Purchase dated Apr 15: 10 @ 120 (WAC becomes (1000+1200)/20 = 110)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-9101',
      txn_date: '2026-04-15',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'Replay Product', qty: 10, unit_price: 120, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 216, line_total: 1416 }],
    });

    // Sale dated Apr 20: 5 units (from wh2)
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-9101',
      txn_date: '2026-04-20',
      party_id: cust.id,
      warehouse_id: wh2.id,
      items: [{ item_id: item.id, description: 'Replay Product', qty: 5, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
    });

    // Backdated purchase entered AFTER the sale, dated Apr 10: 10 @ 130
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-9102',
      txn_date: '2026-04-10',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'Replay Product', qty: 10, unit_price: 130, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 234, line_total: 1534 }],
    });

    // Chronological replay: Apr 1 (10@100=1000) + Apr 10 (10@130=1300 -> 20@115) + Apr 15 (10@120=1200 -> 30@116.6667) - Apr 20 (5) = 25 @ 116.67
    assert.equal(dm.inventory.getWarehouseStock(item.id, null), 25);
    approxEq(dm.inventory.getItemAvgCost(item.id), 116.67, 0.02);

    // Opening stock adjustment (+5 dated Apr 1)
    dm.masters.saveItem({
      id: item.id,
      type: 'product',
      name: 'Replay Product',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      opening_stock: 15,
      opening_date: '2026-04-01',
      opening_warehouse_id: wh2.id,
    });
    assert.equal(dm.inventory.getWarehouseStock(item.id, null), 30);

    // 2. Party Opening Balance Integrity
    const obTestParty = dm.masters.saveParty({
      name: 'OB Switch Party',
      type: 'customer',
      opening_balance: 5000,
      balance_type: 'receivable',
      opening_date: '2026-04-01',
    });
    const jCount1 = dm.journal.listJournals().length;

    // Increase 5000 -> 7000
    dm.masters.saveParty({
      id: obTestParty.id,
      name: 'OB Switch Party',
      type: 'customer',
      opening_balance: 7000,
      balance_type: 'receivable',
      opening_date: '2026-04-01',
    });
    assert.equal(dm.journal.listJournals().length, jCount1 + 1);

    // Decrease 7000 -> 4000
    dm.masters.saveParty({
      id: obTestParty.id,
      name: 'OB Switch Party',
      type: 'customer',
      opening_balance: 4000,
      balance_type: 'receivable',
      opening_date: '2026-04-01',
    });
    assert.equal(dm.journal.listJournals().length, jCount1 + 2);

    // Edit details & party type without changing opening balance + repeated identical save -> 0 new journals!
    dm.masters.saveParty({
      id: obTestParty.id,
      name: 'OB Switch Party',
      type: 'both',
      phone: '9999988888',
      opening_balance: 4000,
      balance_type: 'receivable',
      opening_date: '2026-04-01',
    });
    dm.masters.saveParty({
      id: obTestParty.id,
      name: 'OB Switch Party',
      type: 'both',
      phone: '9999988888',
      opening_balance: 4000,
      balance_type: 'receivable',
      opening_date: '2026-04-01',
    });
    assert.equal(dm.journal.listJournals().length, jCount1 + 2);

    // Switch balance direction: receivable 4000 -> payable 1500
    dm.masters.saveParty({
      id: obTestParty.id,
      name: 'OB Switch Party',
      type: 'both',
      opening_balance: 1500,
      balance_type: 'payable',
      opening_date: '2026-04-01',
    });
    let ctrl = dm.reports.getControlAccountReconciliation();
    assert.equal(ctrl.ar_balanced, true, JSON.stringify(ctrl));
    assert.equal(ctrl.ap_balanced, true, JSON.stringify(ctrl));
    assert.equal(ctrl.party_mismatches.length, 0);

    // Set opening balance to zero
    dm.masters.saveParty({
      id: obTestParty.id,
      name: 'OB Switch Party',
      type: 'both',
      opening_balance: 0,
      balance_type: 'payable',
      opening_date: '2026-04-01',
    });
    ctrl = dm.reports.getControlAccountReconciliation();
    assert.equal(ctrl.ar_balanced, true);
    assert.equal(ctrl.ap_balanced, true);
    assert.equal(ctrl.party_mismatches.length, 0);

    // 3. Multi-FY AR/AP Control Account Reconciliation with notes, advances & reversals
    const idleParty = dm.masters.saveParty({ name: 'Inactive Party', type: 'customer' });
    assert.ok(idleParty.id);

    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    // Multi-FY sale in March 2026 (FY 2025-26) + Credit Note + Debit Note + Receipt + Reversal
    const marSale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-MAR-91',
      txn_date: '2026-03-25',
      party_id: cust.id,
      items: [{ item_id: item.id, description: 'Replay Product', qty: 2, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 72, line_total: 472 }],
    });
    dm.transactions.createTransaction({
      txn_type: 'credit_note',
      note_direction: 'sale',
      txn_number: 'CN-9101',
      txn_date: '2026-04-22',
      party_id: cust.id,
      original_txn_id: marSale.id,
      note_reason: 'Price difference',
      tax_incidence_not_passed: true,
      affect_inventory: false,
      items: [{ description: 'Discount', qty: 1, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 18, line_total: 118 }],
    });
    dm.transactions.createTransaction({
      txn_type: 'debit_note',
      note_direction: 'purchase',
      txn_number: 'DN-9101',
      txn_date: '2026-04-22',
      party_id: supp.id,
      note_reason: 'Freight charge',
      affect_inventory: false,
      items: [{ description: 'Freight', qty: 1, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 18, line_total: 118 }],
    });

    const pIn = dm.payments.recordPayment({
      payment_date: '2026-04-23',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 500,
      allocations: [{ transaction_id: marSale.id, allocated_amount: 200 }],
    });
    const pOut = dm.payments.recordPayment({
      payment_date: '2026-04-23',
      direction: 'out',
      party_id: supp.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 400,
    });
    dm.payments.reversePayment(pIn.id, '2026-04-24', 'Test reversal in');
    dm.payments.reversePayment(pOut.id, '2026-04-24', 'Test reversal out');

    ctrl = dm.reports.getControlAccountReconciliation();
    assert.equal(ctrl.ar_balanced, true, JSON.stringify(ctrl));
    assert.equal(ctrl.ap_balanced, true, JSON.stringify(ctrl));
    assert.equal(ctrl.ar_unexplained_difference, 0);
    assert.equal(ctrl.ap_unexplained_difference, 0);
    assert.equal(ctrl.unattributed_ar_ledger, 0);
    assert.equal(ctrl.unattributed_ap_ledger, 0);
    assert.equal(ctrl.party_mismatches.length, 0);

    // Trial Balance, Balance Sheet, SQLite integrity & FK checks
    const tb = dm.reports.getTrialBalance({ fromDate: '2026-03-01', toDate: '2026-04-30' });
    assert.equal(tb.is_balanced, true);
    const bs = dm.reports.getBalanceSheet('2026-04-30');
    assert.equal(bs.is_balanced, true);

    const db = dm.getDb();
    assert.equal(db.exec('PRAGMA foreign_key_check;').length, 0);
    assert.equal(db.exec('PRAGMA integrity_check;')[0].values[0][0], 'ok');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
