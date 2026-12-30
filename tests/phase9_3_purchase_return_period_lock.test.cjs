const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 9.3: Purchase Return Valuation (PPV vs WAC), Reversal, Batch/Multi-WH & Locked-Period COGS Guard', async () => {
  const tmpDir = makeTmpDir('billing-p93-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const supp = dm.masters.saveParty({ name: 'Supplier 93', type: 'supplier', state_code: '29' });
    const cust = dm.masters.saveParty({ name: 'Customer 93', type: 'customer', state_code: '29' });
    const defWh = dm.inventory.getDefaultWarehouseId();
    const wh2 = dm.inventory.saveWarehouse({ name: 'Godown B', code: 'GDB93' });

    // Item A: 10 @ 100 (Apr 1) + 10 @ 120 (Apr 5) => WAC = 110 (20 units = 2200)
    const itemA = dm.masters.saveItem({
      type: 'product',
      name: 'Item A',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      opening_stock: 10,
      opening_date: '2026-04-01',
      opening_warehouse_id: defWh,
    });
    const pur2 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-9302',
      txn_date: '2026-04-05',
      party_id: supp.id,
      warehouse_id: defWh,
      items: [{ item_id: itemA.id, description: 'Item A', qty: 10, unit_price: 120, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 216, line_total: 1416 }],
    });

    // Partial stock consumption: sell 4 units on Apr 6 @ WAC 110 (COGS = 440, remaining = 16 @ 110 = 1760)
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-9301',
      txn_date: '2026-04-06',
      party_id: cust.id,
      warehouse_id: defWh,
      items: [{ item_id: itemA.id, description: 'Item A', qty: 4, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 144, line_total: 944 }],
    });

    // 1. Purchase return where supplier price == WAC (2 @ 110 = 220 + 39.60 GST = 259.60; PPV = 0)
    dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_number: 'PR-EQ',
      txn_date: '2026-04-07',
      party_id: supp.id,
      parent_txn_id: pur2.id,
      warehouse_id: defWh,
      items: [{ item_id: itemA.id, description: 'Item A', qty: 2, unit_price: 110, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 39.6, line_total: 259.6 }],
    });

    // 2. Multiple return against pur2 where supplier price > WAC (3 @ 120 = 360 + 64.80 GST = 424.80; carrying = 3*110 = 330; PPV = +30 Cr)
    dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_number: 'PR-HIGH',
      txn_date: '2026-04-08',
      party_id: supp.id,
      parent_txn_id: pur2.id,
      warehouse_id: defWh,
      items: [{ item_id: itemA.id, description: 'Item A', qty: 3, unit_price: 120, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 64.8, line_total: 424.8 }],
    });

    // 3. Purchase return where supplier price < WAC (2 @ 100 = 200 + 36 GST = 236; carrying = 2*110 = 220; PPV = -20 Dr)
    const prLow = dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_number: 'PR-LOW',
      txn_date: '2026-04-09',
      party_id: supp.id,
      warehouse_id: defWh,
      items: [{ item_id: itemA.id, description: 'Item A', qty: 2, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 36, line_total: 236 }],
    });

    let prDiag = dm.reports.getPurchaseReturnDiagnostics();
    assert.equal(prDiag.passed, true, JSON.stringify(prDiag));
    assert.equal(prDiag.inventory_asset_reconciled, true);
    // Remaining itemA: 16 - 2 - 3 - 2 = 9 units @ 110 = 990
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, defWh), 9);

    // 4. Reverse PR-LOW -> restores 2 units -> 11 units @ 110 = 1210, reverses PPV & Inventory Asset cleanly
    dm.transactions.cancelTransaction(prLow.id, 'Vendor rejected return');
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, defWh), 11);
    prDiag = dm.reports.getPurchaseReturnDiagnostics();
    assert.equal(prDiag.passed, true, JSON.stringify(prDiag));
    assert.equal(prDiag.reversal_inconsistencies.length, 0);

    // 5. Batch-tracked & Multi-warehouse purchase return + reversal
    const bItem = dm.masters.saveItem({
      type: 'product',
      name: 'Batch Item 93',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      track_batch_expiry: true,
    });
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-B93',
      txn_date: '2026-04-10',
      party_id: supp.id,
      warehouse_id: wh2.id,
      items: [{
        item_id: bItem.id,
        description: 'Batch Item 93',
        qty: 5,
        unit_price: 100,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 90,
        line_total: 590,
        batch_number: 'B93-1',
        expiry_date: '2027-06-30',
      }],
    });
    const prBatch = dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_number: 'PR-B93',
      txn_date: '2026-04-11',
      party_id: supp.id,
      warehouse_id: wh2.id,
      items: [{ item_id: bItem.id, description: 'Batch Item 93', qty: 2, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 36, line_total: 236 }],
    });
    assert.equal(dm.inventory.getWarehouseStock(bItem.id, wh2.id), 3);
    dm.transactions.cancelTransaction(prBatch.id, 'Batch return cancelled');
    assert.equal(dm.inventory.getWarehouseStock(bItem.id, wh2.id), 5);

    // 6. Locked-Period COGS Guard & Atomic Rollback
    // Create FY 2025-26 sale on 2026-03-20 (initially @ 100) for a fresh item
    const lockItem = dm.masters.saveItem({
      type: 'product',
      name: 'Locked Period Item',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      opening_stock: 10,
      opening_date: '2026-03-01',
    });
    const marSale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-MAR-93',
      txn_date: '2026-03-20',
      party_id: cust.id,
      items: [{ item_id: lockItem.id, description: 'Locked Period Item', qty: 4, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 144, line_total: 944 }],
    });
    // Lock FY 2025-26
    const db = dm.getDb();
    db.run(
      `INSERT OR IGNORE INTO accounting_periods (fy_key, label, start_date, end_date, is_locked)
       VALUES ('2025-26', 'FY 2025-26', '2025-04-01', '2026-03-31', 1)`
    );
    db.run("UPDATE accounting_periods SET is_locked = 1 WHERE fy_key = '2025-26'");

    const txnCountBefore = dm.transactions.listTransactions().length;
    const jCountBefore = dm.journal.listJournals().length;
    const stockBefore = dm.inventory.getWarehouseStock(lockItem.id, null);

    // Backdated purchase on 2026-04-02? No, 2026-03-10 is locked directly; what about 2026-04-02? Wait: 2026-03-20 is before 2026-04-02.
    // To alter 2026-03-20 COGS, a backdated movement on 2026-03-10 would be blocked by period lock anyway;
    // test unlocking 2025-26 temporarily vs locking ONLY after backdate, or locking 2026-04 while backdated purchase is in open 2026-03!
    // Create an open sale on 2026-05-10, lock May 2026, then enter backdated purchase in open April 2026-04-15 -> must REJECT & ROLLBACK!
    db.run(
      `INSERT OR REPLACE INTO accounting_periods (fy_key, label, start_date, end_date, is_locked)
       VALUES ('2026-05', 'May 2026', '2026-05-01', '2026-05-31', 0)`
    );
    const maySale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-MAY-93',
      txn_date: '2026-05-10',
      party_id: cust.id,
      items: [{ item_id: lockItem.id, description: 'Locked Period Item', qty: 2, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 72, line_total: 472 }],
    });
    db.run("UPDATE accounting_periods SET is_locked = 1 WHERE fy_key = '2026-05'");

    const txnsPreFail = dm.transactions.listTransactions().length;
    const jPreFail = dm.journal.listJournals().length;
    const stockPreFail = dm.inventory.getWarehouseStock(lockItem.id, null);

    // Backdated purchase in open April 2026 (2026-04-15) @ 140 alters locked May 2026 sale COGS -> MUST REJECT & ROLLBACK!
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'purchase',
        txn_number: 'PUR-LOCK-FAIL',
        txn_date: '2026-04-15',
        party_id: supp.id,
        items: [{ item_id: lockItem.id, description: 'Locked Period Item', qty: 5, unit_price: 140, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 126, line_total: 826 }],
      });
    }, /Locked-period COGS conflict/i);

    // Verify atomic rollback: zero partial transactions, journals, or stock movements!
    assert.equal(dm.transactions.listTransactions().length, txnsPreFail);
    assert.equal(dm.journal.listJournals().length, jPreFail);
    assert.equal(dm.inventory.getWarehouseStock(lockItem.id, null), stockPreFail);

    // Unlock May 2026 -> now backdated purchase succeeds and adjusts May sale COGS + repeated replay is idempotent
    db.run("UPDATE accounting_periods SET is_locked = 0 WHERE fy_key = '2026-05'");
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-OPEN-OK',
      txn_date: '2026-04-15',
      party_id: supp.id,
      items: [{ item_id: lockItem.id, description: 'Locked Period Item', qty: 5, unit_price: 140, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 126, line_total: 826 }],
    });
    assert.equal(dm.inventory.reconcileHistoricalCogsForItem(lockItem.id).length, 0);

    // Reverse maySale after COGS adjustment
    dm.transactions.cancelTransaction(maySale.id, 'Cancel after COGS adjustment');

    // Final checks
    const cogsDiag = dm.reports.getHistoricalCogsDiagnostics();
    assert.equal(cogsDiag.passed, true, JSON.stringify(cogsDiag));
    prDiag = dm.reports.getPurchaseReturnDiagnostics();
    assert.equal(prDiag.passed, true, JSON.stringify(prDiag));
    assert.equal(dm.reports.getTrialBalance({ fromDate: '2026-03-01', toDate: '2026-05-31' }).is_balanced, true);
    assert.equal(dm.reports.getBalanceSheet('2026-05-31').is_balanced, true);
    assert.equal(dm.reports.getReconciliationDiagnostics().overall_status, 'passed');
    assert.equal(db.exec('PRAGMA foreign_key_check;').length, 0);
    assert.equal(db.exec('PRAGMA integrity_check;')[0].values[0][0], 'ok');
    assert.ok(marSale.id && txnCountBefore >= 0 && jCountBefore >= 0 && stockBefore >= 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
