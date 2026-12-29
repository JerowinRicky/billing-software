const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.2.2: Legacy batch conversion, standalone sales return, count reversal, mixed reconciliation & accounting', async () => {
  const tmp = makeTmpDir('billing-p822-');
  try {
    const dm = await DatabaseManager.create(tmp);

    const customer = dm.masters.saveParty({ name: 'Walkin Clinic', type: 'customer', state_code: '27' });
    const wh2 = dm.inventory.saveWarehouse({ name: 'North Depot', code: 'WH-NORTH' });

    // Non-batch item with stock across 2 warehouses -> must NOT trigger false batch mismatch!
    const nonBatch = dm.masters.saveItem({
      type: 'product',
      name: 'Gloves Box',
      sku: 'GLV-01',
      sale_price: 150,
      purchase_price: 80,
      opening_stock: 20,
      opening_warehouse_id: 1,
      track_batch_expiry: false,
    });
    dm.inventory.createStockTransfer({
      transfer_date: '2026-12-01',
      from_warehouse_id: 1,
      to_warehouse_id: wh2.id,
      item_id: nonBatch.id,
      qty: 5,
    });

    // Legacy item with 10 units, then user enables track_batch_expiry = true
    const legacy = dm.masters.saveItem({
      type: 'product',
      name: 'Syringe Pack',
      sku: 'SYR-10',
      sale_price: 120,
      purchase_price: 50,
      opening_stock: 10,
      opening_warehouse_id: 1,
      track_batch_expiry: false,
    });
    dm.masters.saveItem({
      id: legacy.id,
      type: 'product',
      name: 'Syringe Pack',
      sku: 'SYR-10',
      sale_price: 120,
      purchase_price: 50,
      opening_stock: 10,
      opening_warehouse_id: 1,
      track_batch_expiry: true,
    });

    // Check #12 flags warning for legacy unbatched stock, Check #13 passes
    let diag = dm.reports.getReconciliationDiagnostics();
    assert.equal(diag.checks.find((c) => c.id === 'batch_warehouse_reconciliation').status, 'warning');
    assert.equal(diag.checks.find((c) => c.id === 'batch_movement_integrity').status, 'passed');

    const unbatched = dm.advancedInventory.listUnbatchedBatchItems();
    assert.equal(unbatched.length, 1);
    assert.equal(unbatched[0].unbatched_qty, 10);

    // Over-assignment rejected
    assert.throws(() => {
      dm.advancedInventory.assignLegacyOpeningBatches({
        item_id: legacy.id,
        warehouse_id: 1,
        batches: [{ batch_number: 'LEG-X', expiry_date: '2027-05-01', qty: 12 }],
      });
    }, /exceeds unbatched stock/i);

    const journalsBeforeLegacy = dm.journal.listJournals().length;
    // Assign 6 to LEG-A and 4 to LEG-B -> no duplicate stock_movements or journals!
    dm.advancedInventory.assignLegacyOpeningBatches({
      item_id: legacy.id,
      warehouse_id: 1,
      batches: [
        { batch_number: 'LEG-A', expiry_date: '2027-02-01', qty: 6 },
        { batch_number: 'LEG-B', expiry_date: '2027-08-01', qty: 4 },
      ],
    });
    assert.equal(dm.inventory.getWarehouseStock(legacy.id, 1), 10);
    assert.equal(dm.journal.listJournals().length, journalsBeforeLegacy);
    assert.equal(dm.advancedInventory.listUnbatchedBatchItems().length, 0);

    diag = dm.reports.getReconciliationDiagnostics();
    assert.equal(diag.overall_status, 'passed');

    // 2. Standalone Sales Return on batch-tracked item
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale_return',
        txn_date: '2026-12-05',
        warehouse_id: 1,
        party_id: customer.id,
        items: [{ item_id: legacy.id, description: 'Syringe Pack', qty: 2, unit_price: 120, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 240 }],
      });
    }, /Batch number is required/i);

    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale_return',
        txn_date: '2026-12-05',
        warehouse_id: 1,
        party_id: customer.id,
        items: [{ item_id: legacy.id, description: 'Syringe Pack', qty: 2, unit_price: 120, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 240, batch_number: 'RET-EXP', expiry_date: '2026-11-01' }],
      });
    }, /expired batch/i);

    dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_date: '2026-12-05',
      warehouse_id: 1,
      party_id: customer.id,
      items: [{ item_id: legacy.id, description: 'Syringe Pack', qty: 2, unit_price: 120, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 240, batch_number: 'RET-OK', expiry_date: '2027-10-01' }],
    });
    assert.equal(dm.inventory.getWarehouseStock(legacy.id, 1), 12);

    // 3. Posted Physical Stock Count Reversal
    const cnt = dm.advancedInventory.createStockCount({
      count_date: '2026-12-06',
      warehouse_id: 1,
      item_ids: [nonBatch.id],
    });
    dm.advancedInventory.updateStockCountLines(cnt.id, [{ item_id: nonBatch.id, counted_qty: 18 }], 'completed');
    dm.advancedInventory.postStockCount(cnt.id, false);
    assert.equal(dm.inventory.getWarehouseStock(nonBatch.id, 1), 18); // +3 variance

    const revCnt = dm.advancedInventory.reverseStockCount(cnt.id, '2026-12-07', 'Recount error');
    assert.equal(revCnt.status, 'cancelled');
    assert.equal(dm.inventory.getWarehouseStock(nonBatch.id, 1), 15);

    // 4. Adjustment Accounting Verification (Found vs Missing)
    const foundAdj = dm.advancedInventory.saveStockAdjustment({
      adjustment_date: '2026-12-08',
      warehouse_id: 1,
      item_id: nonBatch.id,
      adjustment_kind: 'increase',
      qty: 2,
      reason: 'Found stock',
      post_immediately: true,
    });
    const missAdj = dm.advancedInventory.saveStockAdjustment({
      adjustment_date: '2026-12-08',
      warehouse_id: 1,
      item_id: nonBatch.id,
      adjustment_kind: 'decrease',
      qty: 1,
      reason: 'Missing stock',
      post_immediately: true,
    });
    assert.equal(foundAdj.status, 'posted');
    assert.equal(missAdj.status, 'posted');
    assert.equal(dm.inventory.getWarehouseStock(nonBatch.id, 1), 16);

    const tb = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(tb.is_balanced, true);
    assert.ok(tb.rows.some((r) => r.name === 'Inventory Adjustment Gain' && r.period_credit > 0));
    assert.ok(tb.rows.some((r) => r.name === 'Inventory Adjustment Loss' && r.period_debit > 0));

    // Final reconciliation + persistence across reopen
    diag = dm.reports.getReconciliationDiagnostics();
    assert.equal(diag.overall_status, 'passed');
    dm.close();
    const dm2 = await DatabaseManager.create(tmp);
    assert.equal(dm2.reports.getReconciliationDiagnostics().overall_status, 'passed');
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
