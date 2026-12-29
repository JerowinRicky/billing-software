const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.2.1: Multi-batch purchase, FEFO determinism, DC/Invoice/Return batch traceability, recount, dashboard alerts & reconciliation', async () => {
  const tmp = makeTmpDir('billing-p821-');
  try {
    const dm = await DatabaseManager.create(tmp);

    const supplier = dm.masters.saveParty({ name: 'MedSupply Co', type: 'supplier', state_code: '27' });
    const customer = dm.masters.saveParty({ name: 'Care Clinic', type: 'customer', state_code: '27' });
    const wh2 = dm.inventory.saveWarehouse({ name: 'South Hub', code: 'WH-SOUTH' });

    const med = dm.masters.saveItem({
      type: 'product',
      name: 'Paracetamol 650',
      sku: 'PARA-650',
      sale_price: 100,
      purchase_price: 40,
      opening_stock: 0,
      track_batch_expiry: true,
    });

    // 1. Missing batch number & invalid mfg/expiry rejected for batch-tracked item
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'purchase',
        txn_date: '2026-12-01',
        warehouse_id: 1,
        party_id: supplier.id,
        items: [{ item_id: med.id, description: 'Paracetamol 650', qty: 5, unit_price: 40, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 200 }],
      });
    }, /Batch number is required/i);

    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'purchase',
        txn_date: '2026-12-01',
        warehouse_id: 1,
        party_id: supplier.id,
        items: [{ item_id: med.id, description: 'Paracetamol 650', qty: 5, unit_price: 40, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 200, batch_number: 'B-BAD', mfg_date: '2026-12-10', expiry_date: '2026-12-01' }],
      });
    }, /cannot precede manufacturing date/i);

    // 2. Multi-batch purchase (same item, 3 batches: B1 & B2 identical expiry 2027-01-15, B3 later 2027-06-30)
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      warehouse_id: 1,
      party_id: supplier.id,
      items: [
        { item_id: med.id, description: 'Paracetamol 650', qty: 5, unit_price: 40, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 200, batch_number: 'B1', mfg_date: '2026-11-01', expiry_date: '2027-01-15' },
        { item_id: med.id, description: 'Paracetamol 650', qty: 5, unit_price: 40, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 200, batch_number: 'B2', mfg_date: '2026-11-05', expiry_date: '2027-01-15' },
        { item_id: med.id, description: 'Paracetamol 650', qty: 10, unit_price: 50, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 500, batch_number: 'B3', mfg_date: '2026-11-10', expiry_date: '2027-06-30' },
      ],
    });
    // WAC = (5*40 + 5*40 + 10*50) / 20 = 900 / 20 = 45
    assert.equal(dm.inventory.getItemAvgCost(med.id), 45);

    // 3. FEFO deterministic consumption across B1 (5) + B2 (2 of 5) via Delivery Challan (qty 7)
    const dc = dm.transactions.createTransaction({
      txn_type: 'delivery_challan',
      txn_date: '2026-12-05',
      warehouse_id: 1,
      party_id: customer.id,
      items: [{ item_id: med.id, description: 'Paracetamol 650', qty: 7, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 700 }],
    });
    let batches = dm.advancedInventory.listItemBatches({ itemId: med.id, warehouseId: 1, includeEmpty: true });
    assert.equal(batches.find((b) => b.batch_number === 'B1').remaining_qty, 0);
    assert.equal(batches.find((b) => b.batch_number === 'B2').remaining_qty, 3);
    assert.equal(batches.find((b) => b.batch_number === 'B3').remaining_qty, 10);

    // Partial invoice from DC (4 of 7) -> does NOT consume batches a second time!
    const inv1 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-06',
      warehouse_id: 1,
      party_id: customer.id,
      items: [{ item_id: med.id, description: 'Paracetamol 650', qty: 4, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 400 }],
      source_links: [{ line_index: 0, parent_txn_id: dc.id, parent_item_id: dc.items[0].id, converted_qty: 4 }],
    });
    batches = dm.advancedInventory.listItemBatches({ itemId: med.id, warehouseId: 1, includeEmpty: true });
    assert.equal(batches.find((b) => b.batch_number === 'B2').remaining_qty, 3);

    // Direct Sale (3 units from B2) -> then Sales Return (2 units against direct sale) restores B2 (0 -> 2)!
    const sale2 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-07',
      warehouse_id: 1,
      party_id: customer.id,
      items: [{ item_id: med.id, description: 'Paracetamol 650', qty: 3, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 300 }],
    });
    assert.equal(dm.advancedInventory.listItemBatches({ itemId: med.id, warehouseId: 1, includeEmpty: true }).find((b) => b.batch_number === 'B2').remaining_qty, 0);

    dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_date: '2026-12-08',
      warehouse_id: 1,
      party_id: customer.id,
      items: [{ item_id: med.id, description: 'Paracetamol 650', qty: 2, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 200 }],
      source_links: [{ line_index: 0, parent_txn_id: sale2.id, parent_item_id: sale2.items[0].id, converted_qty: 2 }],
    });
    assert.equal(dm.advancedInventory.listItemBatches({ itemId: med.id, warehouseId: 1, includeEmpty: true }).find((b) => b.batch_number === 'B2').remaining_qty, 2);

    // 4. Physical Stock Count Recount & Cancel
    const cnt = dm.advancedInventory.createStockCount({
      count_date: '2026-12-09',
      warehouse_id: 1,
      item_ids: [med.id],
    });
    assert.equal(cnt.items[0].system_qty, 12); // B2=2 + B3=10

    // Transfer 2 from WH1 -> WH2 makes cnt stale
    dm.inventory.createStockTransfer({
      transfer_date: '2026-12-09',
      from_warehouse_id: 1,
      to_warehouse_id: wh2.id,
      item_id: med.id,
      qty: 2,
    });
    assert.equal(dm.advancedInventory.getStockCountDetail(cnt.id).is_stale, true);

    // Recount updates snapshot to 10 & clears stale flag
    const recounted = dm.advancedInventory.recountStockCount(cnt.id);
    assert.equal(recounted.is_stale, false);
    assert.equal(recounted.items[0].system_qty, 10);

    const cancelledCnt = dm.advancedInventory.cancelStockCount(cnt.id);
    assert.equal(cancelledCnt.status, 'cancelled');

    // 5. Reorder & Dashboard Alerts (inactive warehouse excluded)
    dm.advancedInventory.saveReorderRule({
      item_id: med.id,
      warehouse_id: 1,
      min_stock: 5,
      reorder_level: 15,
      preferred_reorder_qty: 20,
      max_stock: 30,
    });
    dm.advancedInventory.saveReorderRule({
      item_id: med.id,
      warehouse_id: wh2.id,
      min_stock: 5,
      reorder_level: 10,
      preferred_reorder_qty: 10,
      max_stock: 20,
    });
    let dash = dm.reports.getDashboardAnalytics({ fromDate: '2026-12-01', toDate: '2026-12-31', granularity: 'daily' });
    assert.equal(dash.reorder_alerts.length, 2);

    // Deactivate WH2 -> WH2 reorder alert disappears (Wait: WH2 has stock, deactivateWarehouse only requires !is_default)
    dm.inventory.deactivateWarehouse(wh2.id);
    dash = dm.reports.getDashboardAnalytics({ fromDate: '2026-12-01', toDate: '2026-12-31', granularity: 'daily' });
    assert.equal(dash.reorder_alerts.length, 1);
    assert.equal(dash.reorder_alerts[0].warehouse_id, 1);

    // 6. Complete DC invoicing and verify all 13 reconciliation checks pass!
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-10',
      warehouse_id: 1,
      party_id: customer.id,
      items: [{ item_id: med.id, description: 'Paracetamol 650', qty: 3, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 300 }],
      source_links: [{ line_index: 0, parent_txn_id: dc.id, parent_item_id: dc.items[0].id, converted_qty: 3 }],
    });

    const diag = dm.reports.getReconciliationDiagnostics();
    assert.equal(diag.overall_status, 'passed');
    for (const c of diag.checks) {
      assert.equal(c.status, 'passed', `Check ${c.id} failed: ${c.summary}`);
    }
    assert.ok(inv1.id > 0);

    // Persistence across reopen
    dm.close();
    const dm2 = await DatabaseManager.create(tmp);
    assert.equal(dm2.reports.getReconciliationDiagnostics().overall_status, 'passed');
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
