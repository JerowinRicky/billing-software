const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');
const { calculateLineTotalsPaise, toMilli, toPaise } = require('../dist-electron/shared/money.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 6.2: Product/Service CRUD, Assign Code, Duplicate Code, Opening Stock, Warehouse, Negative Stock, and Restart Persistence', async () => {
  const tmp = makeTmpDir('billing-p62-items-');
  try {
    const dm1 = await DatabaseManager.create(tmp);
    const tax18 = dm1.masters.listTaxRates().find((t) => t.rate_percent === 18);

    // 1. Assign Code & Duplicate rejection
    const code1 = dm1.masters.assignItemCode();
    assert.equal(code1, 'ITM-0001');

    const prod = dm1.masters.saveItem({
      type: 'product',
      name: 'Laser Printer',
      sku: code1,
      hsn_sac: '8443',
      unit: 'PCS',
      sale_price: 11800,
      purchase_price: 8000,
      price_tax_mode: 'with_tax',
      sale_discount_percent: 5,
      tax_rate_id: tax18.id,
      opening_stock: 5,
      opening_warehouse_id: 2,
      min_stock: 2,
      location: 'Secondary Store',
    });

    assert.equal(prod.current_stock, 5);
    assert.equal(prod.avg_cost, 8000);
    assert.equal(prod.price_tax_mode, 'with_tax');
    assert.equal(dm1.inventory.getWarehouseStock(prod.id, 2), 5);

    // Duplicate SKU rejected
    assert.throws(() => {
      dm1.masters.saveItem({
        type: 'product',
        name: 'Duplicate SKU Item',
        sku: 'itm-0001',
      });
    }, /already exists/);

    // Opening stock posted to Inventory Asset
    const invAcc1 = dm1.journal.listAccounts().find((a) => a.name === 'Inventory Asset');
    assert.equal(invAcc1.current_balance, 40000);

    // 2. Edit opening stock from 5 -> 7 preserves historical opening movement and adds adjustment
    const prodUpdated = dm1.masters.saveItem({
      id: prod.id,
      type: 'product',
      name: 'Laser Printer Pro',
      sku: code1,
      sale_price: 11800,
      purchase_price: 8000,
      price_tax_mode: 'with_tax',
      opening_stock: 7,
      opening_warehouse_id: 2,
      min_stock: 3,
    });
    assert.equal(prodUpdated.current_stock, 7);
    assert.equal(dm1.masters.getStockMovements(prod.id).length, 2);

    // 3. Service creation & exclusion from stock movements & COGS
    const svc = dm1.masters.saveItem({
      type: 'service',
      name: 'Installation',
      sku: dm1.masters.assignItemCode(),
      hsn_sac: '9987',
      sale_price: 1000,
      tax_rate_id: tax18.id,
      opening_stock: 50, // ignored for service
    });
    assert.equal(svc.current_stock, 0);
    assert.equal(dm1.masters.getStockMovements(svc.id).length, 0);

    const svcSale = dm1.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-29',
      party_id: null,
      items: [
        {
          item_id: svc.id,
          description: 'Installation',
          qty: 1,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 180,
          line_total: 1180,
        },
      ],
    });
    assert.equal(svcSale.total_amount, 1180);
    assert.equal(dm1.masters.getStockMovements(svc.id).length, 0);
    const cogsAcc = dm1.journal.listAccounts().find((a) => a.name === 'Cost of Goods Sold');
    assert.equal(cogsAcc.current_balance, 0);

    // 4. Negative stock enforcement
    dm1.saveSettings({ stop_negative_stock: true });
    assert.throws(() => {
      dm1.masters.adjustStock({
        item_id: prod.id,
        qty_delta: -20,
        reason: 'Too much reduction',
      });
    }, /Insufficient stock/);

    // 5. Tax-inclusive vs tax-exclusive check
    const incl = calculateLineTotalsPaise({
      qtyMilli: toMilli(1),
      unitPricePaise: toPaise(11800),
      discountPercent: 0,
      taxRatePercent: 18,
      taxMode: 'with_tax',
    });
    assert.equal(incl.taxablePaise, 1000000);
    assert.equal(incl.taxPaise, 180000);

    dm1.close();

    // 6. Verify persistence across restart
    const dm2 = await DatabaseManager.create(tmp);
    const reloaded = dm2.masters.listItems().find((i) => i.id === prod.id);
    assert.equal(reloaded.name, 'Laser Printer Pro');
    assert.equal(reloaded.current_stock, 7);
    assert.equal(reloaded.price_tax_mode, 'with_tax');
    assert.throws(() => dm2.masters.deleteItem(svc.id), /referenced in transactions/);
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
