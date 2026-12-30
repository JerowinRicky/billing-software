const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { atomicSaveDb, loadDbWithRecovery, verifySqliteIntegrity } = require('../dist-electron/electron/db/persistence');
const { sanitizeExportFilename } = require('../dist-electron/electron/ipc/registerHandlers');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function measureSingleAtomicSave(db, targetPath) {
  const breakdown = { exportMs: 0, writeMs: 0, fsyncMs: 0, copyMs: 0, renameMs: 0, totalMs: 0 };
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
      breakdown.writeMs = Number((breakdown.writeMs + (performance.now() - t0)).toFixed(2));
      return r;
    },
    fsyncSync: (...args) => {
      const t0 = performance.now();
      const r = fs.fsyncSync(...args);
      breakdown.fsyncMs = Number((breakdown.fsyncMs + (performance.now() - t0)).toFixed(2));
      return r;
    },
    copyFileSync: (...args) => {
      const t0 = performance.now();
      const r = fs.copyFileSync(...args);
      breakdown.copyMs = Number((breakdown.copyMs + (performance.now() - t0)).toFixed(2));
      return r;
    },
    renameSync: (...args) => {
      const t0 = performance.now();
      const r = fs.renameSync(...args);
      breakdown.renameMs = Number((breakdown.renameMs + (performance.now() - t0)).toFixed(2));
      return r;
    },
  };
  try {
    const tAll = performance.now();
    atomicSaveDb(db, targetPath, fsOps);
    breakdown.totalMs = Number((performance.now() - tAll).toFixed(2));
  } finally {
    db.export = origExport;
  }
  return breakdown;
}

test('Phase 10.9: Single atomicSaveDb() 5x Profiling, 50k Pagination/Filters/Export, Security & Backup/Restore', async () => {
  const tmpDir = makeTmpDir('billing-p109-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    // 1. Small DB 5x single atomicSaveDb() profiling
    const smallDb = dm.getDb();
    const smallSavePath = path.join(tmpDir, 'small_bench.sqlite');
    atomicSaveDb(smallDb, smallSavePath); // seed initial file so .bak copy runs on all 5 trials
    const smallRuns = [];
    for (let i = 0; i < 5; i++) {
      smallRuns.push(measureSingleAtomicSave(smallDb, smallSavePath));
    }
    const smallSizeBytes = fs.statSync(smallSavePath).size;

    // 2. Seed rich business data + 50,005 transactions for pagination, filters, export, and backup/restore
    const cust = dm.masters.saveParty({ name: 'P109 Customer', type: 'customer', state_code: '29' });
    const supp = dm.masters.saveParty({ name: 'P109 Supplier', type: 'supplier', state_code: '29' });
    const item = dm.masters.saveItem({
      type: 'product',
      name: 'P109 Widget',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      opening_stock: 500,
      opening_date: '2026-04-01',
    });

    const pur = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'P109-PUR-1',
      txn_date: '2026-04-05',
      party_id: supp.id,
      items: [{ item_id: item.id, description: 'P109 Widget', qty: 10, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
    });
    const sale1 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'P109-SALE-1',
      txn_date: '2026-04-10',
      party_id: cust.id,
      items: [{ item_id: item.id, description: 'P109 Widget', qty: 2, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 72, line_total: 472 }],
    });
    const cashAcct = dm.journal.listAccounts().find((a) => a.code === '1010');
    assert.ok(cashAcct);
    dm.payments.recordPayment({
      direction: 'in',
      party_id: cust.id,
      payment_date: '2026-04-11',
      amount: 200,
      payment_mode: 'cash',
      account_id: cashAcct.id,
      allocations: [{ transaction_id: sale1.id, allocated_amount: 200 }],
    });

    // Seed 50,004 additional sales + 1 sale_return to reach >50,005 transactions with shared dates
    const db = dm.getDb();
    const defWh = dm.inventory.getDefaultWarehouseId();
    db.run('BEGIN TRANSACTION;');
    const pStmt = db.prepare("INSERT INTO parties (name, type, state_code) VALUES (?, 'customer', '29')");
    for (let i = 1; i <= 5000; i++) pStmt.run([`P109_Party_${i}`]);
    pStmt.free();
    const iStmt = db.prepare("INSERT INTO items (type, name, sku, unit, sale_price_paise, purchase_price_paise, avg_cost_micros, current_stock_milli) VALUES ('product', ?, ?, 'PCS', 10000, 6000, 60000000, 50000)");
    for (let i = 1; i <= 5000; i++) iStmt.run([`P109_Item_${i}`, `P109SKU-${i}`]);
    iStmt.free();
    const tStmt = db.prepare("INSERT INTO transactions (txn_type, txn_number, fy_key, txn_date, party_id, warehouse_id, subtotal_paise, total_paise, balance_due_paise, status) VALUES ('sale', ?, ?, ?, ?, ?, 10000, 10000, 10000, 'open')");
    for (let i = 1; i <= 50004; i++) {
      const txnDate = i <= 25000 ? '2026-03-15' : '2026-04-15';
      const fyKey = i <= 25000 ? '2025-26' : '2026-27';
      tStmt.run([`P109T-${String(i).padStart(5, '0')}`, fyKey, txnDate, (i % 5000) + 1, defWh]);
    }
    tStmt.free();
    db.run('COMMIT;');

    // Pagination + date + type + search + stable ordering + full export verification
    const allSalesPage0 = dm.transactions.listTransactionsPage(['sale'], { limit: 100, offset: 0 });
    assert.equal(allSalesPage0.total, 50005);
    assert.equal(allSalesPage0.rows.length, 100);
    // Stable ordering on shared date 2026-04-15: descending id
    for (let idx = 1; idx < allSalesPage0.rows.length; idx++) {
      if (allSalesPage0.rows[idx - 1].txn_date === allSalesPage0.rows[idx].txn_date) {
        assert.ok(allSalesPage0.rows[idx - 1].id > allSalesPage0.rows[idx].id);
      }
    }

    const lastPage = dm.transactions.listTransactionsPage(['sale'], { limit: 100, offset: 50000 });
    assert.equal(lastPage.rows.length, 5);
    assert.equal(lastPage.total, 50005);

    // Search from later page context (reset offset = 0) and cross-page match
    const searchMatch = dm.transactions.listTransactionsPage(['sale'], { limit: 100, offset: 0, search: 'P109T-00010' });
    assert.equal(searchMatch.total, 1);
    assert.equal(searchMatch.rows[0].txn_number, 'P109T-00010');

    // Date-range filter
    const aprilOnly = dm.transactions.listTransactionsPage(['sale'], { limit: 100, offset: 0, fromDate: '2026-04-01', toDate: '2026-04-30' });
    assert.equal(aprilOnly.total, 25005); // 25004 seeded + P109-SALE-1

    // Empty results
    const emptyRes = dm.transactions.listTransactionsPage(['sale'], { limit: 100, offset: 0, fromDate: '2030-01-01', toDate: '2030-01-31' });
    assert.equal(emptyRes.total, 0);
    assert.equal(emptyRes.rows.length, 0);

    // Full filtered export (without limit)
    const exportedFiltered = dm.transactions.listTransactions(['sale'], { fromDate: '2026-04-01', toDate: '2026-04-12' });
    assert.equal(exportedFiltered.length, 1);
    assert.equal(exportedFiltered[0].txn_number, 'P109-SALE-1');

    // 3. Large DB (50k+ txns) 5x single atomicSaveDb() profiling
    const largeSavePath = path.join(tmpDir, 'large_bench.sqlite');
    atomicSaveDb(db, largeSavePath); // seed initial file
    const largeRuns = [];
    for (let i = 0; i < 5; i++) {
      largeRuns.push(measureSingleAtomicSave(db, largeSavePath));
    }
    const largeSizeBytes = fs.statSync(largeSavePath).size;

    // 4. Separate appMs vs persistMs on 50k-txn invoice creation (single save)
    const origPersist = dm.persistActiveCompany.bind(dm);
    let invPersistMs = 0;
    dm.persistActiveCompany = () => {
      const t0 = performance.now();
      origPersist();
      invPersistMs += performance.now() - t0;
    };
    const tInv0 = performance.now();
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'P109-SALE-PROF',
      txn_date: '2026-04-22',
      party_id: cust.id,
      items: [{ item_id: item.id, description: 'P109 Widget', qty: 1, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 36, line_total: 236 }],
    });
    const invTotalMs = Number((performance.now() - tInv0).toFixed(2));
    const invAppMs = Number((invTotalMs - invPersistMs).toFixed(2));
    invPersistMs = Number(invPersistMs.toFixed(2));
    dm.persistActiveCompany = origPersist;

    // 5. Security checks: filename sanitization, corrupted sqlite, path traversal
    assert.equal(sanitizeExportFilename('../../evil\\name?.csv'), 'name_.csv');
    const badPath = path.join(tmpDir, 'corrupt_check.sqlite');
    fs.writeFileSync(badPath, 'not-a-sqlite-file', 'utf8');
    const sqlJs = await initSqlJs();
    const badLoad = loadDbWithRecovery(sqlJs, badPath);
    assert.equal(badLoad.recoveredFrom, null);
    badLoad.db.close();

    // Registry path traversal check
    const evilDir = makeTmpDir('billing-p109-evil-');
    try {
      const dmEvil = await DatabaseManager.create(evilDir);
      const regPath = path.join(evilDir, 'registry.sqlite');
      const rDb = new sqlJs.Database(fs.readFileSync(regPath));
      rDb.run("INSERT INTO companies (name, state_code, currency, db_file) VALUES ('Evil', '29', 'INR', '../evil.sqlite')");
      const evilId = rDb.exec("SELECT id FROM companies WHERE name = 'Evil'")[0].values[0][0];
      atomicSaveDb(rDb, regPath);
      rDb.close();
      const dmEvilReloaded = await DatabaseManager.create(evilDir);
      assert.throws(() => dmEvilReloaded.switchCompany(evilId), /Invalid company database filename/i);
    } finally {
      fs.rmSync(evilDir, { recursive: true, force: true });
    }

    // 6. Backup & Restore into isolated company without overwriting unrelated company
    const backupFile = path.join(tmpDir, 'manual_backup.sqlite');
    atomicSaveDb(dm.getDb(), backupFile);
    const unrelatedCo = dm.createCompany({ name: 'Unrelated Co' });
    const unrelatedBeforeTxns = dm.transactions.listTransactions().length;
    assert.equal(unrelatedBeforeTxns, 0);

    const restoredProfileDir = makeTmpDir('billing-p109-restore-');
    try {
      const dmRestored = await DatabaseManager.create(restoredProfileDir);
      const loaded = loadDbWithRecovery(sqlJs, backupFile);
      assert.equal(verifySqliteIntegrity(loaded.db), true);
      const fkRows = loaded.db.exec('PRAGMA foreign_key_check;');
      assert.equal(fkRows.length, 0);
      // Persist into restored profile's default company and reload via DatabaseManager
      const targetCompany = dmRestored.getActiveCompany();
      const targetPath = path.join(restoredProfileDir, 'companies', targetCompany.db_file);
      atomicSaveDb(loaded.db, targetPath);
      loaded.db.close();

      const dmReloaded = await DatabaseManager.create(restoredProfileDir);
      const tb = dmReloaded.reports.getTrialBalance({ fromDate: '2026-04-01', toDate: '2026-04-30' });
      const bs = dmReloaded.reports.getBalanceSheet('2026-04-30');
      assert.equal(tb.total_debit, tb.total_credit);
      assert.equal(bs.is_balanced, true);
      assert.ok(dmReloaded.transactions.listTransactions(['sale'], { search: 'P109-SALE-1' }).length === 1);
      assert.ok(dmReloaded.transactions.listTransactions(['purchase'], { search: 'P109-PUR-1' }).length === 1);
    } finally {
      fs.rmSync(restoredProfileDir, { recursive: true, force: true });
    }

    // Verify original unrelated company in dm was untouched
    dm.switchCompany(unrelatedCo.id);
    assert.equal(dm.transactions.listTransactions().length, 0);

    console.log('P109_BENCH:', JSON.stringify({
      smallSizeBytes,
      smallRuns,
      largeSizeBytes,
      largeRuns,
      invTotalMs,
      invAppMs,
      invPersistMs,
      purId: pur.id,
    }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
