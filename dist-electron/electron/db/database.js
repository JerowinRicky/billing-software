"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DatabaseManager = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const sql_js_1 = __importDefault(require("sql.js"));
const gst_1 = require("../../shared/gst");
const money_1 = require("../../shared/money");
const inventoryDal_1 = require("./inventoryDal");
const advancedInventoryDal_1 = require("./advancedInventoryDal");
const journalDal_1 = require("./journalDal");
const mastersDal_1 = require("./mastersDal");
const paymentsDal_1 = require("./paymentsDal");
const persistence_1 = require("./persistence");
const gstReportsDal_1 = require("./gstReportsDal");
const gstr2bDal_1 = require("./gstr2bDal");
const importDal_1 = require("./importDal");
const sqlHelpers_1 = require("./sqlHelpers");
const reportsDal_1 = require("./reportsDal");
const schema_1 = require("./schema");
const sqlHelpers_2 = require("./sqlHelpers");
const transactionsDal_1 = require("./transactionsDal");
function mapCompanyRow(row) {
    const state = (0, gst_1.getStateByCode)(row.state_code);
    return {
        ...row,
        gst_registration_type: row.gst_registration_type ?? (row.gstin ? 'regular' : 'unregistered'),
        registered_name: row.registered_name ?? row.name,
        state_name: row.state_name || state?.name || '',
        registration_address: row.registration_address ?? row.address,
        gst_registration_status: row.gst_registration_status ?? (row.gstin ? 'active' : 'unregistered'),
        is_active: row.is_active === 1,
    };
}
class DatabaseManager {
    sqlJs;
    dataDir;
    registryPath;
    registryDb;
    activeCompanyDb = null;
    activeCompanyDbPath = '';
    activeCompany = null;
    writeQueue = Promise.resolve();
    fsOpsOverride;
    recoveryEvents = [];
    masters;
    transactions;
    reports;
    gstReports;
    gstr2b;
    importer;
    journal;
    inventory;
    advancedInventory;
    payments;
    batchSuppressPersist = false;
    constructor(sqlJs, userDataPath) {
        this.journal = new journalDal_1.JournalDal(() => this.getDb());
        this.inventory = new inventoryDal_1.InventoryDal(() => this.getDb(), () => this.persistActiveCompany(), this.journal);
        this.advancedInventory = new advancedInventoryDal_1.AdvancedInventoryDal(() => this.getDb(), () => this.persistActiveCompany(), this.inventory, this.journal);
        this.payments = new paymentsDal_1.PaymentsDal(() => this.getDb(), () => this.persistActiveCompany(), this.journal);
        this.masters = new mastersDal_1.MastersDal(() => this.getDb(), () => this.persistActiveCompany(), this.inventory, this.journal);
        this.transactions = new transactionsDal_1.TransactionsDal(() => this.getDb(), () => this.persistActiveCompany(), this.inventory, this.journal, this.payments, this.advancedInventory, () => this.getActiveCompany());
        this.reports = new reportsDal_1.ReportsDal(() => this.getDb(), () => this.getActiveCompany());
        this.gstReports = new gstReportsDal_1.GstReportsDal(() => this.getDb(), () => this.persistActiveCompany(), () => this.getActiveCompany());
        this.gstr2b = new gstr2bDal_1.Gstr2bDal(() => this.getDb(), () => this.persistActiveCompany(), () => this.getActiveCompany(), this.journal);
        this.importer = new importDal_1.ImportDal(() => this.getDb(), (fn) => this.runAtomicBatch(fn), this.masters, this.payments, this.inventory, this.journal);
        this.sqlJs = sqlJs;
        this.dataDir = node_path_1.default.join(userDataPath, 'companies');
        node_fs_1.default.mkdirSync(this.dataDir, { recursive: true });
        this.registryPath = node_path_1.default.join(userDataPath, 'registry.sqlite');
        const regLoaded = (0, persistence_1.loadDbWithRecovery)(sqlJs, this.registryPath);
        this.registryDb = regLoaded.db;
        if (regLoaded.recoveredFrom) {
            this.recoveryEvents.push(`Recovered registry.sqlite from ${regLoaded.recoveredFrom}`);
        }
        this.initRegistry();
        this.openActiveCompany();
    }
    static async create(userDataPath) {
        const sqlJs = await (0, sql_js_1.default)();
        return new DatabaseManager(sqlJs, userDataPath);
    }
    setFsOpsForTesting(fsOps) {
        this.fsOpsOverride = fsOps;
    }
    withWriteLock(fn) {
        const run = this.writeQueue.then(fn, fn);
        this.writeQueue = run.then(() => undefined, () => undefined);
        return run;
    }
    persistRegistry() {
        (0, persistence_1.atomicSaveDb)(this.registryDb, this.registryPath, this.fsOpsOverride);
    }
    persistActiveCompany() {
        if (this.batchSuppressPersist)
            return;
        if (!this.activeCompanyDb || !this.activeCompanyDbPath)
            return;
        try {
            (0, persistence_1.atomicSaveDb)(this.activeCompanyDb, this.activeCompanyDbPath, this.fsOpsOverride);
        }
        catch (err) {
            // Roll back in-memory WASM database to last valid on-disk state so memory never diverges from disk
            const recovered = (0, persistence_1.loadDbWithRecovery)(this.sqlJs, this.activeCompanyDbPath);
            recovered.db.run('PRAGMA foreign_keys = ON;');
            this.activeCompanyDb.close();
            this.activeCompanyDb = recovered.db;
            throw err;
        }
    }
    initRegistry() {
        this.registryDb.exec(`
      CREATE TABLE IF NOT EXISTS companies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        gstin TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        state_code TEXT NOT NULL DEFAULT '29',
        currency TEXT NOT NULL DEFAULT 'INR',
        fy_start TEXT NOT NULL DEFAULT '2026-04-01',
        db_file TEXT NOT NULL UNIQUE,
        is_active INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
        const regCols = (0, sqlHelpers_2.queryAll)(this.registryDb, 'PRAGMA table_info(companies);').map((c) => c.name);
        if (!regCols.includes('gst_registration_type')) {
            this.registryDb.exec("ALTER TABLE companies ADD COLUMN gst_registration_type TEXT NOT NULL DEFAULT 'regular';");
        }
        if (!regCols.includes('registered_name')) {
            this.registryDb.exec("ALTER TABLE companies ADD COLUMN registered_name TEXT NOT NULL DEFAULT '';");
        }
        if (!regCols.includes('state_name')) {
            this.registryDb.exec("ALTER TABLE companies ADD COLUMN state_name TEXT NOT NULL DEFAULT '';");
        }
        if (!regCols.includes('registration_address')) {
            this.registryDb.exec("ALTER TABLE companies ADD COLUMN registration_address TEXT NOT NULL DEFAULT '';");
        }
        if (!regCols.includes('gst_registration_status')) {
            this.registryDb.exec("ALTER TABLE companies ADD COLUMN gst_registration_status TEXT NOT NULL DEFAULT 'active';");
        }
        const countRow = (0, sqlHelpers_2.queryOne)(this.registryDb, 'SELECT COUNT(*) AS cnt FROM companies');
        if (!countRow || countRow.cnt === 0) {
            this.registryDb.run(`INSERT INTO companies (name, state_code, currency, fy_start, db_file, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`, ['My Business', '29', 'INR', '2026-04-01', 'company_default.sqlite']);
        }
        this.persistRegistry();
    }
    openActiveCompany() {
        let row = (0, sqlHelpers_2.queryOne)(this.registryDb, 'SELECT * FROM companies WHERE is_active = 1 LIMIT 1');
        if (!row) {
            row = (0, sqlHelpers_2.queryOne)(this.registryDb, 'SELECT * FROM companies ORDER BY id ASC LIMIT 1');
            if (row) {
                this.registryDb.run('UPDATE companies SET is_active = 1 WHERE id = ?', [row.id]);
                row.is_active = 1;
                this.persistRegistry();
            }
        }
        if (!row) {
            throw new Error('No company record found in registry.');
        }
        if (this.activeCompanyDb) {
            this.persistActiveCompany();
            this.activeCompanyDb.close();
            this.activeCompanyDb = null;
        }
        if (node_path_1.default.basename(row.db_file) !== row.db_file || row.db_file.includes('..')) {
            throw new Error(`Invalid company database filename: ${row.db_file}`);
        }
        const companyDbPath = node_path_1.default.join(this.dataDir, row.db_file);
        const loaded = (0, persistence_1.loadDbWithRecovery)(this.sqlJs, companyDbPath);
        if (loaded.recoveredFrom) {
            this.recoveryEvents.push(`Recovered ${row.db_file} from ${loaded.recoveredFrom}`);
        }
        const db = loaded.db;
        db.run('PRAGMA foreign_keys = ON;');
        (0, schema_1.runCompanyMigrations)(db, {
            preV3BackupPath: node_fs_1.default.existsSync(companyDbPath) ? `${companyDbPath}.pre_v3.bak` : undefined,
        });
        db.run("INSERT INTO app_settings (key, value) VALUES ('company_identity_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(row.id)]);
        db.run("INSERT INTO app_settings (key, value) VALUES ('company_identity_name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [row.name]);
        (0, persistence_1.atomicSaveDb)(db, companyDbPath, this.fsOpsOverride);
        this.activeCompanyDb = db;
        this.activeCompanyDbPath = companyDbPath;
        this.activeCompany = mapCompanyRow(row);
    }
    listCompanies() {
        const rows = (0, sqlHelpers_2.queryAll)(this.registryDb, 'SELECT * FROM companies ORDER BY is_active DESC, id ASC');
        return rows.map(mapCompanyRow);
    }
    getActiveCompany() {
        if (!this.activeCompany) {
            this.openActiveCompany();
        }
        return this.activeCompany;
    }
    createCompany(input) {
        const trimmed = input.name.trim();
        if (!trimmed) {
            throw new Error('Company name is required.');
        }
        const slug = trimmed
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 32);
        const dbFile = `company_${slug || 'biz'}_${Date.now()}.sqlite`;
        const regType = input.gst_registration_type ?? (input.gstin?.trim() ? 'regular' : 'unregistered');
        const cleanGstin = regType === 'unregistered' ? '' : (input.gstin?.trim().toUpperCase() ?? '');
        if (cleanGstin) {
            const check = (0, gst_1.validateGstin)(cleanGstin);
            if (!check.valid)
                throw new Error(check.error);
        }
        const stateCode = input.state_code?.trim() || (cleanGstin ? cleanGstin.slice(0, 2) : '29');
        const stateName = input.state_name?.trim() || (0, gst_1.getStateByCode)(stateCode)?.name || '';
        this.registryDb.run('BEGIN TRANSACTION;');
        try {
            this.registryDb.run('UPDATE companies SET is_active = 0');
            this.registryDb.run(`INSERT INTO companies (
          name, gstin, gst_registration_type, registered_name, state_name, registration_address, gst_registration_status,
          phone, email, address, state_code, currency, fy_start, db_file, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`, [
                trimmed,
                cleanGstin,
                regType,
                input.registered_name?.trim() || trimmed,
                stateName,
                input.registration_address?.trim() || input.address?.trim() || '',
                regType === 'unregistered' ? 'unregistered' : (input.gst_registration_status ?? 'active'),
                input.phone?.trim() ?? '',
                input.email?.trim() ?? '',
                input.address?.trim() ?? '',
                stateCode,
                input.currency?.trim() || 'INR',
                input.fy_start?.trim() || '2026-04-01',
                dbFile,
            ]);
            this.registryDb.run('COMMIT;');
        }
        catch (err) {
            this.registryDb.run('ROLLBACK;');
            throw err;
        }
        this.persistRegistry();
        this.openActiveCompany();
        return this.getActiveCompany();
    }
    updateCompany(input) {
        const existing = (0, sqlHelpers_2.queryOne)(this.registryDb, 'SELECT * FROM companies WHERE id = ?', [input.id]);
        if (!existing) {
            throw new Error(`Company ${input.id} not found.`);
        }
        const regType = input.gst_registration_type ?? existing.gst_registration_type ?? (existing.gstin ? 'regular' : 'unregistered');
        const nextGstin = regType === 'unregistered'
            ? ''
            : (input.gstin !== undefined ? input.gstin.trim().toUpperCase() : existing.gstin);
        if (nextGstin) {
            const check = (0, gst_1.validateGstin)(nextGstin);
            if (!check.valid)
                throw new Error(check.error);
        }
        const nextStateCode = input.state_code?.trim() || (nextGstin ? nextGstin.slice(0, 2) : existing.state_code);
        const nextStateName = input.state_name?.trim() || (0, gst_1.getStateByCode)(nextStateCode)?.name || existing.state_name || '';
        this.registryDb.run(`UPDATE companies
       SET name = ?, gstin = ?, gst_registration_type = ?, registered_name = ?, state_name = ?,
           registration_address = ?, gst_registration_status = ?,
           phone = ?, email = ?, address = ?, state_code = ?, currency = ?, fy_start = ?
       WHERE id = ?`, [
            input.name?.trim() || existing.name,
            nextGstin,
            regType,
            input.registered_name?.trim() ?? existing.registered_name ?? existing.name,
            nextStateName,
            input.registration_address?.trim() ?? existing.registration_address ?? existing.address,
            regType === 'unregistered' ? 'unregistered' : (input.gst_registration_status ?? existing.gst_registration_status ?? 'active'),
            input.phone?.trim() ?? existing.phone,
            input.email?.trim() ?? existing.email,
            input.address?.trim() ?? existing.address,
            nextStateCode,
            input.currency?.trim() || existing.currency,
            input.fy_start?.trim() || existing.fy_start,
            input.id,
        ]);
        this.persistRegistry();
        if (this.activeCompany?.id === input.id) {
            const updated = (0, sqlHelpers_2.queryOne)(this.registryDb, 'SELECT * FROM companies WHERE id = ?', [input.id]);
            this.activeCompany = mapCompanyRow(updated);
        }
        return this.getActiveCompany();
    }
    switchCompany(companyId) {
        const target = (0, sqlHelpers_2.queryOne)(this.registryDb, 'SELECT id FROM companies WHERE id = ?', [companyId]);
        if (!target) {
            throw new Error(`Company ${companyId} not found.`);
        }
        this.registryDb.run('BEGIN TRANSACTION;');
        try {
            this.registryDb.run('UPDATE companies SET is_active = 0');
            this.registryDb.run('UPDATE companies SET is_active = 1 WHERE id = ?', [companyId]);
            this.registryDb.run('COMMIT;');
        }
        catch (err) {
            this.registryDb.run('ROLLBACK;');
            throw err;
        }
        this.persistRegistry();
        this.openActiveCompany();
        return this.getActiveCompany();
    }
    getDashboardSummary() {
        const db = this.getDb();
        const company = this.getActiveCompany();
        const parties = (0, sqlHelpers_2.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM parties')?.cnt ?? 0;
        const items = (0, sqlHelpers_2.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM items')?.cnt ?? 0;
        const transactions = (0, sqlHelpers_2.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM transactions')?.cnt ?? 0;
        const taxRates = (0, sqlHelpers_2.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM tax_rates')?.cnt ?? 0;
        const receivable = (0, money_1.fromPaise)((0, sqlHelpers_2.queryOne)(db, "SELECT COALESCE(SUM(current_balance_paise), 0) AS total FROM parties WHERE balance_type = 'receivable'")?.total ?? 0);
        const payable = (0, money_1.fromPaise)((0, sqlHelpers_2.queryOne)(db, "SELECT COALESCE(SUM(current_balance_paise), 0) AS total FROM parties WHERE balance_type = 'payable'")?.total ?? 0);
        const salesThisMonth = (0, money_1.fromPaise)((0, sqlHelpers_2.queryOne)(db, "SELECT COALESCE(SUM(total_paise), 0) AS total FROM transactions WHERE txn_type = 'sale' AND strftime('%Y-%m', txn_date) = strftime('%Y-%m', 'now')")?.total ?? 0);
        const purchasesThisMonth = (0, money_1.fromPaise)((0, sqlHelpers_2.queryOne)(db, "SELECT COALESCE(SUM(total_paise), 0) AS total FROM transactions WHERE txn_type = 'purchase' AND strftime('%Y-%m', txn_date) = strftime('%Y-%m', 'now')")?.total ?? 0);
        const lowStockItems = (0, sqlHelpers_2.queryOne)(db, "SELECT COUNT(*) AS cnt FROM items WHERE type = 'product' AND min_stock_milli > 0 AND current_stock_milli <= min_stock_milli")?.cnt ?? 0;
        return {
            company,
            dbPath: this.activeCompanyDbPath,
            counts: { parties, items, transactions, taxRates },
            totals: { receivable, payable, salesThisMonth, purchasesThisMonth, lowStockItems },
        };
    }
    getSettings() {
        const rows = (0, sqlHelpers_2.queryAll)(this.getDb(), 'SELECT key, value FROM app_settings');
        const map = new Map(rows.map((r) => [r.key, r.value]));
        return {
            decimal_places: Number(map.get('decimal_places') ?? 2),
            stop_negative_stock: map.get('stop_negative_stock') === 'true',
            default_tax_mode: map.get('default_tax_mode') === 'with_tax' ? 'with_tax' : 'without_tax',
            invoice_prefix: map.get('invoice_prefix') || 'INV',
            zoom_scale: Number(map.get('zoom_scale') ?? 100),
            fy_start_month: Number(map.get('fy_start_month') ?? 4),
            fy_start_day: Number(map.get('fy_start_day') ?? 1),
            active_fy_key: map.get('active_fy_key') || '2026-27',
            fy_aware_numbering: map.get('fy_aware_numbering') === 'true',
        };
    }
    saveSettings(input) {
        const db = this.getDb();
        const current = this.getSettings();
        const next = {
            decimal_places: input.decimal_places ?? current.decimal_places,
            stop_negative_stock: input.stop_negative_stock ?? current.stop_negative_stock,
            default_tax_mode: input.default_tax_mode ?? current.default_tax_mode,
            invoice_prefix: input.invoice_prefix?.trim() || current.invoice_prefix,
            zoom_scale: input.zoom_scale ?? current.zoom_scale,
            fy_start_month: input.fy_start_month ?? current.fy_start_month,
            fy_start_day: input.fy_start_day ?? current.fy_start_day,
            active_fy_key: input.active_fy_key?.trim() || current.active_fy_key,
            fy_aware_numbering: input.fy_aware_numbering ?? current.fy_aware_numbering,
        };
        db.run('BEGIN TRANSACTION;');
        try {
            const pairs = [
                ['decimal_places', String(next.decimal_places)],
                ['stop_negative_stock', String(next.stop_negative_stock)],
                ['default_tax_mode', next.default_tax_mode],
                ['invoice_prefix', next.invoice_prefix],
                ['zoom_scale', String(next.zoom_scale)],
                ['fy_start_month', String(next.fy_start_month)],
                ['fy_start_day', String(next.fy_start_day)],
                ['active_fy_key', next.active_fy_key],
                ['fy_aware_numbering', String(next.fy_aware_numbering)],
            ];
            for (const [k, v] of pairs) {
                db.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [k, v]);
            }
            if (input.active_fy_key && input.active_fy_key !== current.active_fy_key) {
                db.run("INSERT INTO period_audit_logs (fy_key, action, reason) VALUES (?, 'set_active', 'Changed active financial year')", [next.active_fy_key]);
            }
            if (input.invoice_prefix?.trim()) {
                db.run("UPDATE txn_sequences SET prefix = ? WHERE txn_type = 'sale' AND fy_key = 'default'", [next.invoice_prefix]);
            }
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
        this.persistActiveCompany();
        return this.getSettings();
    }
    listAccountingPeriods() {
        const rows = (0, sqlHelpers_2.queryAll)(this.getDb(), 'SELECT id, fy_key, label, start_date, end_date, is_locked, locked_at FROM accounting_periods ORDER BY start_date DESC');
        return rows.map((r) => ({ ...r, is_locked: r.is_locked === 1 }));
    }
    createAccountingPeriod(input) {
        const db = this.getDb();
        const fyKey = input.fy_key.trim();
        const label = input.label.trim() || `FY ${fyKey}`;
        if (!fyKey || !input.start_date || !input.end_date || input.end_date < input.start_date) {
            throw new Error('Invalid financial year dates or key.');
        }
        db.run('BEGIN TRANSACTION;');
        try {
            db.run(`INSERT INTO accounting_periods (fy_key, label, start_date, end_date, is_locked)
         VALUES (?, ?, ?, ?, 0)`, [fyKey, label, input.start_date, input.end_date]);
            db.run("INSERT INTO period_audit_logs (fy_key, action, reason) VALUES (?, 'create', ?)", [
                fyKey,
                `Created ${label} (${input.start_date} to ${input.end_date})`,
            ]);
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
        this.persistActiveCompany();
        return this.listAccountingPeriods().find((p) => p.fy_key === fyKey);
    }
    lockAccountingPeriod(fyKey, reason) {
        const db = this.getDb();
        const period = (0, sqlHelpers_2.queryOne)(db, 'SELECT id, is_locked FROM accounting_periods WHERE fy_key = ?', [fyKey]);
        if (!period)
            throw new Error(`Accounting period ${fyKey} not found.`);
        db.run('BEGIN TRANSACTION;');
        try {
            db.run("UPDATE accounting_periods SET is_locked = 1, locked_at = datetime('now'), updated_at = datetime('now') WHERE fy_key = ?", [fyKey]);
            db.run("INSERT INTO period_audit_logs (fy_key, action, reason) VALUES (?, 'lock', ?)", [
                fyKey,
                reason.trim() || 'Period locked',
            ]);
            this.journal.recordAuditLog({
                entity_type: 'accounting_period',
                entity_id: period.id,
                action: 'lock',
                reason: reason.trim() || 'Period locked',
                after: { fy_key: fyKey, is_locked: true },
            });
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
        this.persistActiveCompany();
        return this.listAccountingPeriods().find((p) => p.fy_key === fyKey);
    }
    unlockAccountingPeriod(fyKey, reason) {
        const db = this.getDb();
        const period = (0, sqlHelpers_2.queryOne)(db, 'SELECT id FROM accounting_periods WHERE fy_key = ?', [fyKey]);
        if (!period)
            throw new Error(`Accounting period ${fyKey} not found.`);
        if (!reason.trim()) {
            throw new Error('A reason is required to unlock an accounting period.');
        }
        db.run('BEGIN TRANSACTION;');
        try {
            db.run("UPDATE accounting_periods SET is_locked = 0, locked_at = NULL, updated_at = datetime('now') WHERE fy_key = ?", [fyKey]);
            db.run("INSERT INTO period_audit_logs (fy_key, action, reason) VALUES (?, 'unlock', ?)", [
                fyKey,
                reason.trim(),
            ]);
            this.journal.recordAuditLog({
                entity_type: 'accounting_period',
                entity_id: period.id,
                action: 'unlock',
                reason: reason.trim(),
                after: { fy_key: fyKey, is_locked: false },
            });
            db.run('COMMIT;');
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
        this.persistActiveCompany();
        return this.listAccountingPeriods().find((p) => p.fy_key === fyKey);
    }
    listPeriodAuditLogs(fyKey) {
        const db = this.getDb();
        if (fyKey) {
            return (0, sqlHelpers_2.queryAll)(db, 'SELECT id, fy_key, action, reason, created_at FROM period_audit_logs WHERE fy_key = ? ORDER BY id DESC', [fyKey]);
        }
        return (0, sqlHelpers_2.queryAll)(db, 'SELECT id, fy_key, action, reason, created_at FROM period_audit_logs ORDER BY id DESC');
    }
    exportBackupToFile(destPath) {
        const db = this.getDb();
        const company = this.getActiveCompany();
        if (!(0, persistence_1.verifySqliteIntegrity)(db)) {
            throw new Error('Active company database failed integrity check; aborting backup.');
        }
        (0, persistence_1.atomicSaveDb)(db, destPath, this.fsOpsOverride);
        const verifyBuf = node_fs_1.default.readFileSync(destPath);
        const checkDb = new this.sqlJs.Database(verifyBuf);
        try {
            if (!(0, persistence_1.verifySqliteIntegrity)(checkDb)) {
                throw new Error('Exported backup file failed post-write integrity verification.');
            }
        }
        finally {
            checkDb.close();
        }
        return {
            filePath: destPath,
            sizeBytes: verifyBuf.length,
            companyName: company.name,
        };
    }
    inspectBackupFile(srcPath) {
        if (!node_fs_1.default.existsSync(srcPath)) {
            throw new Error('Selected backup file does not exist.');
        }
        const buf = node_fs_1.default.readFileSync(srcPath);
        if (buf.length === 0) {
            throw new Error('Selected backup file is empty.');
        }
        const bakDb = new this.sqlJs.Database(buf);
        try {
            if (!(0, persistence_1.verifySqliteIntegrity)(bakDb)) {
                throw new Error('Backup file failed SQLite integrity_check (corrupted or invalid file).');
            }
            const fkIssues = bakDb.exec('PRAGMA foreign_key_check;');
            if (fkIssues.length > 0 && fkIssues[0].values.length > 0) {
                throw new Error('Backup file failed SQLite foreign_key_check.');
            }
            const requiredTables = ['parties', 'items', 'transactions', 'accounts', 'app_settings'];
            for (const tbl of requiredTables) {
                const exists = (0, sqlHelpers_2.queryOne)(bakDb, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [tbl]);
                if (!exists) {
                    throw new Error(`Invalid VyaparFlow backup: missing required table "${tbl}".`);
                }
            }
            const idRow = (0, sqlHelpers_2.queryOne)(bakDb, "SELECT value FROM app_settings WHERE key = 'company_identity_id'");
            const nameRow = (0, sqlHelpers_2.queryOne)(bakDb, "SELECT value FROM app_settings WHERE key = 'company_identity_name'");
            const partiesCount = (0, sqlHelpers_2.queryOne)(bakDb, 'SELECT COUNT(*) AS c FROM parties')?.c ?? 0;
            const itemsCount = (0, sqlHelpers_2.queryOne)(bakDb, 'SELECT COUNT(*) AS c FROM items')?.c ?? 0;
            const txnsCount = (0, sqlHelpers_2.queryOne)(bakDb, 'SELECT COUNT(*) AS c FROM transactions')?.c ?? 0;
            const active = this.getActiveCompany();
            const backupCompanyId = idRow?.value ?? null;
            const backupCompanyName = nameRow?.value ?? null;
            const matchesActiveCompany = !backupCompanyId || backupCompanyId === String(active.id);
            return {
                sizeBytes: buf.length,
                backupCompanyId,
                backupCompanyName,
                partiesCount,
                itemsCount,
                txnsCount,
                matchesActiveCompany,
            };
        }
        finally {
            bakDb.close();
        }
    }
    restoreBackupFromFile(srcPath, opts) {
        const info = this.inspectBackupFile(srcPath);
        const active = this.getActiveCompany();
        if (!info.matchesActiveCompany && !opts?.allowDifferentCompany) {
            throw new Error(`Company mismatch: backup belongs to "${info.backupCompanyName || 'Unknown'}" (ID ${info.backupCompanyId}), ` +
                `but active company is "${active.name}" (ID ${active.id}). Explicit confirmation is required.`);
        }
        const activeDb = this.getDb();
        const activePath = this.activeCompanyDbPath;
        if (!activePath) {
            throw new Error('Active company database path is not initialized.');
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const safetyBackupPath = `${activePath}.pre_restore_${stamp}.bak`;
        (0, persistence_1.atomicSaveDb)(activeDb, safetyBackupPath, this.fsOpsOverride);
        const buf = node_fs_1.default.readFileSync(srcPath);
        const restoredDb = new this.sqlJs.Database(buf);
        try {
            if (!(0, persistence_1.verifySqliteIntegrity)(restoredDb)) {
                throw new Error('Backup failed integrity check during restore.');
            }
            restoredDb.run('PRAGMA foreign_keys = ON;');
            (0, schema_1.runCompanyMigrations)(restoredDb);
            const fkIssues = restoredDb.exec('PRAGMA foreign_key_check;');
            if (fkIssues.length > 0 && fkIssues[0].values.length > 0) {
                throw new Error('Restored database failed foreign_key_check.');
            }
            restoredDb.run("INSERT INTO app_settings (key, value) VALUES ('company_identity_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(active.id)]);
            restoredDb.run("INSERT INTO app_settings (key, value) VALUES ('company_identity_name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [active.name]);
            (0, persistence_1.atomicSaveDb)(restoredDb, activePath, this.fsOpsOverride);
            this.activeCompanyDb?.close();
            this.activeCompanyDb = restoredDb;
            return {
                restoredFrom: srcPath,
                safetyBackupPath,
                companyName: active.name,
                txnsCount: info.txnsCount,
            };
        }
        catch (err) {
            try {
                restoredDb.close();
            }
            catch {
                // ignore
            }
            throw err;
        }
    }
    runAtomicBatch(fn) {
        const db = this.getDb();
        this.batchSuppressPersist = true;
        let result;
        try {
            result = (0, sqlHelpers_1.runInTransaction)(db, fn);
        }
        finally {
            this.batchSuppressPersist = false;
        }
        this.persistActiveCompany();
        return result;
    }
    getDb() {
        if (!this.activeCompanyDb) {
            this.openActiveCompany();
        }
        return this.activeCompanyDb;
    }
    close() {
        this.persistActiveCompany();
        this.activeCompanyDb?.close();
        this.persistRegistry();
        this.registryDb.close();
    }
}
exports.DatabaseManager = DatabaseManager;
