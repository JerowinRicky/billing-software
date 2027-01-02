const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { verifySqliteIntegrity } = require('../dist-electron/electron/db/persistence');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 16.0: Bulk Item Management (Pagination, Filtered Selection, Bulk Updates, Barcodes, Rollback & Historical Preservation)', async () => {
  const tmpDir = makeTmpDir('billing-p16-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const taxRates = dm.masters.listTaxRates();
    const tax5 = taxRates.find((t) => t.rate_percent === 5);
    const tax18 = taxRates.find((t) => t.rate_percent === 18);
    assert.ok(tax5 && tax18);

    const catA = dm.masters.createCategory('Electronics');
    const cust = dm.masters.saveParty({ name: 'P16 Cust', type: 'customer', state_code: '29' });

    const it1 = dm.masters.saveItem({
      type: 'product',
      name: 'Router Alpha',
      sku: 'RTR-1',
      barcode: '890111111111',
      hsn_sac: '85176290',
      category_id: catA.id,
      sale_price: 1000,
      purchase_price: 600,
      tax_rate_id: tax18.id,
      opening_stock: 10,
      opening_date: '2026-04-01',
    });
    const it2 = dm.masters.saveItem({
      type: 'product',
      name: 'Cable Beta',
      sku: 'CBL-2',
      hsn_sac: '85444999',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax5.id,
      opening_stock: 20,
      opening_date: '2026-04-01',
    });

    // Post a historical invoice on it1 BEFORE bulk price & tax updates
    const histInv = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'P16-HIST-1',
      txn_date: '2026-04-10',
      party_id: cust.id,
      items: [{ item_id: it1.id, description: 'Router Alpha', qty: 2, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 360, line_total: 2360 }],
    });
    const stockBeforeBulk = dm.masters.listItems().find((x) => x.id === it1.id).current_stock;
    const avgCostBeforeBulk = dm.masters.listItems().find((x) => x.id === it1.id).avg_cost;
    const movementsBefore = dm.masters.getStockMovements(it1.id).length;

    // 1. Bulk Price (+10% sale), Tax (tax5), Reorder Level, Generate Missing Barcodes, Description
    const prev = dm.masters.previewBulkItemUpdate([it1.id, it2.id], {
      sale_price: { mode: 'percent_inc', value: 10 },
      tax_rate_id: tax5.id,
      min_stock: 5,
      generate_missing_barcodes: true,
      description: 'Updated in bulk',
    });
    assert.equal(prev.errorCount, 0);
    assert.equal(prev.validCount, 2);

    const exec = dm.masters.executeBulkItemUpdate([it1.id, it2.id], {
      sale_price: { mode: 'percent_inc', value: 10 },
      tax_rate_id: tax5.id,
      min_stock: 5,
      generate_missing_barcodes: true,
      description: 'Updated in bulk',
    });
    assert.equal(exec.updatedCount, 2);

    const it1After = dm.masters.listItems().find((x) => x.id === it1.id);
    const it2After = dm.masters.listItems().find((x) => x.id === it2.id);
    assert.equal(it1After.sale_price, 1100);
    assert.equal(it2After.sale_price, 220);
    assert.equal(it1After.tax_rate_id, tax5.id);
    assert.equal(it1After.min_stock, 5);
    assert.equal(it1After.barcode, '890111111111'); // existing barcode preserved
    assert.ok(it2After.barcode.startsWith('890')); // missing barcode generated!
    assert.equal(it1After.description, 'Updated in bulk');

    // Historical invoice, stock, WAC, and stock movements MUST be untouched
    const histInvAfter = dm.transactions.getTransactionDetail(histInv.id);
    assert.equal(histInvAfter.total_amount, 2360);
    assert.equal(histInvAfter.items[0].unit_price, 1000);
    assert.equal(histInvAfter.items[0].tax_amount, 360);
    assert.equal(it1After.current_stock, stockBeforeBulk);
    assert.equal(it1After.avg_cost, avgCostBeforeBulk);
    assert.equal(dm.masters.getStockMovements(it1.id).length, movementsBefore);

    // 2. Reject invalid price, invalid tax, duplicate barcode & verify atomic rollback
    assert.throws(
      () => dm.masters.executeBulkItemUpdate([it1.id, it2.id], { sale_price: { mode: 'set', value: -50 } }),
      /negative/i
    );
    assert.throws(
      () => dm.masters.executeBulkItemUpdate([it1.id], { tax_rate_id: 999999 }),
      /Invalid tax rate/i
    );
    assert.throws(
      () => dm.masters.executeBulkItemUpdate([it2.id], { barcode: '890111111111' }),
      /Duplicate barcode/i
    );
    assert.equal(dm.masters.listItems().find((x) => x.id === it1.id).sale_price, 1100);

    // 3. Large item dataset (2,500 items): pagination, barcode search, category/status filters, filtered IDs
    const db = dm.getDb();
    db.run('BEGIN TRANSACTION;');
    const stmt = db.prepare(
      "INSERT INTO items (type, name, sku, barcode, hsn_sac, unit, sale_price_paise, purchase_price_paise, avg_cost_micros, is_active) VALUES ('product', ?, ?, ?, '85176290', 'PCS', 10000, 6000, 60000000, ?)"
    );
    for (let i = 1; i <= 2500; i++) {
      stmt.run([`BulkItem_${String(i).padStart(4, '0')}`, `BSKU-${i}`, `9900${String(i).padStart(6, '0')}`, i % 2 === 0 ? 1 : 0]);
    }
    stmt.free();
    db.run('COMMIT;');

    const p0 = dm.masters.listItemsPage({ limit: 100, offset: 0, status: 'active' });
    assert.equal(p0.rows.length, 100);
    assert.equal(p0.total, 1252); // 1250 active seeded + it1 + it2

    const bcSearch = dm.masters.listItemsPage({ limit: 50, offset: 0, search: '9900001234' });
    assert.equal(bcSearch.total, 1);
    assert.equal(bcSearch.rows[0].name, 'BulkItem_1234');

    const catIds = dm.masters.listFilteredItemIds({ categoryId: catA.id });
    assert.deepEqual(catIds, [it1.id]);

    // 4. Integrity & foreign keys
    assert.equal(verifySqliteIntegrity(db), true);
    assert.equal(db.exec('PRAGMA foreign_key_check;').length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
