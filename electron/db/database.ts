import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from 'sql.js';
import { getStateByCode, validateGstin, type GstRegistrationType } from '../../shared/gst';
import { fromPaise } from '../../shared/money';
import type {
  AccountingPeriod,
  AppSettings,
  Company,
  CreateCompanyInput,
  DashboardSummary,
  PeriodAuditLog,
  UpdateCompanyInput,
} from '../../shared/types';
import { InventoryDal } from './inventoryDal';
import { AdvancedInventoryDal } from './advancedInventoryDal';
import { JournalDal } from './journalDal';
import { MastersDal } from './mastersDal';
import { PaymentsDal } from './paymentsDal';
import {
  atomicSaveDb,
  loadDbWithRecovery,
  verifySqliteIntegrity,
  type PersistenceFsOps,
} from './persistence';
import { GstReportsDal } from './gstReportsDal';
import { Gstr2bDal } from './gstr2bDal';
import { ImportDal } from './importDal';
import { runInTransaction } from './sqlHelpers';
import { ReportsDal } from './reportsDal';
import { runCompanyMigrations } from './schema';
import { queryAll, queryOne } from './sqlHelpers';
import { TransactionsDal } from './transactionsDal';

interface CompanyRow {
  id: number;
  name: string;
  gstin: string;
  gst_registration_type?: GstRegistrationType;
  registered_name?: string;
  state_name?: string;
  registration_address?: string;
  gst_registration_status?: 'active' | 'inactive' | 'unregistered';
  phone: string;
  email: string;
  address: string;
  state_code: string;
  currency: string;
  fy_start: string;
  db_file: string;
  is_active: number;
  created_at: string;
}

function mapCompanyRow(row: CompanyRow): Company {
  const state = getStateByCode(row.state_code);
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

export class DatabaseManager {
  private readonly sqlJs: SqlJsStatic;
  private readonly dataDir: string;
  private readonly registryPath: string;
  private readonly registryDb: SqlJsDatabase;
  private activeCompanyDb: SqlJsDatabase | null = null;
  private activeCompanyDbPath = '';
  private activeCompany: Company | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private fsOpsOverride: PersistenceFsOps | undefined;
  public readonly recoveryEvents: string[] = [];
  public readonly masters: MastersDal;
  public readonly transactions: TransactionsDal;
  public readonly reports: ReportsDal;
  public readonly gstReports: GstReportsDal;
  public readonly gstr2b: Gstr2bDal;
  public readonly importer: ImportDal;
  public readonly journal: JournalDal;
  public readonly inventory: InventoryDal;
  public readonly advancedInventory: AdvancedInventoryDal;
  public readonly payments: PaymentsDal;
  private batchSuppressPersist = false;

  private constructor(sqlJs: SqlJsStatic, userDataPath: string) {
    this.journal = new JournalDal(() => this.getDb());
    this.inventory = new InventoryDal(
      () => this.getDb(),
      () => this.persistActiveCompany(),
      this.journal
    );
    this.advancedInventory = new AdvancedInventoryDal(
      () => this.getDb(),
      () => this.persistActiveCompany(),
      this.inventory,
      this.journal
    );
    this.payments = new PaymentsDal(
      () => this.getDb(),
      () => this.persistActiveCompany(),
      this.journal
    );
    this.masters = new MastersDal(
      () => this.getDb(),
      () => this.persistActiveCompany(),
      this.inventory,
      this.journal
    );
    this.transactions = new TransactionsDal(
      () => this.getDb(),
      () => this.persistActiveCompany(),
      this.inventory,
      this.journal,
      this.payments,
      this.advancedInventory,
      () => this.getActiveCompany()
    );
    this.reports = new ReportsDal(
      () => this.getDb(),
      () => this.getActiveCompany()
    );
    this.gstReports = new GstReportsDal(
      () => this.getDb(),
      () => this.persistActiveCompany(),
      () => this.getActiveCompany()
    );
    this.gstr2b = new Gstr2bDal(
      () => this.getDb(),
      () => this.persistActiveCompany(),
      () => this.getActiveCompany(),
      this.journal
    );
    this.importer = new ImportDal(
      () => this.getDb(),
      (fn) => this.runAtomicBatch(fn),
      this.masters,
      this.payments,
      this.inventory,
      this.journal
    );
    this.sqlJs = sqlJs;
    this.dataDir = path.join(userDataPath, 'companies');
    fs.mkdirSync(this.dataDir, { recursive: true });

    this.registryPath = path.join(userDataPath, 'registry.sqlite');
    const regLoaded = loadDbWithRecovery(sqlJs, this.registryPath);
    this.registryDb = regLoaded.db;
    if (regLoaded.recoveredFrom) {
      this.recoveryEvents.push(`Recovered registry.sqlite from ${regLoaded.recoveredFrom}`);
    }

    this.initRegistry();
    this.openActiveCompany();
  }

  public static async create(userDataPath: string): Promise<DatabaseManager> {
    const sqlJs = await initSqlJs();
    return new DatabaseManager(sqlJs, userDataPath);
  }

  public setFsOpsForTesting(fsOps?: PersistenceFsOps): void {
    this.fsOpsOverride = fsOps;
  }

  public withWriteLock<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = this.writeQueue.then(fn, fn);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private persistRegistry(): void {
    atomicSaveDb(this.registryDb, this.registryPath, this.fsOpsOverride);
  }

  public persistActiveCompany(): void {
    if (this.batchSuppressPersist) return;
    if (!this.activeCompanyDb || !this.activeCompanyDbPath) return;
    try {
      atomicSaveDb(this.activeCompanyDb, this.activeCompanyDbPath, this.fsOpsOverride);
    } catch (err) {
      // Roll back in-memory WASM database to last valid on-disk state so memory never diverges from disk
      const recovered = loadDbWithRecovery(this.sqlJs, this.activeCompanyDbPath);
      recovered.db.run('PRAGMA foreign_keys = ON;');
      this.activeCompanyDb.close();
      this.activeCompanyDb = recovered.db;
      throw err;
    }
  }

  private initRegistry(): void {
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
    const regCols = queryAll<{ name: string }>(this.registryDb, 'PRAGMA table_info(companies);').map((c) => c.name);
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

    const countRow = queryOne<{ cnt: number }>(
      this.registryDb,
      'SELECT COUNT(*) AS cnt FROM companies'
    );

    if (!countRow || countRow.cnt === 0) {
      this.registryDb.run(
        `INSERT INTO companies (name, state_code, currency, fy_start, db_file, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`,
        ['My Business', '29', 'INR', '2026-04-01', 'company_default.sqlite']
      );
    }
    this.persistRegistry();
  }

  private openActiveCompany(): void {
    let row = queryOne<CompanyRow>(
      this.registryDb,
      'SELECT * FROM companies WHERE is_active = 1 LIMIT 1'
    );

    if (!row) {
      row = queryOne<CompanyRow>(this.registryDb, 'SELECT * FROM companies ORDER BY id ASC LIMIT 1');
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

    if (path.basename(row.db_file) !== row.db_file || row.db_file.includes('..')) {
      throw new Error(`Invalid company database filename: ${row.db_file}`);
    }
    const companyDbPath = path.join(this.dataDir, row.db_file);
    const loaded = loadDbWithRecovery(this.sqlJs, companyDbPath);
    if (loaded.recoveredFrom) {
      this.recoveryEvents.push(`Recovered ${row.db_file} from ${loaded.recoveredFrom}`);
    }
    const db = loaded.db;
    db.run('PRAGMA foreign_keys = ON;');

    runCompanyMigrations(db, {
      preV3BackupPath: fs.existsSync(companyDbPath) ? `${companyDbPath}.pre_v3.bak` : undefined,
    });
    db.run(
      "INSERT INTO app_settings (key, value) VALUES ('company_identity_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [String(row.id)]
    );
    db.run(
      "INSERT INTO app_settings (key, value) VALUES ('company_identity_name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [row.name]
    );
    atomicSaveDb(db, companyDbPath, this.fsOpsOverride);

    this.activeCompanyDb = db;
    this.activeCompanyDbPath = companyDbPath;
    this.activeCompany = mapCompanyRow(row);
  }

  public listCompanies(): Company[] {
    const rows = queryAll<CompanyRow>(
      this.registryDb,
      'SELECT * FROM companies ORDER BY is_active DESC, id ASC'
    );
    return rows.map(mapCompanyRow);
  }

  public getActiveCompany(): Company {
    if (!this.activeCompany) {
      this.openActiveCompany();
    }
    return this.activeCompany!;
  }

  public createCompany(input: CreateCompanyInput): Company {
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

    const regType: GstRegistrationType =
      input.gst_registration_type ?? (input.gstin?.trim() ? 'regular' : 'unregistered');
    const cleanGstin = regType === 'unregistered' ? '' : (input.gstin?.trim().toUpperCase() ?? '');
    if (cleanGstin) {
      const check = validateGstin(cleanGstin);
      if (!check.valid) throw new Error(check.error);
    }
    const stateCode = input.state_code?.trim() || (cleanGstin ? cleanGstin.slice(0, 2) : '29');
    const stateName = input.state_name?.trim() || getStateByCode(stateCode)?.name || '';

    this.registryDb.run('BEGIN TRANSACTION;');
    try {
      this.registryDb.run('UPDATE companies SET is_active = 0');
      this.registryDb.run(
        `INSERT INTO companies (
          name, gstin, gst_registration_type, registered_name, state_name, registration_address, gst_registration_status,
          phone, email, address, state_code, currency, fy_start, db_file, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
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
        ]
      );
      this.registryDb.run('COMMIT;');
    } catch (err) {
      this.registryDb.run('ROLLBACK;');
      throw err;
    }

    this.persistRegistry();
    this.openActiveCompany();
    return this.getActiveCompany();
  }

  public updateCompany(input: UpdateCompanyInput): Company {
    const existing = queryOne<CompanyRow>(
      this.registryDb,
      'SELECT * FROM companies WHERE id = ?',
      [input.id]
    );
    if (!existing) {
      throw new Error(`Company ${input.id} not found.`);
    }

    const regType: GstRegistrationType =
      input.gst_registration_type ?? existing.gst_registration_type ?? (existing.gstin ? 'regular' : 'unregistered');
    const nextGstin =
      regType === 'unregistered'
        ? ''
        : (input.gstin !== undefined ? input.gstin.trim().toUpperCase() : existing.gstin);
    if (nextGstin) {
      const check = validateGstin(nextGstin);
      if (!check.valid) throw new Error(check.error);
    }
    const nextStateCode = input.state_code?.trim() || (nextGstin ? nextGstin.slice(0, 2) : existing.state_code);
    const nextStateName = input.state_name?.trim() || getStateByCode(nextStateCode)?.name || existing.state_name || '';

    this.registryDb.run(
      `UPDATE companies
       SET name = ?, gstin = ?, gst_registration_type = ?, registered_name = ?, state_name = ?,
           registration_address = ?, gst_registration_status = ?,
           phone = ?, email = ?, address = ?, state_code = ?, currency = ?, fy_start = ?
       WHERE id = ?`,
      [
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
      ]
    );
    this.persistRegistry();

    if (this.activeCompany?.id === input.id) {
      const updated = queryOne<CompanyRow>(
        this.registryDb,
        'SELECT * FROM companies WHERE id = ?',
        [input.id]
      )!;
      this.activeCompany = mapCompanyRow(updated);
    }
    return this.getActiveCompany();
  }

  public switchCompany(companyId: number): Company {
    const target = queryOne<{ id: number }>(
      this.registryDb,
      'SELECT id FROM companies WHERE id = ?',
      [companyId]
    );
    if (!target) {
      throw new Error(`Company ${companyId} not found.`);
    }

    this.registryDb.run('BEGIN TRANSACTION;');
    try {
      this.registryDb.run('UPDATE companies SET is_active = 0');
      this.registryDb.run('UPDATE companies SET is_active = 1 WHERE id = ?', [companyId]);
      this.registryDb.run('COMMIT;');
    } catch (err) {
      this.registryDb.run('ROLLBACK;');
      throw err;
    }

    this.persistRegistry();
    this.openActiveCompany();
    return this.getActiveCompany();
  }

  public getDashboardSummary(): DashboardSummary {
    const db = this.getDb();
    const company = this.getActiveCompany();

    const parties = queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM parties')?.cnt ?? 0;
    const items = queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM items')?.cnt ?? 0;
    const transactions =
      queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM transactions')?.cnt ?? 0;
    const taxRates =
      queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM tax_rates')?.cnt ?? 0;

    const receivable = fromPaise(
      queryOne<{ total: number }>(
        db,
        "SELECT COALESCE(SUM(current_balance_paise), 0) AS total FROM parties WHERE balance_type = 'receivable'"
      )?.total ?? 0
    );

    const payable = fromPaise(
      queryOne<{ total: number }>(
        db,
        "SELECT COALESCE(SUM(current_balance_paise), 0) AS total FROM parties WHERE balance_type = 'payable'"
      )?.total ?? 0
    );

    const salesThisMonth = fromPaise(
      queryOne<{ total: number }>(
        db,
        "SELECT COALESCE(SUM(total_paise), 0) AS total FROM transactions WHERE txn_type = 'sale' AND strftime('%Y-%m', txn_date) = strftime('%Y-%m', 'now')"
      )?.total ?? 0
    );

    const purchasesThisMonth = fromPaise(
      queryOne<{ total: number }>(
        db,
        "SELECT COALESCE(SUM(total_paise), 0) AS total FROM transactions WHERE txn_type = 'purchase' AND strftime('%Y-%m', txn_date) = strftime('%Y-%m', 'now')"
      )?.total ?? 0
    );

    const lowStockItems =
      queryOne<{ cnt: number }>(
        db,
        "SELECT COUNT(*) AS cnt FROM items WHERE type = 'product' AND min_stock_milli > 0 AND current_stock_milli <= min_stock_milli"
      )?.cnt ?? 0;

    return {
      company,
      dbPath: this.activeCompanyDbPath,
      counts: { parties, items, transactions, taxRates },
      totals: { receivable, payable, salesThisMonth, purchasesThisMonth, lowStockItems },
    };
  }

  public getSettings(): AppSettings {
    const rows = queryAll<{ key: string; value: string }>(
      this.getDb(),
      'SELECT key, value FROM app_settings'
    );
    const map = new Map(rows.map((r) => [r.key, r.value]));
    return {
      decimal_places: Number(map.get('decimal_places') ?? 2),
      stop_negative_stock: map.get('stop_negative_stock') === 'true',
      default_tax_mode:
        map.get('default_tax_mode') === 'with_tax' ? 'with_tax' : 'without_tax',
      invoice_prefix: map.get('invoice_prefix') || 'INV',
      zoom_scale: Number(map.get('zoom_scale') ?? 100),
      fy_start_month: Number(map.get('fy_start_month') ?? 4),
      fy_start_day: Number(map.get('fy_start_day') ?? 1),
      active_fy_key: map.get('active_fy_key') || '2026-27',
      fy_aware_numbering: map.get('fy_aware_numbering') === 'true',
    };
  }

  public saveSettings(input: Partial<AppSettings>): AppSettings {
    const db = this.getDb();
    const current = this.getSettings();
    const next: AppSettings = {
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
      const pairs: Array<[string, string]> = [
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
        db.run(
          "INSERT INTO period_audit_logs (fy_key, action, reason) VALUES (?, 'set_active', 'Changed active financial year')",
          [next.active_fy_key]
        );
      }
      if (input.invoice_prefix?.trim()) {
        db.run(
          "UPDATE txn_sequences SET prefix = ? WHERE txn_type = 'sale' AND fy_key = 'default'",
          [next.invoice_prefix]
        );
      }
      db.run('COMMIT;');
    } catch (err) {
      db.run('ROLLBACK;');
      throw err;
    }
    this.persistActiveCompany();
    return this.getSettings();
  }

  public listAccountingPeriods(): AccountingPeriod[] {
    const rows = queryAll<{
      id: number;
      fy_key: string;
      label: string;
      start_date: string;
      end_date: string;
      is_locked: number;
      locked_at: string | null;
    }>(this.getDb(), 'SELECT id, fy_key, label, start_date, end_date, is_locked, locked_at FROM accounting_periods ORDER BY start_date DESC');
    return rows.map((r) => ({ ...r, is_locked: r.is_locked === 1 }));
  }

  public createAccountingPeriod(input: {
    fy_key: string;
    label: string;
    start_date: string;
    end_date: string;
  }): AccountingPeriod {
    const db = this.getDb();
    const fyKey = input.fy_key.trim();
    const label = input.label.trim() || `FY ${fyKey}`;
    if (!fyKey || !input.start_date || !input.end_date || input.end_date < input.start_date) {
      throw new Error('Invalid financial year dates or key.');
    }
    db.run('BEGIN TRANSACTION;');
    try {
      db.run(
        `INSERT INTO accounting_periods (fy_key, label, start_date, end_date, is_locked)
         VALUES (?, ?, ?, ?, 0)`,
        [fyKey, label, input.start_date, input.end_date]
      );
      db.run("INSERT INTO period_audit_logs (fy_key, action, reason) VALUES (?, 'create', ?)", [
        fyKey,
        `Created ${label} (${input.start_date} to ${input.end_date})`,
      ]);
      db.run('COMMIT;');
    } catch (err) {
      db.run('ROLLBACK;');
      throw err;
    }
    this.persistActiveCompany();
    return this.listAccountingPeriods().find((p) => p.fy_key === fyKey)!;
  }

  public lockAccountingPeriod(fyKey: string, reason: string): AccountingPeriod {
    const db = this.getDb();
    const period = queryOne<{ id: number; is_locked: number }>(
      db,
      'SELECT id, is_locked FROM accounting_periods WHERE fy_key = ?',
      [fyKey]
    );
    if (!period) throw new Error(`Accounting period ${fyKey} not found.`);
    db.run('BEGIN TRANSACTION;');
    try {
      db.run(
        "UPDATE accounting_periods SET is_locked = 1, locked_at = datetime('now'), updated_at = datetime('now') WHERE fy_key = ?",
        [fyKey]
      );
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
    } catch (err) {
      db.run('ROLLBACK;');
      throw err;
    }
    this.persistActiveCompany();
    return this.listAccountingPeriods().find((p) => p.fy_key === fyKey)!;
  }

  public unlockAccountingPeriod(fyKey: string, reason: string): AccountingPeriod {
    const db = this.getDb();
    const period = queryOne<{ id: number }>(
      db,
      'SELECT id FROM accounting_periods WHERE fy_key = ?',
      [fyKey]
    );
    if (!period) throw new Error(`Accounting period ${fyKey} not found.`);
    if (!reason.trim()) {
      throw new Error('A reason is required to unlock an accounting period.');
    }
    db.run('BEGIN TRANSACTION;');
    try {
      db.run(
        "UPDATE accounting_periods SET is_locked = 0, locked_at = NULL, updated_at = datetime('now') WHERE fy_key = ?",
        [fyKey]
      );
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
    } catch (err) {
      db.run('ROLLBACK;');
      throw err;
    }
    this.persistActiveCompany();
    return this.listAccountingPeriods().find((p) => p.fy_key === fyKey)!;
  }

  public listPeriodAuditLogs(fyKey?: string): PeriodAuditLog[] {
    const db = this.getDb();
    if (fyKey) {
      return queryAll<PeriodAuditLog>(
        db,
        'SELECT id, fy_key, action, reason, created_at FROM period_audit_logs WHERE fy_key = ? ORDER BY id DESC',
        [fyKey]
      );
    }
    return queryAll<PeriodAuditLog>(
      db,
      'SELECT id, fy_key, action, reason, created_at FROM period_audit_logs ORDER BY id DESC'
    );
  }

  public exportBackupToFile(destPath: string): {
    filePath: string;
    sizeBytes: number;
    companyName: string;
  } {
    const db = this.getDb();
    const company = this.getActiveCompany();
    if (!verifySqliteIntegrity(db)) {
      throw new Error('Active company database failed integrity check; aborting backup.');
    }
    atomicSaveDb(db, destPath, this.fsOpsOverride);
    const verifyBuf = fs.readFileSync(destPath);
    const checkDb = new this.sqlJs.Database(verifyBuf);
    try {
      if (!verifySqliteIntegrity(checkDb)) {
        throw new Error('Exported backup file failed post-write integrity verification.');
      }
    } finally {
      checkDb.close();
    }
    return {
      filePath: destPath,
      sizeBytes: verifyBuf.length,
      companyName: company.name,
    };
  }

  public inspectBackupFile(srcPath: string): {
    sizeBytes: number;
    backupCompanyId: string | null;
    backupCompanyName: string | null;
    partiesCount: number;
    itemsCount: number;
    txnsCount: number;
    matchesActiveCompany: boolean;
  } {
    if (!fs.existsSync(srcPath)) {
      throw new Error('Selected backup file does not exist.');
    }
    const buf = fs.readFileSync(srcPath);
    if (buf.length === 0) {
      throw new Error('Selected backup file is empty.');
    }
    const bakDb = new this.sqlJs.Database(buf);
    try {
      if (!verifySqliteIntegrity(bakDb)) {
        throw new Error('Backup file failed SQLite integrity_check (corrupted or invalid file).');
      }
      const fkIssues = bakDb.exec('PRAGMA foreign_key_check;');
      if (fkIssues.length > 0 && fkIssues[0].values.length > 0) {
        throw new Error('Backup file failed SQLite foreign_key_check.');
      }
      const requiredTables = ['parties', 'items', 'transactions', 'accounts', 'app_settings'];
      for (const tbl of requiredTables) {
        const exists = queryOne<{ name: string }>(
          bakDb,
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
          [tbl]
        );
        if (!exists) {
          throw new Error(`Invalid VyaparFlow backup: missing required table "${tbl}".`);
        }
      }
      const idRow = queryOne<{ value: string }>(
        bakDb,
        "SELECT value FROM app_settings WHERE key = 'company_identity_id'"
      );
      const nameRow = queryOne<{ value: string }>(
        bakDb,
        "SELECT value FROM app_settings WHERE key = 'company_identity_name'"
      );
      const partiesCount = queryOne<{ c: number }>(bakDb, 'SELECT COUNT(*) AS c FROM parties')?.c ?? 0;
      const itemsCount = queryOne<{ c: number }>(bakDb, 'SELECT COUNT(*) AS c FROM items')?.c ?? 0;
      const txnsCount = queryOne<{ c: number }>(bakDb, 'SELECT COUNT(*) AS c FROM transactions')?.c ?? 0;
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
    } finally {
      bakDb.close();
    }
  }

  public restoreBackupFromFile(
    srcPath: string,
    opts?: { allowDifferentCompany?: boolean }
  ): {
    restoredFrom: string;
    safetyBackupPath: string;
    companyName: string;
    txnsCount: number;
  } {
    const info = this.inspectBackupFile(srcPath);
    const active = this.getActiveCompany();
    if (!info.matchesActiveCompany && !opts?.allowDifferentCompany) {
      throw new Error(
        `Company mismatch: backup belongs to "${info.backupCompanyName || 'Unknown'}" (ID ${info.backupCompanyId}), ` +
          `but active company is "${active.name}" (ID ${active.id}). Explicit confirmation is required.`
      );
    }

    const activeDb = this.getDb();
    const activePath = this.activeCompanyDbPath;
    if (!activePath) {
      throw new Error('Active company database path is not initialized.');
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safetyBackupPath = `${activePath}.pre_restore_${stamp}.bak`;
    atomicSaveDb(activeDb, safetyBackupPath, this.fsOpsOverride);

    const buf = fs.readFileSync(srcPath);
    const restoredDb = new this.sqlJs.Database(buf);
    try {
      if (!verifySqliteIntegrity(restoredDb)) {
        throw new Error('Backup failed integrity check during restore.');
      }
      restoredDb.run('PRAGMA foreign_keys = ON;');
      runCompanyMigrations(restoredDb);
      const fkIssues = restoredDb.exec('PRAGMA foreign_key_check;');
      if (fkIssues.length > 0 && fkIssues[0].values.length > 0) {
        throw new Error('Restored database failed foreign_key_check.');
      }
      restoredDb.run(
        "INSERT INTO app_settings (key, value) VALUES ('company_identity_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [String(active.id)]
      );
      restoredDb.run(
        "INSERT INTO app_settings (key, value) VALUES ('company_identity_name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [active.name]
      );
      atomicSaveDb(restoredDb, activePath, this.fsOpsOverride);
      this.activeCompanyDb?.close();
      this.activeCompanyDb = restoredDb;
      return {
        restoredFrom: srcPath,
        safetyBackupPath,
        companyName: active.name,
        txnsCount: info.txnsCount,
      };
    } catch (err) {
      try {
        restoredDb.close();
      } catch {
        // ignore
      }
      throw err;
    }
  }

  public runAtomicBatch<T>(fn: () => T): T {
    const db = this.getDb();
    this.batchSuppressPersist = true;
    let result: T;
    try {
      result = runInTransaction(db, fn);
    } finally {
      this.batchSuppressPersist = false;
    }
    this.persistActiveCompany();
    return result;
  }

  public getDb(): SqlJsDatabase {
    if (!this.activeCompanyDb) {
      this.openActiveCompany();
    }
    return this.activeCompanyDb!;
  }

  public close(): void {
    this.persistActiveCompany();
    this.activeCompanyDb?.close();
    this.persistRegistry();
    this.registryDb.close();
  }
}
