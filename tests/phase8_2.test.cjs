const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.2: Stock Adjustments, Physical Counts, Write-offs, Reorder Rules, Batch/FEFO, WAC & Locks', async () => {
  const tmp = makeTmpDir('billing-p82-');
  try {
    const dm = await DatabaseManager.create(tmp);

    const supplier = dm.masters.saveParty({ name: 'Pharma Supply', type: 'supplier', state_code: '27' });
    const customer = dm.masters.saveParty({ name: 'City Clinic', type: 'customer', state_code: '27' });
    const wh2 = dm.inventory.saveWarehouse({ name: 'Cold Storage', code: 'WH-COLD' });

    const stdItem = dm.masters.saveItem({
      type: 'product',
      name: 'Cotton Roll',
      sku: 'COT-01',
      sale_price: 200,
      purchase_price: 100,
      opening_stock: 10,
      opening_warehouse_id: 1,
    });

    const batchItem = dm.masters.saveItem({
      type: 'product',
      name: 'Amoxicillin Pack',
      sku: 'AMX-500',
      sale_price: 500,
      purchase_price: 200,
      opening_stock: 0,
      track_batch_expiry: true,
    });

    // 1. Draft Stock Adjustment does NOT affect stock or accounting
    const draftAdj = dm.advancedInventory.saveStockAdjustment({
      adjustment_date: '2026-12-01',
      warehouse_id: 1,
      item_id: stdItem.id,
      adjustment_kind: 'increase',
      qty: 5,
      reason: 'Found stock',
      post_immediately: false,
    });
    assert.equal(draftAdj.status, 'draft');
    assert.equal(dm.inventory.getWarehouseStock(stdItem.id, 1), 10);

    // Post adjustment (+5 -> 15) & verify duplicate post rejected
    const postedAdj = dm.advancedInventory.postStockAdjustment(draftAdj.id);
    assert.equal(postedAdj.status, 'posted');
    assert.equal(dm.inventory.getWarehouseStock(stdItem.id, 1), 15);
    assert.throws(() => dm.advancedInventory.postStockAdjustment(draftAdj.id), /already posted/i);

    // Reverse adjustment (15 -> 10)
    const revAdj = dm.advancedInventory.reverseStockAdjustment(postedAdj.id, '2026-12-02', 'Wrong bin');
    assert.equal(revAdj.status, 'reversed');
    assert.equal(dm.inventory.getWarehouseStock(stdItem.id, 1), 10);

    // 2. Physical Stock Count + Stale Detection + Variance Posting
    const cnt = dm.advancedInventory.createStockCount({
      count_date: '2026-12-03',
      warehouse_id: 1,
      performed_by: 'Auditor',
      item_ids: [stdItem.id],
    });
    assert.equal(cnt.items[0].system_qty, 10);

    // Enter counted qty = 8 (-2 variance)
    const cntUpdated = dm.advancedInventory.updateStockCountLines(
      cnt.id,
      [{ item_id: stdItem.id, counted_qty: 8 }],
      'completed'
    );
    assert.equal(cntUpdated.items[0].variance_qty, -2);

    // Simulate newer movement making count snapshot stale
    const decAdj = dm.advancedInventory.saveStockAdjustment({
      adjustment_date: '2026-12-03',
      warehouse_id: 1,
      item_id: stdItem.id,
      adjustment_kind: 'decrease',
      qty: 1,
      reason: 'Missing stock',
      post_immediately: true,
    });
    assert.equal(dm.inventory.getWarehouseStock(stdItem.id, 1), 9);

    // Posting stale count without forceOverwrite must reject
    assert.throws(() => dm.advancedInventory.postStockCount(cnt.id, false), /Stale stock count/i);

    // Reversing decAdj leaves stock at 10; explicit confirmation posts count (-2 -> 8) & blocks duplicate post
    dm.advancedInventory.reverseStockAdjustment(decAdj.id, '2026-12-03');
    const cntPosted = dm.advancedInventory.postStockCount(cnt.id, true);
    assert.equal(cntPosted.status, 'posted');
    assert.equal(dm.inventory.getWarehouseStock(stdItem.id, 1), 8);
    assert.throws(() => dm.advancedInventory.postStockCount(cnt.id, true), /already been posted/i);

    // 3. Damaged & Expired Write-offs + Insufficient Stock Guard
    const woff = dm.advancedInventory.saveStockAdjustment({
      adjustment_date: '2026-12-04',
      warehouse_id: 1,
      item_id: stdItem.id,
      adjustment_kind: 'write_off',
      qty: 2,
      reason: 'Damaged stock',
      post_immediately: true,
    });
    assert.equal(woff.status, 'posted');
    assert.equal(dm.inventory.getWarehouseStock(stdItem.id, 1), 6);

    assert.throws(() => {
      dm.advancedInventory.saveStockAdjustment({
        adjustment_date: '2026-12-04',
        warehouse_id: 1,
        item_id: stdItem.id,
        adjustment_kind: 'write_off',
        qty: 50,
        reason: 'Expired stock',
        post_immediately: true,
      });
    }, /exceeds available warehouse stock/i);

    // 4. Reorder Levels & Warehouse-specific Thresholds
    dm.advancedInventory.saveReorderRule({
      item_id: stdItem.id,
      warehouse_id: 1,
      min_stock: 5,
      reorder_level: 10,
      preferred_reorder_qty: 20,
      max_stock: 30,
      preferred_supplier_id: supplier.id,
    });
    const rules = dm.advancedInventory.listReorderRules(1);
    assert.equal(rules.length, 1);
    assert.equal(rules[0].alert_status, 'below_reorder');
    assert.equal(rules[0].suggested_order_qty, 24); // max 30 - current 6

    // 5. Batch & Expiry Tracking (Purchase -> FEFO Sale -> Expired rejection -> Transfer -> Reversal)
    // Receive 3 batches via Purchase:
    // B-EXP (expired 2026-12-01, qty 5), B-SOON (expires 2026-12-20, qty 5), B-LATER (expires 2027-06-01, qty 5)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-05',
      warehouse_id: 1,
      party_id: supplier.id,
      items: [
        { item_id: batchItem.id, description: 'Amoxicillin Pack', qty: 5, unit_price: 200, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000, batch_number: 'B-EXP', expiry_date: '2026-12-01' },
        { item_id: batchItem.id, description: 'Amoxicillin Pack', qty: 5, unit_price: 200, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000, batch_number: 'B-SOON', expiry_date: '2026-12-20' },
        { item_id: batchItem.id, description: 'Amoxicillin Pack', qty: 5, unit_price: 200, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000, batch_number: 'B-LATER', expiry_date: '2027-06-01' },
      ],
    });

    // Write off expired batch B-EXP cleanly
    const expBatch = dm.advancedInventory.listItemBatches({ itemId: batchItem.id, warehouseId: 1 }).find((b) => b.batch_number === 'B-EXP');
    dm.advancedInventory.saveStockAdjustment({
      adjustment_date: '2026-12-05',
      warehouse_id: 1,
      item_id: batchItem.id,
      adjustment_kind: 'write_off',
      qty: 5,
      reason: 'Expired stock',
      batch_id: expBatch.id,
      post_immediately: true,
    });

    // Attempting to sell 12 units (only 10 non-expired remain) must fail!
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_date: '2026-12-06',
        warehouse_id: 1,
        party_id: customer.id,
        items: [{ item_id: batchItem.id, description: 'Amoxicillin Pack', qty: 12, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 6000 }],
      });
    }, /Insufficient/i);

    // Sell 7 units -> FEFO consumes all 5 of B-SOON + 2 of B-LATER!
    const batchSale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-06',
      warehouse_id: 1,
      party_id: customer.id,
      items: [{ item_id: batchItem.id, description: 'Amoxicillin Pack', qty: 7, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 3500 }],
    });
    let activeBatches = dm.advancedInventory.listItemBatches({ itemId: batchItem.id, warehouseId: 1 });
    assert.equal(activeBatches.length, 1);
    assert.equal(activeBatches[0].batch_number, 'B-LATER');
    assert.equal(activeBatches[0].remaining_qty, 3);

    // Cancel batchSale -> restores B-SOON (5) and B-LATER (5)!
    dm.transactions.cancelTransaction(batchSale.id, 'Customer returned before dispatch');
    activeBatches = dm.advancedInventory.listItemBatches({ itemId: batchItem.id, warehouseId: 1 });
    assert.equal(activeBatches.find((b) => b.batch_number === 'B-SOON').remaining_qty, 5);
    assert.equal(activeBatches.find((b) => b.batch_number === 'B-LATER').remaining_qty, 5);

    // Transfer 4 units to Cold Storage (WH-COLD) -> transfers from B-SOON (FEFO)
    const trf = dm.inventory.createStockTransfer({
      transfer_date: '2026-12-07',
      from_warehouse_id: 1,
      to_warehouse_id: wh2.id,
      item_id: batchItem.id,
      qty: 4,
    });
    const wh2Batches = dm.advancedInventory.listItemBatches({ itemId: batchItem.id, warehouseId: wh2.id });
    assert.equal(wh2Batches.length, 1);
    assert.equal(wh2Batches[0].batch_number, 'B-SOON');
    assert.equal(wh2Batches[0].remaining_qty, 4);

    // Reverse transfer -> restores WH1 B-SOON (5) & empties WH2 B-SOON (0)
    dm.inventory.reverseStockTransfer(trf.id, '2026-12-07');
    assert.equal(dm.advancedInventory.listItemBatches({ itemId: batchItem.id, warehouseId: wh2.id }).length, 0);
    assert.equal(
      dm.advancedInventory.listItemBatches({ itemId: batchItem.id, warehouseId: 1 }).find((b) => b.batch_number === 'B-SOON').remaining_qty,
      5
    );

    // 6. Accounting Period Lock Enforcement
    const fy = dm.listAccountingPeriods().find((p) => p.start_date <= '2026-12-07' && p.end_date >= '2026-12-07');
    if (fy) {
      dm.lockAccountingPeriod(fy.fy_key, 'Month end');
      assert.throws(() => {
        dm.advancedInventory.saveStockAdjustment({
          adjustment_date: '2026-12-07',
          warehouse_id: 1,
          item_id: stdItem.id,
          adjustment_kind: 'increase',
          qty: 1,
          reason: 'Other',
          post_immediately: true,
        });
      }, /locked/i);
      dm.unlockAccountingPeriod(fy.fy_key, 'Reopen');
    }

    // 7. Full Accounting & WAC Reconciliation + Reports + Persistence
    const rec = dm.reports.getReconciliationDiagnostics();
    assert.equal(rec.overall_status, 'passed');
    for (const c of rec.checks) {
      assert.equal(c.status, 'passed', `Check ${c.id} failed: ${c.summary}`);
    }
    const tb = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(tb.is_balanced, true);

    const whVal = dm.reports.getWarehouseValuationReport();
    assert.ok(whVal.length >= 2);

    dm.close();
    const dm2 = await DatabaseManager.create(tmp);
    assert.equal(dm2.inventory.getWarehouseStock(stdItem.id, 1), 6);
    assert.equal(dm2.inventory.getWarehouseStock(batchItem.id, 1), 10);
    assert.equal(dm2.reports.getReconciliationDiagnostics().overall_status, 'passed');
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
