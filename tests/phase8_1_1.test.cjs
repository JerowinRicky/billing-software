const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.1.1: DC partial/multi invoicing, cancellation safety, PO multi-warehouse receipts, WAC & reconciliation', async () => {
  const tmp = makeTmpDir('billing-p811-');
  try {
    const dm = await DatabaseManager.create(tmp);

    const supplier = dm.masters.saveParty({ name: 'Sup A', type: 'supplier', state_code: '27' });
    const customer = dm.masters.saveParty({ name: 'Cust B', type: 'customer', state_code: '27' });
    const wh2 = dm.inventory.saveWarehouse({ name: 'East Hub', code: 'WH-EAST' });

    const itemA = dm.masters.saveItem({
      type: 'product',
      name: 'Widget A',
      sku: 'WID-A',
      sale_price: 500,
      purchase_price: 200,
      opening_stock: 0,
    });
    const itemB = dm.masters.saveItem({
      type: 'product',
      name: 'Widget B',
      sku: 'WID-B',
      sale_price: 300,
      purchase_price: 100,
      opening_stock: 0,
    });

    // 1. Multi-item PO -> 2 partial receipts into different warehouses
    const po = dm.transactions.createTransaction({
      txn_type: 'purchase_order',
      txn_date: '2026-12-01',
      warehouse_id: 1,
      party_id: supplier.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 10, unit_price: 200, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 2000 },
        { item_id: itemB.id, description: 'Widget B', qty: 10, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 },
      ],
    });

    // Receipt 1: 6 of Widget A into Warehouse 1 @ 200
    const rec1 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-02',
      warehouse_id: 1,
      party_id: supplier.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 6, unit_price: 200, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1200 },
      ],
      source_links: [{ line_index: 0, parent_txn_id: po.id, parent_item_id: po.items[0].id, converted_qty: 6 }],
    });

    // Editing PO after partial receipt must fail
    assert.throws(() => {
      dm.transactions.updateOrderOrChallan({
        id: po.id,
        txn_type: 'purchase_order',
        txn_date: '2026-12-01',
        warehouse_id: 1,
        party_id: supplier.id,
        items: [{ item_id: itemA.id, description: 'Widget A', qty: 5, unit_price: 200, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 }],
      });
    }, /active linked/i);

    // Receipt 2: 4 of Widget A @ 250 + 10 of Widget B @ 100 into Warehouse 2 (East Hub)
    // Item A WAC: (6*200 + 4*250) / 10 = 2200 / 10 = 220
    const rec2 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-03',
      warehouse_id: wh2.id,
      party_id: supplier.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 4, unit_price: 250, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 },
        { item_id: itemB.id, description: 'Widget B', qty: 10, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 },
      ],
      source_links: [
        { line_index: 0, parent_txn_id: po.id, parent_item_id: po.items[0].id, converted_qty: 4 },
        { line_index: 1, parent_txn_id: po.id, parent_item_id: po.items[1].id, converted_qty: 10 },
      ],
    });
    assert.equal(dm.transactions.getDocumentConversionContext(po.id).parent.status, 'completed');
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, 1), 6);
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, wh2.id), 4);
    assert.equal(dm.inventory.getItemAvgCost(itemA.id), 220);

    // Transfer 2 of Widget A from WH 2 -> WH 1 (now WH1=8, WH2=2)
    dm.inventory.createStockTransfer({
      transfer_date: '2026-12-04',
      from_warehouse_id: wh2.id,
      to_warehouse_id: 1,
      item_id: itemA.id,
      qty: 2,
    });
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, 1), 8);
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, wh2.id), 2);

    // 2. Sales Order (10 units of Widget A) -> DC-1 (6 units) -> INV-1 (4 units) -> INV-2 (2 units)
    const so = dm.transactions.createTransaction({
      txn_type: 'sale_order',
      txn_date: '2026-12-05',
      warehouse_id: 1,
      party_id: customer.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 10, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 5000 },
      ],
    });

    const dc1 = dm.transactions.createTransaction({
      txn_type: 'delivery_challan',
      txn_date: '2026-12-06',
      warehouse_id: 1,
      party_id: customer.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 6, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 3000 },
      ],
      source_links: [{ line_index: 0, parent_txn_id: so.id, parent_item_id: so.items[0].id, converted_qty: 6 }],
    });
    // Stock deducted once for 6 units: WH1 8 -> 2
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, 1), 2);

    // Reconciliation check while DC-1 is unbilled must STILL PASS (accounts for unbilled DC COGS)
    const recWhileUnbilled = dm.reports.getReconciliationDiagnostics();
    assert.equal(recWhileUnbilled.overall_status, 'passed');

    // Invoice 4 units from DC-1
    const inv1 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-07',
      warehouse_id: 1,
      party_id: customer.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 4, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 2000 },
      ],
      source_links: [{ line_index: 0, parent_txn_id: dc1.id, parent_item_id: dc1.items[0].id, converted_qty: 4 }],
    });
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, 1), 2);

    // Cannot cancel DC-1 while INV-1 is active
    assert.throws(() => {
      dm.transactions.cancelTransaction(dc1.id, 'Attempt cancel');
    }, /active linked/i);

    // Invoice remaining 2 units from DC-1
    const inv2 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-07',
      warehouse_id: 1,
      party_id: customer.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 2, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 },
      ],
      source_links: [{ line_index: 0, parent_txn_id: dc1.id, parent_item_id: dc1.items[0].id, converted_qty: 2 }],
    });

    const dc1Ctx = dm.transactions.getDocumentConversionContext(dc1.id);
    assert.equal(dc1Ctx.parent.status, 'converted');
    assert.equal(dc1Ctx.lines[0].ordered_qty, 6);
    assert.equal(dc1Ctx.lines[0].converted_qty, 6);
    assert.equal(dc1Ctx.lines[0].remaining_qty, 0);
    // Stock still 2 (deducted only once!)
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, 1), 2);

    // COGS across INV-1 + INV-2 equals 6 * 220 = 1320
    const plInv = dm.reports.getProfitAndLoss({ fromDate: '2026-12-07', toDate: '2026-12-07' });
    assert.equal(plInv.cost_of_goods_sold, 1320);

    // Excess invoice (1 > 0 remaining) rejected
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_date: '2026-12-07',
        warehouse_id: 1,
        party_id: customer.id,
        items: [{ item_id: itemA.id, description: 'Widget A', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 500 }],
        source_links: [{ line_index: 0, parent_txn_id: dc1.id, parent_item_id: dc1.items[0].id, converted_qty: 1 }],
      });
    }, /Cannot convert from converted|Over-conversion/i);

    // Second DC against SO for remaining 4 units (2 from WH1, 2 from WH2 -> test WH1 2 units + WH2 2 units)
    const dc2 = dm.transactions.createTransaction({
      txn_type: 'delivery_challan',
      txn_date: '2026-12-08',
      warehouse_id: wh2.id,
      party_id: customer.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 2, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 },
      ],
      source_links: [{ line_index: 0, parent_txn_id: so.id, parent_item_id: so.items[0].id, converted_qty: 2 }],
    });
    assert.equal(dm.inventory.getWarehouseStock(itemA.id, wh2.id), 0);

    // Cancel INV-2 -> DC-1 returns to 'partial' (2 remaining) -> re-invoice 2 units!
    dm.transactions.cancelTransaction(inv2.id, 'Billing correction');
    assert.equal(dm.transactions.getDocumentConversionContext(dc1.id).parent.status, 'partial');
    assert.equal(dm.transactions.getDocumentConversionContext(dc1.id).lines[0].remaining_qty, 2);

    const inv2Reissued = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-08',
      warehouse_id: 1,
      party_id: customer.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 2, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 },
      ],
      source_links: [{ line_index: 0, parent_txn_id: dc1.id, parent_item_id: dc1.items[0].id, converted_qty: 2 }],
    });
    assert.equal(dm.transactions.getDocumentConversionContext(dc1.id).parent.status, 'converted');

    // Invoice DC-2 so all DCs are invoiced, then verify full accounting & inventory reconciliation
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-08',
      warehouse_id: wh2.id,
      party_id: customer.id,
      items: [
        { item_id: itemA.id, description: 'Widget A', qty: 2, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 },
      ],
      source_links: [{ line_index: 0, parent_txn_id: dc2.id, parent_item_id: dc2.items[0].id, converted_qty: 2 }],
    });

    // Delete receipt rec1? Wait: WH1 only has 2 units of Widget A left (6 were delivered), so if stop_negative_stock=true deleting rec1 must fail cleanly!
    dm.saveSettings({ stop_negative_stock: true });
    assert.throws(() => {
      dm.transactions.deleteTransaction(rec1.id);
    }, /Insufficient stock|negative/i);
    // PO must still be 'completed' after failed delete rollback
    assert.equal(dm.transactions.getDocumentConversionContext(po.id).parent.status, 'completed');

    // If we delete rec2 when WH2 has 0 Widget A? Same protection! Let's verify full reconciliation report passes!
    const recFinal = dm.reports.getReconciliationDiagnostics();
    assert.equal(recFinal.overall_status, 'passed');
    for (const c of recFinal.checks) {
      assert.equal(c.status, 'passed', `Reconciliation check ${c.id} failed: ${c.summary}`);
    }

    // Check Trial Balance & Balance Sheet
    const tb = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(tb.is_balanced, true);
    const bs = dm.reports.getBalanceSheet('2026-12-31');
    assert.equal(bs.is_balanced, true);

    // Reopen & verify persistence + DB integrity
    assert.ok(inv1.id > 0 && inv2Reissued.id > 0 && rec2.id > 0);
    dm.close();
    const dm2 = await DatabaseManager.create(tmp);
    assert.equal(dm2.transactions.getDocumentConversionContext(dc1.id).parent.status, 'converted');
    assert.equal(dm2.reports.getReconciliationDiagnostics().overall_status, 'passed');
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
