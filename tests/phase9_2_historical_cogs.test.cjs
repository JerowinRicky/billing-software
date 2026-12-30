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

test('Phase 9.2: Historical COGS Reconciliation, Backdated Replay, Idempotency, Returns, Reversals & Diagnostics', async () => {
  const tmpDir = makeTmpDir('billing-p92-cogs-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const supp = dm.masters.saveParty({ name: 'Supplier P92', type: 'supplier', state_code: '29' });
    const cust = dm.masters.saveParty({ name: 'Customer P92', type: 'customer', state_code: '29' });
    const defWh = dm.inventory.getDefaultWarehouseId();
    const wh2 = dm.inventory.saveWarehouse({ name: 'Godown B', code: 'GDB' });

    // 1. Opening Stock dated Apr 1: 10 @ 100 = 1000
    const item = dm.masters.saveItem({
      type: 'product',
      name: 'COGS Replay Item',
      sale_price: 250,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      opening_stock: 10,
      opening_date: '2026-04-01',
      opening_warehouse_id: defWh,
    });

    // 2. Two sales on Apr 20 (3 units) and Apr 25 (2 units), initially at WAC 100 (COGS = 300 + 200 = 500)
    const sale1 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-9201',
      txn_date: '2026-04-20',
      party_id: cust.id,
      items: [{ item_id: item.id, description: 'COGS Replay Item', qty: 3, unit_price: 250, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 135, line_total: 885 }],
    });
    const sale2 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-9202',
      txn_date: '2026-04-25',
      party_id: cust.id,
      items: [{ item_id: item.id, description: 'COGS Replay Item', qty: 2, unit_price: 250, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 90, line_total: 590 }],
    });
    const sale1Line = sale1.items[0];

    // Warehouse transfer on Apr 26 (2 units to Godown B)
    dm.inventory.createStockTransfer({
      transfer_date: '2026-04-26',
      from_warehouse_id: defWh,
      to_warehouse_id: wh2.id,
      item_id: item.id,
      qty: 2,
    });

    // 3. Backdated purchase entered AFTER both sales, dated Apr 10: 10 @ 130 = 1300
    // New chronological WAC at Apr 10 = (10*100 + 10*130)/20 = 115!
    // Corrected COGS: sale1 = 3*115 = 345 (+45), sale2 = 2*115 = 230 (+30)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-9201',
      txn_date: '2026-04-10',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'COGS Replay Item', qty: 10, unit_price: 130, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 234, line_total: 1534 }],
    });

    let cogsDiag = dm.reports.getHistoricalCogsDiagnostics();
    assert.equal(cogsDiag.passed, true, JSON.stringify(cogsDiag));
    assert.equal(cogsDiag.missing_cogs_adjustments.length, 0);
    assert.equal(cogsDiag.inventory_valuation_vs_ledger.diff_paise, 0);
    // 15 units remaining * 115 = 1725
    assert.equal(cogsDiag.inventory_valuation_vs_ledger.ledger_paise, 172500);

    // 4. Repeated replay is strictly idempotent (creates 0 new journals)
    const jBefore = dm.journal.listJournals().length;
    const rep1 = dm.inventory.reconcileHistoricalCogsForItem(item.id);
    const rep2 = dm.inventory.reconcileHistoricalCogsForItem(item.id);
    assert.equal(rep1.length, 0);
    assert.equal(rep2.length, 0);
    assert.equal(dm.journal.listJournals().length, jBefore);

    // 5. Second backdated purchase on Apr 05: 5 @ 160 = 800
    // Apr 01: 10@100=1000; Apr 05: +5@160=800 -> 15@120=1800; Apr 10: +10@130=1300 -> 25@124=3100!
    // Corrected COGS: sale1 = 3*124 = 372, sale2 = 2*124 = 248. Remaining = 20*124 = 2480!
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-9202',
      txn_date: '2026-04-05',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'COGS Replay Item', qty: 5, unit_price: 160, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 144, line_total: 944 }],
    });

    cogsDiag = dm.reports.getHistoricalCogsDiagnostics();
    assert.equal(cogsDiag.passed, true, JSON.stringify(cogsDiag));
    assert.equal(cogsDiag.inventory_valuation_vs_ledger.ledger_paise, 248000);

    // 6. Backdated Opening Stock adjustment (+5 on Apr 01 @ 100) + backdated Stock Adjustment (-1 on Apr 12)
    dm.masters.saveItem({
      id: item.id,
      type: 'product',
      name: 'COGS Replay Item',
      sale_price: 250,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      opening_stock: 15,
      opening_date: '2026-04-01',
      opening_warehouse_id: defWh,
    });
    dm.advancedInventory.saveStockAdjustment({
      adjustment_date: '2026-04-12',
      warehouse_id: defWh,
      item_id: item.id,
      adjustment_kind: 'decrease',
      qty: 1,
      reason: 'Damaged stock',
      post_immediately: true,
    });

    // 7. Sale Return after historical COGS adjustment: return 1 unit from sale1
    dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'SR-9201',
      txn_date: '2026-04-27',
      party_id: cust.id,
      parent_txn_id: sale1.id,
      items: [{
        item_id: item.id,
        parent_item_id: sale1Line.id,
        description: 'COGS Replay Item',
        qty: 1,
        unit_price: 250,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 45,
        line_total: 295,
      }],
    });

    // 8. Cancel sale2 AFTER it had historical COGS adjustments -> must reverse original + adjustment cleanly
    dm.transactions.cancelTransaction(sale2.id, 'Customer cancelled after COGS adj');

    // 9. Batch-tracked FEFO interaction with backdated purchase
    const bItem = dm.masters.saveItem({
      type: 'product',
      name: 'Batch FEFO Item',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      track_batch_expiry: true,
    });
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-B1',
      txn_date: '2026-04-02',
      party_id: supp.id,
      items: [{
        item_id: bItem.id,
        description: 'Batch FEFO Item',
        qty: 5,
        unit_price: 100,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 90,
        line_total: 590,
        batch_number: 'B-EARLY',
        expiry_date: '2026-12-31',
      }],
    });
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-B1',
      txn_date: '2026-04-15',
      party_id: cust.id,
      items: [{ item_id: bItem.id, description: 'Batch FEFO Item', qty: 2, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 72, line_total: 472 }],
    });
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-B2',
      txn_date: '2026-04-05',
      party_id: supp.id,
      items: [{
        item_id: bItem.id,
        description: 'Batch FEFO Item',
        qty: 5,
        unit_price: 140,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 126,
        line_total: 826,
        batch_number: 'B-LATE',
        expiry_date: '2027-06-30',
      }],
    });

    // Final diagnostics, Trial Balance, Balance Sheet, SQLite integrity & FK checks
    cogsDiag = dm.reports.getHistoricalCogsDiagnostics();
    assert.equal(cogsDiag.reversal_inconsistencies.length, 0);
    assert.equal(cogsDiag.duplicate_cogs_adjustments.length, 0);
    assert.equal(cogsDiag.missing_cogs_adjustments.length, 0);

    const tb = dm.reports.getTrialBalance({ fromDate: '2026-04-01', toDate: '2026-04-30' });
    assert.equal(tb.is_balanced, true);
    const bs = dm.reports.getBalanceSheet('2026-04-30');
    assert.equal(bs.is_balanced, true);

    const coreDiag = dm.reports.getReconciliationDiagnostics();
    assert.equal(coreDiag.overall_status, 'passed', JSON.stringify(coreDiag.checks.filter((c) => c.status !== 'passed')));

    const db = dm.getDb();
    assert.equal(db.exec('PRAGMA foreign_key_check;').length, 0);
    assert.equal(db.exec('PRAGMA integrity_check;')[0].values[0][0], 'ok');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
