import type { Database as SqlJsDatabase } from 'sql.js';
import { diffDaysLocal, formatLocalYmd } from '../../shared/fiscalYear';
import { computeCogsPaise, fromMicros, fromMilli, toMicros, toMilli } from '../../shared/money';
import type {
  AssignLegacyBatchesInput,
  BatchMovementRow,
  CreateStockCountInput,
  ItemBatch,
  ReorderRule,
  SaveItemBatchInput,
  SaveReorderRuleInput,
  SaveStockAdjustmentInput,
  StockAdjustment,
  StockAdjustmentKind,
  StockAdjustmentStatus,
  StockCountItem,
  StockCountSession,
  StockCountStatus,
  UnbatchedStockInfo,
} from '../../shared/types';
import type { InventoryDal } from './inventoryDal';
import type { JournalDal, JournalLineInput } from './journalDal';
import { lastInsertId, queryAll, queryOne, runInTransaction } from './sqlHelpers';

export class AdvancedInventoryDal {
  constructor(
    private readonly getDb: () => SqlJsDatabase,
    private readonly persist: () => void,
    private readonly inventory: InventoryDal,
    private readonly journal: JournalDal
  ) {}

  private allocateDocNumber(txnType: string, defaultPrefix: string): string {
    const db = this.getDb();
    let seq = queryOne<{ prefix: string; next_num: number }>(
      db,
      "SELECT prefix, next_num FROM txn_sequences WHERE txn_type = ? AND fy_key = 'default'",
      [txnType]
    );
    if (!seq) {
      db.run(
        "INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES (?, 'default', ?, 1)",
        [txnType, defaultPrefix]
      );
      seq = { prefix: defaultPrefix, next_num: 1 };
    }
    const formatted = `${seq.prefix}-${String(seq.next_num).padStart(4, '0')}`;
    db.run("UPDATE txn_sequences SET next_num = ? WHERE txn_type = ? AND fy_key = 'default'", [
      seq.next_num + 1,
      txnType,
    ]);
    return formatted;
  }

  // ==================== 1. STOCK ADJUSTMENTS & WRITE-OFFS ====================

  public listStockAdjustments(kind?: StockAdjustmentKind): StockAdjustment[] {
    const db = this.getDb();
    const where = kind ? 'WHERE sa.adjustment_kind = ?' : '';
    const params = kind ? [kind] : [];
    const rows = queryAll<{
      id: number;
      adjustment_number: string;
      adjustment_date: string;
      warehouse_id: number;
      warehouse_name: string;
      item_id: number;
      item_name: string;
      adjustment_kind: StockAdjustmentKind;
      qty_milli: number;
      unit_cost_micros: number;
      value_paise: number;
      reason: string;
      notes: string;
      reference_no: string;
      batch_id: number | null;
      batch_number: string | null;
      status: StockAdjustmentStatus;
      journal_id: number | null;
      reversed_by_id: number | null;
      created_at: string;
    }>(
      db,
      `SELECT sa.*, w.name AS warehouse_name, i.name AS item_name, ib.batch_number
       FROM stock_adjustments sa
       JOIN warehouses w ON w.id = sa.warehouse_id
       JOIN items i ON i.id = sa.item_id
       LEFT JOIN item_batches ib ON ib.id = sa.batch_id
       ${where}
       ORDER BY sa.adjustment_date DESC, sa.id DESC`,
      params
    );

    return rows.map((r) => ({
      id: r.id,
      adjustment_number: r.adjustment_number,
      adjustment_date: r.adjustment_date,
      warehouse_id: r.warehouse_id,
      warehouse_name: r.warehouse_name,
      item_id: r.item_id,
      item_name: r.item_name,
      adjustment_kind: r.adjustment_kind,
      qty: fromMilli(r.qty_milli),
      unit_cost: fromMicros(r.unit_cost_micros),
      value_amount: r.value_paise / 100,
      reason: r.reason,
      notes: r.notes,
      reference_no: r.reference_no,
      batch_id: r.batch_id,
      batch_number: r.batch_number ?? undefined,
      status: r.status,
      journal_id: r.journal_id,
      reversed_by_id: r.reversed_by_id,
      created_at: r.created_at,
    }));
  }

  public saveStockAdjustment(input: SaveStockAdjustmentInput): StockAdjustment {
    const db = this.getDb();
    const qtyMilli = toMilli(Number(input.qty));
    if (qtyMilli <= 0) throw new Error('Adjustment quantity must be positive.');
    if (!input.reason.trim()) throw new Error('Adjustment reason is required.');

    const item = queryOne<{ id: number; type: string; avg_cost_micros: number; purchase_price_paise: number }>(
      db,
      'SELECT id, type, avg_cost_micros, purchase_price_paise FROM items WHERE id = ?',
      [input.item_id]
    );
    if (!item || item.type !== 'product') {
      throw new Error('Stock adjustments are only supported for product items.');
    }

    let adjId = input.id;
    runInTransaction(db, () => {
      this.journal.assertDateNotLocked(input.adjustment_date);
      const unitCostMicros =
        item.avg_cost_micros > 0 ? item.avg_cost_micros : item.purchase_price_paise * 10_000;
      const valuePaise = computeCogsPaise(qtyMilli, unitCostMicros);

      if (adjId) {
        const existing = queryOne<{ status: StockAdjustmentStatus }>(
          db,
          'SELECT status FROM stock_adjustments WHERE id = ?',
          [adjId]
        );
        if (!existing) throw new Error(`Stock adjustment #${adjId} not found.`);
        if (existing.status !== 'draft') {
          throw new Error('Posted or reversed adjustments cannot be edited.');
        }
        db.run(
          `UPDATE stock_adjustments
           SET adjustment_date = ?, warehouse_id = ?, item_id = ?, adjustment_kind = ?,
               qty_milli = ?, unit_cost_micros = ?, value_paise = ?, reason = ?,
               notes = ?, reference_no = ?, batch_id = ?
           WHERE id = ?`,
          [
            input.adjustment_date,
            input.warehouse_id,
            input.item_id,
            input.adjustment_kind,
            qtyMilli,
            unitCostMicros,
            valuePaise,
            input.reason.trim(),
            input.notes?.trim() ?? '',
            input.reference_no?.trim() ?? '',
            input.batch_id ?? null,
            adjId,
          ]
        );
      } else {
        const docNum =
          input.adjustment_kind === 'write_off'
            ? this.allocateDocNumber('stock_writeoff', 'WOFF')
            : this.allocateDocNumber('stock_adjustment', 'ADJ');
        db.run(
          `INSERT INTO stock_adjustments (
            adjustment_number, adjustment_date, warehouse_id, item_id, adjustment_kind,
            qty_milli, unit_cost_micros, value_paise, reason, notes, reference_no, batch_id, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
          [
            docNum,
            input.adjustment_date,
            input.warehouse_id,
            input.item_id,
            input.adjustment_kind,
            qtyMilli,
            unitCostMicros,
            valuePaise,
            input.reason.trim(),
            input.notes?.trim() ?? '',
            input.reference_no?.trim() ?? '',
            input.batch_id ?? null,
          ]
        );
        adjId = lastInsertId(db);
      }
    });

    if (input.post_immediately) {
      return this.postStockAdjustment(adjId!);
    }

    this.persist();
    return this.listStockAdjustments().find((a) => a.id === adjId)!;
  }

  public postStockAdjustment(adjustmentId: number): StockAdjustment {
    const db = this.getDb();
    const adj = queryOne<{
      id: number;
      adjustment_number: string;
      adjustment_date: string;
      warehouse_id: number;
      item_id: number;
      adjustment_kind: StockAdjustmentKind;
      qty_milli: number;
      unit_cost_micros: number;
      value_paise: number;
      reason: string;
      batch_id: number | null;
      status: StockAdjustmentStatus;
    }>(db, 'SELECT * FROM stock_adjustments WHERE id = ?', [adjustmentId]);

    if (!adj) throw new Error(`Stock adjustment #${adjustmentId} not found.`);
    if (adj.status !== 'draft') {
      throw new Error(`Stock adjustment ${adj.adjustment_number} is already ${adj.status}.`);
    }

    runInTransaction(db, () => {
      this.journal.assertDateNotLocked(adj.adjustment_date);

      const isIncrease = adj.adjustment_kind === 'increase';
      const qtyDeltaMilli = isIncrease ? adj.qty_milli : -adj.qty_milli;

      // For write-off or decrease, always block exceeding available warehouse stock
      if (!isIncrease) {
        const whAvail = toMilli(this.inventory.getWarehouseStock(adj.item_id, adj.warehouse_id));
        if (adj.adjustment_kind === 'write_off' && whAvail < adj.qty_milli) {
          throw new Error(
            `Write-off quantity (${fromMilli(adj.qty_milli)}) exceeds available warehouse stock (${fromMilli(whAvail)}).`
          );
        }
      }

      const mv = this.inventory.recordMovement({
        item_id: adj.item_id,
        warehouse_id: adj.warehouse_id,
        movement_kind: 'adjustment',
        source_event_key: `stock_adj:${adj.id}`,
        qty_delta_milli: qtyDeltaMilli,
        unit_cost_micros: adj.unit_cost_micros,
        movement_date: adj.adjustment_date,
        reason: `${adj.adjustment_number}: ${adj.reason}`,
      });

      if (adj.batch_id) {
        const batch = queryOne<{ id: number; item_id: number; warehouse_id: number; remaining_qty_milli: number }>(
          db,
          'SELECT id, item_id, warehouse_id, remaining_qty_milli FROM item_batches WHERE id = ?',
          [adj.batch_id]
        );
        if (!batch || batch.item_id !== adj.item_id || batch.warehouse_id !== adj.warehouse_id) {
          throw new Error('Selected batch does not match the adjustment item and warehouse.');
        }
        if (!isIncrease && batch.remaining_qty_milli < adj.qty_milli) {
          throw new Error(
            `Insufficient batch quantity (${fromMilli(batch.remaining_qty_milli)}) for adjustment.`
          );
        }
        db.run('UPDATE item_batches SET remaining_qty_milli = remaining_qty_milli + ? WHERE id = ?', [
          qtyDeltaMilli,
          batch.id,
        ]);
        db.run(
          `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [batch.id, mv.movementId, `stock_adj:${adj.id}:batch:${batch.id}`, qtyDeltaMilli, adj.adjustment_date, adj.adjustment_number]
        );
      }

      const valuePaise =
        mv.cogsPaise > 0 ? mv.cogsPaise : computeCogsPaise(adj.qty_milli, mv.unitCostMicros);

      let journalId: number | null = null;
      if (valuePaise > 0) {
        const invAssetId = this.journal.getAccountIdByName('Inventory Asset');
        const lines: JournalLineInput[] = isIncrease
          ? [
              { account_id: invAssetId, debit_paise: valuePaise, credit_paise: 0 },
              {
                account_id: this.journal.getAccountIdByName('Inventory Adjustment Gain'),
                debit_paise: 0,
                credit_paise: valuePaise,
              },
            ]
          : [
              {
                account_id: this.journal.getAccountIdByName('Inventory Adjustment Loss'),
                debit_paise: valuePaise,
                credit_paise: 0,
              },
              { account_id: invAssetId, debit_paise: 0, credit_paise: valuePaise },
            ];
        journalId = this.journal.postJournalBatch({
          entry_date: adj.adjustment_date,
          source_type: 'stock_adjustment',
          source_id: adj.id,
          narration: `${adj.adjustment_number} (${adj.adjustment_kind}: ${adj.reason})`,
          lines,
        });
      }

      db.run(
        `UPDATE stock_adjustments
         SET status = 'posted', unit_cost_micros = ?, value_paise = ?, journal_id = ?
         WHERE id = ?`,
        [mv.unitCostMicros, valuePaise, journalId, adj.id]
      );

      this.inventory.reconcileHistoricalCogsForItem(adj.item_id, {
        movementDate: adj.adjustment_date,
        sourceEventKey: adj.adjustment_number,
      });

      this.journal.recordAuditLog({
        entity_type: 'stock_adjustment',
        entity_id: adj.id,
        action: 'post',
        after: { adjustment_number: adj.adjustment_number, qty: fromMilli(adj.qty_milli), value_paise: valuePaise },
        ref_type: 'stock_adjustment',
        ref_id: adj.id,
      });
    });

    this.persist();
    return this.listStockAdjustments().find((a) => a.id === adj.id)!;
  }

  public reverseStockAdjustment(adjustmentId: number, reverseDate: string, reason = ''): StockAdjustment {
    const db = this.getDb();
    const adj = queryOne<{
      id: number;
      adjustment_number: string;
      warehouse_id: number;
      item_id: number;
      adjustment_kind: StockAdjustmentKind;
      qty_milli: number;
      unit_cost_micros: number;
      batch_id: number | null;
      status: StockAdjustmentStatus;
      journal_id: number | null;
    }>(db, 'SELECT * FROM stock_adjustments WHERE id = ?', [adjustmentId]);

    if (!adj) throw new Error(`Stock adjustment #${adjustmentId} not found.`);
    if (adj.status !== 'posted') {
      throw new Error(`Only posted adjustments can be reversed (current status: ${adj.status}).`);
    }

    runInTransaction(db, () => {
      this.journal.assertDateNotLocked(reverseDate);
      const isIncrease = adj.adjustment_kind === 'increase';
      const revDeltaMilli = isIncrease ? -adj.qty_milli : adj.qty_milli;

      const mv = this.inventory.recordMovement({
        item_id: adj.item_id,
        warehouse_id: adj.warehouse_id,
        movement_kind: 'reversal',
        source_event_key: `stock_adj_rev:${adj.id}`,
        qty_delta_milli: revDeltaMilli,
        unit_cost_micros: adj.unit_cost_micros,
        movement_date: reverseDate,
        reason: `Reversal of ${adj.adjustment_number}${reason ? `: ${reason}` : ''}`,
      });

      if (adj.batch_id) {
        db.run('UPDATE item_batches SET remaining_qty_milli = remaining_qty_milli + ? WHERE id = ?', [
          revDeltaMilli,
          adj.batch_id,
        ]);
        db.run(
          `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [adj.batch_id, mv.movementId, `stock_adj_rev:${adj.id}:batch:${adj.batch_id}`, revDeltaMilli, reverseDate, `Reverse ${adj.adjustment_number}`]
        );
      }

      if (adj.journal_id) {
        this.journal.reverseJournal(adj.journal_id, reverseDate, reason || `Reverse ${adj.adjustment_number}`);
      }

      db.run("UPDATE stock_adjustments SET status = 'reversed' WHERE id = ?", [adj.id]);
      this.inventory.reconcileHistoricalCogsForItem(adj.item_id, {
        movementDate: reverseDate,
        sourceEventKey: `rev:${adj.adjustment_number}`,
      });

      this.journal.recordAuditLog({
        entity_type: 'stock_adjustment',
        entity_id: adj.id,
        action: 'reverse',
        reason,
        before: { status: 'posted' },
        after: { status: 'reversed', reverse_date: reverseDate },
      });
    });

    this.persist();
    return this.listStockAdjustments().find((a) => a.id === adj.id)!;
  }

  // ==================== 2. PHYSICAL STOCK COUNTS ====================

  public listStockCounts(): StockCountSession[] {
    const db = this.getDb();
    const rows = queryAll<{
      id: number;
      count_number: string;
      count_date: string;
      warehouse_id: number;
      warehouse_name: string;
      status: StockCountStatus;
      snapshot_max_movement_id: number;
      performed_by: string;
      notes: string;
      journal_id: number | null;
      created_at: string;
      posted_at: string | null;
    }>(
      db,
      `SELECT sc.*, w.name AS warehouse_name
       FROM stock_counts sc
       JOIN warehouses w ON w.id = sc.warehouse_id
       ORDER BY sc.count_date DESC, sc.id DESC`
    );

    return rows.map((r) => {
      const currentMax =
        queryOne<{ m: number }>(
          db,
          'SELECT COALESCE(MAX(id), 0) AS m FROM stock_movements WHERE warehouse_id = ?',
          [r.warehouse_id]
        )?.m ?? 0;
      return {
        ...r,
        is_stale: r.status !== 'posted' && r.status !== 'cancelled' && currentMax > r.snapshot_max_movement_id,
      };
    });
  }

  public getStockCountDetail(countId: number): StockCountSession {
    const db = this.getDb();
    const header = this.listStockCounts().find((c) => c.id === countId);
    if (!header) throw new Error(`Stock count #${countId} not found.`);

    const lines = queryAll<{
      id: number;
      count_id: number;
      item_id: number;
      item_name: string;
      sku: string;
      unit: string;
      system_qty_milli: number;
      counted_qty_milli: number | null;
      variance_qty_milli: number;
      unit_cost_micros: number;
      variance_value_paise: number;
      notes: string;
    }>(
      db,
      `SELECT sci.*, i.name AS item_name, i.sku, i.unit
       FROM stock_count_items sci
       JOIN items i ON i.id = sci.item_id
       WHERE sci.count_id = ?
       ORDER BY i.name COLLATE NOCASE ASC`,
      [countId]
    );

    const items: StockCountItem[] = lines.map((l) => ({
      id: l.id,
      count_id: l.count_id,
      item_id: l.item_id,
      item_name: l.item_name,
      sku: l.sku,
      unit: l.unit,
      system_qty: fromMilli(l.system_qty_milli),
      counted_qty: l.counted_qty_milli === null ? null : fromMilli(l.counted_qty_milli),
      variance_qty: fromMilli(l.variance_qty_milli),
      unit_cost: fromMicros(l.unit_cost_micros),
      variance_value: l.variance_value_paise / 100,
      notes: l.notes,
    }));

    return { ...header, items };
  }

  public createStockCount(input: CreateStockCountInput): StockCountSession {
    const db = this.getDb();
    let countId = 0;

    runInTransaction(db, () => {
      const countNumber = this.allocateDocNumber('stock_count', 'CNT');
      const maxMv =
        queryOne<{ m: number }>(
          db,
          'SELECT COALESCE(MAX(id), 0) AS m FROM stock_movements WHERE warehouse_id = ?',
          [input.warehouse_id]
        )?.m ?? 0;

      db.run(
        `INSERT INTO stock_counts (
          count_number, count_date, warehouse_id, status, snapshot_max_movement_id, performed_by, notes
        ) VALUES (?, ?, ?, 'draft', ?, ?, ?)`,
        [
          countNumber,
          input.count_date,
          input.warehouse_id,
          maxMv,
          input.performed_by?.trim() ?? '',
          input.notes?.trim() ?? '',
        ]
      );
      countId = lastInsertId(db);

      const productRows = queryAll<{ id: number; avg_cost_micros: number; purchase_price_paise: number }>(
        db,
        "SELECT id, avg_cost_micros, purchase_price_paise FROM items WHERE type = 'product'"
      );
      const selectedIds = input.item_ids && input.item_ids.length > 0 ? new Set(input.item_ids) : null;

      for (const p of productRows) {
        if (selectedIds && !selectedIds.has(p.id)) continue;
        const sysMilli = toMilli(this.inventory.getWarehouseStock(p.id, input.warehouse_id));
        const unitCostMicros = p.avg_cost_micros > 0 ? p.avg_cost_micros : p.purchase_price_paise * 10_000;
        db.run(
          `INSERT INTO stock_count_items (
            count_id, item_id, system_qty_milli, counted_qty_milli, variance_qty_milli, unit_cost_micros, variance_value_paise
          ) VALUES (?, ?, ?, NULL, 0, ?, 0)`,
          [countId, p.id, sysMilli, unitCostMicros]
        );
      }
    });

    this.persist();
    return this.getStockCountDetail(countId);
  }

  public updateStockCountLines(
    countId: number,
    lines: Array<{ item_id: number; counted_qty: number | null; notes?: string }>,
    status?: StockCountStatus
  ): StockCountSession {
    const db = this.getDb();
    const existing = queryOne<{ status: StockCountStatus }>(
      db,
      'SELECT status FROM stock_counts WHERE id = ?',
      [countId]
    );
    if (!existing) throw new Error(`Stock count #${countId} not found.`);
    if (existing.status === 'posted' || existing.status === 'cancelled') {
      throw new Error(`Cannot update a ${existing.status} stock count.`);
    }

    runInTransaction(db, () => {
      for (const l of lines) {
        const row = queryOne<{ id: number; system_qty_milli: number; unit_cost_micros: number }>(
          db,
          'SELECT id, system_qty_milli, unit_cost_micros FROM stock_count_items WHERE count_id = ? AND item_id = ?',
          [countId, l.item_id]
        );
        if (!row) continue;
        const countedMilli = l.counted_qty === null ? null : toMilli(Number(l.counted_qty));
        const varianceMilli = countedMilli === null ? 0 : countedMilli - row.system_qty_milli;
        const varianceValPaise =
          varianceMilli === 0 ? 0 : computeCogsPaise(Math.abs(varianceMilli), row.unit_cost_micros) * (varianceMilli < 0 ? -1 : 1);

        db.run(
          `UPDATE stock_count_items
           SET counted_qty_milli = ?, variance_qty_milli = ?, variance_value_paise = ?, notes = ?
           WHERE id = ?`,
          [countedMilli, varianceMilli, varianceValPaise, l.notes?.trim() ?? '', row.id]
        );
      }

      if (status && status !== 'posted') {
        db.run('UPDATE stock_counts SET status = ? WHERE id = ?', [status, countId]);
      }
    });

    this.persist();
    return this.getStockCountDetail(countId);
  }

  public postStockCount(countId: number, forceOverwrite = false): StockCountSession {
    const db = this.getDb();
    const detail = this.getStockCountDetail(countId);
    if (detail.status === 'posted') {
      throw new Error(`Stock count ${detail.count_number} has already been posted.`);
    }
    if (detail.status === 'cancelled') {
      throw new Error(`Stock count ${detail.count_number} is cancelled.`);
    }
    if (detail.is_stale && !forceOverwrite) {
      throw new Error(
        `Stale stock count detected: stock movements occurred in ${detail.warehouse_name} after the count snapshot. Recount or explicitly confirm variance resolution.`
      );
    }

    runInTransaction(db, () => {
      this.journal.assertDateNotLocked(detail.count_date);

      const journalLines: JournalLineInput[] = [];
      const invAssetId = this.journal.getAccountIdByName('Inventory Asset');
      const gainId = this.journal.getAccountIdByName('Inventory Adjustment Gain');
      const lossId = this.journal.getAccountIdByName('Inventory Adjustment Loss');

      const rawLines = queryAll<{
        item_id: number;
        variance_qty_milli: number;
        unit_cost_micros: number;
      }>(
        db,
        'SELECT item_id, variance_qty_milli, unit_cost_micros FROM stock_count_items WHERE count_id = ? AND counted_qty_milli IS NOT NULL',
        [countId]
      );

      for (const rl of rawLines) {
        if (rl.variance_qty_milli === 0) continue;
        const mv = this.inventory.recordMovement({
          item_id: rl.item_id,
          warehouse_id: detail.warehouse_id,
          movement_kind: 'adjustment',
          source_event_key: `stock_count:${countId}:item:${rl.item_id}`,
          qty_delta_milli: rl.variance_qty_milli,
          unit_cost_micros: rl.unit_cost_micros,
          movement_date: detail.count_date,
          reason: `Physical Count ${detail.count_number}`,
        });

        const valPaise =
          mv.cogsPaise > 0 ? mv.cogsPaise : computeCogsPaise(Math.abs(rl.variance_qty_milli), mv.unitCostMicros);
        if (valPaise > 0) {
          if (rl.variance_qty_milli > 0) {
            journalLines.push(
              { account_id: invAssetId, debit_paise: valPaise, credit_paise: 0 },
              { account_id: gainId, debit_paise: 0, credit_paise: valPaise }
            );
          } else {
            journalLines.push(
              { account_id: lossId, debit_paise: valPaise, credit_paise: 0 },
              { account_id: invAssetId, debit_paise: 0, credit_paise: valPaise }
            );
          }
        }
      }

      let journalId: number | null = null;
      if (journalLines.length > 0) {
        journalId = this.journal.postJournalBatch({
          entry_date: detail.count_date,
          source_type: 'stock_adjustment',
          source_id: countId,
          narration: `Physical Stock Count ${detail.count_number}`,
          lines: journalLines,
        });
      }

      db.run(
        "UPDATE stock_counts SET status = 'posted', journal_id = ?, posted_at = datetime('now') WHERE id = ?",
        [journalId, countId]
      );
      this.journal.recordAuditLog({
        entity_type: 'stock_count',
        entity_id: countId,
        action: 'post',
        after: { count_number: detail.count_number, forced_stale: forceOverwrite },
      });
    });

    this.persist();
    return this.getStockCountDetail(countId);
  }

  public recountStockCount(countId: number): StockCountSession {
    const db = this.getDb();
    const existing = queryOne<{ warehouse_id: number; status: StockCountStatus }>(
      db,
      'SELECT warehouse_id, status FROM stock_counts WHERE id = ?',
      [countId]
    );
    if (!existing) throw new Error(`Stock count #${countId} not found.`);
    if (existing.status === 'posted' || existing.status === 'cancelled') {
      throw new Error(`Cannot recount a ${existing.status} stock count.`);
    }

    runInTransaction(db, () => {
      const maxMv =
        queryOne<{ m: number }>(
          db,
          'SELECT COALESCE(MAX(id), 0) AS m FROM stock_movements WHERE warehouse_id = ?',
          [existing.warehouse_id]
        )?.m ?? 0;

      const lines = queryAll<{ id: number; item_id: number; counted_qty_milli: number | null; unit_cost_micros: number }>(
        db,
        'SELECT id, item_id, counted_qty_milli, unit_cost_micros FROM stock_count_items WHERE count_id = ?',
        [countId]
      );
      for (const l of lines) {
        const sysMilli = toMilli(this.inventory.getWarehouseStock(l.item_id, existing.warehouse_id));
        const varianceMilli = l.counted_qty_milli === null ? 0 : l.counted_qty_milli - sysMilli;
        const varianceValPaise =
          varianceMilli === 0
            ? 0
            : computeCogsPaise(Math.abs(varianceMilli), l.unit_cost_micros) * (varianceMilli < 0 ? -1 : 1);
        db.run(
          'UPDATE stock_count_items SET system_qty_milli = ?, variance_qty_milli = ?, variance_value_paise = ? WHERE id = ?',
          [sysMilli, varianceMilli, varianceValPaise, l.id]
        );
      }

      db.run(
        "UPDATE stock_counts SET snapshot_max_movement_id = ?, status = 'in_progress' WHERE id = ?",
        [maxMv, countId]
      );
    });

    this.persist();
    return this.getStockCountDetail(countId);
  }

  public cancelStockCount(countId: number): StockCountSession {
    const db = this.getDb();
    const existing = queryOne<{ status: StockCountStatus }>(
      db,
      'SELECT status FROM stock_counts WHERE id = ?',
      [countId]
    );
    if (!existing) throw new Error(`Stock count #${countId} not found.`);
    if (existing.status === 'posted') {
      throw new Error('Posted stock counts cannot be cancelled.');
    }
    db.run("UPDATE stock_counts SET status = 'cancelled' WHERE id = ?", [countId]);
    this.persist();
    return this.getStockCountDetail(countId);
  }

  public reverseStockCount(countId: number, reverseDate: string, reason = ''): StockCountSession {
    const db = this.getDb();
    const existing = this.getStockCountDetail(countId);
    if (existing.status !== 'posted') {
      throw new Error('Only posted stock counts can be reversed.');
    }

    runInTransaction(db, () => {
      this.journal.assertDateNotLocked(reverseDate);
      const origMoves = queryAll<{
        id: number;
        item_id: number;
        warehouse_id: number | null;
        qty_delta_milli: number;
        unit_cost_micros: number;
      }>(
        db,
        'SELECT id, item_id, warehouse_id, qty_delta_milli, unit_cost_micros FROM stock_movements WHERE source_event_key LIKE ?',
        [`stock_count:${countId}:item:%`]
      );
      for (const m of origMoves) {
        this.inventory.recordMovement({
          item_id: m.item_id,
          warehouse_id: m.warehouse_id,
          movement_kind: 'reversal',
          source_event_key: `stock_count_rev:${countId}:sm:${m.id}`,
          qty_delta_milli: -m.qty_delta_milli,
          unit_cost_micros: m.unit_cost_micros,
          movement_date: reverseDate,
          reason: `Reverse Count ${existing.count_number}${reason ? `: ${reason}` : ''}`,
        });
      }
      if (existing.journal_id) {
        this.journal.reverseJournal(existing.journal_id, reverseDate, reason || `Reverse ${existing.count_number}`);
      }
      db.run("UPDATE stock_counts SET status = 'cancelled' WHERE id = ?", [countId]);
      this.journal.recordAuditLog({
        entity_type: 'stock_count',
        entity_id: countId,
        action: 'reverse',
        reason,
        before: { status: 'posted' },
        after: { status: 'cancelled', reverse_date: reverseDate },
      });
    });

    this.persist();
    return this.getStockCountDetail(countId);
  }

  // ==================== 3. REORDER LEVELS & ALERTS ====================

  public listReorderRules(warehouseId?: number): ReorderRule[] {
    const db = this.getDb();
    const where = warehouseId
      ? "WHERE w.is_active = 1 AND i.type = 'product' AND rr.warehouse_id = ?"
      : "WHERE w.is_active = 1 AND i.type = 'product'";
    const params = warehouseId ? [warehouseId] : [];
    const rows = queryAll<{
      id: number;
      item_id: number;
      item_name: string;
      sku: string;
      warehouse_id: number;
      warehouse_name: string;
      min_stock_milli: number;
      reorder_level_milli: number;
      preferred_reorder_qty_milli: number;
      max_stock_milli: number;
      preferred_supplier_id: number | null;
      preferred_supplier_name: string | null;
    }>(
      db,
      `SELECT rr.*, i.name AS item_name, i.sku, w.name AS warehouse_name, p.name AS preferred_supplier_name
       FROM reorder_rules rr
       JOIN items i ON i.id = rr.item_id
       JOIN warehouses w ON w.id = rr.warehouse_id
       LEFT JOIN parties p ON p.id = rr.preferred_supplier_id
       ${where}
       ORDER BY w.name COLLATE NOCASE ASC, i.name COLLATE NOCASE ASC`,
      params
    );

    return rows.map((r) => {
      const currentQty = this.inventory.getWarehouseStock(r.item_id, r.warehouse_id);
      const minStock = fromMilli(r.min_stock_milli);
      const reorderLevel = fromMilli(r.reorder_level_milli);
      const prefReorder = fromMilli(r.preferred_reorder_qty_milli);
      const maxStock = fromMilli(r.max_stock_milli);

      const alertStatus: ReorderRule['alert_status'] =
        currentQty <= 0
          ? 'out_of_stock'
          : reorderLevel > 0 && currentQty <= reorderLevel
            ? 'below_reorder'
            : minStock > 0 && currentQty <= minStock
              ? 'low_stock'
              : 'ok';

      const suggested =
        alertStatus === 'ok'
          ? 0
          : Math.max(prefReorder, maxStock > currentQty ? maxStock - currentQty : 0);

      return {
        id: r.id,
        item_id: r.item_id,
        item_name: r.item_name,
        sku: r.sku,
        warehouse_id: r.warehouse_id,
        warehouse_name: r.warehouse_name,
        current_qty: currentQty,
        min_stock: minStock,
        reorder_level: reorderLevel,
        preferred_reorder_qty: prefReorder,
        max_stock: maxStock,
        preferred_supplier_id: r.preferred_supplier_id,
        preferred_supplier_name: r.preferred_supplier_name ?? '',
        suggested_order_qty: Math.round(suggested * 1000) / 1000,
        alert_status: alertStatus,
      };
    });
  }

  public saveReorderRule(input: SaveReorderRuleInput): ReorderRule {
    const db = this.getDb();
    db.run(
      `INSERT INTO reorder_rules (
        item_id, warehouse_id, min_stock_milli, reorder_level_milli,
        preferred_reorder_qty_milli, max_stock_milli, preferred_supplier_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(item_id, warehouse_id) DO UPDATE SET
        min_stock_milli = excluded.min_stock_milli,
        reorder_level_milli = excluded.reorder_level_milli,
        preferred_reorder_qty_milli = excluded.preferred_reorder_qty_milli,
        max_stock_milli = excluded.max_stock_milli,
        preferred_supplier_id = excluded.preferred_supplier_id,
        updated_at = datetime('now')`,
      [
        input.item_id,
        input.warehouse_id,
        toMilli(input.min_stock),
        toMilli(input.reorder_level),
        toMilli(input.preferred_reorder_qty),
        toMilli(input.max_stock),
        input.preferred_supplier_id ?? null,
      ]
    );
    this.persist();
    return this.listReorderRules(input.warehouse_id).find((r) => r.item_id === input.item_id)!;
  }

  // ==================== 4. BATCH & EXPIRY TRACKING (FEFO) ====================

  public listItemBatches(filter?: {
    itemId?: number;
    warehouseId?: number;
    includeEmpty?: boolean;
  }): ItemBatch[] {
    const db = this.getDb();
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (filter?.itemId) {
      where.push('ib.item_id = ?');
      params.push(filter.itemId);
    }
    if (filter?.warehouseId) {
      where.push('ib.warehouse_id = ?');
      params.push(filter.warehouseId);
    }
    if (!filter?.includeEmpty) {
      where.push('ib.remaining_qty_milli > 0');
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const now = new Date();
    const todayStr = formatLocalYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());

    const rows = queryAll<{
      id: number;
      item_id: number;
      item_name: string;
      sku: string;
      warehouse_id: number;
      warehouse_name: string;
      batch_number: string;
      mfg_date: string;
      expiry_date: string;
      received_qty_milli: number;
      remaining_qty_milli: number;
      unit_cost_micros: number;
      purchase_txn_id: number | null;
      notes: string;
      created_at: string;
    }>(
      db,
      `SELECT ib.*, i.name AS item_name, i.sku, w.name AS warehouse_name
       FROM item_batches ib
       JOIN items i ON i.id = ib.item_id
       JOIN warehouses w ON w.id = ib.warehouse_id
       ${whereSql}
       ORDER BY CASE WHEN ib.expiry_date = '' THEN '9999-12-31' ELSE ib.expiry_date END ASC, ib.id ASC`,
      params
    );

    return rows.map((r) => {
      const days = r.expiry_date ? diffDaysLocal(todayStr, r.expiry_date) : null;
      return {
        id: r.id,
        item_id: r.item_id,
        item_name: r.item_name,
        sku: r.sku,
        warehouse_id: r.warehouse_id,
        warehouse_name: r.warehouse_name,
        batch_number: r.batch_number,
        mfg_date: r.mfg_date,
        expiry_date: r.expiry_date,
        received_qty: fromMilli(r.received_qty_milli),
        remaining_qty: fromMilli(r.remaining_qty_milli),
        unit_cost: fromMicros(r.unit_cost_micros),
        purchase_txn_id: r.purchase_txn_id,
        notes: r.notes,
        is_expired: Boolean(r.expiry_date && r.expiry_date < todayStr),
        days_to_expiry: days,
        created_at: r.created_at,
      };
    });
  }

  public getBatchMovements(batchId: number): BatchMovementRow[] {
    const rows = queryAll<{
      id: number;
      batch_id: number;
      batch_number: string;
      qty_delta_milli: number;
      movement_date: string;
      reason: string;
      created_at: string;
    }>(
      this.getDb(),
      `SELECT bm.*, ib.batch_number
       FROM batch_movements bm
       JOIN item_batches ib ON ib.id = bm.batch_id
       WHERE bm.batch_id = ?
       ORDER BY bm.movement_date DESC, bm.id DESC`,
      [batchId]
    );
    return rows.map((r) => ({
      id: r.id,
      batch_id: r.batch_id,
      batch_number: r.batch_number,
      qty_delta: fromMilli(r.qty_delta_milli),
      movement_date: r.movement_date,
      reason: r.reason,
      created_at: r.created_at,
    }));
  }

  public createItemBatch(input: SaveItemBatchInput): ItemBatch {
    const db = this.getDb();
    const batchNumber = input.batch_number.trim();
    if (!batchNumber) throw new Error('Batch number is required.');
    const qtyMilli = toMilli(Number(input.qty));
    if (qtyMilli <= 0) throw new Error('Batch quantity must be positive.');

    const now = new Date();
    const moveDate = input.movement_date || formatLocalYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());
    let batchId = 0;

    runInTransaction(db, () => {
      this.journal.assertDateNotLocked(moveDate);
      const item = queryOne<{ id: number; type: string; avg_cost_micros: number; purchase_price_paise: number }>(
        db,
        'SELECT id, type, avg_cost_micros, purchase_price_paise FROM items WHERE id = ?',
        [input.item_id]
      );
      if (!item || item.type !== 'product') {
        throw new Error('Batches can only be created for product items.');
      }

      const unitCostMicros =
        input.unit_cost && input.unit_cost > 0
          ? toMicros(input.unit_cost)
          : item.avg_cost_micros > 0
            ? item.avg_cost_micros
            : item.purchase_price_paise * 10_000;

      const existing = queryOne<{ id: number }>(
        db,
        'SELECT id FROM item_batches WHERE item_id = ? AND warehouse_id = ? AND batch_number = ?',
        [input.item_id, input.warehouse_id, batchNumber]
      );
      if (existing) {
        throw new Error(`Batch "${batchNumber}" already exists in this warehouse.`);
      }

      db.run(
        `INSERT INTO item_batches (
          item_id, warehouse_id, batch_number, mfg_date, expiry_date,
          received_qty_milli, remaining_qty_milli, unit_cost_micros, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.item_id,
          input.warehouse_id,
          batchNumber,
          input.mfg_date?.trim() ?? '',
          input.expiry_date?.trim() ?? '',
          qtyMilli,
          qtyMilli,
          unitCostMicros,
          input.notes?.trim() ?? '',
        ]
      );
      batchId = lastInsertId(db);

      const mv = this.inventory.recordMovement({
        item_id: input.item_id,
        warehouse_id: input.warehouse_id,
        movement_kind: 'receipt',
        source_event_key: `batch_create:${batchId}`,
        qty_delta_milli: qtyMilli,
        unit_cost_micros: unitCostMicros,
        movement_date: moveDate,
        reason: `Batch ${batchNumber} receipt`,
      });

      db.run(
        `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [batchId, mv.movementId, `batch_create:${batchId}:bm`, qtyMilli, moveDate, `Batch ${batchNumber} created`]
      );

      const valPaise = computeCogsPaise(qtyMilli, unitCostMicros);
      if (valPaise > 0) {
        this.journal.postJournalBatch({
          entry_date: moveDate,
          source_type: 'stock_adjustment',
          source_id: batchId,
          narration: `Batch ${batchNumber} opening/receipt`,
          lines: [
            { account_id: this.journal.getAccountIdByName('Inventory Asset'), debit_paise: valPaise, credit_paise: 0 },
            { account_id: this.journal.getAccountIdByName('Inventory Adjustment Gain'), debit_paise: 0, credit_paise: valPaise },
          ],
        });
      }
    });

    this.persist();
    return this.listItemBatches({ includeEmpty: true }).find((b) => b.id === batchId)!;
  }

  public receiveBatchInCurrentTx(params: {
    item_id: number;
    warehouse_id: number;
    batch_number: string;
    mfg_date?: string;
    expiry_date?: string;
    qty_milli: number;
    unit_cost_micros: number;
    purchase_txn_id: number;
    stock_movement_id: number;
    movement_date: string;
    reason: string;
  }): number {
    const db = this.getDb();
    const existing = queryOne<{ id: number }>(
      db,
      'SELECT id FROM item_batches WHERE item_id = ? AND warehouse_id = ? AND batch_number = ?',
      [params.item_id, params.warehouse_id, params.batch_number]
    );
    let batchId: number;
    if (existing) {
      batchId = existing.id;
      db.run(
        `UPDATE item_batches
         SET received_qty_milli = received_qty_milli + ?,
             remaining_qty_milli = remaining_qty_milli + ?
         WHERE id = ?`,
        [params.qty_milli, params.qty_milli, batchId]
      );
    } else {
      db.run(
        `INSERT INTO item_batches (
          item_id, warehouse_id, batch_number, mfg_date, expiry_date,
          received_qty_milli, remaining_qty_milli, unit_cost_micros, purchase_txn_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          params.item_id,
          params.warehouse_id,
          params.batch_number,
          params.mfg_date ?? '',
          params.expiry_date ?? '',
          params.qty_milli,
          params.qty_milli,
          params.unit_cost_micros,
          params.purchase_txn_id,
        ]
      );
      batchId = lastInsertId(db);
    }

    db.run(
      `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        batchId,
        params.stock_movement_id,
        `sm:${params.stock_movement_id}:batch:${batchId}`,
        params.qty_milli,
        params.movement_date,
        params.reason,
      ]
    );
    return batchId;
  }

  public consumeBatchesFefoInCurrentTx(params: {
    item_id: number;
    warehouse_id: number;
    qty_milli: number;
    movement_date: string;
    stock_movement_id: number;
    reason: string;
  }): void {
    const db = this.getDb();
    const batches = queryAll<{
      id: number;
      batch_number: string;
      expiry_date: string;
      remaining_qty_milli: number;
    }>(
      db,
      `SELECT id, batch_number, expiry_date, remaining_qty_milli
       FROM item_batches
       WHERE item_id = ? AND warehouse_id = ? AND remaining_qty_milli > 0
       ORDER BY CASE WHEN expiry_date = '' THEN '9999-12-31' ELSE expiry_date END ASC, id ASC`,
      [params.item_id, params.warehouse_id]
    );

    const eligible = batches.filter((b) => !b.expiry_date || b.expiry_date >= params.movement_date);
    const totalAvail = eligible.reduce((s, b) => s + b.remaining_qty_milli, 0);
    if (totalAvail < params.qty_milli) {
      throw new Error(
        `Insufficient non-expired batch stock for item #${params.item_id} in warehouse #${params.warehouse_id}: available ${fromMilli(totalAvail)}, requested ${fromMilli(params.qty_milli)}.`
      );
    }

    let rem = params.qty_milli;
    for (const b of eligible) {
      if (rem <= 0) break;
      const take = Math.min(rem, b.remaining_qty_milli);
      db.run('UPDATE item_batches SET remaining_qty_milli = remaining_qty_milli - ? WHERE id = ?', [
        take,
        b.id,
      ]);
      db.run(
        `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          b.id,
          params.stock_movement_id,
          `sm:${params.stock_movement_id}:fefo:${b.id}`,
          -take,
          params.movement_date,
          params.reason,
        ]
      );
      rem -= take;
    }
  }

  public restoreBatchesForMovementInCurrentTx(params: {
    orig_stock_movement_id: number;
    rev_stock_movement_id: number;
    movement_date: string;
    reason: string;
  }): void {
    const db = this.getDb();
    const bms = queryAll<{ id: number; batch_id: number; qty_delta_milli: number }>(
      db,
      'SELECT id, batch_id, qty_delta_milli FROM batch_movements WHERE stock_movement_id = ?',
      [params.orig_stock_movement_id]
    );
    for (const bm of bms) {
      const revDelta = -bm.qty_delta_milli;
      db.run('UPDATE item_batches SET remaining_qty_milli = remaining_qty_milli + ? WHERE id = ?', [
        revDelta,
        bm.batch_id,
      ]);
      db.run(
        `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          bm.batch_id,
          params.rev_stock_movement_id,
          `bm_rev:${bm.id}`,
          revDelta,
          params.movement_date,
          params.reason,
        ]
      );
    }
  }

  public restoreBatchesForSaleReturnInCurrentTx(params: {
    parent_txn_item_id: number;
    return_stock_movement_id: number;
    return_qty_milli: number;
    movement_date: string;
    reason: string;
  }): void {
    const db = this.getDb();
    const origIssueSm = queryOne<{ id: number }>(
      db,
      "SELECT id FROM stock_movements WHERE transaction_item_id = ? AND movement_kind = 'issue' LIMIT 1",
      [params.parent_txn_item_id]
    );
    if (!origIssueSm) return;

    const origBms = queryAll<{ id: number; batch_id: number; qty_delta_milli: number }>(
      db,
      'SELECT id, batch_id, qty_delta_milli FROM batch_movements WHERE stock_movement_id = ? AND qty_delta_milli < 0 ORDER BY id ASC',
      [origIssueSm.id]
    );
    let rem = params.return_qty_milli;
    for (const bm of origBms) {
      if (rem <= 0) break;
      const take = Math.min(rem, -bm.qty_delta_milli);
      db.run('UPDATE item_batches SET remaining_qty_milli = remaining_qty_milli + ? WHERE id = ?', [
        take,
        bm.batch_id,
      ]);
      db.run(
        `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          bm.batch_id,
          params.return_stock_movement_id,
          `sr_bm:${params.return_stock_movement_id}:${bm.id}`,
          take,
          params.movement_date,
          params.reason,
        ]
      );
      rem -= take;
    }
  }

  public listUnbatchedBatchItems(): UnbatchedStockInfo[] {
    const db = this.getDb();
    const rows = queryAll<{
      item_id: number;
      item_name: string;
      sku: string;
      warehouse_id: number;
      warehouse_name: string;
      wh_milli: number;
      batch_milli: number;
    }>(
      db,
      `SELECT i.id AS item_id, i.name AS item_name, i.sku, w.id AS warehouse_id, w.name AS warehouse_name,
              COALESCE((SELECT SUM(sm.qty_delta_milli) FROM stock_movements sm WHERE sm.item_id = i.id AND sm.warehouse_id = w.id), 0) AS wh_milli,
              COALESCE((SELECT SUM(ib.remaining_qty_milli) FROM item_batches ib WHERE ib.item_id = i.id AND ib.warehouse_id = w.id), 0) AS batch_milli
       FROM items i
       CROSS JOIN warehouses w
       WHERE i.type = 'product' AND i.track_batch_expiry = 1 AND w.is_active = 1`
    ).filter((r) => r.wh_milli > r.batch_milli);
    return rows.map((r) => ({
      item_id: r.item_id,
      item_name: r.item_name,
      sku: r.sku,
      warehouse_id: r.warehouse_id,
      warehouse_name: r.warehouse_name,
      warehouse_qty: fromMilli(r.wh_milli),
      batched_qty: fromMilli(r.batch_milli),
      unbatched_qty: fromMilli(r.wh_milli - r.batch_milli),
    }));
  }

  public assignLegacyOpeningBatches(input: AssignLegacyBatchesInput): ItemBatch[] {
    const db = this.getDb();
    const item = queryOne<{ id: number; type: string; track_batch_expiry: number; avg_cost_micros: number; purchase_price_paise: number }>(
      db,
      'SELECT id, type, track_batch_expiry, avg_cost_micros, purchase_price_paise FROM items WHERE id = ?',
      [input.item_id]
    );
    if (!item || item.type !== 'product' || item.track_batch_expiry !== 1) {
      throw new Error('Legacy opening batch assignment is only valid for batch-tracked product items.');
    }
    if (!input.batches || input.batches.length === 0) {
      throw new Error('Provide at least one opening batch.');
    }

    const whMilli =
      queryOne<{ total: number }>(
        db,
        'SELECT COALESCE(SUM(qty_delta_milli), 0) AS total FROM stock_movements WHERE item_id = ? AND warehouse_id = ?',
        [input.item_id, input.warehouse_id]
      )?.total ?? 0;
    const batchMilli =
      queryOne<{ total: number }>(
        db,
        'SELECT COALESCE(SUM(remaining_qty_milli), 0) AS total FROM item_batches WHERE item_id = ? AND warehouse_id = ?',
        [input.item_id, input.warehouse_id]
      )?.total ?? 0;
    const unbatchedMilli = whMilli - batchMilli;
    if (unbatchedMilli <= 0) {
      throw new Error('No unbatched warehouse stock available to assign.');
    }

    let assignTotalMilli = 0;
    for (const b of input.batches) {
      const q = toMilli(Number(b.qty));
      if (q <= 0) throw new Error('Batch quantity must be positive.');
      if (!b.batch_number.trim()) throw new Error('Batch number is required.');
      if (!b.expiry_date?.trim()) throw new Error(`Expiry date is required for batch "${b.batch_number}".`);
      if (b.mfg_date && b.expiry_date < b.mfg_date) {
        throw new Error(`Expiry date cannot precede manufacturing date for batch "${b.batch_number}".`);
      }
      assignTotalMilli += q;
    }
    if (assignTotalMilli > unbatchedMilli) {
      throw new Error(
        `Assigned batch quantity (${fromMilli(assignTotalMilli)}) exceeds unbatched stock (${fromMilli(unbatchedMilli)}).`
      );
    }

    const unitCostMicros =
      item.avg_cost_micros > 0 ? item.avg_cost_micros : item.purchase_price_paise * 10_000;
    const now = new Date();
    const todayStr = formatLocalYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const createdIds: number[] = [];

    runInTransaction(db, () => {
      for (const b of input.batches) {
        const bn = b.batch_number.trim();
        const dup = queryOne<{ id: number }>(
          db,
          'SELECT id FROM item_batches WHERE item_id = ? AND warehouse_id = ? AND batch_number = ?',
          [input.item_id, input.warehouse_id, bn]
        );
        if (dup) {
          throw new Error(`Batch "${bn}" already exists in this warehouse.`);
        }
        const qMilli = toMilli(Number(b.qty));
        db.run(
          `INSERT INTO item_batches (
            item_id, warehouse_id, batch_number, mfg_date, expiry_date,
            received_qty_milli, remaining_qty_milli, unit_cost_micros, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Legacy unbatched stock conversion')`,
          [input.item_id, input.warehouse_id, bn, b.mfg_date?.trim() ?? '', b.expiry_date.trim(), qMilli, qMilli, unitCostMicros]
        );
        const batchId = lastInsertId(db);
        createdIds.push(batchId);
        // Record batch_movement WITHOUT creating duplicate stock_movement or journal!
        db.run(
          `INSERT INTO batch_movements (batch_id, stock_movement_id, source_event_key, qty_delta_milli, movement_date, reason)
           VALUES (?, NULL, ?, ?, ?, 'Legacy unbatched stock conversion')`,
          [batchId, `legacy_open_batch:${batchId}`, qMilli, todayStr]
        );
      }

      this.journal.recordAuditLog({
        entity_type: 'item_batch',
        entity_id: input.item_id,
        action: 'legacy_assign',
        after: {
          warehouse_id: input.warehouse_id,
          batches: input.batches.map((b) => ({ batch_number: b.batch_number, qty: b.qty, expiry_date: b.expiry_date })),
        },
      });
    });

    this.persist();
    return this.listItemBatches({ itemId: input.item_id, warehouseId: input.warehouse_id });
  }
}
