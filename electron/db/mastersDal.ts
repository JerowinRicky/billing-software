import type { Database as SqlJsDatabase } from 'sql.js';
import { formatLocalYmd } from '../../shared/fiscalYear';
import { getStateByCode, validateHsnSac, type CessMode, type TaxClassification } from '../../shared/gst';
import {
  computeCogsPaise,
  fromMicros,
  fromMilli,
  fromPaise,
  toMicros,
  toMilli,
  toPaise,
} from '../../shared/money';
import type {
  AdjustStockInput,
  BalanceType,
  BulkItemExecuteResult,
  BulkItemPatch,
  BulkItemPreviewChange,
  BulkItemPreviewResult,
  BulkItemPreviewRow,
  BulkPriceChange,
  CreateTaxRateInput,
  Item,
  ItemCategory,
  ItemListFilter,
  ItemType,
  LedgerEntry,
  Party,
  PartyGstType,
  PartyType,
  PriceTaxMode,
  SaveItemInput,
  SavePartyInput,
  StockMovement,
  TaxRate,
} from '../../shared/types';
import type { InventoryDal } from './inventoryDal';
import type { JournalDal } from './journalDal';
import { lastInsertId, queryAll, queryOne, runInTransaction } from './sqlHelpers';

interface TaxRateRow {
  id: number;
  name: string;
  rate_percent: number;
  cgst_percent: number;
  sgst_percent: number;
  igst_percent: number;
  is_default: number;
}

interface PartyRow {
  id: number;
  name: string;
  type: PartyType;
  phone: string;
  email: string;
  gstin: string;
  gst_type: PartyGstType;
  state_code: string;
  address: string;
  shipping_address: string;
  opening_balance_paise: number;
  balance_type: BalanceType;
  opening_date: string;
  current_balance_paise: number;
  credit_limit_paise: number;
  credit_limit_enabled: number;
  default_payment_terms?: string;
  custom_fields_json: string;
  created_at: string;
}

interface ItemRow {
  id: number;
  type: ItemType;
  name: string;
  sku: string;
  barcode?: string;
  description?: string;
  is_active?: number;
  hsn_sac: string;
  category_id: number | null;
  category_name?: string;
  unit: string;
  sale_price_paise: number;
  purchase_price_paise: number;
  avg_cost_micros: number;
  track_batch_expiry?: number;
  tax_classification?: TaxClassification;
  cess_mode?: CessMode;
  cess_rate_percent?: number;
  cess_per_unit_paise?: number;
  price_tax_mode: PriceTaxMode;
  sale_discount_percent: number;
  tax_rate_id: number | null;
  tax_rate_name?: string;
  tax_rate_percent?: number;
  opening_stock_milli: number;
  current_stock_milli: number;
  min_stock_milli: number;
  location: string;
  created_at: string;
}

function mapPartyRow(r: PartyRow): Party {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    phone: r.phone,
    email: r.email,
    gstin: r.gstin,
    gst_type: r.gst_type ?? 'unregistered',
    state_code: r.state_code,
    address: r.address,
    shipping_address: r.shipping_address ?? '',
    opening_balance: fromPaise(r.opening_balance_paise),
    balance_type: r.balance_type,
    opening_date: r.opening_date ?? '',
    current_balance: fromPaise(r.current_balance_paise),
    credit_limit: fromPaise(r.credit_limit_paise),
    credit_limit_enabled: r.credit_limit_enabled === 1,
    default_payment_terms: (r.default_payment_terms ?? '') as Party['default_payment_terms'],
    custom_fields_json: r.custom_fields_json ?? '{}',
    created_at: r.created_at,
  };
}

function mapItemRow(r: ItemRow): Item {
  return {
    id: r.id,
    type: r.type,
    name: r.name,
    sku: r.sku,
    barcode: r.barcode ?? '',
    description: r.description ?? '',
    is_active: r.is_active === undefined ? true : r.is_active === 1,
    hsn_sac: r.hsn_sac,
    category_id: r.category_id,
    category_name: r.category_name,
    unit: r.unit,
    sale_price: fromPaise(r.sale_price_paise),
    purchase_price: fromPaise(r.purchase_price_paise),
    avg_cost: fromMicros(r.avg_cost_micros ?? 0),
    price_tax_mode: r.price_tax_mode ?? 'without_tax',
    sale_discount_percent: r.sale_discount_percent ?? 0,
    tax_rate_id: r.tax_rate_id,
    tax_rate_name: r.tax_rate_name,
    tax_rate_percent: r.tax_rate_percent,
    opening_stock: fromMilli(r.opening_stock_milli),
    current_stock: fromMilli(r.current_stock_milli),
    min_stock: fromMilli(r.min_stock_milli),
    location: r.location ?? '',
    track_batch_expiry: r.track_batch_expiry === 1,
    tax_classification: (r.tax_classification ?? 'taxable') as TaxClassification,
    cess_mode: (r.cess_mode ?? 'none') as CessMode,
    cess_rate_percent: r.cess_rate_percent ?? 0,
    cess_per_unit: fromPaise(r.cess_per_unit_paise ?? 0),
    created_at: r.created_at,
  };
}

function localTodayYmd(): string {
  const now = new Date();
  return formatLocalYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function validateYmdDate(dateStr: string, label: string): string {
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new Error(`${label} must be in YYYY-MM-DD format.`);
  }
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    throw new Error(`${label} "${trimmed}" is not a valid calendar date.`);
  }
  return trimmed;
}

export class MastersDal {
  constructor(
    private readonly getDb: () => SqlJsDatabase,
    private readonly persist: () => void,
    private readonly inventory: InventoryDal,
    private readonly journal: JournalDal
  ) {}

  public listTaxRates(): TaxRate[] {
    const rows = queryAll<TaxRateRow>(
      this.getDb(),
      'SELECT * FROM tax_rates ORDER BY rate_percent ASC, id ASC'
    );
    return rows.map((r) => ({ ...r, is_default: r.is_default === 1 }));
  }

  public createTaxRate(input: CreateTaxRateInput): TaxRate {
    const name = input.name.trim();
    if (!name) throw new Error('Tax rate name is required.');
    const rate = Number(input.rate_percent);
    if (Number.isNaN(rate) || rate < 0 || rate > 100) {
      throw new Error('Tax rate percent must be between 0 and 100.');
    }

    const db = this.getDb();
    const half = Math.round((rate / 2) * 1000) / 1000;
    db.run(
      `INSERT INTO tax_rates (name, rate_percent, cgst_percent, sgst_percent, igst_percent, is_default)
       VALUES (?, ?, ?, ?, ?, 0)`,
      [name, rate, half, half, rate]
    );
    const id = lastInsertId(db);
    this.persist();
    const created = queryOne<TaxRateRow>(db, 'SELECT * FROM tax_rates WHERE id = ?', [id])!;
    return { ...created, is_default: created.is_default === 1 };
  }

  public listParties(): Party[] {
    return queryAll<PartyRow>(
      this.getDb(),
      'SELECT * FROM parties ORDER BY name COLLATE NOCASE ASC'
    ).map(mapPartyRow);
  }

  public saveParty(input: SavePartyInput): Party {
    const name = input.name.trim();
    if (!name) throw new Error('Party name is required.');

    const gstin = input.gstin?.trim().toUpperCase() ?? '';
    if (gstin) {
      if (!/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) {
        throw new Error('GSTIN must be 15 alphanumeric characters starting with a 2-digit state code.');
      }
      if (!getStateByCode(gstin.slice(0, 2))) {
        throw new Error(`Unsupported GST state code "${gstin.slice(0, 2)}".`);
      }
    }

    const db = this.getDb();
    const openingPaise = toPaise(Number(input.opening_balance ?? 0));
    const balanceType = input.balance_type ?? 'receivable';
    const creditLimitEnabled =
      input.credit_limit_enabled ?? Number(input.credit_limit ?? 0) > 0;
    const creditLimitPaise = creditLimitEnabled ? toPaise(Number(input.credit_limit ?? 0)) : 0;
    const gstType: PartyGstType = input.gst_type ?? 'unregistered';
    const shippingAddress = input.shipping_address?.trim() ?? '';
    const openingDate = input.opening_date?.trim()
      ? validateYmdDate(input.opening_date, 'Opening date')
      : '';
    const customFieldsJson = input.custom_fields_json ?? '{}';

    let partyId = input.id;
    runInTransaction(db, () => {
      if (partyId) {
        const existing = queryOne<PartyRow>(db, 'SELECT * FROM parties WHERE id = ?', [partyId]);
        if (!existing) throw new Error(`Party ${partyId} not found.`);

        const deltaOpening = openingPaise - existing.opening_balance_paise;
        const nextBalance =
          existing.balance_type === balanceType
            ? existing.current_balance_paise + deltaOpening
            : existing.current_balance_paise - existing.opening_balance_paise + openingPaise;

        db.run(
          `UPDATE parties
           SET name = ?, type = ?, phone = ?, email = ?, gstin = ?, gst_type = ?, state_code = ?,
               address = ?, shipping_address = ?, opening_balance_paise = ?, balance_type = ?,
               opening_date = ?, current_balance_paise = ?, credit_limit_paise = ?,
               credit_limit_enabled = ?, default_payment_terms = ?, custom_fields_json = ?
           WHERE id = ?`,
          [
            name,
            input.type,
            input.phone?.trim() ?? '',
            input.email?.trim() ?? '',
            gstin,
            gstType,
            input.state_code?.trim() ?? '',
            input.address?.trim() ?? '',
            shippingAddress,
            openingPaise,
            balanceType,
            openingDate,
            nextBalance,
            creditLimitPaise,
            creditLimitEnabled ? 1 : 0,
            input.default_payment_terms ?? '',
            customFieldsJson,
            partyId,
          ]
        );
        if (existing.balance_type !== balanceType) {
          const obDate = openingDate || localTodayYmd();
          const obEqAcc = this.journal.getAccountIdByName('Opening Balance Equity');
          const arAcc = this.journal.getAccountIdByName('Accounts Receivable');
          const apAcc = this.journal.getAccountIdByName('Accounts Payable');
          const lines: Array<{ account_id: number; party_id?: number; debit_paise: number; credit_paise: number }> = [];
          let netObEqCredit = 0;
          // Reverse previous opening balance out of old control account
          if (existing.opening_balance_paise > 0) {
            if (existing.balance_type === 'receivable') {
              lines.push({ account_id: arAcc, party_id: partyId, debit_paise: 0, credit_paise: existing.opening_balance_paise });
              netObEqCredit -= existing.opening_balance_paise;
            } else {
              lines.push({ account_id: apAcc, party_id: partyId, debit_paise: existing.opening_balance_paise, credit_paise: 0 });
              netObEqCredit += existing.opening_balance_paise;
            }
          }
          // Post new opening balance into new control account
          if (openingPaise > 0) {
            if (balanceType === 'receivable') {
              lines.push({ account_id: arAcc, party_id: partyId, debit_paise: openingPaise, credit_paise: 0 });
              netObEqCredit += openingPaise;
            } else {
              lines.push({ account_id: apAcc, party_id: partyId, debit_paise: 0, credit_paise: openingPaise });
              netObEqCredit -= openingPaise;
            }
          }
          if (netObEqCredit > 0) {
            lines.push({ account_id: obEqAcc, debit_paise: 0, credit_paise: netObEqCredit });
          } else if (netObEqCredit < 0) {
            lines.push({ account_id: obEqAcc, debit_paise: -netObEqCredit, credit_paise: 0 });
          }
          if (lines.length >= 2) {
            this.journal.postJournalBatch({
              entry_date: obDate,
              source_type: 'opening_balance',
              source_id: partyId,
              narration: `Party Opening Balance Direction Switch: ${name}`,
              lines,
            });
          }
        } else {
          const delta = openingPaise - existing.opening_balance_paise;
          if (delta !== 0) {
            const obDate = openingDate || localTodayYmd();
            const obEqAcc = this.journal.getAccountIdByName('Opening Balance Equity');
            const arAcc = this.journal.getAccountIdByName('Accounts Receivable');
            const apAcc = this.journal.getAccountIdByName('Accounts Payable');
            const signedDelta = balanceType === 'receivable' ? delta : -delta;
            const targetAcc = balanceType === 'receivable' ? arAcc : apAcc;
            this.journal.postJournalBatch({
              entry_date: obDate,
              source_type: 'opening_balance',
              source_id: partyId,
              narration: `Party Opening Balance Adjustment: ${name}`,
              lines:
                signedDelta > 0
                  ? [
                      { account_id: targetAcc, party_id: partyId, debit_paise: signedDelta, credit_paise: 0 },
                      { account_id: obEqAcc, debit_paise: 0, credit_paise: signedDelta },
                    ]
                  : [
                      { account_id: obEqAcc, debit_paise: -signedDelta, credit_paise: 0 },
                      { account_id: targetAcc, party_id: partyId, debit_paise: 0, credit_paise: -signedDelta },
                    ],
            });
          }
        }
      } else {
        db.run(
          `INSERT INTO parties (
            name, type, phone, email, gstin, gst_type, state_code, address, shipping_address,
            opening_balance_paise, balance_type, opening_date, current_balance_paise,
            credit_limit_paise, credit_limit_enabled, default_payment_terms, custom_fields_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            name,
            input.type,
            input.phone?.trim() ?? '',
            input.email?.trim() ?? '',
            gstin,
            gstType,
            input.state_code?.trim() ?? '',
            input.address?.trim() ?? '',
            shippingAddress,
            openingPaise,
            balanceType,
            openingDate,
            openingPaise,
            creditLimitPaise,
            creditLimitEnabled ? 1 : 0,
            input.default_payment_terms ?? '',
            customFieldsJson,
          ]
        );
        partyId = lastInsertId(db);
        if (openingPaise > 0) {
          const obDate = openingDate || localTodayYmd();
          const obEqAcc = this.journal.getAccountIdByName('Opening Balance Equity');
          if (balanceType === 'receivable') {
            const arAcc = this.journal.getAccountIdByName('Accounts Receivable');
            this.journal.postJournalBatch({
              entry_date: obDate,
              source_type: 'opening_balance',
              source_id: partyId,
              narration: `Party Opening Balance (Receivable): ${name}`,
              lines: [
                { account_id: arAcc, party_id: partyId, debit_paise: openingPaise, credit_paise: 0 },
                { account_id: obEqAcc, debit_paise: 0, credit_paise: openingPaise },
              ],
            });
          } else {
            const apAcc = this.journal.getAccountIdByName('Accounts Payable');
            this.journal.postJournalBatch({
              entry_date: obDate,
              source_type: 'opening_balance',
              source_id: partyId,
              narration: `Party Opening Balance (Payable): ${name}`,
              lines: [
                { account_id: obEqAcc, debit_paise: openingPaise, credit_paise: 0 },
                { account_id: apAcc, party_id: partyId, debit_paise: 0, credit_paise: openingPaise },
              ],
            });
          }
        }
      }
    });

    this.persist();
    return mapPartyRow(queryOne<PartyRow>(db, 'SELECT * FROM parties WHERE id = ?', [partyId!])!);
  }

  public deleteParty(partyId: number): void {
    const db = this.getDb();
    const used = queryOne<{ cnt: number }>(
      db,
      'SELECT COUNT(*) AS cnt FROM transactions WHERE party_id = ?',
      [partyId]
    );
    if (used && used.cnt > 0) {
      throw new Error('Cannot delete a party with existing transactions.');
    }
    db.run('DELETE FROM parties WHERE id = ?', [partyId]);
    this.persist();
  }

  public getPartyLedger(partyId: number): LedgerEntry[] {
    const rows = queryAll<{
      id: number;
      account_id: number | null;
      party_id: number | null;
      transaction_id: number | null;
      entry_date: string;
      debit_paise: number;
      credit_paise: number;
      narration: string;
    }>(
      this.getDb(),
      'SELECT * FROM ledger_entries WHERE party_id = ? ORDER BY entry_date ASC, id ASC',
      [partyId]
    );
    return rows.map((r) => ({
      id: r.id,
      account_id: r.account_id,
      party_id: r.party_id,
      transaction_id: r.transaction_id,
      entry_date: r.entry_date,
      debit: fromPaise(r.debit_paise),
      credit: fromPaise(r.credit_paise),
      narration: r.narration,
    }));
  }

  public listCategories(): ItemCategory[] {
    return queryAll<ItemCategory>(
      this.getDb(),
      'SELECT * FROM item_categories ORDER BY name COLLATE NOCASE ASC'
    );
  }

  public createCategory(name: string): ItemCategory {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Category name is required.');
    const db = this.getDb();
    db.run('INSERT INTO item_categories (name) VALUES (?)', [trimmed]);
    const id = lastInsertId(db);
    this.persist();
    return queryOne<ItemCategory>(db, 'SELECT * FROM item_categories WHERE id = ?', [id])!;
  }

  public listItems(): Item[] {
    return queryAll<ItemRow>(
      this.getDb(),
      `SELECT i.*, c.name AS category_name, t.name AS tax_rate_name, t.rate_percent AS tax_rate_percent
       FROM items i
       LEFT JOIN item_categories c ON c.id = i.category_id
       LEFT JOIN tax_rates t ON t.id = i.tax_rate_id
       ORDER BY i.name COLLATE NOCASE ASC`
    ).map(mapItemRow);
  }

  private getItemById(itemId: number): Item {
    const item = queryOne<ItemRow>(
      this.getDb(),
      `SELECT i.*, c.name AS category_name, t.name AS tax_rate_name, t.rate_percent AS tax_rate_percent
       FROM items i
       LEFT JOIN item_categories c ON c.id = i.category_id
       LEFT JOIN tax_rates t ON t.id = i.tax_rate_id
       WHERE i.id = ?`,
      [itemId]
    );
    if (!item) throw new Error(`Item ${itemId} not found.`);
    return mapItemRow(item);
  }

  public assignItemCode(): string {
    const db = this.getDb();
    const row = queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM items');
    let n = (row?.cnt ?? 0) + 1;
    let code = `ITM-${String(n).padStart(4, '0')}`;
    while (
      queryOne<{ id: number }>(
        db,
        'SELECT id FROM items WHERE LOWER(sku) = LOWER(?) LIMIT 1',
        [code]
      )
    ) {
      n += 1;
      code = `ITM-${String(n).padStart(4, '0')}`;
    }
    return code;
  }

  public saveItem(input: SaveItemInput): Item {
    const name = input.name.trim();
    if (!name) throw new Error('Item name is required.');

    const db = this.getDb();
    const sku = input.sku?.trim() ?? '';
    const barcode = input.barcode?.trim() ?? '';
    const description = input.description?.trim() ?? '';
    const isActive = input.is_active === undefined ? true : Boolean(input.is_active);
    if (barcode) {
      const dupBc = queryOne<{ id: number }>(
        db,
        'SELECT id FROM items WHERE LOWER(barcode) = LOWER(?) AND id != ? LIMIT 1',
        [barcode, input.id ?? 0]
      );
      if (dupBc) {
        throw new Error(`Barcode "${barcode}" is already assigned to another item.`);
      }
    }
    const hsnSac = input.hsn_sac?.trim() ?? '';
    if (hsnSac) {
      const hsnCheck = validateHsnSac(hsnSac, input.type, 4);
      if (!hsnCheck.valid) {
        throw new Error(hsnCheck.error);
      }
    }
    if ((input.sale_price ?? 0) < 0 || (input.purchase_price ?? 0) < 0) {
      throw new Error('Item prices cannot be negative.');
    }
    if ((input.min_stock ?? 0) < 0) {
      throw new Error('Reorder level (min stock) cannot be negative.');
    }
    const taxClassification: TaxClassification = input.tax_classification ?? 'taxable';
    const cessMode: CessMode = input.cess_mode ?? 'none';
    const cessRatePercent = Number(input.cess_rate_percent ?? 0);
    const cessPerUnitPaise = toPaise(Number(input.cess_per_unit ?? 0));
    if (sku) {
      const dup = queryOne<{ id: number }>(
        db,
        'SELECT id FROM items WHERE LOWER(sku) = LOWER(?) AND id != ? LIMIT 1',
        [sku, input.id ?? 0]
      );
      if (dup) {
        throw new Error(`Item code "${sku}" already exists.`);
      }
    }

    const salePricePaise = toPaise(Number(input.sale_price ?? 0));
    const purchasePricePaise = toPaise(Number(input.purchase_price ?? 0));
    const purchaseMicros = toMicros(Number(input.purchase_price ?? 0));
    const priceTaxMode: PriceTaxMode = input.price_tax_mode ?? 'without_tax';
    const saleDiscountPercent = Number(input.sale_discount_percent ?? 0);
    const location = input.location?.trim() ?? '';
    const openingStockMilli =
      input.type === 'product' ? toMilli(Number(input.opening_stock ?? 0)) : 0;
    const minStockMilli = input.type === 'product' ? toMilli(Number(input.min_stock ?? 0)) : 0;
    const openingDate = input.opening_date?.trim()
      ? validateYmdDate(input.opening_date, 'Opening stock date')
      : localTodayYmd();

    let itemId = input.id;
    runInTransaction(db, () => {
      if (itemId) {
        const existing = queryOne<ItemRow>(db, 'SELECT * FROM items WHERE id = ?', [itemId]);
        if (!existing) throw new Error(`Item ${itemId} not found.`);

        const deltaOpeningMilli =
          input.type === 'product' ? openingStockMilli - existing.opening_stock_milli : 0;

        db.run(
          `UPDATE items
           SET type = ?, name = ?, sku = ?, barcode = ?, description = ?, is_active = ?, hsn_sac = ?, category_id = ?, unit = ?,
               sale_price_paise = ?, purchase_price_paise = ?, price_tax_mode = ?,
               sale_discount_percent = ?, tax_rate_id = ?,
               opening_stock_milli = ?, min_stock_milli = ?, location = ?,
               track_batch_expiry = ?, tax_classification = ?,
               cess_mode = ?, cess_rate_percent = ?, cess_per_unit_paise = ?
           WHERE id = ?`,
          [
            input.type,
            name,
            sku,
            barcode,
            description,
            isActive ? 1 : 0,
            hsnSac,
            input.category_id ?? null,
            input.unit?.trim() || 'PCS',
            salePricePaise,
            purchasePricePaise,
            priceTaxMode,
            saleDiscountPercent,
            input.tax_rate_id ?? null,
            openingStockMilli,
            minStockMilli,
            location,
            input.track_batch_expiry ? 1 : 0,
            taxClassification,
            cessMode,
            cessRatePercent,
            cessPerUnitPaise,
            itemId,
          ]
        );

        if (input.type === 'product' && deltaOpeningMilli !== 0) {
          this.inventory.recordMovement({
            item_id: itemId,
            warehouse_id: input.opening_warehouse_id ?? null,
            movement_kind: 'adjustment',
            source_event_key: `opening_adj:${itemId}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
            qty_delta_milli: deltaOpeningMilli,
            unit_cost_micros: purchaseMicros,
            movement_date: openingDate,
            reason: 'Opening Stock Adjustment',
          });

          const valPaise = computeCogsPaise(
            Math.abs(deltaOpeningMilli),
            purchaseMicros || existing.avg_cost_micros
          );
          if (valPaise > 0) {
            const invAcc = this.journal.getAccountIdByName('Inventory Asset');
            const obEqAcc = this.journal.getAccountIdByName('Opening Balance Equity');
            this.journal.postJournalBatch({
              entry_date: openingDate,
              source_type: 'opening_balance',
              source_id: itemId,
              narration: `Opening Stock Adjustment: ${name}`,
              lines:
                deltaOpeningMilli > 0
                  ? [
                      { account_id: invAcc, debit_paise: valPaise, credit_paise: 0 },
                      { account_id: obEqAcc, debit_paise: 0, credit_paise: valPaise },
                    ]
                  : [
                      { account_id: obEqAcc, debit_paise: valPaise, credit_paise: 0 },
                      { account_id: invAcc, debit_paise: 0, credit_paise: valPaise },
                    ],
            });
          }
          this.inventory.reconcileHistoricalCogsForItem(itemId, {
            movementDate: openingDate,
            sourceEventKey: `opening_adj:${itemId}`,
          });
        }
      } else {
        db.run(
          `INSERT INTO items (
            type, name, sku, barcode, description, is_active, hsn_sac, category_id, unit, sale_price_paise, purchase_price_paise,
            avg_cost_micros, price_tax_mode, sale_discount_percent, tax_rate_id,
            opening_stock_milli, current_stock_milli, min_stock_milli, location, track_batch_expiry, tax_classification,
            cess_mode, cess_rate_percent, cess_per_unit_paise
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
          [
            input.type,
            name,
            sku,
            barcode,
            description,
            isActive ? 1 : 0,
            hsnSac,
            input.category_id ?? null,
            input.unit?.trim() || 'PCS',
            salePricePaise,
            purchasePricePaise,
            purchaseMicros,
            priceTaxMode,
            saleDiscountPercent,
            input.tax_rate_id ?? null,
            openingStockMilli,
            minStockMilli,
            location,
            input.track_batch_expiry ? 1 : 0,
            taxClassification,
            cessMode,
            cessRatePercent,
            cessPerUnitPaise,
          ]
        );
        itemId = lastInsertId(db);
        if (input.type === 'product' && openingStockMilli !== 0) {
          this.inventory.recordMovement({
            item_id: itemId,
            warehouse_id: input.opening_warehouse_id ?? null,
            movement_kind: 'adjustment',
            source_event_key: `opening:${itemId}`,
            qty_delta_milli: openingStockMilli,
            unit_cost_micros: purchaseMicros,
            movement_date: openingDate,
            reason: 'Opening Stock',
          });

          const valPaise = computeCogsPaise(Math.abs(openingStockMilli), purchaseMicros);
          if (valPaise > 0) {
            const invAcc = this.journal.getAccountIdByName('Inventory Asset');
            const obEqAcc = this.journal.getAccountIdByName('Opening Balance Equity');
            this.journal.postJournalBatch({
              entry_date: openingDate,
              source_type: 'opening_balance',
              source_id: itemId,
              narration: `Opening Stock: ${name}`,
              lines: [
                { account_id: invAcc, debit_paise: valPaise, credit_paise: 0 },
                { account_id: obEqAcc, debit_paise: 0, credit_paise: valPaise },
              ],
            });
          }
          this.inventory.reconcileHistoricalCogsForItem(itemId, {
            movementDate: openingDate,
            sourceEventKey: `opening:${itemId}`,
          });
        }
      }
    });

    this.persist();
    return this.getItemById(itemId!);
  }

  private buildItemFilterWhere(filter?: ItemListFilter): { whereClause: string; params: Array<string | number> } {
    const where: string[] = [];
    const params: Array<string | number> = [];
    const q = filter?.search?.trim().toLowerCase();
    if (q) {
      const like = `%${q}%`;
      where.push(
        '(LOWER(i.name) LIKE ? OR LOWER(i.sku) LIKE ? OR LOWER(i.barcode) LIKE ? OR LOWER(i.hsn_sac) LIKE ?)'
      );
      params.push(like, like, like, like);
    }
    if (filter?.type === 'product' || filter?.type === 'service') {
      where.push('i.type = ?');
      params.push(filter.type);
    } else if (filter?.type === 'low') {
      where.push("i.type = 'product' AND i.current_stock_milli <= i.min_stock_milli");
    }
    if (typeof filter?.categoryId === 'number') {
      where.push('i.category_id = ?');
      params.push(filter.categoryId);
    }
    if (filter?.status === 'active') {
      where.push('i.is_active = 1');
    } else if (filter?.status === 'inactive') {
      where.push('i.is_active = 0');
    }
    return {
      whereClause: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '',
      params,
    };
  }

  public listItemsPage(filter?: ItemListFilter): { rows: Item[]; total: number } {
    const db = this.getDb();
    const limit = filter?.limit ?? 100;
    const offset = filter?.offset ?? 0;
    if (!Number.isFinite(limit) || limit <= 0 || limit > 5000) {
      throw new Error('Pagination limit must be between 1 and 5000.');
    }
    if (!Number.isFinite(offset) || offset < 0) {
      throw new Error('Pagination offset must be non-negative.');
    }
    const { whereClause, params } = this.buildItemFilterWhere(filter);
    const totalRow = queryOne<{ cnt: number }>(
      db,
      `SELECT COUNT(*) AS cnt FROM items i ${whereClause}`,
      params
    );
    const rows = queryAll<ItemRow>(
      db,
      `SELECT i.*, c.name AS category_name, t.name AS tax_rate_name, t.rate_percent AS tax_rate_percent
       FROM items i
       LEFT JOIN item_categories c ON c.id = i.category_id
       LEFT JOIN tax_rates t ON t.id = i.tax_rate_id
       ${whereClause}
       ORDER BY i.name COLLATE NOCASE ASC, i.id ASC
       LIMIT ? OFFSET ?`,
      [...params, Math.floor(limit), Math.floor(offset)]
    ).map(mapItemRow);
    return { rows, total: totalRow?.cnt ?? 0 };
  }

  public listFilteredItemIds(filter?: ItemListFilter): number[] {
    const db = this.getDb();
    const { whereClause, params } = this.buildItemFilterWhere(filter);
    return queryAll<{ id: number }>(
      db,
      `SELECT i.id FROM items i ${whereClause} ORDER BY i.name COLLATE NOCASE ASC, i.id ASC`,
      params
    ).map((r) => r.id);
  }

  public generateItemBarcode(reservedSet?: Set<string>): string {
    const db = this.getDb();
    const row = queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM items');
    let seq = (row?.cnt ?? 0) + 1;
    for (;;) {
      const candidate = `890${String(seq).padStart(9, '0')}`;
      const takenInSet = reservedSet?.has(candidate.toLowerCase());
      const takenInDb = queryOne<{ id: number }>(
        db,
        'SELECT id FROM items WHERE LOWER(barcode) = LOWER(?) LIMIT 1',
        [candidate]
      );
      if (!takenInSet && !takenInDb) {
        reservedSet?.add(candidate.toLowerCase());
        return candidate;
      }
      seq++;
    }
  }

  private computeBulkPrice(current: number, change: BulkPriceChange): number {
    if (!Number.isFinite(change.value)) {
      throw new Error('Price adjustment value must be a valid number.');
    }
    if (change.mode === 'set') return Number(change.value.toFixed(2));
    if (change.mode === 'percent_inc') return Number((current * (1 + change.value / 100)).toFixed(2));
    return Number((current * (1 - change.value / 100)).toFixed(2));
  }

  public previewBulkItemUpdate(itemIds: number[], patch: BulkItemPatch): BulkItemPreviewResult {
    const db = this.getDb();
    const uniqueIds = Array.from(new Set(itemIds.filter((id) => Number.isInteger(id) && id > 0)));
    if (uniqueIds.length === 0) {
      throw new Error('Select at least one item for bulk update.');
    }

    const taxRates = this.listTaxRates();
    const categories = this.listCategories();
    const reservedBarcodes = new Set<string>();
    const previewRows: BulkItemPreviewRow[] = [];
    let validCount = 0;
    let errorCount = 0;

    for (const id of uniqueIds) {
      const item = queryOne<ItemRow>(
        db,
        `SELECT i.*, c.name AS category_name, t.name AS tax_rate_name, t.rate_percent AS tax_rate_percent
         FROM items i
         LEFT JOIN item_categories c ON c.id = i.category_id
         LEFT JOIN tax_rates t ON t.id = i.tax_rate_id
         WHERE i.id = ?`,
        [id]
      );
      if (!item) {
        errorCount++;
        previewRows.push({ itemId: id, itemName: `#${id}`, changes: [], errors: [`Item #${id} not found.`] });
        continue;
      }
      const mapped = mapItemRow(item);
      const changes: BulkItemPreviewChange[] = [];
      const errors: string[] = [];

      if (patch.sale_price !== undefined) {
        const next = this.computeBulkPrice(mapped.sale_price, patch.sale_price);
        if (next < 0) errors.push(`Selling price cannot be negative (${next}).`);
        else if (next !== mapped.sale_price) {
          changes.push({ field: 'Selling Price', current: String(mapped.sale_price), proposed: String(next) });
        }
      }
      if (patch.purchase_price !== undefined) {
        const next = this.computeBulkPrice(mapped.purchase_price, patch.purchase_price);
        if (next < 0) errors.push(`Purchase price cannot be negative (${next}).`);
        else if (next !== mapped.purchase_price) {
          changes.push({ field: 'Purchase Price', current: String(mapped.purchase_price), proposed: String(next) });
        }
      }
      if (patch.tax_rate_id !== undefined) {
        if (patch.tax_rate_id !== null && !taxRates.some((t) => t.id === patch.tax_rate_id)) {
          errors.push(`Invalid tax rate ID ${patch.tax_rate_id}.`);
        } else if (patch.tax_rate_id !== mapped.tax_rate_id) {
          const nextTax = taxRates.find((t) => t.id === patch.tax_rate_id);
          changes.push({
            field: 'Tax Rate',
            current: mapped.tax_rate_name || 'None',
            proposed: nextTax ? nextTax.name : 'None',
          });
        }
      }
      if (patch.hsn_sac !== undefined) {
        const hsn = patch.hsn_sac.trim();
        if (hsn) {
          const hRes = validateHsnSac(hsn, mapped.type, 4);
          if (!hRes.valid) errors.push(hRes.error || `Invalid HSN/SAC "${hsn}".`);
        }
        if (hsn !== mapped.hsn_sac) {
          changes.push({ field: 'HSN/SAC', current: mapped.hsn_sac || '-', proposed: hsn || '-' });
        }
      }
      if (patch.category_id !== undefined) {
        if (patch.category_id !== null && !categories.some((c) => c.id === patch.category_id)) {
          errors.push(`Invalid category ID ${patch.category_id}.`);
        } else if (patch.category_id !== mapped.category_id) {
          const nextCat = categories.find((c) => c.id === patch.category_id);
          changes.push({
            field: 'Category',
            current: mapped.category_name || 'None',
            proposed: nextCat ? nextCat.name : 'None',
          });
        }
      }
      if (patch.unit !== undefined) {
        const u = patch.unit.trim();
        if (!u) errors.push('Unit cannot be empty.');
        else if (u !== mapped.unit) changes.push({ field: 'Unit', current: mapped.unit, proposed: u });
      }
      if (patch.is_active !== undefined && patch.is_active !== mapped.is_active) {
        changes.push({
          field: 'Status',
          current: mapped.is_active ? 'Active' : 'Inactive',
          proposed: patch.is_active ? 'Active' : 'Inactive',
        });
      }
      if (patch.min_stock !== undefined) {
        if (!Number.isFinite(patch.min_stock) || patch.min_stock < 0) {
          errors.push('Reorder level cannot be negative.');
        } else if (patch.min_stock !== mapped.min_stock) {
          changes.push({ field: 'Reorder Level', current: String(mapped.min_stock), proposed: String(patch.min_stock) });
        }
      }
      if (patch.barcode !== undefined) {
        const bc = patch.barcode.trim();
        if (bc && uniqueIds.length > 1) {
          errors.push('Cannot assign the same explicit barcode to multiple items.');
        } else if (bc) {
          const dup = queryOne<{ id: number }>(
            db,
            'SELECT id FROM items WHERE LOWER(barcode) = LOWER(?) AND id != ? LIMIT 1',
            [bc, mapped.id]
          );
          if (dup || reservedBarcodes.has(bc.toLowerCase())) {
            errors.push(`Duplicate barcode "${bc}".`);
          } else {
            reservedBarcodes.add(bc.toLowerCase());
          }
        }
        if (bc !== mapped.barcode) {
          changes.push({ field: 'Barcode', current: mapped.barcode || '-', proposed: bc || '-' });
        }
      } else if (patch.generate_missing_barcodes && !mapped.barcode) {
        const gen = this.generateItemBarcode(reservedBarcodes);
        changes.push({ field: 'Barcode', current: '-', proposed: gen });
      }
      if (patch.description !== undefined) {
        const desc = patch.description.trim();
        if (desc !== mapped.description) {
          changes.push({ field: 'Description', current: mapped.description || '-', proposed: desc || '-' });
        }
      }

      if (errors.length > 0) errorCount++;
      else validCount++;
      previewRows.push({ itemId: mapped.id, itemName: mapped.name, changes, errors });
    }

    return {
      totalSelected: uniqueIds.length,
      validCount,
      errorCount,
      rows: previewRows,
    };
  }

  public executeBulkItemUpdate(itemIds: number[], patch: BulkItemPatch): BulkItemExecuteResult {
    const preview = this.previewBulkItemUpdate(itemIds, patch);
    if (preview.errorCount > 0) {
      const firstErr = preview.rows.find((r) => r.errors.length > 0);
      throw new Error(`Bulk update aborted: ${firstErr?.itemName}: ${firstErr?.errors[0]}`);
    }

    const db = this.getDb();
    let updatedCount = 0;
    let skippedCount = 0;

    runInTransaction(db, () => {
      for (const row of preview.rows) {
        if (row.changes.length === 0) {
          skippedCount++;
          continue;
        }
        const existing = this.getItemById(row.itemId);
        const nextSale =
          patch.sale_price !== undefined ? this.computeBulkPrice(existing.sale_price, patch.sale_price) : existing.sale_price;
        const nextPurchase =
          patch.purchase_price !== undefined
            ? this.computeBulkPrice(existing.purchase_price, patch.purchase_price)
            : existing.purchase_price;
        const barcodeChange = row.changes.find((c) => c.field === 'Barcode');
        const nextBarcode = barcodeChange ? (barcodeChange.proposed === '-' ? '' : barcodeChange.proposed) : existing.barcode;

        db.run(
          `UPDATE items
           SET sale_price_paise = ?, purchase_price_paise = ?, tax_rate_id = ?, hsn_sac = ?,
               category_id = ?, unit = ?, is_active = ?, min_stock_milli = ?, barcode = ?, description = ?
           WHERE id = ?`,
          [
            toPaise(nextSale),
            toPaise(nextPurchase),
            patch.tax_rate_id !== undefined ? patch.tax_rate_id : existing.tax_rate_id,
            patch.hsn_sac !== undefined ? patch.hsn_sac.trim() : existing.hsn_sac,
            patch.category_id !== undefined ? patch.category_id : existing.category_id,
            patch.unit !== undefined ? patch.unit.trim() : existing.unit,
            patch.is_active !== undefined ? (patch.is_active ? 1 : 0) : existing.is_active ? 1 : 0,
            patch.min_stock !== undefined ? toMilli(patch.min_stock) : toMilli(existing.min_stock),
            nextBarcode,
            patch.description !== undefined ? patch.description.trim() : existing.description,
            existing.id,
          ]
        );
        updatedCount++;
      }
    });

    this.persist();
    return { updatedCount, skippedCount };
  }

  public deleteItem(itemId: number): void {
    const db = this.getDb();
    const used = queryOne<{ cnt: number }>(
      db,
      'SELECT COUNT(*) AS cnt FROM transaction_items WHERE item_id = ?',
      [itemId]
    );
    if (used && used.cnt > 0) {
      throw new Error('Cannot delete an item referenced in transactions.');
    }
    const nonOpeningMv = queryOne<{ cnt: number }>(
      db,
      "SELECT COUNT(*) AS cnt FROM stock_movements WHERE item_id = ? AND source_event_key NOT LIKE 'opening:%'",
      [itemId]
    );
    if (nonOpeningMv && nonOpeningMv.cnt > 0) {
      throw new Error('Cannot delete an item with stock movement history.');
    }
    db.run('DELETE FROM items WHERE id = ?', [itemId]);
    this.persist();
  }

  public adjustStock(input: AdjustStockInput): Item {
    const deltaMilli = toMilli(Number(input.qty_delta));
    if (!deltaMilli || Number.isNaN(deltaMilli)) {
      throw new Error('Adjustment quantity must be non-zero.');
    }
    const reason = input.reason.trim() || 'Manual Stock Adjustment';
    const movementDate = input.movement_date || new Date().toISOString().slice(0, 10);

    const db = this.getDb();
    runInTransaction(db, () => {
      const existing = queryOne<ItemRow>(db, 'SELECT * FROM items WHERE id = ?', [input.item_id]);
      if (!existing) throw new Error(`Item ${input.item_id} not found.`);
      if (existing.type !== 'product') {
        throw new Error('Stock adjustments only apply to products.');
      }

      const costMicros =
        input.unit_cost !== undefined
          ? toMicros(Number(input.unit_cost))
          : existing.avg_cost_micros > 0
            ? existing.avg_cost_micros
            : existing.purchase_price_paise * 10_000;

      this.inventory.recordMovement({
        item_id: input.item_id,
        movement_kind: 'adjustment',
        source_event_key: `adj:${input.item_id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
        qty_delta_milli: deltaMilli,
        unit_cost_micros: costMicros,
        movement_date: movementDate,
        reason,
      });

      const valPaise = computeCogsPaise(Math.abs(deltaMilli), costMicros);
      if (valPaise > 0) {
        const invAcc = this.journal.getAccountIdByName('Inventory Asset');
        const adjAcc = this.journal.getAccountIdByName('Inventory Adjustment');
        this.journal.postJournalBatch({
          entry_date: movementDate,
          source_type: 'stock_adjustment',
          source_id: input.item_id,
          narration: `${reason}: ${existing.name}`,
          lines:
            deltaMilli > 0
              ? [
                  { account_id: invAcc, debit_paise: valPaise, credit_paise: 0 },
                  { account_id: adjAcc, debit_paise: 0, credit_paise: valPaise },
                ]
              : [
                  { account_id: adjAcc, debit_paise: valPaise, credit_paise: 0 },
                  { account_id: invAcc, debit_paise: 0, credit_paise: valPaise },
                ],
        });
      }
    });

    this.persist();
    return this.getItemById(input.item_id);
  }

  public getStockMovements(itemId: number): StockMovement[] {
    const rows = queryAll<{
      id: number;
      item_id: number;
      transaction_id: number | null;
      qty_delta_milli: number;
      unit_cost_micros: number;
      movement_date: string;
      reason: string;
    }>(
      this.getDb(),
      'SELECT * FROM stock_movements WHERE item_id = ? ORDER BY movement_date DESC, id DESC',
      [itemId]
    );
    return rows.map((r) => ({
      id: r.id,
      item_id: r.item_id,
      transaction_id: r.transaction_id,
      qty_delta: fromMilli(r.qty_delta_milli),
      unit_cost: fromMicros(r.unit_cost_micros),
      movement_date: r.movement_date,
      reason: r.reason,
    }));
  }
}
