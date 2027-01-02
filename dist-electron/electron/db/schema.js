"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CHART_OF_ACCOUNTS = exports.SCHEMA_VERSION = void 0;
exports.runCompanyMigrations = runCompanyMigrations;
const node_fs_1 = __importDefault(require("node:fs"));
const fiscalYear_1 = require("../../shared/fiscalYear");
const money_1 = require("../../shared/money");
const sqlHelpers_1 = require("./sqlHelpers");
exports.SCHEMA_VERSION = 17;
exports.CHART_OF_ACCOUNTS = [
    { code: '1010', name: 'Cash in Hand', group_type: 'asset', normal_balance: 'debit' },
    { code: '1020', name: 'Bank Account', group_type: 'asset', normal_balance: 'debit' },
    { code: '1030', name: 'Cheques in Hand', group_type: 'asset', normal_balance: 'debit' },
    { code: '1100', name: 'Accounts Receivable', group_type: 'asset', normal_balance: 'debit' },
    { code: '1150', name: 'Supplier Advances', group_type: 'asset', normal_balance: 'debit' },
    { code: '1200', name: 'Inventory Asset', group_type: 'asset', normal_balance: 'debit' },
    { code: '1300', name: 'Input GST Credit', group_type: 'asset', normal_balance: 'debit' },
    { code: '1310', name: 'Input Cess Credit', group_type: 'asset', normal_balance: 'debit' },
    { code: '1320', name: 'RCM ITC Clearing', group_type: 'asset', normal_balance: 'debit' },
    { code: '1330', name: 'GST Electronic Cash Ledger', group_type: 'asset', normal_balance: 'debit' },
    { code: '2100', name: 'Accounts Payable', group_type: 'liability', normal_balance: 'credit' },
    { code: '2150', name: 'Customer Advances', group_type: 'liability', normal_balance: 'credit' },
    { code: '2200', name: 'Cheques Issued (PDC)', group_type: 'liability', normal_balance: 'credit' },
    { code: '2300', name: 'Output GST Payable', group_type: 'liability', normal_balance: 'credit' },
    { code: '2310', name: 'Output Cess Payable', group_type: 'liability', normal_balance: 'credit' },
    { code: '2320', name: 'RCM GST Payable', group_type: 'liability', normal_balance: 'credit' },
    { code: '3000', name: 'Owner Capital', group_type: 'equity', normal_balance: 'credit' },
    { code: '3100', name: 'Opening Balance Equity', group_type: 'equity', normal_balance: 'credit' },
    { code: '4000', name: 'Sales Account', group_type: 'income', normal_balance: 'credit' },
    { code: '4200', name: 'Inventory Adjustment Gain', group_type: 'income', normal_balance: 'credit' },
    { code: '5000', name: 'Purchase Account', group_type: 'expense', normal_balance: 'debit' },
    { code: '5100', name: 'Cost of Goods Sold', group_type: 'expense', normal_balance: 'debit' },
    { code: '5200', name: 'Operating Expenses', group_type: 'expense', normal_balance: 'debit' },
    { code: '5300', name: 'Inventory Adjustment', group_type: 'expense', normal_balance: 'debit' },
    { code: '5310', name: 'Inventory Adjustment Loss', group_type: 'expense', normal_balance: 'debit' },
    { code: '5400', name: 'Rounding Off', group_type: 'expense', normal_balance: 'debit' },
];
const MIGRATION_V1_SQL = `
CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tax_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  rate_percent REAL NOT NULL,
  cgst_percent REAL NOT NULL,
  sgst_percent REAL NOT NULL,
  igst_percent REAL NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  group_type TEXT NOT NULL CHECK (group_type IN ('asset', 'liability', 'income', 'expense', 'equity')),
  opening_balance REAL NOT NULL DEFAULT 0,
  current_balance REAL NOT NULL DEFAULT 0,
  is_system INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('customer', 'supplier', 'both')),
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  gstin TEXT NOT NULL DEFAULT '',
  state_code TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  opening_balance REAL NOT NULL DEFAULT 0,
  balance_type TEXT NOT NULL DEFAULT 'receivable' CHECK (balance_type IN ('receivable', 'payable')),
  current_balance REAL NOT NULL DEFAULT 0,
  credit_limit REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS item_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  parent_id INTEGER REFERENCES item_categories(id)
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL DEFAULT 'product' CHECK (type IN ('product', 'service')),
  name TEXT NOT NULL,
  sku TEXT NOT NULL DEFAULT '',
  hsn_sac TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES item_categories(id),
  unit TEXT NOT NULL DEFAULT 'PCS',
  sale_price REAL NOT NULL DEFAULT 0,
  purchase_price REAL NOT NULL DEFAULT 0,
  tax_rate_id INTEGER REFERENCES tax_rates(id),
  opening_stock REAL NOT NULL DEFAULT 0,
  current_stock REAL NOT NULL DEFAULT 0,
  min_stock REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  txn_type TEXT NOT NULL CHECK (txn_type IN (
    'sale', 'purchase', 'estimate', 'sale_return', 'purchase_return',
    'payment_in', 'payment_out', 'expense'
  )),
  txn_number TEXT NOT NULL,
  txn_date TEXT NOT NULL,
  party_id INTEGER REFERENCES parties(id),
  subtotal REAL NOT NULL DEFAULT 0,
  discount_amount REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  round_off REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  paid_amount REAL NOT NULL DEFAULT 0,
  balance_due REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'paid', 'converted', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transaction_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id),
  description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL DEFAULT 0,
  discount_percent REAL NOT NULL DEFAULT 0,
  tax_rate_id INTEGER REFERENCES tax_rates(id),
  tax_amount REAL NOT NULL DEFAULT 0,
  line_total REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
  qty_delta REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  movement_date TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER REFERENCES accounts(id),
  party_id INTEGER REFERENCES parties(id),
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
  entry_date TEXT NOT NULL,
  debit REAL NOT NULL DEFAULT 0,
  credit REAL NOT NULL DEFAULT 0,
  narration TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_txn_type_date ON transactions(txn_type, txn_date);
CREATE INDEX IF NOT EXISTS idx_txn_party ON transactions(party_id);
CREATE INDEX IF NOT EXISTS idx_stock_item ON stock_movements(item_id);
CREATE INDEX IF NOT EXISTS idx_ledger_party ON ledger_entries(party_id);
`;
const MIGRATION_V2_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS txn_sequences (
  txn_type TEXT NOT NULL,
  fy_key TEXT NOT NULL,
  prefix TEXT NOT NULL,
  next_num INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (txn_type, fy_key)
);
`;
const MIGRATION_V3_NEW_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_date TEXT NOT NULL,
  fy_key TEXT NOT NULL DEFAULT 'default',
  source_type TEXT NOT NULL CHECK (source_type IN (
    'transaction', 'payment', 'stock_adjustment', 'opening_balance', 'reversal', 'advance'
  )),
  source_id INTEGER NOT NULL,
  narration TEXT NOT NULL DEFAULT '',
  is_reversal INTEGER NOT NULL DEFAULT 0,
  reversed_journal_id INTEGER UNIQUE REFERENCES journal_entries(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bank_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  account_name TEXT NOT NULL,
  bank_name TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  ifsc TEXT NOT NULL DEFAULT '',
  upi_id TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_number TEXT NOT NULL UNIQUE,
  payment_date TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out', 'transfer')),
  party_id INTEGER REFERENCES parties(id),
  payment_mode TEXT NOT NULL CHECK (payment_mode IN ('cash', 'bank', 'upi', 'cheque', 'card')),
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  to_account_id INTEGER REFERENCES accounts(id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  reference_no TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  cheque_no TEXT NOT NULL DEFAULT '',
  cheque_date TEXT NOT NULL DEFAULT '',
  cheque_status TEXT NOT NULL DEFAULT 'cleared' CHECK (cheque_status IN ('open', 'cleared', 'bounced', 'reversed')),
  replaces_payment_id INTEGER REFERENCES payments(id),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS migration_discrepancies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  legacy_balance_paise INTEGER NOT NULL,
  computed_balance_paise INTEGER NOT NULL,
  delta_paise INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;
const DEFAULT_TAX_RATES = [
    { name: 'GST 0%', rate: 0, cgst: 0, sgst: 0, igst: 0, isDefault: 1 },
    { name: 'GST 5%', rate: 5, cgst: 2.5, sgst: 2.5, igst: 5, isDefault: 0 },
    { name: 'GST 12%', rate: 12, cgst: 6, sgst: 6, igst: 12, isDefault: 0 },
    { name: 'GST 18%', rate: 18, cgst: 9, sgst: 9, igst: 18, isDefault: 0 },
    { name: 'GST 28%', rate: 28, cgst: 14, sgst: 14, igst: 28, isDefault: 0 },
];
const DEFAULT_APP_SETTINGS = {
    decimal_places: '2',
    stop_negative_stock: 'false',
    default_tax_mode: 'without_tax',
    invoice_prefix: 'INV',
    zoom_scale: '100',
    fy_start_month: '4',
    fy_start_day: '1',
    active_fy_key: (0, fiscalYear_1.getFiscalYearForDate)((0, fiscalYear_1.formatLocalYmd)(new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate()), 4, 1).fyKey,
    fy_aware_numbering: 'false',
};
const DEFAULT_TXN_PREFIXES = [
    { txn_type: 'sale', prefix: 'INV' },
    { txn_type: 'purchase', prefix: 'PUR' },
    { txn_type: 'estimate', prefix: 'EST' },
    { txn_type: 'proforma', prefix: 'PRF' },
    { txn_type: 'sale_order', prefix: 'SO' },
    { txn_type: 'purchase_order', prefix: 'PO' },
    { txn_type: 'delivery_challan', prefix: 'DC' },
    { txn_type: 'sale_return', prefix: 'CN' },
    { txn_type: 'purchase_return', prefix: 'DN' },
    { txn_type: 'payment_in', prefix: 'RCP' },
    { txn_type: 'payment_out', prefix: 'PAY' },
    { txn_type: 'expense', prefix: 'EXP' },
];
function ensureColumn(db, table, column, definition) {
    const cols = (0, sqlHelpers_1.queryAll)(db, `PRAGMA table_info(${table});`);
    if (!cols.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
}
function seedOpeningBalancesV3(db) {
    const existingOb = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM journal_entries WHERE source_type = 'opening_balance' LIMIT 1");
    if (existingOb)
        return;
    const obEquity = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Opening Balance Equity' LIMIT 1");
    const arAcc = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Accounts Receivable' LIMIT 1");
    const apAcc = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Accounts Payable' LIMIT 1");
    const invAcc = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Inventory Asset' LIMIT 1");
    if (!obEquity || !arAcc || !apAcc || !invAcc)
        return;
    const lines = [];
    const parties = (0, sqlHelpers_1.queryAll)(db, 'SELECT id, name, opening_balance_paise, balance_type, current_balance_paise FROM parties');
    for (const p of parties) {
        if (p.opening_balance_paise > 0) {
            if (p.balance_type === 'receivable') {
                lines.push({
                    account_id: arAcc.id,
                    party_id: p.id,
                    debit_paise: p.opening_balance_paise,
                    credit_paise: 0,
                    narration: `Opening Balance: ${p.name}`,
                });
            }
            else {
                lines.push({
                    account_id: apAcc.id,
                    party_id: p.id,
                    debit_paise: 0,
                    credit_paise: p.opening_balance_paise,
                    narration: `Opening Balance: ${p.name}`,
                });
            }
        }
        // Reconcile legacy current_balance_paise vs opening + unmigrated transactions
        const txnRows = (0, sqlHelpers_1.queryAll)(db, 'SELECT txn_type, balance_due_paise, total_paise FROM transactions WHERE party_id = ?', [p.id]);
        let expectedSigned = p.balance_type === 'receivable' ? p.opening_balance_paise : -p.opening_balance_paise;
        for (const t of txnRows) {
            if (t.txn_type === 'sale' || t.txn_type === 'purchase_return') {
                expectedSigned += t.balance_due_paise;
            }
            else if (t.txn_type === 'purchase' || t.txn_type === 'sale_return') {
                expectedSigned -= t.balance_due_paise;
            }
            else if (t.txn_type === 'payment_in') {
                expectedSigned -= t.total_paise;
            }
            else if (t.txn_type === 'payment_out') {
                expectedSigned += t.total_paise;
            }
        }
        const legacySigned = p.balance_type === 'receivable' ? p.current_balance_paise : -p.current_balance_paise;
        if (legacySigned !== expectedSigned) {
            db.run(`INSERT INTO migration_discrepancies (entity_type, entity_id, legacy_balance_paise, computed_balance_paise, delta_paise, notes)
         VALUES ('party', ?, ?, ?, ?, ?)`, [p.id, legacySigned, expectedSigned, legacySigned - expectedSigned, `Party ${p.name} balance mismatch on v3 migration`]);
        }
    }
    const items = (0, sqlHelpers_1.queryAll)(db, "SELECT id, name, opening_stock_milli, avg_cost_micros FROM items WHERE type = 'product'");
    for (const it of items) {
        if (it.opening_stock_milli > 0 && it.avg_cost_micros > 0) {
            const valPaise = Math.round((it.opening_stock_milli * it.avg_cost_micros) / 10_000_000);
            if (valPaise > 0) {
                lines.push({
                    account_id: invAcc.id,
                    party_id: null,
                    debit_paise: valPaise,
                    credit_paise: 0,
                    narration: `Opening Stock: ${it.name}`,
                });
            }
        }
    }
    if (lines.length === 0)
        return;
    const totalDr = lines.reduce((s, l) => s + l.debit_paise, 0);
    const totalCr = lines.reduce((s, l) => s + l.credit_paise, 0);
    const diff = totalDr - totalCr;
    if (diff > 0) {
        lines.push({ account_id: obEquity.id, party_id: null, debit_paise: 0, credit_paise: diff, narration: 'Opening Balance Equity Offset' });
    }
    else if (diff < 0) {
        lines.push({ account_id: obEquity.id, party_id: null, debit_paise: Math.abs(diff), credit_paise: 0, narration: 'Opening Balance Equity Offset' });
    }
    db.run(`INSERT INTO journal_entries (entry_date, fy_key, source_type, source_id, narration)
     VALUES (date('now'), 'default', 'opening_balance', 0, 'Migrated Opening Balances')`);
    const jId = (0, sqlHelpers_1.lastInsertId)(db);
    for (const l of lines) {
        db.run(`INSERT INTO ledger_entries (journal_id, account_id, party_id, entry_date, debit_paise, credit_paise, narration)
       VALUES (?, ?, ?, date('now'), ?, ?, ?)`, [jId, l.account_id, l.party_id, l.debit_paise, l.credit_paise, l.narration]);
    }
}
function runCompanyMigrations(db, options) {
    db.run('PRAGMA foreign_keys = ON;');
    db.exec(MIGRATION_V1_SQL);
    const versionRow = (0, sqlHelpers_1.queryOne)(db, "SELECT value FROM schema_meta WHERE key = 'schema_version'");
    const currentVersion = versionRow ? Number(versionRow.value) : 0;
    if (currentVersion < 1) {
        db.run('BEGIN TRANSACTION;');
        try {
            for (const t of DEFAULT_TAX_RATES) {
                db.run(`INSERT OR IGNORE INTO tax_rates (name, rate_percent, cgst_percent, sgst_percent, igst_percent, is_default)
           VALUES (?, ?, ?, ?, ?, ?)`, [t.name, t.rate, t.cgst, t.sgst, t.igst, t.isDefault]);
            }
            for (const a of exports.CHART_OF_ACCOUNTS.slice(0, 6)) {
                db.run(`INSERT OR IGNORE INTO accounts (name, group_type, is_system) VALUES (?, ?, 1)`, [a.name, a.group_type]);
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '1')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 2) {
        db.run('BEGIN TRANSACTION;');
        try {
            db.exec(MIGRATION_V2_TABLES_SQL);
            ensureColumn(db, 'parties', 'gst_type', "TEXT NOT NULL DEFAULT 'unregistered'");
            ensureColumn(db, 'parties', 'shipping_address', "TEXT NOT NULL DEFAULT ''");
            ensureColumn(db, 'parties', 'opening_date', "TEXT NOT NULL DEFAULT ''");
            ensureColumn(db, 'parties', 'credit_limit_enabled', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'parties', 'custom_fields_json', "TEXT NOT NULL DEFAULT '{}'");
            ensureColumn(db, 'items', 'price_tax_mode', "TEXT NOT NULL DEFAULT 'without_tax'");
            ensureColumn(db, 'items', 'sale_discount_percent', 'REAL NOT NULL DEFAULT 0');
            ensureColumn(db, 'items', 'location', "TEXT NOT NULL DEFAULT ''");
            for (const [key, value] of Object.entries(DEFAULT_APP_SETTINGS)) {
                db.run('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)', [key, value]);
            }
            for (const seq of DEFAULT_TXN_PREFIXES) {
                const existingTxns = (0, sqlHelpers_1.queryAll)(db, 'SELECT txn_number FROM transactions WHERE txn_type = ?', [seq.txn_type]);
                let maxNum = 0;
                for (const row of existingTxns) {
                    const match = row.txn_number.match(/(\d+)$/);
                    if (match) {
                        const parsed = Number(match[1]);
                        if (parsed > maxNum)
                            maxNum = parsed;
                    }
                }
                const nextNum = Math.max(maxNum + 1, existingTxns.length + 1);
                db.run(`INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num)
           VALUES (?, 'default', ?, ?)`, [seq.txn_type, seq.prefix, nextNum]);
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '2')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 3) {
        if (options?.preV3BackupPath) {
            node_fs_1.default.writeFileSync(options.preV3BackupPath, Buffer.from(db.export()));
        }
        db.run('PRAGMA foreign_keys = OFF;');
        db.run('BEGIN TRANSACTION;');
        try {
            db.exec(MIGRATION_V3_NEW_TABLES_SQL);
            // 1. Rebuild accounts
            db.exec(`
        CREATE TABLE accounts_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL DEFAULT '',
          name TEXT NOT NULL UNIQUE,
          group_type TEXT NOT NULL CHECK (group_type IN ('asset', 'liability', 'income', 'expense', 'equity')),
          normal_balance TEXT NOT NULL DEFAULT 'debit' CHECK (normal_balance IN ('debit', 'credit')),
          opening_balance_paise INTEGER NOT NULL DEFAULT 0,
          current_balance_paise INTEGER NOT NULL DEFAULT 0,
          is_system INTEGER NOT NULL DEFAULT 0
        );
      `);
            const oldAccounts = (0, sqlHelpers_1.queryAll)(db, 'SELECT id, name, group_type, opening_balance, current_balance, is_system FROM accounts');
            for (const a of oldAccounts) {
                const meta = exports.CHART_OF_ACCOUNTS.find((c) => c.name === a.name);
                db.run(`INSERT INTO accounts_new (id, code, name, group_type, normal_balance, opening_balance_paise, current_balance_paise, is_system)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
                    a.id,
                    meta?.code ?? '',
                    a.name,
                    a.group_type,
                    meta?.normal_balance ?? (a.group_type === 'asset' || a.group_type === 'expense' ? 'debit' : 'credit'),
                    (0, money_1.toPaise)(a.opening_balance),
                    (0, money_1.toPaise)(a.current_balance),
                    a.is_system,
                ]);
            }
            for (const coa of exports.CHART_OF_ACCOUNTS) {
                db.run(`INSERT OR IGNORE INTO accounts_new (code, name, group_type, normal_balance, is_system)
           VALUES (?, ?, ?, ?, 1)`, [coa.code, coa.name, coa.group_type, coa.normal_balance]);
            }
            db.exec('DROP TABLE accounts; ALTER TABLE accounts_new RENAME TO accounts;');
            // 2. Rebuild parties
            db.exec(`
        CREATE TABLE parties_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN ('customer', 'supplier', 'both')),
          phone TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          gstin TEXT NOT NULL DEFAULT '',
          gst_type TEXT NOT NULL DEFAULT 'unregistered',
          state_code TEXT NOT NULL DEFAULT '',
          address TEXT NOT NULL DEFAULT '',
          shipping_address TEXT NOT NULL DEFAULT '',
          opening_balance_paise INTEGER NOT NULL DEFAULT 0,
          balance_type TEXT NOT NULL DEFAULT 'receivable' CHECK (balance_type IN ('receivable', 'payable')),
          opening_date TEXT NOT NULL DEFAULT '',
          current_balance_paise INTEGER NOT NULL DEFAULT 0,
          credit_limit_paise INTEGER NOT NULL DEFAULT 0,
          credit_limit_enabled INTEGER NOT NULL DEFAULT 0,
          custom_fields_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO parties_new (
          id, name, type, phone, email, gstin, gst_type, state_code, address, shipping_address,
          opening_balance_paise, balance_type, opening_date, current_balance_paise,
          credit_limit_paise, credit_limit_enabled, custom_fields_json, created_at
        )
        SELECT
          id, name, type, phone, email, gstin, gst_type, state_code, address, shipping_address,
          CAST(ROUND(opening_balance * 100) AS INTEGER), balance_type, opening_date,
          CAST(ROUND(current_balance * 100) AS INTEGER),
          CAST(ROUND(credit_limit * 100) AS INTEGER), credit_limit_enabled, custom_fields_json, created_at
        FROM parties;
        DROP TABLE parties;
        ALTER TABLE parties_new RENAME TO parties;
      `);
            // 3. Rebuild items
            db.exec(`
        CREATE TABLE items_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT NOT NULL DEFAULT 'product' CHECK (type IN ('product', 'service')),
          name TEXT NOT NULL,
          sku TEXT NOT NULL DEFAULT '',
          hsn_sac TEXT NOT NULL DEFAULT '',
          category_id INTEGER REFERENCES item_categories(id),
          unit TEXT NOT NULL DEFAULT 'PCS',
          sale_price_paise INTEGER NOT NULL DEFAULT 0,
          purchase_price_paise INTEGER NOT NULL DEFAULT 0,
          avg_cost_micros INTEGER NOT NULL DEFAULT 0,
          price_tax_mode TEXT NOT NULL DEFAULT 'without_tax',
          sale_discount_percent REAL NOT NULL DEFAULT 0,
          tax_rate_id INTEGER REFERENCES tax_rates(id),
          opening_stock_milli INTEGER NOT NULL DEFAULT 0,
          current_stock_milli INTEGER NOT NULL DEFAULT 0,
          min_stock_milli INTEGER NOT NULL DEFAULT 0,
          location TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
            const oldItems = (0, sqlHelpers_1.queryAll)(db, 'SELECT * FROM items');
            for (const it of oldItems) {
                db.run(`INSERT INTO items_new (
            id, type, name, sku, hsn_sac, category_id, unit, sale_price_paise, purchase_price_paise,
            avg_cost_micros, price_tax_mode, sale_discount_percent, tax_rate_id,
            opening_stock_milli, current_stock_milli, min_stock_milli, location, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
                    it.id, it.type, it.name, it.sku, it.hsn_sac, it.category_id, it.unit,
                    (0, money_1.toPaise)(it.sale_price), (0, money_1.toPaise)(it.purchase_price), (0, money_1.toMicros)(it.purchase_price),
                    it.price_tax_mode, it.sale_discount_percent, it.tax_rate_id,
                    (0, money_1.toMilli)(it.opening_stock), (0, money_1.toMilli)(it.current_stock), (0, money_1.toMilli)(it.min_stock),
                    it.location, it.created_at,
                ]);
            }
            db.exec('DROP TABLE items; ALTER TABLE items_new RENAME TO items;');
            // 4. Rebuild transactions
            db.exec(`
        CREATE TABLE transactions_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          txn_type TEXT NOT NULL CHECK (txn_type IN (
            'sale', 'purchase', 'estimate', 'proforma',
            'sale_order', 'purchase_order', 'delivery_challan',
            'sale_return', 'purchase_return',
            'payment_in', 'payment_out', 'expense'
          )),
          fy_key TEXT NOT NULL DEFAULT 'default',
          txn_number TEXT NOT NULL,
          txn_date TEXT NOT NULL,
          party_id INTEGER REFERENCES parties(id),
          subtotal_paise INTEGER NOT NULL DEFAULT 0,
          discount_paise INTEGER NOT NULL DEFAULT 0,
          tax_paise INTEGER NOT NULL DEFAULT 0,
          round_off_paise INTEGER NOT NULL DEFAULT 0,
          total_paise INTEGER NOT NULL DEFAULT 0,
          paid_paise INTEGER NOT NULL DEFAULT 0,
          balance_due_paise INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'paid', 'converted', 'cancelled')),
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO transactions_new (
          id, txn_type, fy_key, txn_number, txn_date, party_id,
          subtotal_paise, discount_paise, tax_paise, round_off_paise,
          total_paise, paid_paise, balance_due_paise, status, notes, created_at
        )
        SELECT
          id, txn_type, 'default', txn_number, txn_date, party_id,
          CAST(ROUND(subtotal * 100) AS INTEGER),
          CAST(ROUND(discount_amount * 100) AS INTEGER),
          CAST(ROUND(tax_amount * 100) AS INTEGER),
          CAST(ROUND(round_off * 100) AS INTEGER),
          CAST(ROUND(total_amount * 100) AS INTEGER),
          CAST(ROUND(paid_amount * 100) AS INTEGER),
          CAST(ROUND(balance_due * 100) AS INTEGER),
          status, notes, created_at
        FROM transactions;
        DROP TABLE transactions;
        ALTER TABLE transactions_new RENAME TO transactions;
        CREATE INDEX idx_txn_type_date ON transactions(txn_type, txn_date);
        CREATE INDEX idx_txn_party ON transactions(party_id);
        CREATE UNIQUE INDEX idx_txn_type_fy_number ON transactions(txn_type, fy_key, txn_number);
      `);
            // 5. Rebuild transaction_items
            db.exec(`
        CREATE TABLE transaction_items_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
          item_id INTEGER REFERENCES items(id),
          description TEXT NOT NULL,
          qty_milli INTEGER NOT NULL DEFAULT 1000,
          unit_price_paise INTEGER NOT NULL DEFAULT 0,
          discount_percent REAL NOT NULL DEFAULT 0,
          tax_rate_id INTEGER REFERENCES tax_rates(id),
          tax_paise INTEGER NOT NULL DEFAULT 0,
          line_total_paise INTEGER NOT NULL DEFAULT 0,
          cogs_paise INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO transaction_items_new (
          id, transaction_id, item_id, description, qty_milli,
          unit_price_paise, discount_percent, tax_rate_id, tax_paise, line_total_paise, cogs_paise
        )
        SELECT
          id, transaction_id, item_id, description,
          CAST(ROUND(qty * 1000) AS INTEGER),
          CAST(ROUND(unit_price * 100) AS INTEGER),
          discount_percent, tax_rate_id,
          CAST(ROUND(tax_amount * 100) AS INTEGER),
          CAST(ROUND(line_total * 100) AS INTEGER),
          0
        FROM transaction_items;
        DROP TABLE transaction_items;
        ALTER TABLE transaction_items_new RENAME TO transaction_items;
      `);
            // 6. Rebuild stock_movements with source_event_key
            db.exec(`
        CREATE TABLE stock_movements_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          transaction_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
          transaction_item_id INTEGER REFERENCES transaction_items(id) ON DELETE CASCADE,
          warehouse_id INTEGER,
          movement_kind TEXT NOT NULL DEFAULT 'adjustment' CHECK (movement_kind IN ('issue', 'receipt', 'reversal', 'adjustment')),
          source_event_key TEXT NOT NULL UNIQUE,
          qty_delta_milli INTEGER NOT NULL,
          unit_cost_micros INTEGER NOT NULL DEFAULT 0,
          movement_date TEXT NOT NULL,
          reason TEXT NOT NULL DEFAULT ''
        );
        INSERT INTO stock_movements_new (
          id, item_id, transaction_id, movement_kind, source_event_key,
          qty_delta_milli, unit_cost_micros, movement_date, reason
        )
        SELECT
          id, item_id, transaction_id,
          CASE WHEN transaction_id IS NOT NULL AND qty_delta < 0 THEN 'issue'
               WHEN transaction_id IS NOT NULL AND qty_delta >= 0 THEN 'receipt'
               ELSE 'adjustment' END,
          'legacy:' || id,
          CAST(ROUND(qty_delta * 1000) AS INTEGER),
          CAST(ROUND(unit_cost * 1000000) AS INTEGER),
          movement_date, reason
        FROM stock_movements;
        DROP TABLE stock_movements;
        ALTER TABLE stock_movements_new RENAME TO stock_movements;
        CREATE INDEX idx_stock_item ON stock_movements(item_id);
      `);
            // 7. Rebuild ledger_entries linked to journal_entries
            db.exec(`
        CREATE TABLE ledger_entries_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          journal_id INTEGER REFERENCES journal_entries(id) ON DELETE CASCADE,
          account_id INTEGER REFERENCES accounts(id),
          party_id INTEGER REFERENCES parties(id),
          transaction_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
          entry_date TEXT NOT NULL,
          debit_paise INTEGER NOT NULL DEFAULT 0,
          credit_paise INTEGER NOT NULL DEFAULT 0,
          narration TEXT NOT NULL DEFAULT ''
        );
        INSERT INTO ledger_entries_new (
          id, account_id, party_id, transaction_id, entry_date, debit_paise, credit_paise, narration
        )
        SELECT
          id, account_id, party_id, transaction_id, entry_date,
          CAST(ROUND(debit * 100) AS INTEGER),
          CAST(ROUND(credit * 100) AS INTEGER),
          narration
        FROM ledger_entries;
        DROP TABLE ledger_entries;
        ALTER TABLE ledger_entries_new RENAME TO ledger_entries;
        CREATE INDEX idx_ledger_party ON ledger_entries(party_id);
        CREATE INDEX idx_ledger_journal ON ledger_entries(journal_id);
      `);
            // 8. Create payment_allocations & document_links after transactions/transaction_items exist
            db.exec(`
        CREATE TABLE IF NOT EXISTS payment_allocations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
          transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
          allocated_paise INTEGER NOT NULL CHECK (allocated_paise > 0),
          UNIQUE (payment_id, transaction_id)
        );
        CREATE TABLE IF NOT EXISTS document_links (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          parent_txn_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
          parent_item_id INTEGER NOT NULL REFERENCES transaction_items(id) ON DELETE RESTRICT,
          child_txn_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
          child_item_id INTEGER NOT NULL REFERENCES transaction_items(id) ON DELETE CASCADE,
          converted_qty_milli INTEGER NOT NULL CHECK (converted_qty_milli > 0),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (parent_item_id, child_item_id)
        );
      `);
            // 9. Seed all 12 txn_sequences
            for (const seq of DEFAULT_TXN_PREFIXES) {
                db.run(`INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num)
           VALUES (?, 'default', ?, 1)`, [seq.txn_type, seq.prefix]);
            }
            // 10. Migrate opening balances & record discrepancies
            seedOpeningBalancesV3(db);
            // 11. Integrity & FK checks before commit
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v3 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v3 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '3')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            db.run('PRAGMA foreign_keys = ON;');
            throw err;
        }
        db.run('PRAGMA foreign_keys = ON;');
    }
    if (currentVersion < 4) {
        if (options?.preV3BackupPath && node_fs_1.default.existsSync(options.preV3BackupPath)) {
            const preV4BackupPath = options.preV3BackupPath.replace('.pre-v3.bak', '.pre-v4.bak');
            if (!node_fs_1.default.existsSync(preV4BackupPath)) {
                node_fs_1.default.copyFileSync(options.preV3BackupPath, preV4BackupPath);
            }
        }
        db.run('BEGIN TRANSACTION;');
        try {
            const txnCols = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA table_info(transactions);').map((c) => c.name);
            if (!txnCols.includes('due_date')) {
                db.run('ALTER TABLE transactions ADD COLUMN due_date TEXT;');
            }
            if (!txnCols.includes('payment_terms')) {
                db.run("ALTER TABLE transactions ADD COLUMN payment_terms TEXT NOT NULL DEFAULT '';");
            }
            const partyCols = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA table_info(parties);').map((c) => c.name);
            if (!partyCols.includes('default_payment_terms')) {
                db.run("ALTER TABLE parties ADD COLUMN default_payment_terms TEXT NOT NULL DEFAULT '';");
            }
            db.exec(`
        CREATE TABLE IF NOT EXISTS accounting_periods (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          fy_key TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL,
          start_date TEXT NOT NULL,
          end_date TEXT NOT NULL,
          is_locked INTEGER NOT NULL DEFAULT 0,
          locked_at TEXT,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS period_audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          fy_key TEXT NOT NULL,
          action TEXT NOT NULL CHECK (action IN ('create', 'lock', 'unlock', 'set_active')),
          reason TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_txn_due_date ON transactions(due_date);
      `);
            for (const key of ['fy_start_month', 'fy_start_day', 'active_fy_key', 'fy_aware_numbering']) {
                db.run('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)', [
                    key,
                    DEFAULT_APP_SETTINGS[key],
                ]);
            }
            const now = new Date();
            const todayStr = (0, fiscalYear_1.formatLocalYmd)(now.getFullYear(), now.getMonth() + 1, now.getDate());
            const curFy = (0, fiscalYear_1.getFiscalYearForDate)(todayStr, 4, 1);
            const prevYear = Number(curFy.startDate.slice(0, 4)) - 1;
            const prevFy = (0, fiscalYear_1.getFiscalYearForDate)(`${prevYear}-06-01`, 4, 1);
            for (const fy of [prevFy, curFy]) {
                db.run(`INSERT OR IGNORE INTO accounting_periods (fy_key, label, start_date, end_date, is_locked)
           VALUES (?, ?, ?, ?, 0)`, [fy.fyKey, fy.label, fy.startDate, fy.endDate]);
            }
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v4 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v4 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '4')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 5) {
        db.run('BEGIN TRANSACTION;');
        try {
            const allocCols = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA table_info(payment_allocations);').map((c) => c.name);
            if (!allocCols.includes('allocation_date')) {
                db.run('ALTER TABLE payment_allocations ADD COLUMN allocation_date TEXT;');
                db.run(`
          UPDATE payment_allocations
          SET allocation_date = (SELECT p.payment_date FROM payments p WHERE p.id = payment_allocations.payment_id)
          WHERE allocation_date IS NULL
        `);
            }
            const payCols = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA table_info(payments);').map((c) => c.name);
            if (!payCols.includes('reversed_at_date')) {
                db.run('ALTER TABLE payments ADD COLUMN reversed_at_date TEXT;');
            }
            db.exec(`
        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          entity_type TEXT NOT NULL,
          entity_id INTEGER,
          action TEXT NOT NULL,
          reason TEXT NOT NULL DEFAULT '',
          before_json TEXT NOT NULL DEFAULT '',
          after_json TEXT NOT NULL DEFAULT '',
          ref_type TEXT NOT NULL DEFAULT '',
          ref_id INTEGER,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
        CREATE TRIGGER IF NOT EXISTS prevent_audit_update
          BEFORE UPDATE ON audit_logs
          BEGIN SELECT RAISE(ABORT, 'Audit logs are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
          BEFORE DELETE ON audit_logs
          BEGIN SELECT RAISE(ABORT, 'Audit logs are immutable'); END;
      `);
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v5 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v5 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '5')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 6) {
        db.run('BEGIN TRANSACTION;');
        try {
            db.exec(`
        CREATE TABLE IF NOT EXISTS warehouses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          code TEXT NOT NULL UNIQUE,
          address TEXT NOT NULL DEFAULT '',
          contact_person TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          is_default INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT OR IGNORE INTO warehouses (id, name, code, description, is_default, is_active)
        VALUES (1, 'Main Warehouse', 'MAIN', 'Default primary warehouse', 1, 1);

        CREATE TABLE IF NOT EXISTS stock_transfers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transfer_number TEXT NOT NULL UNIQUE,
          transfer_date TEXT NOT NULL,
          from_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
          to_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
          item_id INTEGER NOT NULL REFERENCES items(id),
          qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
          unit_cost_micros INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'reversed')),
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_stock_movements_wh ON stock_movements(warehouse_id, item_id);
        CREATE INDEX IF NOT EXISTS idx_stock_transfers_date ON stock_transfers(transfer_date);
      `);
            const txnCols = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA table_info(transactions);').map((c) => c.name);
            if (!txnCols.includes('warehouse_id')) {
                db.run('ALTER TABLE transactions ADD COLUMN warehouse_id INTEGER REFERENCES warehouses(id);');
            }
            // Migrate any legacy NULL or invalid warehouse_id on stock_movements to default warehouse #1 without altering quantities
            db.run('UPDATE stock_movements SET warehouse_id = 1 WHERE warehouse_id IS NULL OR warehouse_id NOT IN (SELECT id FROM warehouses)');
            db.run("INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES ('stock_transfer', 'default', 'ST', 1)");
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v6 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v6 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '6')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 7) {
        db.run('PRAGMA foreign_keys = OFF;');
        db.run('BEGIN TRANSACTION;');
        try {
            db.exec(`
        CREATE TABLE transactions_v7 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          txn_type TEXT NOT NULL CHECK (txn_type IN (
            'sale', 'purchase', 'estimate', 'proforma',
            'sale_order', 'purchase_order', 'delivery_challan',
            'sale_return', 'purchase_return',
            'payment_in', 'payment_out', 'expense'
          )),
          fy_key TEXT NOT NULL DEFAULT 'default',
          txn_number TEXT NOT NULL,
          txn_date TEXT NOT NULL,
          due_date TEXT,
          payment_terms TEXT NOT NULL DEFAULT '',
          warehouse_id INTEGER REFERENCES warehouses(id),
          party_id INTEGER REFERENCES parties(id),
          subtotal_paise INTEGER NOT NULL DEFAULT 0,
          discount_paise INTEGER NOT NULL DEFAULT 0,
          tax_paise INTEGER NOT NULL DEFAULT 0,
          round_off_paise INTEGER NOT NULL DEFAULT 0,
          total_paise INTEGER NOT NULL DEFAULT 0,
          paid_paise INTEGER NOT NULL DEFAULT 0,
          balance_due_paise INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN (
            'draft', 'open', 'partial', 'paid', 'converted', 'completed', 'cancelled'
          )),
          notes TEXT NOT NULL DEFAULT '',
          terms TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO transactions_v7 (
          id, txn_type, fy_key, txn_number, txn_date, due_date, payment_terms, warehouse_id, party_id,
          subtotal_paise, discount_paise, tax_paise, round_off_paise,
          total_paise, paid_paise, balance_due_paise, status, notes, terms, created_at
        )
        SELECT
          id, txn_type, fy_key, txn_number, txn_date, due_date, payment_terms, warehouse_id, party_id,
          subtotal_paise, discount_paise, tax_paise, round_off_paise,
          total_paise, paid_paise, balance_due_paise, status, notes, '', created_at
        FROM transactions;
        DROP TABLE transactions;
        ALTER TABLE transactions_v7 RENAME TO transactions;
        CREATE INDEX idx_txn_type_date ON transactions(txn_type, txn_date);
        CREATE INDEX idx_txn_party ON transactions(party_id);
        CREATE UNIQUE INDEX idx_txn_type_fy_number ON transactions(txn_type, fy_key, txn_number);
        CREATE INDEX idx_txn_due_date ON transactions(due_date);
        CREATE INDEX IF NOT EXISTS idx_doc_links_parent ON document_links(parent_txn_id, parent_item_id);
        CREATE INDEX IF NOT EXISTS idx_doc_links_child ON document_links(child_txn_id, child_item_id);
      `);
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v7 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v7 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '7')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            db.run('PRAGMA foreign_keys = ON;');
            throw err;
        }
        db.run('PRAGMA foreign_keys = ON;');
    }
    if (currentVersion < 8) {
        db.run('BEGIN TRANSACTION;');
        try {
            // Seed Inventory Adjustment Gain & Loss accounts
            db.run(`INSERT OR IGNORE INTO accounts (code, name, group_type, normal_balance, is_system)
         VALUES ('4200', 'Inventory Adjustment Gain', 'income', 'credit', 1)`);
            db.run(`INSERT OR IGNORE INTO accounts (code, name, group_type, normal_balance, is_system)
         VALUES ('5310', 'Inventory Adjustment Loss', 'expense', 'debit', 1)`);
            ensureColumn(db, 'items', 'track_batch_expiry', 'INTEGER NOT NULL DEFAULT 0');
            db.exec(`
        CREATE TABLE IF NOT EXISTS item_batches (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
          batch_number TEXT NOT NULL,
          mfg_date TEXT NOT NULL DEFAULT '',
          expiry_date TEXT NOT NULL DEFAULT '',
          received_qty_milli INTEGER NOT NULL CHECK (received_qty_milli >= 0),
          remaining_qty_milli INTEGER NOT NULL,
          unit_cost_micros INTEGER NOT NULL DEFAULT 0,
          purchase_txn_id INTEGER REFERENCES transactions(id),
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (item_id, warehouse_id, batch_number)
        );
        CREATE INDEX IF NOT EXISTS idx_item_batches_fefo ON item_batches(item_id, warehouse_id, expiry_date, id);

        CREATE TABLE IF NOT EXISTS batch_movements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          batch_id INTEGER NOT NULL REFERENCES item_batches(id) ON DELETE CASCADE,
          stock_movement_id INTEGER REFERENCES stock_movements(id),
          source_event_key TEXT NOT NULL UNIQUE,
          qty_delta_milli INTEGER NOT NULL,
          movement_date TEXT NOT NULL,
          reason TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_batch_movements_batch ON batch_movements(batch_id);
        CREATE INDEX IF NOT EXISTS idx_batch_movements_sm ON batch_movements(stock_movement_id);

        CREATE TABLE IF NOT EXISTS stock_adjustments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          adjustment_number TEXT NOT NULL UNIQUE,
          adjustment_date TEXT NOT NULL,
          warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
          item_id INTEGER NOT NULL REFERENCES items(id),
          adjustment_kind TEXT NOT NULL CHECK (adjustment_kind IN ('increase', 'decrease', 'write_off')),
          qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
          unit_cost_micros INTEGER NOT NULL DEFAULT 0,
          value_paise INTEGER NOT NULL DEFAULT 0,
          reason TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          reference_no TEXT NOT NULL DEFAULT '',
          batch_id INTEGER REFERENCES item_batches(id),
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'reversed')),
          journal_id INTEGER REFERENCES journal_entries(id),
          reversed_by_id INTEGER REFERENCES stock_adjustments(id),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_stock_adj_date ON stock_adjustments(adjustment_date);

        CREATE TABLE IF NOT EXISTS stock_counts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          count_number TEXT NOT NULL UNIQUE,
          count_date TEXT NOT NULL,
          warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_progress', 'completed', 'posted', 'cancelled')),
          snapshot_max_movement_id INTEGER NOT NULL DEFAULT 0,
          performed_by TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          journal_id INTEGER REFERENCES journal_entries(id),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          posted_at TEXT
        );

        CREATE TABLE IF NOT EXISTS stock_count_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          count_id INTEGER NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
          item_id INTEGER NOT NULL REFERENCES items(id),
          system_qty_milli INTEGER NOT NULL,
          counted_qty_milli INTEGER,
          variance_qty_milli INTEGER NOT NULL DEFAULT 0,
          unit_cost_micros INTEGER NOT NULL DEFAULT 0,
          variance_value_paise INTEGER NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          UNIQUE (count_id, item_id)
        );

        CREATE TABLE IF NOT EXISTS reorder_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
          min_stock_milli INTEGER NOT NULL DEFAULT 0,
          reorder_level_milli INTEGER NOT NULL DEFAULT 0,
          preferred_reorder_qty_milli INTEGER NOT NULL DEFAULT 0,
          max_stock_milli INTEGER NOT NULL DEFAULT 0,
          preferred_supplier_id INTEGER REFERENCES parties(id),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (item_id, warehouse_id)
        );
      `);
            db.run("INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES ('stock_adjustment', 'default', 'ADJ', 1)");
            db.run("INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES ('stock_count', 'default', 'CNT', 1)");
            db.run("INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES ('stock_writeoff', 'default', 'WOFF', 1)");
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v8 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v8 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '8')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 9) {
        db.run('BEGIN TRANSACTION;');
        try {
            ensureColumn(db, 'items', 'tax_classification', "TEXT NOT NULL DEFAULT 'taxable'");
            ensureColumn(db, 'transaction_items', 'tax_classification', "TEXT NOT NULL DEFAULT 'taxable'");
            ensureColumn(db, 'transaction_items', 'cgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transaction_items', 'sgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transaction_items', 'utgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transaction_items', 'igst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transactions', 'place_of_supply_state_code', "TEXT NOT NULL DEFAULT ''");
            ensureColumn(db, 'transactions', 'supply_type', "TEXT NOT NULL DEFAULT 'intra_state'");
            ensureColumn(db, 'transactions', 'cgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transactions', 'sgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transactions', 'utgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transactions', 'igst_paise', 'INTEGER NOT NULL DEFAULT 0');
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v9 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v9 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '9')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 10) {
        db.run('BEGIN TRANSACTION;');
        try {
            ensureColumn(db, 'transactions', 'pos_override_reason', "TEXT NOT NULL DEFAULT ''");
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '10')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 11) {
        db.run('PRAGMA foreign_keys = OFF;');
        db.run('BEGIN TRANSACTION;');
        try {
            const newCoa = [
                { code: '1310', name: 'Input Cess Credit', group_type: 'asset', normal_balance: 'debit' },
                { code: '1320', name: 'RCM ITC Clearing', group_type: 'asset', normal_balance: 'debit' },
                { code: '2310', name: 'Output Cess Payable', group_type: 'liability', normal_balance: 'credit' },
                { code: '2320', name: 'RCM GST Payable', group_type: 'liability', normal_balance: 'credit' },
            ];
            for (const a of newCoa) {
                db.run(`INSERT OR IGNORE INTO accounts (code, name, group_type, normal_balance, is_system)
           VALUES (?, ?, ?, ?, 1)`, [a.code, a.name, a.group_type, a.normal_balance]);
            }
            ensureColumn(db, 'items', 'cess_mode', "TEXT NOT NULL DEFAULT 'none'");
            ensureColumn(db, 'items', 'cess_rate_percent', 'REAL NOT NULL DEFAULT 0');
            ensureColumn(db, 'items', 'cess_per_unit_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transaction_items', 'cess_paise', 'INTEGER NOT NULL DEFAULT 0');
            // Rebuild transactions to expand txn_type CHECK constraint with credit_note & debit_note + Phase 8.3.2 columns
            db.exec(`
        CREATE TABLE transactions_v11 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          txn_type TEXT NOT NULL CHECK (txn_type IN (
            'sale', 'purchase', 'estimate', 'proforma',
            'sale_order', 'purchase_order', 'delivery_challan',
            'sale_return', 'purchase_return', 'credit_note', 'debit_note',
            'payment_in', 'payment_out', 'expense'
          )),
          fy_key TEXT NOT NULL DEFAULT 'default',
          txn_number TEXT NOT NULL,
          txn_date TEXT NOT NULL,
          due_date TEXT,
          payment_terms TEXT NOT NULL DEFAULT '',
          warehouse_id INTEGER REFERENCES warehouses(id),
          party_id INTEGER REFERENCES parties(id),
          place_of_supply_state_code TEXT NOT NULL DEFAULT '',
          pos_override_reason TEXT NOT NULL DEFAULT '',
          supply_type TEXT NOT NULL DEFAULT 'intra_state',
          note_direction TEXT NOT NULL DEFAULT '',
          note_reason TEXT NOT NULL DEFAULT '',
          affect_inventory INTEGER NOT NULL DEFAULT 1,
          is_rcm INTEGER NOT NULL DEFAULT 0,
          rcm_rule_code TEXT NOT NULL DEFAULT '',
          rcm_itc_eligible INTEGER NOT NULL DEFAULT 0,
          rcm_settled_paise INTEGER NOT NULL DEFAULT 0,
          export_type TEXT NOT NULL DEFAULT '',
          export_gst_mode TEXT NOT NULL DEFAULT '',
          shipping_bill_no TEXT NOT NULL DEFAULT '',
          shipping_bill_date TEXT NOT NULL DEFAULT '',
          export_currency TEXT NOT NULL DEFAULT 'INR',
          exchange_rate REAL NOT NULL DEFAULT 1,
          foreign_total_amount REAL NOT NULL DEFAULT 0,
          recipient_country TEXT NOT NULL DEFAULT '',
          subtotal_paise INTEGER NOT NULL DEFAULT 0,
          discount_paise INTEGER NOT NULL DEFAULT 0,
          tax_paise INTEGER NOT NULL DEFAULT 0,
          cgst_paise INTEGER NOT NULL DEFAULT 0,
          sgst_paise INTEGER NOT NULL DEFAULT 0,
          utgst_paise INTEGER NOT NULL DEFAULT 0,
          igst_paise INTEGER NOT NULL DEFAULT 0,
          cess_paise INTEGER NOT NULL DEFAULT 0,
          round_off_paise INTEGER NOT NULL DEFAULT 0,
          total_paise INTEGER NOT NULL DEFAULT 0,
          paid_paise INTEGER NOT NULL DEFAULT 0,
          balance_due_paise INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN (
            'draft', 'open', 'partial', 'paid', 'converted', 'completed', 'cancelled'
          )),
          notes TEXT NOT NULL DEFAULT '',
          terms TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO transactions_v11 (
          id, txn_type, fy_key, txn_number, txn_date, due_date, payment_terms, warehouse_id, party_id,
          place_of_supply_state_code, pos_override_reason, supply_type,
          subtotal_paise, discount_paise, tax_paise, cgst_paise, sgst_paise, utgst_paise, igst_paise,
          round_off_paise, total_paise, paid_paise, balance_due_paise, status, notes, terms, created_at
        )
        SELECT
          id, txn_type, fy_key, txn_number, txn_date, due_date, payment_terms, warehouse_id, party_id,
          place_of_supply_state_code, pos_override_reason, supply_type,
          subtotal_paise, discount_paise, tax_paise, cgst_paise, sgst_paise, utgst_paise, igst_paise,
          round_off_paise, total_paise, paid_paise, balance_due_paise, status, notes, terms, created_at
        FROM transactions;
        DROP TABLE transactions;
        ALTER TABLE transactions_v11 RENAME TO transactions;
        CREATE INDEX idx_txn_type_date ON transactions(txn_type, txn_date);
        CREATE INDEX idx_txn_party ON transactions(party_id);
        CREATE UNIQUE INDEX idx_txn_type_fy_number ON transactions(txn_type, fy_key, txn_number);
        CREATE INDEX idx_txn_due_date ON transactions(due_date);

        CREATE TABLE IF NOT EXISTS rcm_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          rule_code TEXT NOT NULL UNIQUE,
          supply_category TEXT NOT NULL,
          notification_ref TEXT NOT NULL,
          default_tax_percent REAL NOT NULL DEFAULT 0,
          applies_to_unregistered INTEGER NOT NULL DEFAULT 1,
          itc_eligible_default INTEGER NOT NULL DEFAULT 1,
          is_active INTEGER NOT NULL DEFAULT 1
        );
        INSERT OR IGNORE INTO rcm_rules (rule_code, supply_category, notification_ref, default_tax_percent, applies_to_unregistered, itc_eligible_default)
        VALUES
          ('RCM-GTA-5', 'Goods Transport Agency (GTA)', 'Notif. 13/2017-CT(R) Sr. 1', 5, 1, 1),
          ('RCM-LEGAL-18', 'Legal Services by Advocate/Firm', 'Notif. 13/2017-CT(R) Sr. 2', 18, 1, 1),
          ('RCM-SPONSOR-18', 'Sponsorship Services', 'Notif. 13/2017-CT(R) Sr. 4', 18, 1, 1),
          ('RCM-SEC-18', 'Security Services (Non-Body Corporate)', 'Notif. 13/2017-CT(R) Sr. 14', 18, 1, 1),
          ('RCM-IMP-SVC-18', 'Import of Services', 'Notif. 10/2017-IT(R) Sr. 1', 18, 1, 1),
          ('RCM-INELIG-18', 'Ineligible / Blocked Credit RCM Supply', 'Sec. 17(5) CGST Act', 18, 1, 0);

        CREATE TABLE IF NOT EXISTS rcm_settlements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
          payment_date TEXT NOT NULL,
          account_id INTEGER NOT NULL REFERENCES accounts(id),
          amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
          journal_id INTEGER REFERENCES journal_entries(id),
          reference_no TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
            db.run("INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES ('credit_note', 'default', 'CN', 1)");
            db.run("INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES ('debit_note', 'default', 'DN', 1)");
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v11 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v11 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '11')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            db.run('PRAGMA foreign_keys = ON;');
            throw err;
        }
        db.run('PRAGMA foreign_keys = ON;');
    }
    if (currentVersion < 12) {
        db.run('BEGIN TRANSACTION;');
        try {
            const txnCols = new Set((0, sqlHelpers_1.queryAll)(db, 'PRAGMA table_info(transactions);').map((c) => c.name));
            if (!txnCols.has('original_txn_id')) {
                db.run('ALTER TABLE transactions ADD COLUMN original_txn_id INTEGER REFERENCES transactions(id);');
            }
            if (!txnCols.has('credit_note_tax_mode')) {
                db.run("ALTER TABLE transactions ADD COLUMN credit_note_tax_mode TEXT NOT NULL DEFAULT 'gst_tax_adjust';");
            }
            if (!txnCols.has('lut_bond_ref')) {
                db.run("ALTER TABLE transactions ADD COLUMN lut_bond_ref TEXT NOT NULL DEFAULT '';");
            }
            db.run('CREATE INDEX IF NOT EXISTS idx_txn_original ON transactions(original_txn_id);');
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v12 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v12 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '12')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 13) {
        db.run('BEGIN TRANSACTION;');
        try {
            ensureColumn(db, 'transactions', 'recipient_gstin', "TEXT NOT NULL DEFAULT ''");
            ensureColumn(db, 'transactions', 'recipient_registered', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transactions', 'original_supply_fy', "TEXT NOT NULL DEFAULT ''");
            ensureColumn(db, 'transactions', 'recipient_itc_reversed', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transactions', 'itc_reversal_ref', "TEXT NOT NULL DEFAULT ''");
            ensureColumn(db, 'transactions', 'tax_incidence_not_passed', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'transactions', 'output_tax_adj_eligible', 'INTEGER NOT NULL DEFAULT 1');
            ensureColumn(db, 'transactions', 'ineligibility_reason', "TEXT NOT NULL DEFAULT ''");
            ensureColumn(db, 'transactions', 'sec34_rule_version', "TEXT NOT NULL DEFAULT ''");
            ensureColumn(db, 'rcm_settlements', 'cgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'rcm_settlements', 'sgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'rcm_settlements', 'utgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'rcm_settlements', 'igst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'rcm_settlements', 'cess_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'rcm_settlements', 'is_reversed', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'rcm_settlements', 'reversed_at', 'TEXT');
            ensureColumn(db, 'rcm_settlements', 'reversal_journal_id', 'INTEGER REFERENCES journal_entries(id)');
            ensureColumn(db, 'rcm_settlements', 'reversal_reason', "TEXT NOT NULL DEFAULT ''");
            db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_rcm_settlement_unique_ref ON rcm_settlements(transaction_id, reference_no) WHERE reference_no != '' AND is_reversed = 0;");
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v13 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v13 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '13')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 14) {
        db.run('BEGIN TRANSACTION;');
        try {
            db.run(`INSERT OR IGNORE INTO accounts (code, name, group_type, normal_balance, is_system)
         VALUES ('1330', 'GST Electronic Cash Ledger', 'asset', 'debit', 1)`);
            db.run(`
        CREATE TABLE IF NOT EXISTS gst_cash_ledger_deposits (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          deposit_date TEXT NOT NULL,
          account_id INTEGER NOT NULL REFERENCES accounts(id),
          challan_no TEXT NOT NULL,
          cin TEXT NOT NULL DEFAULT '',
          tax_period TEXT NOT NULL DEFAULT '',
          cgst_paise INTEGER NOT NULL DEFAULT 0,
          sgst_paise INTEGER NOT NULL DEFAULT 0,
          utgst_paise INTEGER NOT NULL DEFAULT 0,
          igst_paise INTEGER NOT NULL DEFAULT 0,
          cess_paise INTEGER NOT NULL DEFAULT 0,
          total_paise INTEGER NOT NULL CHECK (total_paise > 0),
          notes TEXT NOT NULL DEFAULT '',
          journal_id INTEGER REFERENCES journal_entries(id),
          is_reversed INTEGER NOT NULL DEFAULT 0,
          reversed_at TEXT,
          reversal_journal_id INTEGER REFERENCES journal_entries(id),
          reversal_reason TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
            db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_gst_cash_deposit_challan ON gst_cash_ledger_deposits(challan_no) WHERE is_reversed = 0;");
            db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_gst_cash_deposit_cin ON gst_cash_ledger_deposits(cin) WHERE cin != '' AND is_reversed = 0;");
            ensureColumn(db, 'rcm_settlements', 'tax_period', "TEXT NOT NULL DEFAULT ''");
            ensureColumn(db, 'rcm_settlements', 'offset_type', "TEXT NOT NULL DEFAULT 'cash_ledger'");
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v14 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v14 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '14')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 15) {
        db.run('BEGIN TRANSACTION;');
        try {
            db.run(`
        CREATE TABLE IF NOT EXISTS gst_return_preparations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          return_type TEXT NOT NULL CHECK (return_type IN ('GSTR1', 'GSTR3B')),
          period_key TEXT NOT NULL,
          period_mode TEXT NOT NULL CHECK (period_mode IN ('monthly', 'quarterly')),
          from_date TEXT NOT NULL,
          to_date TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'prepared' CHECK (status IN ('not_prepared', 'prepared', 'validation_errors', 'ready_for_review', 'exported')),
          summary_json TEXT NOT NULL DEFAULT '{}',
          validation_errors_count INTEGER NOT NULL DEFAULT 0,
          prepared_at TEXT NOT NULL DEFAULT (datetime('now')),
          exported_at TEXT,
          UNIQUE(return_type, period_key)
        );
      `);
            db.run(`
        CREATE TABLE IF NOT EXISTS gst_period_locks (
          period_key TEXT PRIMARY KEY,
          locked_at TEXT NOT NULL DEFAULT (datetime('now')),
          notes TEXT NOT NULL DEFAULT ''
        );
      `);
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v15 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v15 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '15')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 16) {
        db.run('BEGIN TRANSACTION;');
        try {
            db.run(`
        CREATE TABLE IF NOT EXISTS gst2b_imports (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          period_key TEXT NOT NULL,
          rtnprd TEXT NOT NULL,
          gstin TEXT NOT NULL,
          gen_dt TEXT NOT NULL DEFAULT '',
          source_filename TEXT NOT NULL,
          file_hash TEXT NOT NULL UNIQUE,
          raw_json TEXT NOT NULL,
          unsupported_sections TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'imported' CHECK (status IN ('imported', 'superseded', 'rejected')),
          total_docs INTEGER NOT NULL DEFAULT 0,
          duplicate_docs INTEGER NOT NULL DEFAULT 0,
          rejected_docs INTEGER NOT NULL DEFAULT 0,
          imported_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
            db.run(`
        CREATE TABLE IF NOT EXISTS gst2b_documents (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          import_id INTEGER NOT NULL REFERENCES gst2b_imports(id) ON DELETE CASCADE,
          period_key TEXT NOT NULL,
          section TEXT NOT NULL,
          supplier_gstin TEXT NOT NULL DEFAULT '',
          supplier_name TEXT NOT NULL DEFAULT '',
          doc_type TEXT NOT NULL DEFAULT 'INV',
          doc_number TEXT NOT NULL,
          doc_number_norm TEXT NOT NULL,
          doc_date TEXT NOT NULL,
          orig_doc_number TEXT NOT NULL DEFAULT '',
          orig_doc_date TEXT NOT NULL DEFAULT '',
          pos TEXT NOT NULL DEFAULT '',
          is_rcm INTEGER NOT NULL DEFAULT 0,
          itc_avl TEXT NOT NULL DEFAULT 'Y',
          itc_avl_reason TEXT NOT NULL DEFAULT '',
          port_code TEXT NOT NULL DEFAULT '',
          taxable_paise INTEGER NOT NULL DEFAULT 0,
          igst_paise INTEGER NOT NULL DEFAULT 0,
          cgst_paise INTEGER NOT NULL DEFAULT 0,
          sgst_paise INTEGER NOT NULL DEFAULT 0,
          utgst_paise INTEGER NOT NULL DEFAULT 0,
          cess_paise INTEGER NOT NULL DEFAULT 0,
          total_paise INTEGER NOT NULL DEFAULT 0,
          raw_doc_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
            db.run('CREATE INDEX IF NOT EXISTS idx_gst2b_doc_lookup ON gst2b_documents(period_key, supplier_gstin, doc_number_norm);');
            db.run(`
        CREATE TABLE IF NOT EXISTS gst2b_document_lines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          document_id INTEGER NOT NULL REFERENCES gst2b_documents(id) ON DELETE CASCADE,
          line_num INTEGER NOT NULL DEFAULT 1,
          rate_percent REAL NOT NULL DEFAULT 0,
          taxable_paise INTEGER NOT NULL DEFAULT 0,
          igst_paise INTEGER NOT NULL DEFAULT 0,
          cgst_paise INTEGER NOT NULL DEFAULT 0,
          sgst_paise INTEGER NOT NULL DEFAULT 0,
          cess_paise INTEGER NOT NULL DEFAULT 0,
          itc_avl TEXT NOT NULL DEFAULT 'Y'
        );
      `);
            db.run(`
        CREATE TABLE IF NOT EXISTS gst2b_reconciliation (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          period_key TEXT NOT NULL,
          import_id INTEGER NOT NULL REFERENCES gst2b_imports(id) ON DELETE CASCADE,
          gst2b_doc_id INTEGER REFERENCES gst2b_documents(id) ON DELETE CASCADE,
          purchase_txn_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
          recon_status TEXT NOT NULL CHECK (recon_status IN (
            'matched','matched_with_difference','missing_in_books','missing_in_gstr2b',
            'duplicate_in_gstr2b','possible_match','amended_document','credit_note_mismatch',
            'ineligible_itc','manual_review'
          )),
          taxable_diff_paise INTEGER NOT NULL DEFAULT 0,
          igst_diff_paise INTEGER NOT NULL DEFAULT 0,
          cgst_diff_paise INTEGER NOT NULL DEFAULT 0,
          sgst_diff_paise INTEGER NOT NULL DEFAULT 0,
          cess_diff_paise INTEGER NOT NULL DEFAULT 0,
          eligibility_decision TEXT NOT NULL DEFAULT 'pending_review' CHECK (eligibility_decision IN (
            'pending_review','eligible','ineligible','blocked_17_5','reversed','claimed'
          )),
          eligibility_reason TEXT NOT NULL DEFAULT '',
          reviewer_note TEXT NOT NULL DEFAULT '',
          decision_date TEXT NOT NULL DEFAULT '',
          claimed_in_period TEXT NOT NULL DEFAULT '',
          candidate_txn_ids TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
            db.run('CREATE INDEX IF NOT EXISTS idx_gst2b_recon_period ON gst2b_reconciliation(period_key, recon_status);');
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v16 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v16 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '16')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    if (currentVersion < 17) {
        db.run('BEGIN TRANSACTION;');
        try {
            ensureColumn(db, 'gst2b_imports', 'itc_summary_json', "TEXT NOT NULL DEFAULT '{}'");
            ensureColumn(db, 'gst2b_documents', 'ims_status', "TEXT NOT NULL DEFAULT 'not_specified'");
            ensureColumn(db, 'gst2b_documents', 'portal_itc_category', "TEXT NOT NULL DEFAULT 'available'");
            ensureColumn(db, 'gst2b_reconciliation', 'claimed_igst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'gst2b_reconciliation', 'claimed_cgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'gst2b_reconciliation', 'claimed_sgst_paise', 'INTEGER NOT NULL DEFAULT 0');
            ensureColumn(db, 'gst2b_reconciliation', 'claimed_cess_paise', 'INTEGER NOT NULL DEFAULT 0');
            db.run(`
        CREATE TABLE IF NOT EXISTS gst2b_itc_claims (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          recon_id INTEGER NOT NULL REFERENCES gst2b_reconciliation(id) ON DELETE CASCADE,
          period_key TEXT NOT NULL,
          action_type TEXT NOT NULL CHECK (action_type IN ('claim', 'reversal', 'reclaim')),
          igst_paise INTEGER NOT NULL DEFAULT 0,
          cgst_paise INTEGER NOT NULL DEFAULT 0,
          sgst_paise INTEGER NOT NULL DEFAULT 0,
          cess_paise INTEGER NOT NULL DEFAULT 0,
          reason TEXT NOT NULL DEFAULT '',
          rule_ref TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
            db.run('CREATE INDEX IF NOT EXISTS idx_gst2b_claims_recon ON gst2b_itc_claims(recon_id, period_key);');
            const fkViolations = (0, sqlHelpers_1.queryAll)(db, 'PRAGMA foreign_key_check;');
            if (fkViolations.length > 0) {
                throw new Error(`Foreign key check failed during v17 migration: ${JSON.stringify(fkViolations[0])}`);
            }
            const integrity = (0, sqlHelpers_1.queryOne)(db, 'PRAGMA integrity_check;');
            if (integrity?.integrity_check !== 'ok') {
                throw new Error('PRAGMA integrity_check failed during v17 migration.');
            }
            db.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '17')");
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
    }
    // Performance indexes & additive item master columns (backward-compatible)
    ensureColumn(db, 'items', 'barcode', "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, 'items', 'description', "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, 'items', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
    db.run('CREATE INDEX IF NOT EXISTS idx_items_barcode ON items(barcode);');
    db.run('CREATE INDEX IF NOT EXISTS idx_items_name ON items(name);');
    db.run('CREATE INDEX IF NOT EXISTS idx_txn_date ON transactions(txn_date);');
    db.run('CREATE INDEX IF NOT EXISTS idx_txn_items_txn ON transaction_items(transaction_id);');
    db.run('CREATE INDEX IF NOT EXISTS idx_ledger_txn ON ledger_entries(transaction_id);');
}
