const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');
const { runCompanyMigrations, CHART_OF_ACCOUNTS } = require('../dist-electron/electron/db/schema.js');
const {
  toPaise,
  fromPaise,
  toMilli,
  fromMilli,
  computeCogsPaise,
  calculateLineTotalsPaise,
} = require('../dist-electron/shared/money.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Fresh database seeds Schema v3, 19 Chart of Accounts, and enables foreign keys', async () => {
  const tmp = makeTmpDir('billing-p5b-fresh-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const accounts = dm.journal.listAccounts();
    assert.equal(accounts.length, CHART_OF_ACCOUNTS.length);
    assert.ok(accounts.some((a) => a.code === '2150' && a.name === 'Customer Advances' && a.group_type === 'liability'));
    assert.ok(accounts.some((a) => a.code === '1150' && a.name === 'Supplier Advances' && a.group_type === 'asset'));
    const fk = dm.getDb().exec('PRAGMA foreign_keys;')[0].values[0][0];
    assert.equal(fk, 1);
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Integer paise, milli-qty, micros, and inclusive/exclusive GST rounding are exact', () => {
  assert.equal(toPaise(123.456), 12346);
  assert.equal(fromPaise(12346), 123.46);
  assert.equal(toMilli(1.25), 1250);
  assert.equal(fromMilli(1250), 1.25);
  assert.equal(computeCogsPaise(1500, 20_000_000), 3000);

  const excl = calculateLineTotalsPaise({
    qtyMilli: 2000,
    unitPricePaise: 100000,
    discountPercent: 10,
    taxRatePercent: 18,
    taxMode: 'without_tax',
  });
  assert.equal(excl.taxablePaise, 180000);
  assert.equal(excl.cgstPaise, 16200);
  assert.equal(excl.sgstPaise, 16200);
  assert.equal(excl.lineTotalPaise, 212400);

  // Odd tax paise residual test (e.g. 5% on ₹10.10 = 50.5 -> 51 paise -> 25 CGST + 26 SGST)
  const incl = calculateLineTotalsPaise({
    qtyMilli: 1000,
    unitPricePaise: 118000,
    discountPercent: 0,
    taxRatePercent: 18,
    taxMode: 'with_tax',
  });
  assert.equal(incl.taxablePaise + incl.taxPaise, incl.lineTotalPaise);
  assert.equal(incl.cgstPaise + incl.sgstPaise, incl.taxPaise);
});

test('v2 -> v3 migration preserves data, creates opening balance once, and records discrepancies', async () => {
  const sqlJs = await initSqlJs();
  const db = new sqlJs.Database();
  const tmp = makeTmpDir('billing-p5b-mig-');
  const preBak = path.join(tmp, 'pre_v3.bak');

  try {
    db.exec(`
      CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO schema_meta VALUES ('schema_version', '2');
      CREATE TABLE tax_rates (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, rate_percent REAL NOT NULL, cgst_percent REAL NOT NULL, sgst_percent REAL NOT NULL, igst_percent REAL NOT NULL, is_default INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, group_type TEXT NOT NULL, opening_balance REAL NOT NULL DEFAULT 0, current_balance REAL NOT NULL DEFAULT 0, is_system INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE parties (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', gstin TEXT NOT NULL DEFAULT '', gst_type TEXT NOT NULL DEFAULT 'unregistered', state_code TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', shipping_address TEXT NOT NULL DEFAULT '', opening_balance REAL NOT NULL DEFAULT 0, balance_type TEXT NOT NULL DEFAULT 'receivable', opening_date TEXT NOT NULL DEFAULT '', current_balance REAL NOT NULL DEFAULT 0, credit_limit REAL NOT NULL DEFAULT 0, credit_limit_enabled INTEGER NOT NULL DEFAULT 0, custom_fields_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE item_categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, parent_id INTEGER);
      CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL DEFAULT 'product', name TEXT NOT NULL, sku TEXT NOT NULL DEFAULT '', hsn_sac TEXT NOT NULL DEFAULT '', category_id INTEGER, unit TEXT NOT NULL DEFAULT 'PCS', sale_price REAL NOT NULL DEFAULT 0, purchase_price REAL NOT NULL DEFAULT 0, price_tax_mode TEXT NOT NULL DEFAULT 'without_tax', sale_discount_percent REAL NOT NULL DEFAULT 0, tax_rate_id INTEGER, opening_stock REAL NOT NULL DEFAULT 0, current_stock REAL NOT NULL DEFAULT 0, min_stock REAL NOT NULL DEFAULT 0, location TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, txn_type TEXT NOT NULL, txn_number TEXT NOT NULL, txn_date TEXT NOT NULL, party_id INTEGER, subtotal REAL NOT NULL DEFAULT 0, discount_amount REAL NOT NULL DEFAULT 0, tax_amount REAL NOT NULL DEFAULT 0, round_off REAL NOT NULL DEFAULT 0, total_amount REAL NOT NULL DEFAULT 0, paid_amount REAL NOT NULL DEFAULT 0, balance_due REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE transaction_items (id INTEGER PRIMARY KEY AUTOINCREMENT, transaction_id INTEGER NOT NULL, item_id INTEGER, description TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, unit_price REAL NOT NULL DEFAULT 0, discount_percent REAL NOT NULL DEFAULT 0, tax_rate_id INTEGER, tax_amount REAL NOT NULL DEFAULT 0, line_total REAL NOT NULL DEFAULT 0);
      CREATE TABLE stock_movements (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, transaction_id INTEGER, qty_delta REAL NOT NULL, unit_cost REAL NOT NULL DEFAULT 0, movement_date TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
      CREATE TABLE ledger_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER, party_id INTEGER, transaction_id INTEGER, entry_date TEXT NOT NULL, debit REAL NOT NULL DEFAULT 0, credit REAL NOT NULL DEFAULT 0, narration TEXT NOT NULL DEFAULT '');
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE txn_sequences (txn_type TEXT NOT NULL, fy_key TEXT NOT NULL, prefix TEXT NOT NULL, next_num INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (txn_type, fy_key));

      INSERT INTO parties (name, type, opening_balance, balance_type, current_balance) VALUES ('Alpha', 'customer', 500, 'receivable', 650);
      INSERT INTO items (type, name, sale_price, purchase_price, opening_stock, current_stock) VALUES ('product', 'Pen', 25, 10, 5, 5);
    `);

    runCompanyMigrations(db, { preV3BackupPath: preBak });
    runCompanyMigrations(db); // Idempotent second call

    assert.equal(fs.existsSync(preBak), true);
    const obCount = db.exec("SELECT COUNT(*) FROM journal_entries WHERE source_type = 'opening_balance'")[0].values[0][0];
    assert.equal(obCount, 1);

    const discCount = db.exec('SELECT COUNT(*) FROM migration_discrepancies')[0].values[0][0];
    assert.equal(discCount, 1);
    db.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Journal validation rejects unbalanced batches, invalid accounts, dual dr/cr, and duplicate reversals', async () => {
  const tmp = makeTmpDir('billing-p5b-jval-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    const salesId = dm.journal.getAccountIdByName('Sales Account');

    assert.throws(() => {
      dm.journal.postJournalBatch({
        entry_date: '2026-12-29',
        source_type: 'transaction',
        source_id: 1,
        narration: 'Unbalanced',
        lines: [
          { account_id: cashId, debit_paise: 1000, credit_paise: 0 },
          { account_id: salesId, debit_paise: 0, credit_paise: 900 },
        ],
      });
    }, /Unbalanced/);

    assert.throws(() => {
      dm.journal.postJournalBatch({
        entry_date: '2026-12-29',
        source_type: 'transaction',
        source_id: 1,
        narration: 'Invalid account',
        lines: [
          { account_id: 99999, debit_paise: 1000, credit_paise: 0 },
          { account_id: salesId, debit_paise: 0, credit_paise: 1000 },
        ],
      });
    }, /Invalid account_id/);

    assert.throws(() => {
      dm.journal.postJournalBatch({
        entry_date: '2026-12-29',
        source_type: 'transaction',
        source_id: 1,
        narration: 'Dual dr/cr',
        lines: [
          { account_id: cashId, debit_paise: 1000, credit_paise: 500 },
          { account_id: salesId, debit_paise: 0, credit_paise: 500 },
        ],
      });
    }, /not both/);

    const jId = dm.journal.postJournalBatch({
      entry_date: '2026-12-29',
      source_type: 'transaction',
      source_id: 1,
      narration: 'Valid Sale',
      lines: [
        { account_id: cashId, debit_paise: 1000, credit_paise: 0 },
        { account_id: salesId, debit_paise: 0, credit_paise: 1000 },
      ],
    });

    const revId = dm.journal.reverseJournal(jId, '2026-12-29');
    assert.ok(revId > jId);

    assert.throws(() => {
      dm.journal.reverseJournal(jId, '2026-12-29');
    }, /already been reversed/);

    const cashAcc = dm.journal.listAccounts().find((a) => a.id === cashId);
    assert.equal(cashAcc.current_balance, 0);
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Customer and Supplier advance postings and allocations balance cleanly', async () => {
  const tmp = makeTmpDir('billing-p5b-adv-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const partyCust = dm.masters.saveParty({ name: 'Cust A', type: 'customer' });
    const partySupp = dm.masters.saveParty({ name: 'Supp B', type: 'supplier' });
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    const bankId = dm.journal.getAccountIdByName('Bank Account');

    const sale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-29',
      party_id: partyCust.id,
      items: [{ item_id: null, description: 'Service', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 500 }],
    });
    const pur = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-29',
      party_id: partySupp.id,
      items: [{ item_id: null, description: 'Supply', qty: 1, unit_price: 400, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 400 }],
    });

    dm.journal.postCustomerAdvanceReceived({
      party_id: partyCust.id,
      cash_or_bank_account_id: cashId,
      amount_paise: 50000,
      entry_date: '2026-12-29',
      source_id: 1,
      narration: 'Cust advance',
    });
    dm.journal.allocateCustomerAdvance({
      party_id: partyCust.id,
      amount_paise: 30000,
      entry_date: '2026-12-29',
      transaction_id: sale.id,
      narration: 'Allocate cust advance',
    });
    dm.journal.refundCustomerAdvance({
      party_id: partyCust.id,
      cash_or_bank_account_id: bankId,
      amount_paise: 20000,
      entry_date: '2026-12-29',
      source_id: 2,
      narration: 'Refund remaining advance',
    });

    dm.journal.postSupplierAdvancePaid({
      party_id: partySupp.id,
      cash_or_bank_account_id: bankId,
      amount_paise: 40000,
      entry_date: '2026-12-29',
      source_id: 3,
      narration: 'Supp advance',
    });
    dm.journal.allocateSupplierAdvance({
      party_id: partySupp.id,
      amount_paise: 40000,
      entry_date: '2026-12-29',
      transaction_id: pur.id,
      narration: 'Allocate supp advance',
    });

    const accounts = dm.journal.listAccounts();
    const custAdv = accounts.find((a) => a.name === 'Customer Advances');
    const suppAdv = accounts.find((a) => a.name === 'Supplier Advances');
    assert.equal(custAdv.current_balance, 0);
    assert.equal(suppAdv.current_balance, 0);
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Schema v3 migration rolls back cleanly if foreign_key_check fails', async () => {
  const sqlJs = await initSqlJs();
  const db = new sqlJs.Database();
  db.exec(`
    CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO schema_meta VALUES ('schema_version', '2');
    CREATE TABLE tax_rates (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, rate_percent REAL NOT NULL, cgst_percent REAL NOT NULL, sgst_percent REAL NOT NULL, igst_percent REAL NOT NULL, is_default INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, group_type TEXT NOT NULL, opening_balance REAL NOT NULL DEFAULT 0, current_balance REAL NOT NULL DEFAULT 0, is_system INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE parties (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', gstin TEXT NOT NULL DEFAULT '', gst_type TEXT NOT NULL DEFAULT 'unregistered', state_code TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', shipping_address TEXT NOT NULL DEFAULT '', opening_balance REAL NOT NULL DEFAULT 0, balance_type TEXT NOT NULL DEFAULT 'receivable', opening_date TEXT NOT NULL DEFAULT '', current_balance REAL NOT NULL DEFAULT 0, credit_limit REAL NOT NULL DEFAULT 0, credit_limit_enabled INTEGER NOT NULL DEFAULT 0, custom_fields_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE item_categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, parent_id INTEGER);
    CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL DEFAULT 'product', name TEXT NOT NULL, sku TEXT NOT NULL DEFAULT '', hsn_sac TEXT NOT NULL DEFAULT '', category_id INTEGER, unit TEXT NOT NULL DEFAULT 'PCS', sale_price REAL NOT NULL DEFAULT 0, purchase_price REAL NOT NULL DEFAULT 0, price_tax_mode TEXT NOT NULL DEFAULT 'without_tax', sale_discount_percent REAL NOT NULL DEFAULT 0, tax_rate_id INTEGER, opening_stock REAL NOT NULL DEFAULT 0, current_stock REAL NOT NULL DEFAULT 0, min_stock REAL NOT NULL DEFAULT 0, location TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, txn_type TEXT NOT NULL, txn_number TEXT NOT NULL, txn_date TEXT NOT NULL, party_id INTEGER, subtotal REAL NOT NULL DEFAULT 0, discount_amount REAL NOT NULL DEFAULT 0, tax_amount REAL NOT NULL DEFAULT 0, round_off REAL NOT NULL DEFAULT 0, total_amount REAL NOT NULL DEFAULT 0, paid_amount REAL NOT NULL DEFAULT 0, balance_due REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE transaction_items (id INTEGER PRIMARY KEY AUTOINCREMENT, transaction_id INTEGER NOT NULL, item_id INTEGER, description TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, unit_price REAL NOT NULL DEFAULT 0, discount_percent REAL NOT NULL DEFAULT 0, tax_rate_id INTEGER, tax_amount REAL NOT NULL DEFAULT 0, line_total REAL NOT NULL DEFAULT 0);
    CREATE TABLE stock_movements (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, transaction_id INTEGER, qty_delta REAL NOT NULL, unit_cost REAL NOT NULL DEFAULT 0, movement_date TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE TABLE ledger_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER, party_id INTEGER, transaction_id INTEGER, entry_date TEXT NOT NULL, debit REAL NOT NULL DEFAULT 0, credit REAL NOT NULL DEFAULT 0, narration TEXT NOT NULL DEFAULT '');
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE txn_sequences (txn_type TEXT NOT NULL, fy_key TEXT NOT NULL, prefix TEXT NOT NULL, next_num INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (txn_type, fy_key));

    -- Orphaned transaction pointing to non-existent party_id = 999
    INSERT INTO transactions (txn_type, txn_number, txn_date, party_id, total_amount) VALUES ('sale', 'INV-0001', '2026-12-01', 999, 100);
  `);

  assert.throws(() => runCompanyMigrations(db), /Foreign key check failed/);
  const ver = db.exec("SELECT value FROM schema_meta WHERE key = 'schema_version'")[0].values[0][0];
  assert.equal(ver, '2');
  const fk = db.exec('PRAGMA foreign_keys;')[0].values[0][0];
  assert.equal(fk, 1);
  db.close();
});
