const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { atomicSaveDb, loadDbWithRecovery, verifySqliteIntegrity } = require('../dist-electron/electron/db/persistence');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 10.3: Company Backup, Isolated Restore, Corruption & Interrupted Recovery', async () => {
  const tmpDir = makeTmpDir('billing-p10-bak-');
  try {
    let dm = await DatabaseManager.create(tmpDir);
    const comp1 = dm.getActiveCompany();
    const party = dm.masters.saveParty({ name: 'Backup Cust', type: 'customer', state_code: '29', opening_balance: 1000, balance_type: 'receivable', opening_date: '2026-04-01' });
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    const item = dm.masters.saveItem({ type: 'product', name: 'Backup Item', sale_price: 200, purchase_price: 100, tax_rate_id: tax18.id, opening_stock: 10, opening_date: '2026-04-01' });
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-BAK-1',
      txn_date: '2026-04-10',
      party_id: party.id,
      items: [{ item_id: item.id, description: 'Backup Item', qty: 2, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 72, line_total: 472 }],
    });

    // 1. Create verified backup of Company 1
    const c1DbPath = path.join(tmpDir, 'companies', comp1.db_file);
    const backupFile = path.join(tmpDir, 'manual_backup_c1.sqlite');
    atomicSaveDb(dm.getDb(), backupFile);
    assert.equal(fs.existsSync(backupFile), true);

    // 2. Restore backup into a new isolated company (Company 2)
    const comp2 = dm.createCompany({ name: 'Restored Company 2', state_code: '29' });
    const c2DbPath = path.join(tmpDir, 'companies', comp2.db_file);
    dm.close();

    // Verify backup integrity before restore, then copy to Company 2
    const initSqlJs = require('sql.js');
    const sqlJs = await initSqlJs();
    const loadedBak = loadDbWithRecovery(sqlJs, backupFile);
    assert.equal(verifySqliteIntegrity(loadedBak.db), true);
    assert.equal(loadedBak.db.exec("SELECT COUNT(*) FROM parties")[0].values[0][0] >= 1, true, 'Backup file itself must contain Backup Cust');
    atomicSaveDb(loadedBak.db, c2DbPath);
    loadedBak.db.close();

    // 3. Reopen after restart and verify restored Company 2 matches Company 1 data
    dm = await DatabaseManager.create(tmpDir);
    dm.switchCompany(comp2.id);
    assert.equal(dm.masters.listParties().some((p) => p.name === 'Backup Cust'), true, `Parties: ${JSON.stringify(dm.masters.listParties().map((p) => p.name))}`);
    assert.equal(dm.inventory.getWarehouseStock(item.id, null), 8);
    assert.equal(dm.transactions.listTransactions().some((t) => t.txn_number === 'INV-BAK-1'), true, `Txns: ${JSON.stringify(dm.transactions.listTransactions().map((t) => t.txn_number))}`);
    assert.equal(dm.reports.getTrialBalance({ fromDate: '2026-04-01', toDate: '2026-04-30' }).is_balanced, true);

    // 4. Corrupted backup & interrupted .tmp handling leaves original Company 1 untouched
    const badBak = path.join(tmpDir, 'corrupted.sqlite');
    fs.writeFileSync(badBak, 'NOT_A_VALID_SQLITE_FILE');
    const badTmp = `${badBak}.tmp`;
    fs.writeFileSync(badTmp, Buffer.alloc(64, 0xff));
    const rec = loadDbWithRecovery(sqlJs, badBak);
    assert.equal(rec.recoveredFrom, null);
    assert.equal(verifySqliteIntegrity(rec.db), true);
    assert.equal(rec.db.exec("SELECT name FROM sqlite_master WHERE type='table'").length, 0);
    rec.db.close();

    // Original Company 1 still intact
    dm.switchCompany(comp1.id);
    assert.equal(dm.transactions.listTransactions().some((t) => t.txn_number === 'INV-BAK-1'), true);
    assert.equal(verifySqliteIntegrity(dm.getDb()), true);
    assert.equal(fs.existsSync(c1DbPath), true);
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 10.5: Performance Benchmark (10k Masters, 50k Txns, 100k Lines & Stock Movements)', async () => {
  const tmpDir = makeTmpDir('billing-p10-perf-');
  try {
    let dm = await DatabaseManager.create(tmpDir);
    const comp1 = dm.getActiveCompany();
    const comp2 = dm.createCompany({ name: 'Perf Switch Co', state_code: '29' });
    dm.switchCompany(comp1.id);

    const db = dm.getDb();
    const defWh = dm.inventory.getDefaultWarehouseId();
    const arId = dm.journal.getAccountIdByName('Accounts Receivable');
    const salesId = dm.journal.getAccountIdByName('Sales Account');

    // Seed 5,000 parties + 5,000 items = 10,000 masters, 50,000 txns, 100,000 lines, 100,000 stock movements
    db.run('BEGIN TRANSACTION;');
    const pStmt = db.prepare("INSERT INTO parties (name, type, state_code) VALUES (?, 'customer', '29')");
    for (let i = 1; i <= 5000; i++) {
      pStmt.run([`Perf Cust ${i}`]);
    }
    pStmt.free();

    const iStmt = db.prepare("INSERT INTO items (type, name, sku, unit, sale_price_paise, purchase_price_paise, avg_cost_micros, current_stock_milli) VALUES ('product', ?, ?, 'PCS', 10000, 6000, 60000000, 20000)");
    for (let i = 1; i <= 5000; i++) {
      iStmt.run([`Perf Item ${i}`, `SKU-${i}`]);
    }
    iStmt.free();

    // Seed 2,500 April txns and 47,500 March txns = 50,000 txns total (realistic monthly GST return volume)
    const tStmt = db.prepare("INSERT INTO transactions (txn_type, txn_number, fy_key, txn_date, party_id, warehouse_id, subtotal_paise, total_paise, balance_due_paise, status) VALUES ('sale', ?, ?, ?, ?, ?, 20000, 20000, 20000, 'open')");
    for (let i = 1; i <= 50000; i++) {
      const fy = i <= 47500 ? '2025-26' : '2026-27';
      const dt = i <= 47500 ? '2026-03-15' : '2026-04-15';
      tStmt.run([`PERF-${i}`, fy, dt, (i % 5000) + 1, defWh]);
    }
    tStmt.free();

    const lStmt = db.prepare("INSERT INTO transaction_items (transaction_id, item_id, description, qty_milli, unit_price_paise, line_total_paise, cogs_paise) VALUES (?, ?, 'Perf', 1000, 10000, 10000, 6000)");
    const mStmt = db.prepare("INSERT INTO stock_movements (item_id, transaction_id, warehouse_id, movement_kind, source_event_key, qty_delta_milli, unit_cost_micros, movement_date, reason) VALUES (?, ?, ?, 'issue', ?, -1000, 60000000, '2026-04-15', 'Perf')");
    for (let i = 1; i <= 50000; i++) {
      const itemA = (i % 5000) + 1;
      const itemB = ((i + 1) % 5000) + 1;
      lStmt.run([i, itemA]);
      lStmt.run([i, itemB]);
      mStmt.run([itemA, i, defWh, `perf:${i}:1`]);
      mStmt.run([itemB, i, defWh, `perf:${i}:2`]);
    }
    lStmt.free();
    mStmt.free();

    // Seed sample journal for TB/P&L/BS benchmark
    db.run("INSERT INTO journal_entries (entry_date, fy_key, source_type, source_id, narration) VALUES ('2026-04-15', '2026-27', 'transaction', 1, 'Perf batch')");
    const jId = Number(db.exec('SELECT last_insert_rowid()')[0].values[0][0]);
    db.run('INSERT INTO ledger_entries (journal_id, account_id, party_id, transaction_id, entry_date, debit_paise, credit_paise) VALUES (?, ?, 1, 1, \'2026-04-15\', 20000, 0)', [jId, arId]);
    db.run('INSERT INTO ledger_entries (journal_id, account_id, party_id, transaction_id, entry_date, debit_paise, credit_paise) VALUES (?, ?, NULL, 1, \'2026-04-15\', 0, 20000)', [jId, salesId]);
    db.run('COMMIT;');
    dm.persistActiveCompany();
    dm.close();

    const measure = (label, fn) => {
      const t0 = performance.now();
      const res = fn();
      const ms = Number((performance.now() - t0).toFixed(2));
      console.log(`PERF_STEP ${label}: ${ms}ms`);
      return { ms, res };
    };

    const tStart0 = performance.now();
    dm = await DatabaseManager.create(tmpDir);
    const startupMs = Number((performance.now() - tStart0).toFixed(2));
    console.log(`PERF_STEP startup: ${startupMs}ms`);

    const sw1 = measure('switch_to_c2', () => dm.switchCompany(comp2.id));
    const sw2 = measure('switch_to_c1', () => dm.switchCompany(comp1.id));
    const dash = measure('dashboard', () => dm.getDashboardSummary());
    const analytics = measure('analytics', () => dm.reports.getDashboardAnalytics({ fromDate: '2026-04-01', toDate: '2026-04-30' }));
    const searchParties = measure('search_parties', () => dm.masters.listParties().filter((p) => p.name.includes('4999')));
    const searchItems = measure('search_items', () => dm.masters.listItems().filter((i) => i.name.includes('4999')));
    const searchTxns = measure('list_txns', () => dm.transactions.listTransactions().slice(0, 50));
    const stockVal = measure('stock_summary', () => dm.reports.getStockSummary());
    const tb = measure('trial_balance', () => dm.reports.getTrialBalance({ fromDate: '2026-04-01', toDate: '2026-04-30' }));
    const pnl = measure('pnl', () => dm.reports.getProfitAndLoss({ fromDate: '2026-04-01', toDate: '2026-04-30' }));
    const bs = measure('balance_sheet', () => dm.reports.getBalanceSheet('2026-04-30'));
    const gst = measure('gst_prepare', () => dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2026, month_or_quarter: 4 }));
    const invCreate = measure('invoice_create', () =>
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_number: 'PERF-NEW-1',
        txn_date: '2026-04-20',
        party_id: 1,
        items: [{ item_id: 1, description: 'Perf Item 1', qty: 1, unit_price: 100, discount_percent: 0, tax_amount: 0, line_total: 100 }],
      })
    );
    const bakPath = path.join(tmpDir, 'perf_backup.sqlite');
    const bak = measure('backup', () => atomicSaveDb(dm.getDb(), bakPath));

    console.log('PERF_METRICS:', JSON.stringify({
      startupMs,
      switchMs: sw1.ms + sw2.ms,
      dashboardMs: dash.ms,
      analyticsMs: analytics.ms,
      searchPartiesMs: searchParties.ms,
      searchItemsMs: searchItems.ms,
      listTxnsMs: searchTxns.ms,
      stockValMs: stockVal.ms,
      trialBalanceMs: tb.ms,
      pnlMs: pnl.ms,
      balanceSheetMs: bs.ms,
      gstPrepareMs: gst.ms,
      invoiceCreateMs: invCreate.ms,
      backupMs: bak.ms,
    }));

    assert.equal(tb.res.is_balanced, true);
    assert.equal(bs.res.is_balanced, true);
    assert.equal(searchParties.res.length >= 1, true);
    assert.equal(searchItems.res.length >= 1, true);
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
