import type { Database as SqlJsDatabase } from 'sql.js';
import { computeCogsPaise, fromMicros, fromMilli, toMilli } from '../../shared/money';
import type {
  CreateStockTransferInput,
  SaveWarehouseInput,
  StockTransfer,
  Warehouse,
} from '../../shared/types';
import type { JournalDal } from './journalDal';
import { lastInsertId, queryAll, queryOne, runInTransaction } from './sqlHelpers';

export type MovementKind = 'issue' | 'receipt' | 'reversal' | 'adjustment';

export interface RecordMovementInput {
  item_id: number;
  transaction_id?: number | null;
  transaction_item_id?: number | null;
  warehouse_id?: number | null;
  movement_kind: MovementKind;
  source_event_key: string;
  qty_delta_milli: number;
  unit_cost_micros?: number;
  movement_date: string;
  reason: string;
}

export interface MovementResult {
  movementId: number;
  cogsPaise: number;
  unitCostMicros: number;
}

interface ItemCostRow {
  id: number;
  type: 'product' | 'service';
  opening_stock_milli: number;
  current_stock_milli: number;
  avg_cost_micros: number;
  purchase_price_paise: number;
  track_batch_expiry?: number;
}

interface MovementReplayRow {
  id: number;
  qty_delta_milli: number;
  unit_cost_micros: number;
  movement_kind: MovementKind;
}

interface WarehouseRow {
  id: number;
  name: string;
  code: string;
  address: string;
  contact_person: string;
  phone: string;
  description: string;
  is_default: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function mapWarehouseRow(r: WarehouseRow): Warehouse {
  return {
    id: r.id,
    name: r.name,
    code: r.code,
    address: r.address,
    contact_person: r.contact_person,
    phone: r.phone,
    description: r.description,
    is_default: r.is_default === 1,
    is_active: r.is_active === 1,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export class InventoryDal {
  constructor(
    private readonly getDb: () => SqlJsDatabase,
    private readonly persist: () => void = () => {},
    private readonly journal?: JournalDal
  ) {}

  public isNegativeStockBlocked(): boolean {
    const row = queryOne<{ value: string }>(
      this.getDb(),
      "SELECT value FROM app_settings WHERE key = 'stop_negative_stock' LIMIT 1"
    );
    return row?.value === 'true';
  }

  public getDefaultWarehouseId(): number {
    const db = this.getDb();
    const def = queryOne<{ id: number }>(
      db,
      'SELECT id FROM warehouses WHERE is_default = 1 AND is_active = 1 ORDER BY id ASC LIMIT 1'
    );
    if (def) return def.id;
    const firstActive = queryOne<{ id: number }>(
      db,
      'SELECT id FROM warehouses WHERE is_active = 1 ORDER BY id ASC LIMIT 1'
    );
    return firstActive?.id ?? 1;
  }

  public listWarehouses(includeInactive = true): Warehouse[] {
    const db = this.getDb();
    const sql = includeInactive
      ? 'SELECT * FROM warehouses ORDER BY is_default DESC, name COLLATE NOCASE ASC'
      : 'SELECT * FROM warehouses WHERE is_active = 1 ORDER BY is_default DESC, name COLLATE NOCASE ASC';
    return queryAll<WarehouseRow>(db, sql).map(mapWarehouseRow);
  }

  public saveWarehouse(input: SaveWarehouseInput): Warehouse {
    const db = this.getDb();
    const name = input.name.trim();
    const code = input.code.trim().toUpperCase();
    if (!name) throw new Error('Warehouse name is required.');
    if (!code) throw new Error('Warehouse code is required.');

    const dup = queryOne<{ id: number }>(
      db,
      'SELECT id FROM warehouses WHERE UPPER(code) = ? AND id != ? LIMIT 1',
      [code, input.id ?? 0]
    );
    if (dup) throw new Error(`Warehouse code "${code}" already exists.`);

    let warehouseId = input.id;
    runInTransaction(db, () => {
      if (input.is_default) {
        db.run('UPDATE warehouses SET is_default = 0');
      }

      if (warehouseId) {
        const existing = queryOne<WarehouseRow>(db, 'SELECT * FROM warehouses WHERE id = ?', [warehouseId]);
        if (!existing) throw new Error(`Warehouse #${warehouseId} not found.`);
        const nextActive = input.is_active ?? existing.is_active === 1;
        const nextDefault = input.is_default ?? existing.is_default === 1;
        if (!nextActive && nextDefault) {
          throw new Error('Cannot deactivate the default warehouse. Set another warehouse as default first.');
        }

        db.run(
          `UPDATE warehouses
           SET name = ?, code = ?, address = ?, contact_person = ?, phone = ?, description = ?,
               is_default = ?, is_active = ?, updated_at = datetime('now')
           WHERE id = ?`,
          [
            name,
            code,
            input.address?.trim() ?? existing.address,
            input.contact_person?.trim() ?? existing.contact_person,
            input.phone?.trim() ?? existing.phone,
            input.description?.trim() ?? existing.description,
            nextDefault ? 1 : 0,
            nextActive ? 1 : 0,
            warehouseId,
          ]
        );
        this.journal?.recordAuditLog({
          entity_type: 'warehouse',
          entity_id: warehouseId,
          action: 'update',
          before: { name: existing.name, code: existing.code, is_active: existing.is_active === 1 },
          after: { name, code, is_active: nextActive, is_default: nextDefault },
        });
      } else {
        db.run(
          `INSERT INTO warehouses (
            name, code, address, contact_person, phone, description, is_default, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            name,
            code,
            input.address?.trim() ?? '',
            input.contact_person?.trim() ?? '',
            input.phone?.trim() ?? '',
            input.description?.trim() ?? '',
            input.is_default ? 1 : 0,
            input.is_active === false ? 0 : 1,
          ]
        );
        warehouseId = lastInsertId(db);
        this.journal?.recordAuditLog({
          entity_type: 'warehouse',
          entity_id: warehouseId,
          action: 'create',
          after: { name, code },
        });
      }
    });

    this.persist();
    return mapWarehouseRow(queryOne<WarehouseRow>(db, 'SELECT * FROM warehouses WHERE id = ?', [warehouseId!])!);
  }

  public deactivateWarehouse(warehouseId: number): Warehouse {
    const db = this.getDb();
    const existing = queryOne<WarehouseRow>(db, 'SELECT * FROM warehouses WHERE id = ?', [warehouseId]);
    if (!existing) throw new Error(`Warehouse #${warehouseId} not found.`);
    if (existing.is_default === 1) {
      throw new Error('Cannot deactivate the default warehouse. Set another warehouse as default first.');
    }
    return this.saveWarehouse({
      id: warehouseId,
      name: existing.name,
      code: existing.code,
      is_active: false,
      is_default: false,
    });
  }

  public deleteWarehouse(warehouseId: number): void {
    const db = this.getDb();
    const existing = queryOne<WarehouseRow>(db, 'SELECT * FROM warehouses WHERE id = ?', [warehouseId]);
    if (!existing) throw new Error(`Warehouse #${warehouseId} not found.`);
    if (existing.is_default === 1) {
      throw new Error('Cannot delete the default warehouse.');
    }

    const mvRef = queryOne<{ cnt: number }>(
      db,
      'SELECT COUNT(*) AS cnt FROM stock_movements WHERE warehouse_id = ?',
      [warehouseId]
    )?.cnt ?? 0;
    const txnRef = queryOne<{ cnt: number }>(
      db,
      'SELECT COUNT(*) AS cnt FROM transactions WHERE warehouse_id = ?',
      [warehouseId]
    )?.cnt ?? 0;
    const trfRef = queryOne<{ cnt: number }>(
      db,
      'SELECT COUNT(*) AS cnt FROM stock_transfers WHERE from_warehouse_id = ? OR to_warehouse_id = ?',
      [warehouseId, warehouseId]
    )?.cnt ?? 0;

    if (mvRef > 0 || txnRef > 0 || trfRef > 0) {
      throw new Error(
        `Cannot delete warehouse "${existing.name}" because it is referenced by stock movements, transactions, or transfers. Deactivate it instead.`
      );
    }

    db.run('DELETE FROM warehouses WHERE id = ?', [warehouseId]);
    this.journal?.recordAuditLog({
      entity_type: 'warehouse',
      entity_id: warehouseId,
      action: 'delete',
      before: { name: existing.name, code: existing.code },
    });
    this.persist();
  }

  public getWarehouseStock(itemId: number, warehouseId: number | null = null): number {
    const db = this.getDb();
    if (warehouseId === null) {
      const item = queryOne<{ current_stock_milli: number }>(
        db,
        'SELECT current_stock_milli FROM items WHERE id = ?',
        [itemId]
      );
      return fromMilli(item?.current_stock_milli ?? 0);
    }
    const row = queryOne<{ total_milli: number }>(
      db,
      'SELECT COALESCE(SUM(qty_delta_milli), 0) AS total_milli FROM stock_movements WHERE item_id = ? AND warehouse_id = ?',
      [itemId, warehouseId]
    );
    return fromMilli(row?.total_milli ?? 0);
  }

  public getItemAvgCost(itemId: number): number {
    const row = queryOne<{ avg_cost_micros: number }>(
      this.getDb(),
      'SELECT avg_cost_micros FROM items WHERE id = ?',
      [itemId]
    );
    return fromMicros(row?.avg_cost_micros ?? 0);
  }

  public recomputeItemStockAndWac(itemId: number): { stockMilli: number; avgCostMicros: number } {
    const db = this.getDb();
    const item = queryOne<ItemCostRow>(db, 'SELECT * FROM items WHERE id = ?', [itemId]);
    if (!item || item.type !== 'product') {
      return { stockMilli: 0, avgCostMicros: 0 };
    }

    const movements = queryAll<MovementReplayRow & { source_event_key: string }>(
      db,
      `SELECT id, qty_delta_milli, unit_cost_micros, movement_kind, source_event_key
       FROM stock_movements
       WHERE item_id = ?
       ORDER BY movement_date ASC, id ASC`,
      [itemId]
    );

    let stockMilli = 0;
    let avgCostMicros = item.purchase_price_paise * 10_000;

    for (const m of movements) {
      if (m.qty_delta_milli > 0) {
        if (!m.source_event_key?.startsWith('transfer:') && !m.source_event_key?.startsWith('cancel_reversal:')) {
          const unitCost = m.unit_cost_micros > 0 ? m.unit_cost_micros : avgCostMicros;
          if (stockMilli <= 0) {
            avgCostMicros = unitCost;
          } else {
            const totalVal = stockMilli * avgCostMicros + m.qty_delta_milli * unitCost;
            avgCostMicros = Math.round(totalVal / (stockMilli + m.qty_delta_milli));
          }
        }
        stockMilli += m.qty_delta_milli;
      } else if (m.qty_delta_milli < 0) {
        stockMilli += m.qty_delta_milli;
      }
    }

    db.run('UPDATE items SET current_stock_milli = ?, avg_cost_micros = ? WHERE id = ?', [
      stockMilli,
      avgCostMicros,
      itemId,
    ]);
    return { stockMilli, avgCostMicros };
  }

  public reconcileHistoricalCogsForItem(
    itemId: number,
    triggerInfo?: { movementDate: string; sourceEventKey: string }
  ): Array<{ transaction_id: number; delta_paise: number; journal_id: number }> {
    if (!this.journal) return [];
    const db = this.getDb();
    const item = queryOne<ItemCostRow>(db, 'SELECT * FROM items WHERE id = ?', [itemId]);
    if (!item || item.type !== 'product') return [];

    const movements = queryAll<{
      id: number;
      transaction_id: number | null;
      transaction_item_id: number | null;
      qty_delta_milli: number;
      unit_cost_micros: number;
      movement_kind: string;
      source_event_key: string;
    }>(
      db,
      `SELECT id, transaction_id, transaction_item_id, qty_delta_milli, unit_cost_micros, movement_kind, source_event_key
       FROM stock_movements
       WHERE item_id = ?
       ORDER BY movement_date ASC, id ASC`,
      [itemId]
    );

    let stockMilli = 0;
    let avgCostMicros = item.purchase_price_paise * 10_000;
    const costByTxnItemId = new Map<number, number>();
    const affectedTxnIds = new Set<number>();

    for (const m of movements) {
      if (m.qty_delta_milli > 0) {
        if (!m.source_event_key?.startsWith('transfer:') && !m.source_event_key?.startsWith('cancel_reversal:')) {
          let unitCost = m.unit_cost_micros > 0 ? m.unit_cost_micros : avgCostMicros;
          if (m.movement_kind === 'receipt' && m.transaction_id && m.transaction_item_id) {
            const retTxn = queryOne<{ txn_type: string; status: string }>(
              db,
              'SELECT txn_type, status FROM transactions WHERE id = ?',
              [m.transaction_id]
            );
            if (
              retTxn &&
              retTxn.status !== 'draft' &&
              retTxn.status !== 'cancelled' &&
              (retTxn.txn_type === 'sale_return' || retTxn.txn_type === 'credit_note')
            ) {
              const link = queryOne<{ parent_item_id: number }>(
                db,
                'SELECT parent_item_id FROM document_links WHERE child_item_id = ? LIMIT 1',
                [m.transaction_item_id]
              );
              if (link && costByTxnItemId.has(link.parent_item_id)) {
                unitCost = costByTxnItemId.get(link.parent_item_id)!;
              }
              const retCogs = computeCogsPaise(m.qty_delta_milli, unitCost);
              db.run('UPDATE transaction_items SET cogs_paise = ? WHERE id = ?', [retCogs, m.transaction_item_id]);
              affectedTxnIds.add(m.transaction_id);
            }
          }
          if (stockMilli <= 0) {
            avgCostMicros = unitCost;
          } else {
            const totalVal = stockMilli * avgCostMicros + m.qty_delta_milli * unitCost;
            avgCostMicros = Math.round(totalVal / (stockMilli + m.qty_delta_milli));
          }
        }
        stockMilli += m.qty_delta_milli;
      } else if (m.qty_delta_milli < 0) {
        if (
          m.movement_kind === 'issue' &&
          m.transaction_id &&
          m.transaction_item_id
        ) {
          const saleTxn = queryOne<{ txn_type: string; status: string }>(
            db,
            'SELECT txn_type, status FROM transactions WHERE id = ?',
            [m.transaction_id]
          );
          if (
            saleTxn &&
            saleTxn.status !== 'draft' &&
            saleTxn.status !== 'cancelled' &&
            (saleTxn.txn_type === 'sale' || saleTxn.txn_type === 'debit_note')
          ) {
            const lineCogs = computeCogsPaise(-m.qty_delta_milli, avgCostMicros);
            costByTxnItemId.set(m.transaction_item_id, avgCostMicros);
            db.run('UPDATE transaction_items SET cogs_paise = ? WHERE id = ?', [lineCogs, m.transaction_item_id]);
            affectedTxnIds.add(m.transaction_id);
          }
        }
        stockMilli += m.qty_delta_milli;
      }
    }

    if (affectedTxnIds.size === 0) return [];

    const cogsAccId = this.journal.getAccountIdByName('Cost of Goods Sold');
    const invAccId = this.journal.getAccountIdByName('Inventory Asset');
    const adjustments: Array<{ transaction_id: number; delta_paise: number; journal_id: number }> = [];

    for (const txnId of affectedTxnIds) {
      const txn = queryOne<{ id: number; txn_type: string; txn_number: string; txn_date: string; status: string }>(
        db,
        'SELECT id, txn_type, txn_number, txn_date, status FROM transactions WHERE id = ?',
        [txnId]
      );
      if (!txn || txn.status === 'draft' || txn.status === 'cancelled') continue;

      const lineSum =
        queryOne<{ s: number }>(
          db,
          'SELECT COALESCE(SUM(cogs_paise), 0) AS s FROM transaction_items WHERE transaction_id = ?',
          [txnId]
        )?.s ?? 0;
      const isReturn = txn.txn_type === 'sale_return' || txn.txn_type === 'credit_note';
      const expectedNetCogs = isReturn ? -lineSum : lineSum;

      const postedNetCogs =
        queryOne<{ bal: number }>(
          db,
          'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND transaction_id = ?',
          [cogsAccId, txnId]
        )?.bal ?? 0;

      const delta = expectedNetCogs - postedNetCogs;
      if (delta === 0) continue;

      const lockedPeriod = queryOne<{ fy_key: string; start_date: string; end_date: string }>(
        db,
        "SELECT fy_key, start_date, end_date FROM accounting_periods WHERE is_locked = 1 AND start_date <= ? AND end_date >= ? LIMIT 1",
        [txn.txn_date, txn.txn_date]
      );
      if (lockedPeriod) {
        throw new Error(
          `Locked-period COGS conflict: backdated movement (${triggerInfo?.sourceEventKey || 'inventory change'} on ${triggerInfo?.movementDate || 'unknown date'}) alters COGS for ${txn.txn_number} (${txn.txn_date}) in locked accounting period ${lockedPeriod.fy_key}.`
        );
      }

      const jId = this.journal.postJournalBatch({
        entry_date: txn.txn_date,
        source_type: 'transaction',
        source_id: txnId,
        narration: `Historical COGS Adjustment (${txn.txn_number})`,
        lines:
          delta > 0
            ? [
                { account_id: cogsAccId, transaction_id: txnId, debit_paise: delta, credit_paise: 0 },
                { account_id: invAccId, transaction_id: txnId, debit_paise: 0, credit_paise: delta },
              ]
            : [
                { account_id: invAccId, transaction_id: txnId, debit_paise: -delta, credit_paise: 0 },
                { account_id: cogsAccId, transaction_id: txnId, debit_paise: 0, credit_paise: -delta },
              ],
      });

      this.journal.recordAuditLog({
        entity_type: 'historical_cogs_adjustment',
        entity_id: txnId,
        action: 'adjust',
        reason: triggerInfo
          ? `Triggered by ${triggerInfo.sourceEventKey} on ${triggerInfo.movementDate}`
          : 'Backdated inventory movement COGS reconciliation',
        before: { posted_cogs_paise: postedNetCogs },
        after: { corrected_cogs_paise: expectedNetCogs, delta_paise: delta, journal_id: jId },
      });

      adjustments.push({ transaction_id: txnId, delta_paise: delta, journal_id: jId });
    }

    return adjustments;
  }

  public recordMovement(input: RecordMovementInput): MovementResult {
    const db = this.getDb();
    const periodTable = queryOne<{ name: string }>(
      db,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'accounting_periods'"
    );
    if (periodTable && input.movement_date) {
      const locked = queryOne<{ fy_key: string; start_date: string; end_date: string }>(
        db,
        'SELECT fy_key, start_date, end_date FROM accounting_periods WHERE is_locked = 1 AND start_date <= ? AND end_date >= ? LIMIT 1',
        [input.movement_date, input.movement_date]
      );
      if (locked) {
        throw new Error(
          `Accounting period ${locked.fy_key} (${locked.start_date} to ${locked.end_date}) is locked. Stock movement on ${input.movement_date} is not allowed.`
        );
      }
    }
    if (!input.source_event_key.trim()) {
      throw new Error('source_event_key is required for stock movement idempotency.');
    }

    const dup = queryOne<{ id: number }>(
      db,
      'SELECT id FROM stock_movements WHERE source_event_key = ? LIMIT 1',
      [input.source_event_key]
    );
    if (dup) {
      throw new Error(`Duplicate stock event rejected: ${input.source_event_key}`);
    }

    const item = queryOne<ItemCostRow>(db, 'SELECT * FROM items WHERE id = ?', [input.item_id]);
    if (!item) throw new Error(`Item ${input.item_id} not found.`);
    if (item.type !== 'product') {
      return { movementId: 0, cogsPaise: 0, unitCostMicros: 0 };
    }

    const targetWarehouseId = input.warehouse_id ?? this.getDefaultWarehouseId();

    if (input.qty_delta_milli < 0 && this.isNegativeStockBlocked()) {
      if (item.current_stock_milli + input.qty_delta_milli < 0) {
        throw new Error(
          `Insufficient stock for item #${item.id}: available ${fromMilli(item.current_stock_milli)}, requested ${fromMilli(-input.qty_delta_milli)}.`
        );
      }
      const whStockMilli =
        queryOne<{ total_milli: number }>(
          db,
          'SELECT COALESCE(SUM(qty_delta_milli), 0) AS total_milli FROM stock_movements WHERE item_id = ? AND warehouse_id = ?',
          [input.item_id, targetWarehouseId]
        )?.total_milli ?? 0;
      if (whStockMilli + input.qty_delta_milli < 0) {
        throw new Error(
          `Insufficient stock in warehouse #${targetWarehouseId} for item #${item.id}: available ${fromMilli(whStockMilli)}, requested ${fromMilli(-input.qty_delta_milli)}.`
        );
      }
    }

    const effectiveCostMicros =
      input.unit_cost_micros !== undefined && input.unit_cost_micros > 0
        ? input.unit_cost_micros
        : item.avg_cost_micros > 0
          ? item.avg_cost_micros
          : item.purchase_price_paise * 10_000;

    const cogsPaise =
      input.qty_delta_milli < 0
        ? computeCogsPaise(-input.qty_delta_milli, effectiveCostMicros)
        : 0;

    db.run(
      `INSERT INTO stock_movements (
        item_id, transaction_id, transaction_item_id, warehouse_id,
        movement_kind, source_event_key, qty_delta_milli, unit_cost_micros, movement_date, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.item_id,
        input.transaction_id ?? null,
        input.transaction_item_id ?? null,
        targetWarehouseId,
        input.movement_kind,
        input.source_event_key,
        input.qty_delta_milli,
        effectiveCostMicros,
        input.movement_date,
        input.reason,
      ]
    );
    const movementId = Number(
      db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0]
    );

    this.recomputeItemStockAndWac(input.item_id);

    return {
      movementId,
      cogsPaise,
      unitCostMicros: effectiveCostMicros,
    };
  }

  public listStockTransfers(): StockTransfer[] {
    const rows = queryAll<{
      id: number;
      transfer_number: string;
      transfer_date: string;
      from_warehouse_id: number;
      from_warehouse_name: string;
      to_warehouse_id: number;
      to_warehouse_name: string;
      item_id: number;
      item_name: string;
      qty_milli: number;
      unit_cost_micros: number;
      status: 'completed' | 'reversed';
      notes: string;
      created_at: string;
    }>(
      this.getDb(),
      `SELECT st.*, fw.name AS from_warehouse_name, tw.name AS to_warehouse_name, i.name AS item_name
       FROM stock_transfers st
       JOIN warehouses fw ON fw.id = st.from_warehouse_id
       JOIN warehouses tw ON tw.id = st.to_warehouse_id
       JOIN items i ON i.id = st.item_id
       ORDER BY st.transfer_date DESC, st.id DESC`
    );
    return rows.map((r) => ({
      id: r.id,
      transfer_number: r.transfer_number,
      transfer_date: r.transfer_date,
      from_warehouse_id: r.from_warehouse_id,
      from_warehouse_name: r.from_warehouse_name,
      to_warehouse_id: r.to_warehouse_id,
      to_warehouse_name: r.to_warehouse_name,
      item_id: r.item_id,
      item_name: r.item_name,
      qty: fromMilli(r.qty_milli),
      unit_cost: fromMicros(r.unit_cost_micros),
      status: r.status,
      notes: r.notes,
      created_at: r.created_at,
    }));
  }

  public createStockTransfer(input: CreateStockTransferInput): StockTransfer {
    const db = this.getDb();
    if (input.from_warehouse_id === input.to_warehouse_id) {
      throw new Error('Source and destination warehouses must be different.');
    }
    const qtyMilli = toMilli(Number(input.qty));
    if (qtyMilli <= 0) throw new Error('Transfer quantity must be greater than zero.');

    const fromWh = queryOne<WarehouseRow>(db, 'SELECT * FROM warehouses WHERE id = ?', [input.from_warehouse_id]);
    const toWh = queryOne<WarehouseRow>(db, 'SELECT * FROM warehouses WHERE id = ?', [input.to_warehouse_id]);
    if (!fromWh || fromWh.is_active !== 1) throw new Error('Source warehouse is invalid or inactive.');
    if (!toWh || toWh.is_active !== 1) throw new Error('Destination warehouse is invalid or inactive.');

    const item = queryOne<ItemCostRow>(db, 'SELECT * FROM items WHERE id = ?', [input.item_id]);
    if (!item || item.type !== 'product') {
      throw new Error('Only product items can be transferred between warehouses.');
    }

    let transferId = 0;
    runInTransaction(db, () => {
      this.journal?.assertDateNotLocked(input.transfer_date);

      const sourceMilli =
        queryOne<{ total_milli: number }>(
          db,
          'SELECT COALESCE(SUM(qty_delta_milli), 0) AS total_milli FROM stock_movements WHERE item_id = ? AND warehouse_id = ?',
          [input.item_id, input.from_warehouse_id]
        )?.total_milli ?? 0;

      if (sourceMilli < qtyMilli) {
        throw new Error(
          `Insufficient stock in "${fromWh.name}": available ${fromMilli(sourceMilli)}, requested ${fromMilli(qtyMilli)}.`
        );
      }

      let trfNum = input.transfer_number?.trim() || '';
      if (!trfNum) {
        const seq = queryOne<{ prefix: string; next_num: number }>(
          db,
          "SELECT prefix, next_num FROM txn_sequences WHERE txn_type = 'stock_transfer' AND fy_key = 'default'"
        );
        const prefix = seq?.prefix ?? 'ST';
        let num = seq?.next_num ?? 1;
        trfNum = `${prefix}-${String(num).padStart(4, '0')}`;
        while (queryOne<{ id: number }>(db, 'SELECT id FROM stock_transfers WHERE transfer_number = ?', [trfNum])) {
          num += 1;
          trfNum = `${prefix}-${String(num).padStart(4, '0')}`;
        }
        db.run(
          "INSERT OR REPLACE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES ('stock_transfer', 'default', ?, ?)",
          [prefix, num + 1]
        );
      }

      const unitCostMicros =
        item.avg_cost_micros > 0 ? item.avg_cost_micros : item.purchase_price_paise * 10_000;

      db.run(
        `INSERT INTO stock_transfers (
          transfer_number, transfer_date, from_warehouse_id, to_warehouse_id,
          item_id, qty_milli, unit_cost_micros, status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?)`,
        [
          trfNum,
          input.transfer_date,
          input.from_warehouse_id,
          input.to_warehouse_id,
          input.item_id,
          qtyMilli,
          unitCostMicros,
          input.notes?.trim() ?? '',
        ]
      );
      transferId = lastInsertId(db);

      // Accounting-neutral outgoing and incoming stock movements at identical unitCostMicros
      const outMv = this.recordMovement({
        item_id: input.item_id,
        warehouse_id: input.from_warehouse_id,
        movement_kind: 'issue',
        source_event_key: `transfer:${transferId}:out`,
        qty_delta_milli: -qtyMilli,
        unit_cost_micros: unitCostMicros,
        movement_date: input.transfer_date,
        reason: `Transfer Out ${trfNum} -> ${toWh.name}`,
      });
      const inMv = this.recordMovement({
        item_id: input.item_id,
        warehouse_id: input.to_warehouse_id,
        movement_kind: 'receipt',
        source_event_key: `transfer:${transferId}:in`,
        qty_delta_milli: qtyMilli,
        unit_cost_micros: unitCostMicros,
        movement_date: input.transfer_date,
        reason: `Transfer In ${trfNum} <- ${fromWh.name}`,
      });

      if (item.track_batch_expiry === 1) {
        const srcBatches = queryAll<{
          id: number;
          batch_number: string;
          mfg_date: string;
          expiry_date: string;
          unit_cost_micros: number;
          remaining_qty_milli: number;
        }>(
          db,
          `SELECT id, batch_number, mfg_date, expiry_date, unit_cost_micros, remaining_qty_milli
           FROM item_batches
           WHERE item_id = ? AND warehouse_id = ? AND remaining_qty_milli > 0
           ORDER BY CASE WHEN expiry_date = '' THEN '9999-12-31' ELSE expiry_date END ASC, id ASC`,
          [input.item_id, input.from_warehouse_id]
        );
        const totalBatchAvail = srcBatches.reduce((s, b) => s + b.remaining_qty_milli, 0);
        if (totalBatchAvail < qtyMilli) {
          throw new Error(`Insufficient batch stock in "${fromWh.name}" for transfer.`);
        }
        let rem = qtyMilli;
        for (const sb of srcBatches) {
          if (rem <= 0) break;
          const take = Math.min(rem, sb.remaining_qty_milli);
          db.run('UPDATE item_batches SET remaining_qty_milli = remaining_qty_milli - ? WHERE id = ?', [
            take,
            sb.id,
          ]);
          db.run(
            `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [sb.id, outMv.movementId, `transfer:${transferId}:out:batch:${sb.id}`, -take, input.transfer_date, `Transfer Out ${trfNum}`]
          );

          const destExisting = queryOne<{ id: number }>(
            db,
            'SELECT id FROM item_batches WHERE item_id = ? AND warehouse_id = ? AND batch_number = ?',
            [input.item_id, input.to_warehouse_id, sb.batch_number]
          );
          let destBatchId: number;
          if (destExisting) {
            destBatchId = destExisting.id;
            db.run(
              'UPDATE item_batches SET received_qty_milli = received_qty_milli + ?, remaining_qty_milli = remaining_qty_milli + ? WHERE id = ?',
              [take, take, destBatchId]
            );
          } else {
            db.run(
              `INSERT INTO item_batches (
                item_id, warehouse_id, batch_number, mfg_date, expiry_date,
                received_qty_milli, remaining_qty_milli, unit_cost_micros
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [input.item_id, input.to_warehouse_id, sb.batch_number, sb.mfg_date, sb.expiry_date, take, take, sb.unit_cost_micros]
            );
            destBatchId = lastInsertId(db);
          }
          db.run(
            `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [destBatchId, inMv.movementId, `transfer:${transferId}:in:batch:${destBatchId}`, take, input.transfer_date, `Transfer In ${trfNum}`]
          );
          rem -= take;
        }
      }

      this.journal?.recordAuditLog({
        entity_type: 'stock_transfer',
        entity_id: transferId,
        action: 'create',
        reason: input.notes?.trim() ?? '',
        after: {
          transfer_number: trfNum,
          from_warehouse_id: input.from_warehouse_id,
          to_warehouse_id: input.to_warehouse_id,
          item_id: input.item_id,
          qty: fromMilli(qtyMilli),
        },
      });
    });

    this.persist();
    return this.listStockTransfers().find((t) => t.id === transferId)!;
  }

  public reverseStockTransfer(transferId: number, reverseDate: string): StockTransfer {
    const db = this.getDb();
    runInTransaction(db, () => {
      this.journal?.assertDateNotLocked(reverseDate);
      const trf = queryOne<{
        id: number;
        transfer_number: string;
        from_warehouse_id: number;
        to_warehouse_id: number;
        item_id: number;
        qty_milli: number;
        unit_cost_micros: number;
        status: string;
      }>(db, 'SELECT * FROM stock_transfers WHERE id = ?', [transferId]);
      if (!trf) throw new Error(`Stock transfer #${transferId} not found.`);
      if (trf.status === 'reversed') throw new Error(`Stock transfer ${trf.transfer_number} is already reversed.`);

      const destMilli =
        queryOne<{ total_milli: number }>(
          db,
          'SELECT COALESCE(SUM(qty_delta_milli), 0) AS total_milli FROM stock_movements WHERE item_id = ? AND warehouse_id = ?',
          [trf.item_id, trf.to_warehouse_id]
        )?.total_milli ?? 0;
      if (destMilli < trf.qty_milli) {
        throw new Error(
          `Cannot reverse transfer ${trf.transfer_number}: destination warehouse only has ${fromMilli(destMilli)} remaining.`
        );
      }

      const revOutMv = this.recordMovement({
        item_id: trf.item_id,
        warehouse_id: trf.to_warehouse_id,
        movement_kind: 'reversal',
        source_event_key: `transfer:${transferId}:rev_out`,
        qty_delta_milli: -trf.qty_milli,
        unit_cost_micros: trf.unit_cost_micros,
        movement_date: reverseDate,
        reason: `Reverse Transfer ${trf.transfer_number}`,
      });
      const revInMv = this.recordMovement({
        item_id: trf.item_id,
        warehouse_id: trf.from_warehouse_id,
        movement_kind: 'reversal',
        source_event_key: `transfer:${transferId}:rev_in`,
        qty_delta_milli: trf.qty_milli,
        unit_cost_micros: trf.unit_cost_micros,
        movement_date: reverseDate,
        reason: `Reverse Transfer ${trf.transfer_number}`,
      });

      // Restore batch quantities if this transfer created batch movements
      const origOutSm = queryOne<{ id: number }>(
        db,
        'SELECT id FROM stock_movements WHERE source_event_key = ?',
        [`transfer:${transferId}:out`]
      );
      const origInSm = queryOne<{ id: number }>(
        db,
        'SELECT id FROM stock_movements WHERE source_event_key = ?',
        [`transfer:${transferId}:in`]
      );
      if (origOutSm) {
        const outBms = queryAll<{ id: number; batch_id: number; qty_delta_milli: number }>(
          db,
          'SELECT id, batch_id, qty_delta_milli FROM batch_movements WHERE stock_movement_id = ?',
          [origOutSm.id]
        );
        for (const bm of outBms) {
          db.run('UPDATE item_batches SET remaining_qty_milli = remaining_qty_milli + ? WHERE id = ?', [
            -bm.qty_delta_milli,
            bm.batch_id,
          ]);
          db.run(
            `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [bm.batch_id, revInMv.movementId, `trf_rev_bm:${bm.id}`, -bm.qty_delta_milli, reverseDate, `Reverse ${trf.transfer_number}`]
          );
        }
      }
      if (origInSm) {
        const inBms = queryAll<{ id: number; batch_id: number; qty_delta_milli: number }>(
          db,
          'SELECT id, batch_id, qty_delta_milli FROM batch_movements WHERE stock_movement_id = ?',
          [origInSm.id]
        );
        for (const bm of inBms) {
          db.run('UPDATE item_batches SET remaining_qty_milli = remaining_qty_milli + ? WHERE id = ?', [
            -bm.qty_delta_milli,
            bm.batch_id,
          ]);
          db.run(
            `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [bm.batch_id, revOutMv.movementId, `trf_rev_bm:${bm.id}`, -bm.qty_delta_milli, reverseDate, `Reverse ${trf.transfer_number}`]
          );
        }
      }

      db.run("UPDATE stock_transfers SET status = 'reversed' WHERE id = ?", [transferId]);
      this.journal?.recordAuditLog({
        entity_type: 'stock_transfer',
        entity_id: transferId,
        action: 'reverse',
        after: { transfer_number: trf.transfer_number, reverse_date: reverseDate },
      });
    });

    this.persist();
    return this.listStockTransfers().find((t) => t.id === transferId)!;
  }
}
