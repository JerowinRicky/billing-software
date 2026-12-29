const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');
const { runCompanyMigrations, SCHEMA_VERSION } = require('../dist-electron/electron/db/schema.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Schema v1 -> v2 migration preserves data and is idempotent', async () => {
  const sqlJs = await initSqlJs();
  const db = new sqlJs.Database();

  // Simulate a v1 database with an existing party and sale
  db.exec(`
    CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO schema_meta VALUES ('schema_version', '1');
    CREATE TABLE tax_rates (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, rate_percent REAL NOT NULL, cgst_percent REAL NOT NULL, sgst_percent REAL NOT NULL, igst_percent REAL NOT NULL, is_default INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, group_type TEXT NOT NULL, opening_balance REAL NOT NULL DEFAULT 0, current_balance REAL NOT NULL DEFAULT 0, is_system INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE parties (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', gstin TEXT NOT NULL DEFAULT '', state_code TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', opening_balance REAL NOT NULL DEFAULT 0, balance_type TEXT NOT NULL DEFAULT 'receivable', current_balance REAL NOT NULL DEFAULT 0, credit_limit REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE item_categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, parent_id INTEGER);
    CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL DEFAULT 'product', name TEXT NOT NULL, sku TEXT NOT NULL DEFAULT '', hsn_sac TEXT NOT NULL DEFAULT '', category_id INTEGER, unit TEXT NOT NULL DEFAULT 'PCS', sale_price REAL NOT NULL DEFAULT 0, purchase_price REAL NOT NULL DEFAULT 0, tax_rate_id INTEGER, opening_stock REAL NOT NULL DEFAULT 0, current_stock REAL NOT NULL DEFAULT 0, min_stock REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, txn_type TEXT NOT NULL, txn_number TEXT NOT NULL, txn_date TEXT NOT NULL, party_id INTEGER, subtotal REAL NOT NULL DEFAULT 0, discount_amount REAL NOT NULL DEFAULT 0, tax_amount REAL NOT NULL DEFAULT 0, round_off REAL NOT NULL DEFAULT 0, total_amount REAL NOT NULL DEFAULT 0, paid_amount REAL NOT NULL DEFAULT 0, balance_due REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE transaction_items (id INTEGER PRIMARY KEY AUTOINCREMENT, transaction_id INTEGER NOT NULL, item_id INTEGER, description TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, unit_price REAL NOT NULL DEFAULT 0, discount_percent REAL NOT NULL DEFAULT 0, tax_rate_id INTEGER, tax_amount REAL NOT NULL DEFAULT 0, line_total REAL NOT NULL DEFAULT 0);
    CREATE TABLE stock_movements (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, transaction_id INTEGER, qty_delta REAL NOT NULL, unit_cost REAL NOT NULL DEFAULT 0, movement_date TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE TABLE ledger_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER, party_id INTEGER, transaction_id INTEGER, entry_date TEXT NOT NULL, debit REAL NOT NULL DEFAULT 0, credit REAL NOT NULL DEFAULT 0, narration TEXT NOT NULL DEFAULT '');
    INSERT INTO parties (name, type) VALUES ('Legacy Customer', 'customer');
    INSERT INTO transactions (txn_type, txn_number, txn_date, total_amount) VALUES ('sale', 'INV-0005', '2026-12-01', 100);
  `);

  runCompanyMigrations(db);
  // Run a second time to verify idempotency
  runCompanyMigrations(db);

  const verStmt = db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'");
  verStmt.step();
  assert.equal(verStmt.getAsObject().value, String(SCHEMA_VERSION));
  verStmt.free();

  const seqStmt = db.prepare("SELECT next_num FROM txn_sequences WHERE txn_type = 'sale' AND fy_key = 'default'");
  seqStmt.step();
  assert.equal(seqStmt.getAsObject().next_num, 6);
  seqStmt.free();

  const partyStmt = db.prepare('SELECT name, gst_type FROM parties');
  partyStmt.step();
  const p = partyStmt.getAsObject();
  assert.equal(p.name, 'Legacy Customer');
  assert.equal(p.gst_type, 'unregistered');
  partyStmt.free();
  db.close();
});

test('Transaction sequence never collides after deleting a transaction + settings persist', async () => {
  const tmp = makeTmpDir('billing-p5a-seq-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const s1 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-29',
      party_id: null,
      items: [{ item_id: null, description: 'A', qty: 1, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 100 }],
    });
    const s2 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-29',
      party_id: null,
      items: [{ item_id: null, description: 'B', qty: 1, unit_price: 200, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 200 }],
    });
    assert.equal(s1.txn_number, 'INV-0001');
    assert.equal(s2.txn_number, 'INV-0002');

    dm.transactions.deleteTransaction(s1.id);
    const s3 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-29',
      party_id: null,
      items: [{ item_id: null, description: 'C', qty: 1, unit_price: 300, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 300 }],
    });
    assert.equal(s3.txn_number, 'INV-0003');

    const updatedSettings = dm.saveSettings({ stop_negative_stock: true, invoice_prefix: 'BILL' });
    assert.equal(updatedSettings.stop_negative_stock, true);
    assert.equal(dm.transactions.getNextTxnNumber('sale'), 'BILL-0004');
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Concurrent writes serialize cleanly via withWriteLock', async () => {
  const tmp = makeTmpDir('billing-p5a-conc-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        dm.withWriteLock(() => dm.masters.saveParty({ name: `Party ${idx}`, type: 'customer' }))
      )
    );
    assert.equal(results.length, 10);
    assert.equal(dm.masters.listParties().length, 10);
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Persistence failure triggers in-memory rollback to last valid disk state', async () => {
  const tmp = makeTmpDir('billing-p5a-fail-');
  try {
    const dm = await DatabaseManager.create(tmp);
    dm.masters.saveParty({ name: 'Committed Party', type: 'customer' });

    dm.setFsOpsForTesting({
      openSync: fs.openSync,
      writeSync: fs.writeSync,
      fsyncSync: fs.fsyncSync,
      closeSync: fs.closeSync,
      statSync: fs.statSync,
      existsSync: fs.existsSync,
      copyFileSync: fs.copyFileSync,
      renameSync: () => {
        const err = new Error('Simulated EPERM');
        err.code = 'EPERM';
        throw err;
      },
    });

    assert.throws(() => {
      dm.masters.saveParty({ name: 'RolledBack Party', type: 'customer' });
    }, /Simulated EPERM/);

    dm.setFsOpsForTesting(undefined);
    const parties = dm.masters.listParties();
    assert.equal(parties.length, 1);
    assert.equal(parties[0].name, 'Committed Party');
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Startup recovers corrupted primary company database from .bak', async () => {
  const tmp = makeTmpDir('billing-p5a-rec-');
  try {
    const dm1 = await DatabaseManager.create(tmp);
    dm1.masters.saveParty({ name: 'Safe Party', type: 'customer' });
    dm1.masters.saveParty({ name: 'Safe Party 2', type: 'customer' });
    const dbPath = dm1.getDashboardSummary().dbPath;
    dm1.close();

    // Corrupt primary .sqlite while .bak holds the previous valid snapshot
    assert.equal(fs.existsSync(`${dbPath}.bak`), true);
    fs.writeFileSync(dbPath, Buffer.from('CORRUPTED_BYTES'));

    const dm2 = await DatabaseManager.create(tmp);
    assert.ok(dm2.recoveryEvents.length >= 1);
    assert.ok(dm2.masters.listParties().length >= 1);
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Concurrent transaction creations allocate unique sequential numbers under withWriteLock', async () => {
  const tmp = makeTmpDir('billing-p5a-ctxn-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const created = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        dm.withWriteLock(() =>
          dm.transactions.createTransaction({
            txn_type: 'sale',
            txn_date: '2026-12-29',
            party_id: null,
            items: [{ item_id: null, description: `Item ${i}`, qty: 1, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 100 }],
          })
        )
      )
    );
    const numbers = created.map((t) => t.txn_number);
    assert.deepEqual(numbers, ['INV-0001', 'INV-0002', 'INV-0003', 'INV-0004', 'INV-0005']);
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Foreign-key enforcement stays ON after open, switchCompany, and rollback', async () => {
  const tmp = makeTmpDir('billing-p5a-fk-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const fk1 = dm.getDb().exec('PRAGMA foreign_keys;')[0].values[0][0];
    assert.equal(fk1, 1);

    dm.createCompany({ name: 'Second Biz' });
    const fk2 = dm.getDb().exec('PRAGMA foreign_keys;')[0].values[0][0];
    assert.equal(fk2, 1);

    dm.setFsOpsForTesting({
      openSync: fs.openSync,
      writeSync: fs.writeSync,
      fsyncSync: fs.fsyncSync,
      closeSync: fs.closeSync,
      statSync: fs.statSync,
      existsSync: fs.existsSync,
      copyFileSync: fs.copyFileSync,
      renameSync: () => {
        const err = new Error('Simulated EPERM');
        err.code = 'EPERM';
        throw err;
      },
    });
    assert.throws(() => dm.masters.saveParty({ name: 'Fail', type: 'customer' }), /Simulated EPERM/);
    dm.setFsOpsForTesting(undefined);

    const fk3 = dm.getDb().exec('PRAGMA foreign_keys;')[0].values[0][0];
    assert.equal(fk3, 1);
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Backup recovery never promotes a corrupted .bak or .tmp file', async () => {
  const tmp = makeTmpDir('billing-p5a-badbak-');
  try {
    const dm1 = await DatabaseManager.create(tmp);
    dm1.masters.saveParty({ name: 'Original', type: 'customer' });
    const dbPath = dm1.getDashboardSummary().dbPath;
    dm1.close();

    fs.writeFileSync(dbPath, Buffer.from('CORRUPT_PRIMARY'));
    fs.writeFileSync(`${dbPath}.bak`, Buffer.from('CORRUPT_BAK'));
    fs.writeFileSync(`${dbPath}.tmp`, Buffer.from('CORRUPT_TMP'));

    const dm2 = await DatabaseManager.create(tmp);
    assert.equal(dm2.recoveryEvents.length, 0);
    assert.equal(dm2.masters.listParties().length, 0);
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
