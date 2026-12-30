"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MastersDal = void 0;
const fiscalYear_1 = require("../../shared/fiscalYear");
const gst_1 = require("../../shared/gst");
const money_1 = require("../../shared/money");
const sqlHelpers_1 = require("./sqlHelpers");
function mapPartyRow(r) {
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
        opening_balance: (0, money_1.fromPaise)(r.opening_balance_paise),
        balance_type: r.balance_type,
        opening_date: r.opening_date ?? '',
        current_balance: (0, money_1.fromPaise)(r.current_balance_paise),
        credit_limit: (0, money_1.fromPaise)(r.credit_limit_paise),
        credit_limit_enabled: r.credit_limit_enabled === 1,
        default_payment_terms: (r.default_payment_terms ?? ''),
        custom_fields_json: r.custom_fields_json ?? '{}',
        created_at: r.created_at,
    };
}
function mapItemRow(r) {
    return {
        id: r.id,
        type: r.type,
        name: r.name,
        sku: r.sku,
        hsn_sac: r.hsn_sac,
        category_id: r.category_id,
        category_name: r.category_name,
        unit: r.unit,
        sale_price: (0, money_1.fromPaise)(r.sale_price_paise),
        purchase_price: (0, money_1.fromPaise)(r.purchase_price_paise),
        avg_cost: (0, money_1.fromMicros)(r.avg_cost_micros ?? 0),
        price_tax_mode: r.price_tax_mode ?? 'without_tax',
        sale_discount_percent: r.sale_discount_percent ?? 0,
        tax_rate_id: r.tax_rate_id,
        tax_rate_name: r.tax_rate_name,
        tax_rate_percent: r.tax_rate_percent,
        opening_stock: (0, money_1.fromMilli)(r.opening_stock_milli),
        current_stock: (0, money_1.fromMilli)(r.current_stock_milli),
        min_stock: (0, money_1.fromMilli)(r.min_stock_milli),
        location: r.location ?? '',
        track_batch_expiry: r.track_batch_expiry === 1,
        tax_classification: (r.tax_classification ?? 'taxable'),
        cess_mode: (r.cess_mode ?? 'none'),
        cess_rate_percent: r.cess_rate_percent ?? 0,
        cess_per_unit: (0, money_1.fromPaise)(r.cess_per_unit_paise ?? 0),
        created_at: r.created_at,
    };
}
function localTodayYmd() {
    const now = new Date();
    return (0, fiscalYear_1.formatLocalYmd)(now.getFullYear(), now.getMonth() + 1, now.getDate());
}
function validateYmdDate(dateStr, label) {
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
class MastersDal {
    getDb;
    persist;
    inventory;
    journal;
    constructor(getDb, persist, inventory, journal) {
        this.getDb = getDb;
        this.persist = persist;
        this.inventory = inventory;
        this.journal = journal;
    }
    listTaxRates() {
        const rows = (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM tax_rates ORDER BY rate_percent ASC, id ASC');
        return rows.map((r) => ({ ...r, is_default: r.is_default === 1 }));
    }
    createTaxRate(input) {
        const name = input.name.trim();
        if (!name)
            throw new Error('Tax rate name is required.');
        const rate = Number(input.rate_percent);
        if (Number.isNaN(rate) || rate < 0 || rate > 100) {
            throw new Error('Tax rate percent must be between 0 and 100.');
        }
        const db = this.getDb();
        const half = Math.round((rate / 2) * 1000) / 1000;
        db.run(`INSERT INTO tax_rates (name, rate_percent, cgst_percent, sgst_percent, igst_percent, is_default)
       VALUES (?, ?, ?, ?, ?, 0)`, [name, rate, half, half, rate]);
        const id = (0, sqlHelpers_1.lastInsertId)(db);
        this.persist();
        const created = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM tax_rates WHERE id = ?', [id]);
        return { ...created, is_default: created.is_default === 1 };
    }
    listParties() {
        return (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM parties ORDER BY name COLLATE NOCASE ASC').map(mapPartyRow);
    }
    saveParty(input) {
        const name = input.name.trim();
        if (!name)
            throw new Error('Party name is required.');
        const gstin = input.gstin?.trim().toUpperCase() ?? '';
        if (gstin) {
            if (!/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) {
                throw new Error('GSTIN must be 15 alphanumeric characters starting with a 2-digit state code.');
            }
            if (!(0, gst_1.getStateByCode)(gstin.slice(0, 2))) {
                throw new Error(`Unsupported GST state code "${gstin.slice(0, 2)}".`);
            }
        }
        const db = this.getDb();
        const openingPaise = (0, money_1.toPaise)(Number(input.opening_balance ?? 0));
        const balanceType = input.balance_type ?? 'receivable';
        const creditLimitEnabled = input.credit_limit_enabled ?? Number(input.credit_limit ?? 0) > 0;
        const creditLimitPaise = creditLimitEnabled ? (0, money_1.toPaise)(Number(input.credit_limit ?? 0)) : 0;
        const gstType = input.gst_type ?? 'unregistered';
        const shippingAddress = input.shipping_address?.trim() ?? '';
        const openingDate = input.opening_date?.trim()
            ? validateYmdDate(input.opening_date, 'Opening date')
            : '';
        const customFieldsJson = input.custom_fields_json ?? '{}';
        let partyId = input.id;
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            if (partyId) {
                const existing = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM parties WHERE id = ?', [partyId]);
                if (!existing)
                    throw new Error(`Party ${partyId} not found.`);
                const deltaOpening = openingPaise - existing.opening_balance_paise;
                const nextBalance = existing.balance_type === balanceType
                    ? existing.current_balance_paise + deltaOpening
                    : existing.current_balance_paise - existing.opening_balance_paise + openingPaise;
                db.run(`UPDATE parties
           SET name = ?, type = ?, phone = ?, email = ?, gstin = ?, gst_type = ?, state_code = ?,
               address = ?, shipping_address = ?, opening_balance_paise = ?, balance_type = ?,
               opening_date = ?, current_balance_paise = ?, credit_limit_paise = ?,
               credit_limit_enabled = ?, default_payment_terms = ?, custom_fields_json = ?
           WHERE id = ?`, [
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
                ]);
                if (existing.balance_type !== balanceType) {
                    const obDate = openingDate || localTodayYmd();
                    const obEqAcc = this.journal.getAccountIdByName('Opening Balance Equity');
                    const arAcc = this.journal.getAccountIdByName('Accounts Receivable');
                    const apAcc = this.journal.getAccountIdByName('Accounts Payable');
                    const lines = [];
                    let netObEqCredit = 0;
                    // Reverse previous opening balance out of old control account
                    if (existing.opening_balance_paise > 0) {
                        if (existing.balance_type === 'receivable') {
                            lines.push({ account_id: arAcc, party_id: partyId, debit_paise: 0, credit_paise: existing.opening_balance_paise });
                            netObEqCredit -= existing.opening_balance_paise;
                        }
                        else {
                            lines.push({ account_id: apAcc, party_id: partyId, debit_paise: existing.opening_balance_paise, credit_paise: 0 });
                            netObEqCredit += existing.opening_balance_paise;
                        }
                    }
                    // Post new opening balance into new control account
                    if (openingPaise > 0) {
                        if (balanceType === 'receivable') {
                            lines.push({ account_id: arAcc, party_id: partyId, debit_paise: openingPaise, credit_paise: 0 });
                            netObEqCredit += openingPaise;
                        }
                        else {
                            lines.push({ account_id: apAcc, party_id: partyId, debit_paise: 0, credit_paise: openingPaise });
                            netObEqCredit -= openingPaise;
                        }
                    }
                    if (netObEqCredit > 0) {
                        lines.push({ account_id: obEqAcc, debit_paise: 0, credit_paise: netObEqCredit });
                    }
                    else if (netObEqCredit < 0) {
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
                }
                else {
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
                            lines: signedDelta > 0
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
            }
            else {
                db.run(`INSERT INTO parties (
            name, type, phone, email, gstin, gst_type, state_code, address, shipping_address,
            opening_balance_paise, balance_type, opening_date, current_balance_paise,
            credit_limit_paise, credit_limit_enabled, default_payment_terms, custom_fields_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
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
                ]);
                partyId = (0, sqlHelpers_1.lastInsertId)(db);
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
                    }
                    else {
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
        return mapPartyRow((0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM parties WHERE id = ?', [partyId]));
    }
    deleteParty(partyId) {
        const db = this.getDb();
        const used = (0, sqlHelpers_1.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM transactions WHERE party_id = ?', [partyId]);
        if (used && used.cnt > 0) {
            throw new Error('Cannot delete a party with existing transactions.');
        }
        db.run('DELETE FROM parties WHERE id = ?', [partyId]);
        this.persist();
    }
    getPartyLedger(partyId) {
        const rows = (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM ledger_entries WHERE party_id = ? ORDER BY entry_date ASC, id ASC', [partyId]);
        return rows.map((r) => ({
            id: r.id,
            account_id: r.account_id,
            party_id: r.party_id,
            transaction_id: r.transaction_id,
            entry_date: r.entry_date,
            debit: (0, money_1.fromPaise)(r.debit_paise),
            credit: (0, money_1.fromPaise)(r.credit_paise),
            narration: r.narration,
        }));
    }
    listCategories() {
        return (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM item_categories ORDER BY name COLLATE NOCASE ASC');
    }
    createCategory(name) {
        const trimmed = name.trim();
        if (!trimmed)
            throw new Error('Category name is required.');
        const db = this.getDb();
        db.run('INSERT INTO item_categories (name) VALUES (?)', [trimmed]);
        const id = (0, sqlHelpers_1.lastInsertId)(db);
        this.persist();
        return (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM item_categories WHERE id = ?', [id]);
    }
    listItems() {
        return (0, sqlHelpers_1.queryAll)(this.getDb(), `SELECT i.*, c.name AS category_name, t.name AS tax_rate_name, t.rate_percent AS tax_rate_percent
       FROM items i
       LEFT JOIN item_categories c ON c.id = i.category_id
       LEFT JOIN tax_rates t ON t.id = i.tax_rate_id
       ORDER BY i.name COLLATE NOCASE ASC`).map(mapItemRow);
    }
    getItemById(itemId) {
        const item = (0, sqlHelpers_1.queryOne)(this.getDb(), `SELECT i.*, c.name AS category_name, t.name AS tax_rate_name, t.rate_percent AS tax_rate_percent
       FROM items i
       LEFT JOIN item_categories c ON c.id = i.category_id
       LEFT JOIN tax_rates t ON t.id = i.tax_rate_id
       WHERE i.id = ?`, [itemId]);
        if (!item)
            throw new Error(`Item ${itemId} not found.`);
        return mapItemRow(item);
    }
    assignItemCode() {
        const db = this.getDb();
        const row = (0, sqlHelpers_1.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM items');
        let n = (row?.cnt ?? 0) + 1;
        let code = `ITM-${String(n).padStart(4, '0')}`;
        while ((0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM items WHERE LOWER(sku) = LOWER(?) LIMIT 1', [code])) {
            n += 1;
            code = `ITM-${String(n).padStart(4, '0')}`;
        }
        return code;
    }
    saveItem(input) {
        const name = input.name.trim();
        if (!name)
            throw new Error('Item name is required.');
        const db = this.getDb();
        const sku = input.sku?.trim() ?? '';
        const hsnSac = input.hsn_sac?.trim() ?? '';
        if (hsnSac) {
            const hsnCheck = (0, gst_1.validateHsnSac)(hsnSac, input.type, 4);
            if (!hsnCheck.valid) {
                throw new Error(hsnCheck.error);
            }
        }
        const taxClassification = input.tax_classification ?? 'taxable';
        const cessMode = input.cess_mode ?? 'none';
        const cessRatePercent = Number(input.cess_rate_percent ?? 0);
        const cessPerUnitPaise = (0, money_1.toPaise)(Number(input.cess_per_unit ?? 0));
        if (sku) {
            const dup = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM items WHERE LOWER(sku) = LOWER(?) AND id != ? LIMIT 1', [sku, input.id ?? 0]);
            if (dup) {
                throw new Error(`Item code "${sku}" already exists.`);
            }
        }
        const salePricePaise = (0, money_1.toPaise)(Number(input.sale_price ?? 0));
        const purchasePricePaise = (0, money_1.toPaise)(Number(input.purchase_price ?? 0));
        const purchaseMicros = (0, money_1.toMicros)(Number(input.purchase_price ?? 0));
        const priceTaxMode = input.price_tax_mode ?? 'without_tax';
        const saleDiscountPercent = Number(input.sale_discount_percent ?? 0);
        const location = input.location?.trim() ?? '';
        const openingStockMilli = input.type === 'product' ? (0, money_1.toMilli)(Number(input.opening_stock ?? 0)) : 0;
        const minStockMilli = input.type === 'product' ? (0, money_1.toMilli)(Number(input.min_stock ?? 0)) : 0;
        const openingDate = input.opening_date?.trim()
            ? validateYmdDate(input.opening_date, 'Opening stock date')
            : localTodayYmd();
        let itemId = input.id;
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            if (itemId) {
                const existing = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM items WHERE id = ?', [itemId]);
                if (!existing)
                    throw new Error(`Item ${itemId} not found.`);
                const deltaOpeningMilli = input.type === 'product' ? openingStockMilli - existing.opening_stock_milli : 0;
                db.run(`UPDATE items
           SET type = ?, name = ?, sku = ?, hsn_sac = ?, category_id = ?, unit = ?,
               sale_price_paise = ?, purchase_price_paise = ?, price_tax_mode = ?,
               sale_discount_percent = ?, tax_rate_id = ?,
               opening_stock_milli = ?, min_stock_milli = ?, location = ?,
               track_batch_expiry = ?, tax_classification = ?,
               cess_mode = ?, cess_rate_percent = ?, cess_per_unit_paise = ?
           WHERE id = ?`, [
                    input.type,
                    name,
                    sku,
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
                ]);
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
                    const valPaise = (0, money_1.computeCogsPaise)(Math.abs(deltaOpeningMilli), purchaseMicros || existing.avg_cost_micros);
                    if (valPaise > 0) {
                        const invAcc = this.journal.getAccountIdByName('Inventory Asset');
                        const obEqAcc = this.journal.getAccountIdByName('Opening Balance Equity');
                        this.journal.postJournalBatch({
                            entry_date: openingDate,
                            source_type: 'opening_balance',
                            source_id: itemId,
                            narration: `Opening Stock Adjustment: ${name}`,
                            lines: deltaOpeningMilli > 0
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
            }
            else {
                db.run(`INSERT INTO items (
            type, name, sku, hsn_sac, category_id, unit, sale_price_paise, purchase_price_paise,
            avg_cost_micros, price_tax_mode, sale_discount_percent, tax_rate_id,
            opening_stock_milli, current_stock_milli, min_stock_milli, location, track_batch_expiry, tax_classification,
            cess_mode, cess_rate_percent, cess_per_unit_paise
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`, [
                    input.type,
                    name,
                    sku,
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
                ]);
                itemId = (0, sqlHelpers_1.lastInsertId)(db);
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
                    const valPaise = (0, money_1.computeCogsPaise)(Math.abs(openingStockMilli), purchaseMicros);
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
        return this.getItemById(itemId);
    }
    deleteItem(itemId) {
        const db = this.getDb();
        const used = (0, sqlHelpers_1.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM transaction_items WHERE item_id = ?', [itemId]);
        if (used && used.cnt > 0) {
            throw new Error('Cannot delete an item referenced in transactions.');
        }
        const nonOpeningMv = (0, sqlHelpers_1.queryOne)(db, "SELECT COUNT(*) AS cnt FROM stock_movements WHERE item_id = ? AND source_event_key NOT LIKE 'opening:%'", [itemId]);
        if (nonOpeningMv && nonOpeningMv.cnt > 0) {
            throw new Error('Cannot delete an item with stock movement history.');
        }
        db.run('DELETE FROM items WHERE id = ?', [itemId]);
        this.persist();
    }
    adjustStock(input) {
        const deltaMilli = (0, money_1.toMilli)(Number(input.qty_delta));
        if (!deltaMilli || Number.isNaN(deltaMilli)) {
            throw new Error('Adjustment quantity must be non-zero.');
        }
        const reason = input.reason.trim() || 'Manual Stock Adjustment';
        const movementDate = input.movement_date || new Date().toISOString().slice(0, 10);
        const db = this.getDb();
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            const existing = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM items WHERE id = ?', [input.item_id]);
            if (!existing)
                throw new Error(`Item ${input.item_id} not found.`);
            if (existing.type !== 'product') {
                throw new Error('Stock adjustments only apply to products.');
            }
            const costMicros = input.unit_cost !== undefined
                ? (0, money_1.toMicros)(Number(input.unit_cost))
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
            const valPaise = (0, money_1.computeCogsPaise)(Math.abs(deltaMilli), costMicros);
            if (valPaise > 0) {
                const invAcc = this.journal.getAccountIdByName('Inventory Asset');
                const adjAcc = this.journal.getAccountIdByName('Inventory Adjustment');
                this.journal.postJournalBatch({
                    entry_date: movementDate,
                    source_type: 'stock_adjustment',
                    source_id: input.item_id,
                    narration: `${reason}: ${existing.name}`,
                    lines: deltaMilli > 0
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
    getStockMovements(itemId) {
        const rows = (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM stock_movements WHERE item_id = ? ORDER BY movement_date DESC, id DESC', [itemId]);
        return rows.map((r) => ({
            id: r.id,
            item_id: r.item_id,
            transaction_id: r.transaction_id,
            qty_delta: (0, money_1.fromMilli)(r.qty_delta_milli),
            unit_cost: (0, money_1.fromMicros)(r.unit_cost_micros),
            movement_date: r.movement_date,
            reason: r.reason,
        }));
    }
}
exports.MastersDal = MastersDal;
