const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { atomicSaveDb, loadDbWithRecovery } = require('../dist-electron/electron/db/persistence');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 10.8: Transaction Pagination (50k txns), Persistence Breakdown & Invoice Creation Profiling', async () => {
  const tmpDir = makeTmpDir('billing-p108-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    // 1. Small DB baseline invoice creation
    const cust = dm.masters.saveParty({ name: 'RC Cust', type: 'customer', state_code: '29' });
    const supp = dm.masters.saveParty({ name: 'RC Supp', type: 'supplier', state_code: '29' });
    const item = dm.masters.saveItem({
      type: 'product',
      name: 'RC Item',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      opening_stock: 1000,
      opening_date: '2026-04-01',
    });

    const tSmall0 = performance.now();
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'RC-SMALL-1',
      txn_date: '2026-04-10',
      party_id: cust.id,
      items: [{ item_id: item.id, description: 'RC Item', qty: 2, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 72, line_total: 472 }],
    });
    const smallSaleMs = Number((performance.now() - tSmall0).toFixed(2));

    // Seed 50,000 transactions across 5,000 parties & 5,000 items
    const db = dm.getDb();
    const defWh = dm.inventory.getDefaultWarehouseId();
    db.run('BEGIN TRANSACTION;');
    const pStmt = db.prepare("INSERT INTO parties (name, type, state_code) VALUES (?, 'customer', '29')");
    for (let i = 1; i <= 5000; i++) pStmt.run([`RC_Party_${i}`]);
    pStmt.free();
    const iStmt = db.prepare("INSERT INTO items (type, name, sku, unit, sale_price_paise, purchase_price_paise, avg_cost_micros, current_stock_milli) VALUES ('product', ?, ?, 'PCS', 10000, 6000, 60000000, 50000)");
    for (let i = 1; i <= 5000; i++) iStmt.run([`RC_Item_${i}`, `RCSKU-${i}`]);
    iStmt.free();
    const tStmt = db.prepare("INSERT INTO transactions (txn_type, txn_number, fy_key, txn_date, party_id, warehouse_id, subtotal_paise, total_paise, balance_due_paise, status) VALUES ('sale', ?, ?, ?, ?, ?, 10000, 10000, 10000, 'open')");
    for (let i = 1; i <= 50000; i++) {
      tStmt.run([`RCT-${String(i).padStart(5, '0')}`, i <= 25000 ? '2025-26' : '2026-27', i <= 25000 ? '2026-03-15' : '2026-04-15', (i % 5000) + 1, defWh]);
    }
    tStmt.free();
    db.run('COMMIT;');

    // 2. Pagination correctness, search across pages, stability, last-page, empty, invalid bounds
    const p0 = dm.transactions.listTransactionsPage(['sale'], { limit: 100, offset: 0 });
    assert.equal(p0.total, 50001);
    assert.equal(p0.rows.length, 100);

    const pLast = dm.transactions.listTransactionsPage(['sale'], { limit: 100, offset: 50000 });
    assert.equal(pLast.total, 50001);
    assert.equal(pLast.rows.length, 1);

    const pBeyond = dm.transactions.listTransactionsPage(['sale'], { limit: 100, offset: 60000 });
    assert.equal(pBeyond.rows.length, 0);

    const searchPage = dm.transactions.listTransactionsPage(['sale'], { limit: 50, offset: 0, search: 'RCT-00042' });
    assert.equal(searchPage.total, 1);
    assert.equal(searchPage.rows[0].txn_number, 'RCT-00042');

    assert.throws(() => dm.transactions.listTransactionsPage(['sale'], { limit: 0, offset: 0 }), /between 1 and 5000/i);
    assert.throws(() => dm.transactions.listTransactionsPage(['sale'], { limit: 5001, offset: 0 }), /between 1 and 5000/i);
    assert.throws(() => dm.transactions.listTransactionsPage(['sale'], { limit: 50, offset: -1 }), /non-negative/i);

    // 3. Persistence atomicSaveDb granular breakdown on large DB
    const perfBakPath = path.join(tmpDir, 'rc_persist_bench.sqlite');
    const breakdown = { exportMs: 0, writeMs: 0, fsyncMs: 0, copyMs: 0, renameMs: 0 };
    const origExport = db.export.bind(db);
    db.export = () => {
      const t0 = performance.now();
      const buf = origExport();
      breakdown.exportMs = Number((performance.now() - t0).toFixed(2));
      return buf;
    };
    const fsOps = {
      openSync: fs.openSync,
      closeSync: fs.closeSync,
      statSync: fs.statSync,
      existsSync: fs.existsSync,
      writeSync: (...args) => {
        const t0 = performance.now();
        const r = fs.writeSync(...args);
        breakdown.writeMs += performance.now() - t0;
        return r;
      },
      fsyncSync: (...args) => {
        const t0 = performance.now();
        const r = fs.fsyncSync(...args);
        breakdown.fsyncMs += performance.now() - t0;
        return r;
      },
      copyFileSync: (...args) => {
        const t0 = performance.now();
        const r = fs.copyFileSync(...args);
        breakdown.copyMs += performance.now() - t0;
        return r;
      },
      renameSync: (...args) => {
        const t0 = performance.now();
        const r = fs.renameSync(...args);
        breakdown.renameMs += performance.now() - t0;
        return r;
      },
    };
    atomicSaveDb(db, perfBakPath, fsOps);
    atomicSaveDb(db, perfBakPath, fsOps); // second save exercises copyFileSync -> .bak
    const initSqlJs = require('sql.js');
    const sqlJs = await initSqlJs();
    const tRec0 = performance.now();
    const rec = loadDbWithRecovery(sqlJs, perfBakPath);
    const recoverMs = Number((performance.now() - tRec0).toFixed(2));
    rec.db.close();

    // 4. Invoice creation on 50k-txn DB (multi-line GST credit sale + purchase), separating app logic vs persist
    const origPersist = dm.persistActiveCompany.bind(dm);
    let persistMs = 0;
    dm.persistActiveCompany = () => {
      const p0 = performance.now();
      origPersist();
      persistMs += performance.now() - p0;
    };
    const tMulti0 = performance.now();
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'RC-LARGE-SALE',
      txn_date: '2026-04-20',
      party_id: cust.id,
      items: [
        { item_id: item.id, description: 'RC Item', qty: 3, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 108, line_total: 708 },
        { item_id: 2, description: 'RC_Item_1', qty: 2, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 36, line_total: 236 },
      ],
    });
    const largeSaleTotalMs = Number((performance.now() - tMulti0).toFixed(2));
    const largeSaleAppMs = Number((largeSaleTotalMs - persistMs).toFixed(2));

    persistMs = 0;
    const tPur0 = performance.now();
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'RC-LARGE-PUR',
      txn_date: '2026-04-21',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'RC Item', qty: 5, unit_price: 110, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 99, line_total: 649 }],
    });
    const largePurTotalMs = Number((performance.now() - tPur0).toFixed(2));

    console.log('RC_BENCH:', JSON.stringify({
      smallSaleMs,
      largeSaleTotalMs,
      largeSaleAppMs,
      largePurTotalMs,
      dbSizeBytes: fs.statSync(perfBakPath).size,
      atomicSaveBreakdown: {
        exportMs: breakdown.exportMs,
        writeMs: Number(breakdown.writeMs.toFixed(2)),
        fsyncMs: Number(breakdown.fsyncMs.toFixed(2)),
        copyMs: Number(breakdown.copyMs.toFixed(2)),
        renameMs: Number(breakdown.renameMs.toFixed(2)),
        recoverMs,
      },
    }));

    assert.ok(largeSaleAppMs < 500, `App logic took ${largeSaleAppMs}ms`);
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
