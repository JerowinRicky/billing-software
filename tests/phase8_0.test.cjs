const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.0: Warehouse CRUD, transfers, multi-location purchase/sale/return, locks & persistence', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p80-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    dm.saveSettings({ stop_negative_stock: true });

    // 1. Default warehouse exists
    const initialWhs = dm.inventory.listWarehouses(true);
    assert.equal(initialWhs.length, 1);
    assert.equal(initialWhs[0].is_default, true);
    assert.equal(initialWhs[0].code, 'MAIN');
    const mainWhId = initialWhs[0].id;

    // 2. Create second & third warehouses + duplicate code rejection
    const wh2 = dm.inventory.saveWarehouse({
      name: 'South Hub',
      code: 'BLR-S',
      address: 'Koramangala',
      contact_person: 'Ravi',
      phone: '9988776655',
    });
    const wh3 = dm.inventory.saveWarehouse({
      name: 'Unused Depot',
      code: 'TEMP',
    });
    assert.throws(
      () => dm.inventory.saveWarehouse({ name: 'Dup', code: 'blr-s' }),
      /already exists/i
    );

    // Edit warehouse
    const wh2Edited = dm.inventory.saveWarehouse({
      id: wh2.id,
      name: 'South Hub B2B',
      code: 'BLR-S',
    });
    assert.equal(wh2Edited.name, 'South Hub B2B');

    // Delete unreferenced warehouse succeeds; deactivate works; default cannot be deactivated
    dm.inventory.deleteWarehouse(wh3.id);
    assert.throws(() => dm.inventory.deactivateWarehouse(mainWhId), /default/i);

    const cust = dm.masters.saveParty({ name: 'Wh Cust', type: 'customer', gst_type: 'regular', state_code: '29' });
    const supp = dm.masters.saveParty({ name: 'Wh Supp', type: 'supplier', gst_type: 'regular', state_code: '29' });

    // 3. Opening stock assigned to wh2 (4 units @ 500)
    const prod = dm.masters.saveItem({
      name: 'Barcode Printer',
      type: 'product',
      sku: 'BP-01',
      sale_price: 1000,
      purchase_price: 500,
      opening_stock: 4,
      opening_warehouse_id: wh2.id,
    });
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 4);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, mainWhId), 0);

    // 4. Purchase 6 units into Main Warehouse @ 500
    await dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-0001',
      txn_date: '2026-12-01',
      warehouse_id: mainWhId,
      party_id: supp.id,
      items: [{ item_id: prod.id, description: 'Barcode Printer', qty: 6, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 3000 }],
    });
    assert.equal(dm.inventory.getWarehouseStock(prod.id, mainWhId), 6);

    // Referenced warehouse cannot be deleted
    assert.throws(() => dm.inventory.deleteWarehouse(wh2.id), /referenced/i);

    // 5. Stock Transfer: 2 units from Main -> South Hub (accounting-neutral!)
    const journalsBefore = dm.journal.listJournals().length;
    const invAssetBefore = dm.journal.listAccounts().find((a) => a.name === 'Inventory Asset').current_balance;
    const trf = dm.inventory.createStockTransfer({
      transfer_date: '2026-12-02',
      from_warehouse_id: mainWhId,
      to_warehouse_id: wh2.id,
      item_id: prod.id,
      qty: 2,
      notes: 'Rebalance stock',
    });
    assert.equal(dm.journal.listJournals().length, journalsBefore); // 0 accounting journals!
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Inventory Asset').current_balance, invAssetBefore);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, mainWhId), 4);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 6);

    // Same-warehouse & excessive transfer rejected
    assert.throws(
      () =>
        dm.inventory.createStockTransfer({
          transfer_date: '2026-12-02',
          from_warehouse_id: mainWhId,
          to_warehouse_id: mainWhId,
          item_id: prod.id,
          qty: 1,
        }),
      /different/i
    );
    assert.throws(
      () =>
        dm.inventory.createStockTransfer({
          transfer_date: '2026-12-02',
          from_warehouse_id: mainWhId,
          to_warehouse_id: wh2.id,
          item_id: prod.id,
          qty: 99,
        }),
      /Insufficient stock/i
    );

    // 6. Sale dispatch from Main Warehouse: 5 units requested when only 4 in Main -> blocked!
    assert.throws(
      () =>
        dm.transactions.createTransaction({
          txn_type: 'sale',
          txn_number: 'INV-FAIL',
          txn_date: '2026-12-03',
          warehouse_id: mainWhId,
          party_id: cust.id,
          items: [{ item_id: prod.id, description: 'Barcode Printer', qty: 5, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 5000 }],
        }),
      /Insufficient stock in warehouse/i
    );

    // Dispatch 3 units from Main Warehouse -> Main has 1, South has 6
    const sale = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0001',
      txn_date: '2026-12-03',
      warehouse_id: mainWhId,
      party_id: cust.id,
      items: [{ item_id: prod.id, description: 'Barcode Printer', qty: 3, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 3000 }],
    });
    assert.equal(dm.inventory.getWarehouseStock(prod.id, mainWhId), 1);

    // 7. Sales return 1 unit into South Hub (wh2) -> South Hub goes 6 -> 7, COGS restored 500
    await dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'CN-0001',
      txn_date: '2026-12-04',
      warehouse_id: wh2.id,
      party_id: cust.id,
      source_links: [{ line_index: 0, parent_txn_id: sale.id, parent_item_id: sale.items[0].id, converted_qty: 1 }],
      items: [{ item_id: prod.id, description: 'Barcode Printer', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 }],
    });
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 7);

    // 8. Reverse transfer -> South Hub 7 -> 5, Main 1 -> 3
    dm.inventory.reverseStockTransfer(trf.id, '2026-12-05');
    assert.equal(dm.inventory.getWarehouseStock(prod.id, mainWhId), 3);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 5);
    assert.throws(() => dm.inventory.reverseStockTransfer(trf.id, '2026-12-05'), /already reversed/i);

    // 9. Warehouse Stock Summary & Stock Summary filter
    const whSummary = dm.reports.getWarehouseStockSummary();
    assert.equal(whSummary.reduce((s, r) => s + r.qty, 0), 8);
    assert.equal(whSummary.reduce((s, r) => s + r.stock_value, 0), 4000);
    assert.equal(dm.reports.getStockSummary({ fromDate: '2026-12-01', toDate: '2026-12-31', warehouseId: mainWhId })[0].current_stock, 3);

    // 10. Locked period blocks transfers
    const activeFy = dm.getSettings().active_fy_key;
    dm.lockAccountingPeriod(activeFy, 'Lock test');
    assert.throws(
      () =>
        dm.inventory.createStockTransfer({
          transfer_date: '2026-12-06',
          from_warehouse_id: mainWhId,
          to_warehouse_id: wh2.id,
          item_id: prod.id,
          qty: 1,
        }),
      /locked/i
    );
    dm.unlockAccountingPeriod(activeFy, 'Unlock');

    // 11. Restart persistence & reconciliation diagnostics
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, mainWhId), 3);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 5);
    assert.equal(dm.reports.getReconciliationDiagnostics().overall_status, 'passed');
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
