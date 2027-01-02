"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ImportDal = void 0;
const gst_1 = require("../../shared/gst");
const money_1 = require("../../shared/money");
const sqlHelpers_1 = require("./sqlHelpers");
function parseFiniteNum(raw, label, allowNegative = false) {
    const s = raw.trim().replace(/,/g, '');
    if (!s)
        return 0;
    const n = Number(s);
    if (!Number.isFinite(n)) {
        throw new Error(`${label} "${raw}" is not a valid number.`);
    }
    if (!allowNegative && n < 0) {
        throw new Error(`${label} cannot be negative.`);
    }
    return n;
}
function validateYmd(raw, label) {
    const s = raw.trim();
    if (!s)
        return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        throw new Error(`${label} "${s}" must be in YYYY-MM-DD format.`);
    }
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
        throw new Error(`${label} "${s}" is not a valid calendar date.`);
    }
    return s;
}
function resolveStateCode(rawState) {
    const s = rawState.trim();
    if (!s)
        return '';
    if (/^\d{2}$/.test(s)) {
        const found = gst_1.INDIAN_STATES.find((st) => st.code === s);
        if (!found)
            throw new Error(`Invalid Indian state code "${s}".`);
        return found.code;
    }
    const byName = gst_1.INDIAN_STATES.find((st) => st.name.toLowerCase() === s.toLowerCase());
    if (!byName)
        throw new Error(`Unknown state "${s}".`);
    return byName.code;
}
class ImportDal {
    getDb;
    runAtomicBatch;
    masters;
    payments;
    inventory;
    journal;
    constructor(getDb, runAtomicBatch, masters, payments, inventory, journal) {
        this.getDb = getDb;
        this.runAtomicBatch = runAtomicBatch;
        this.masters = masters;
        this.payments = payments;
        this.inventory = inventory;
        this.journal = journal;
    }
    cell(row, mapping, field) {
        const header = mapping[field];
        if (!header)
            return '';
        return (row[header] ?? '').trim();
    }
    validateImportRows(params) {
        const { entityType, rows, mapping } = params;
        const db = this.getDb();
        const existingParties = this.masters.listParties();
        const existingItems = this.masters.listItems();
        const taxRates = this.masters.listTaxRates();
        const warehouses = this.inventory.listWarehouses(false);
        const defaultWh = warehouses.find((w) => w.is_default) ?? warehouses[0];
        const bankAccounts = this.payments.listBankAccounts();
        const seenPartyNames = new Set();
        const seenPartyGstins = new Set();
        const seenItemNames = new Set();
        const seenItemSkus = new Set();
        const seenObKeys = new Set();
        const out = [];
        let validRows = 0;
        let invalidRows = 0;
        let duplicateRows = 0;
        for (let idx = 0; idx < rows.length; idx++) {
            const row = rows[idx];
            const rowNumber = idx + 2; // 1-indexed header + row
            const errors = [];
            let duplicateOf;
            let normalized = {};
            try {
                if (entityType === 'parties') {
                    const name = this.cell(row, mapping, 'name');
                    if (!name)
                        errors.push('Party name is required.');
                    const rawType = (this.cell(row, mapping, 'type') || 'customer').toLowerCase();
                    let type = 'customer';
                    if (rawType === 'supplier' || rawType === 'both' || rawType === 'customer') {
                        type = rawType;
                    }
                    else {
                        errors.push(`Invalid party type "${rawType}" (use customer, supplier, or both).`);
                    }
                    const gstinRaw = this.cell(row, mapping, 'gstin').toUpperCase();
                    let gstin = '';
                    if (gstinRaw) {
                        const gRes = (0, gst_1.validateGstin)(gstinRaw);
                        if (!gRes.valid)
                            errors.push(gRes.error || `Invalid GSTIN "${gstinRaw}".`);
                        else
                            gstin = gstinRaw;
                    }
                    let stateCode = '';
                    const rawState = this.cell(row, mapping, 'state');
                    if (rawState) {
                        try {
                            stateCode = resolveStateCode(rawState);
                        }
                        catch (e) {
                            errors.push(e.message);
                        }
                    }
                    else if (gstin) {
                        stateCode = gstin.slice(0, 2);
                    }
                    let creditLimit = 0;
                    try {
                        creditLimit = parseFiniteNum(this.cell(row, mapping, 'credit_limit'), 'Credit limit');
                    }
                    catch (e) {
                        errors.push(e.message);
                    }
                    let openingBalance = 0;
                    try {
                        openingBalance = parseFiniteNum(this.cell(row, mapping, 'opening_balance'), 'Opening balance');
                    }
                    catch (e) {
                        errors.push(e.message);
                    }
                    const rawBalType = this.cell(row, mapping, 'balance_type').toLowerCase();
                    const balanceType = rawBalType === 'payable'
                        ? 'payable'
                        : rawBalType === 'receivable'
                            ? 'receivable'
                            : type === 'supplier'
                                ? 'payable'
                                : 'receivable';
                    if (rawBalType && rawBalType !== 'receivable' && rawBalType !== 'payable') {
                        errors.push(`Invalid balance type "${rawBalType}" (use receivable or payable).`);
                    }
                    let openingDate = '';
                    try {
                        openingDate = validateYmd(this.cell(row, mapping, 'opening_date'), 'Opening date');
                        if (openingBalance > 0 && openingDate) {
                            this.journal.assertDateNotLocked(openingDate);
                        }
                    }
                    catch (e) {
                        errors.push(e.message);
                    }
                    const gstType = gstin ? 'regular' : 'unregistered';
                    // Duplicate detection (DB + intra-file) with ambiguous match guard
                    const partyMatches = existingParties.filter((p) => p.name.toLowerCase() === name.toLowerCase() ||
                        (gstin && p.gstin && p.gstin.toUpperCase() === gstin));
                    const existingMatch = partyMatches[0];
                    if (partyMatches.length > 1) {
                        errors.push(`Ambiguous party match: "${name}" / "${gstin}" matches ${partyMatches.length} existing parties.`);
                    }
                    else if (existingMatch) {
                        duplicateOf = `Existing party #${existingMatch.id} (${existingMatch.name})`;
                    }
                    else if (name && seenPartyNames.has(name.toLowerCase())) {
                        duplicateOf = `Duplicate name in file (${name})`;
                    }
                    else if (gstin && seenPartyGstins.has(gstin)) {
                        duplicateOf = `Duplicate GSTIN in file (${gstin})`;
                    }
                    if (name)
                        seenPartyNames.add(name.toLowerCase());
                    if (gstin)
                        seenPartyGstins.add(gstin);
                    normalized = {
                        existingId: existingMatch?.id ?? null,
                        name,
                        type,
                        phone: this.cell(row, mapping, 'phone'),
                        email: this.cell(row, mapping, 'email'),
                        gstin,
                        gst_type: gstType,
                        state_code: stateCode,
                        address: this.cell(row, mapping, 'address'),
                        shipping_address: this.cell(row, mapping, 'shipping_address'),
                        credit_limit: creditLimit,
                        credit_limit_enabled: creditLimit > 0,
                        opening_balance: openingBalance,
                        balance_type: balanceType,
                        opening_date: openingDate,
                    };
                }
                else if (entityType === 'items') {
                    const name = this.cell(row, mapping, 'name');
                    if (!name)
                        errors.push('Item name is required.');
                    const rawType = (this.cell(row, mapping, 'type') || 'product').toLowerCase();
                    let type = 'product';
                    if (rawType === 'service' || rawType === 'product') {
                        type = rawType;
                    }
                    else {
                        errors.push(`Invalid item type "${rawType}" (use product or service).`);
                    }
                    const sku = this.cell(row, mapping, 'sku');
                    const barcode = this.cell(row, mapping, 'barcode');
                    const description = this.cell(row, mapping, 'description');
                    const hsnSac = this.cell(row, mapping, 'hsn_sac');
                    if (hsnSac) {
                        const hRes = (0, gst_1.validateHsnSac)(hsnSac, type);
                        if (!hRes.valid)
                            errors.push(hRes.error || `Invalid HSN/SAC "${hsnSac}".`);
                    }
                    const unit = this.cell(row, mapping, 'unit') || (type === 'service' ? 'NOS' : 'PCS');
                    let taxRateId = null;
                    const rawTax = this.cell(row, mapping, 'tax_rate');
                    if (rawTax) {
                        const numMatch = rawTax.replace(/%/g, '').trim();
                        const pct = Number(numMatch);
                        const matchedTax = taxRates.find((t) => t.name.toLowerCase() === rawTax.toLowerCase() ||
                            (Number.isFinite(pct) && t.rate_percent === pct));
                        if (!matchedTax) {
                            errors.push(`Invalid or unknown tax rate "${rawTax}".`);
                        }
                        else {
                            taxRateId = matchedTax.id;
                        }
                    }
                    let purchasePrice = 0;
                    let salePrice = 0;
                    let openingStock = 0;
                    let openingValue = 0;
                    try {
                        purchasePrice = parseFiniteNum(this.cell(row, mapping, 'purchase_price'), 'Purchase price');
                        salePrice = parseFiniteNum(this.cell(row, mapping, 'sale_price'), 'Selling price');
                        openingStock = parseFiniteNum(this.cell(row, mapping, 'opening_stock'), 'Opening stock');
                        openingValue = parseFiniteNum(this.cell(row, mapping, 'opening_stock_value'), 'Opening stock value');
                    }
                    catch (e) {
                        errors.push(e.message);
                    }
                    if (type === 'service' && openingStock > 0) {
                        errors.push('Service items cannot have opening stock.');
                    }
                    let openingDate = '';
                    try {
                        openingDate = validateYmd(this.cell(row, mapping, 'opening_date'), 'Opening date');
                        if (openingStock > 0 && openingDate) {
                            this.journal.assertDateNotLocked(openingDate);
                        }
                    }
                    catch (e) {
                        errors.push(e.message);
                    }
                    let warehouseId = defaultWh?.id;
                    const rawWh = this.cell(row, mapping, 'warehouse');
                    if (rawWh) {
                        const wh = warehouses.find((w) => w.name.toLowerCase() === rawWh.toLowerCase() || w.code.toLowerCase() === rawWh.toLowerCase());
                        if (!wh)
                            errors.push(`Unknown warehouse "${rawWh}".`);
                        else
                            warehouseId = wh.id;
                    }
                    const itemMatches = existingItems.filter((it) => it.name.toLowerCase() === name.toLowerCase() ||
                        (sku && it.sku && it.sku.toLowerCase() === sku.toLowerCase()) ||
                        (barcode && it.barcode && it.barcode.toLowerCase() === barcode.toLowerCase()));
                    const existingMatch = itemMatches[0];
                    if (itemMatches.length > 1) {
                        errors.push(`Ambiguous item match: "${name}" / "${sku}" / "${barcode}" matches ${itemMatches.length} existing items.`);
                    }
                    else if (existingMatch) {
                        duplicateOf = `Existing item #${existingMatch.id} (${existingMatch.name})`;
                    }
                    else if (name && seenItemNames.has(name.toLowerCase())) {
                        duplicateOf = `Duplicate item name in file (${name})`;
                    }
                    else if (sku && seenItemSkus.has(sku.toLowerCase())) {
                        duplicateOf = `Duplicate SKU in file (${sku})`;
                    }
                    if (name)
                        seenItemNames.add(name.toLowerCase());
                    if (sku)
                        seenItemSkus.add(sku.toLowerCase());
                    normalized = {
                        existingId: existingMatch?.id ?? null,
                        type,
                        name,
                        sku,
                        barcode,
                        description,
                        hsn_sac: hsnSac,
                        unit,
                        tax_rate_id: taxRateId,
                        purchase_price: purchasePrice,
                        sale_price: salePrice,
                        opening_stock: openingStock,
                        opening_stock_value: openingValue > 0 ? openingValue : openingStock * purchasePrice,
                        opening_date: openingDate,
                        opening_warehouse_id: warehouseId,
                    };
                }
                else {
                    // opening_balances
                    const entryType = this.cell(row, mapping, 'entry_type').toLowerCase();
                    const name = this.cell(row, mapping, 'name');
                    let amount = 0;
                    let qty = 0;
                    let asOfDate = '';
                    try {
                        amount = parseFiniteNum(this.cell(row, mapping, 'amount'), 'Amount');
                        qty = parseFiniteNum(this.cell(row, mapping, 'qty'), 'Quantity');
                        asOfDate = validateYmd(this.cell(row, mapping, 'as_of_date'), 'As-of date');
                        if (asOfDate)
                            this.journal.assertDateNotLocked(asOfDate);
                    }
                    catch (e) {
                        errors.push(e.message);
                    }
                    if (amount <= 0)
                        errors.push('Opening balance amount must be greater than zero.');
                    const validKinds = ['customer_receivable', 'supplier_payable', 'cash', 'bank', 'inventory'];
                    if (!validKinds.includes(entryType)) {
                        errors.push(`Invalid entry_type "${entryType}" (use ${validKinds.join(', ')}).`);
                    }
                    const obKey = `${entryType}:${name.toLowerCase()}:${asOfDate}`;
                    if (seenObKeys.has(obKey)) {
                        duplicateOf = `Duplicate opening balance entry in file (${obKey})`;
                    }
                    seenObKeys.add(obKey);
                    if (entryType === 'cash') {
                        const narration = `Imported opening cash balance (${asOfDate || 'default'})`;
                        const exists = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM journal_entries WHERE source_type = 'opening_balance' AND narration = ?", [narration]);
                        if (exists)
                            duplicateOf = `Opening cash already posted (${asOfDate || 'default'})`;
                    }
                    else if (entryType === 'bank') {
                        if (!name)
                            errors.push('Bank account name is required.');
                        const existingBank = bankAccounts.find((b) => b.account_name.toLowerCase() === name.toLowerCase());
                        if (existingBank) {
                            const narration = `Imported opening bank balance for ${existingBank.account_name} (${asOfDate || 'default'})`;
                            const exists = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM journal_entries WHERE source_type = 'opening_balance' AND source_id = ? AND narration = ?", [existingBank.id, narration]);
                            if (exists)
                                duplicateOf = `Opening bank balance already posted (${name})`;
                        }
                    }
                    else if (entryType === 'customer_receivable' || entryType === 'supplier_payable') {
                        if (!name)
                            errors.push('Party name is required.');
                        const p = existingParties.find((x) => x.name.toLowerCase() === name.toLowerCase());
                        if (p && p.opening_balance > 0) {
                            duplicateOf = `Party "${p.name}" already has an opening balance of ${p.opening_balance}`;
                        }
                    }
                    else if (entryType === 'inventory') {
                        if (!name)
                            errors.push('Item name is required.');
                        if (qty <= 0)
                            errors.push('Opening inventory quantity must be greater than zero.');
                        const it = existingItems.find((x) => x.name.toLowerCase() === name.toLowerCase());
                        if (it && it.opening_stock > 0) {
                            duplicateOf = `Item "${it.name}" already has opening stock of ${it.opening_stock}`;
                        }
                    }
                    let warehouseId = defaultWh?.id;
                    const rawWh = this.cell(row, mapping, 'warehouse');
                    if (rawWh) {
                        const wh = warehouses.find((w) => w.name.toLowerCase() === rawWh.toLowerCase() || w.code.toLowerCase() === rawWh.toLowerCase());
                        if (!wh)
                            errors.push(`Unknown warehouse "${rawWh}".`);
                        else
                            warehouseId = wh.id;
                    }
                    normalized = {
                        entryType,
                        name,
                        amount,
                        qty,
                        asOfDate,
                        warehouseId,
                    };
                }
            }
            catch (err) {
                errors.push(err instanceof Error ? err.message : 'Unexpected validation error.');
            }
            if (errors.length > 0) {
                invalidRows++;
                out.push({ rowNumber, status: 'invalid', errors, normalized });
            }
            else if (duplicateOf) {
                duplicateRows++;
                out.push({ rowNumber, status: 'duplicate', errors: [], duplicateOf, normalized });
            }
            else {
                validRows++;
                out.push({ rowNumber, status: 'valid', errors: [], normalized });
            }
        }
        return {
            totalRows: rows.length,
            validRows,
            invalidRows,
            duplicateRows,
            rows: out,
        };
    }
    executeImport(params) {
        const preview = this.validateImportRows(params);
        if (preview.invalidRows > 0) {
            throw new Error(`Import aborted: ${preview.invalidRows} invalid row(s) detected. Fix or remove invalid rows before importing.`);
        }
        let importedRows = 0;
        let updatedRows = 0;
        let skippedRows = 0;
        const errors = [];
        this.runAtomicBatch(() => {
            for (const item of preview.rows) {
                const n = item.normalized;
                if (item.status === 'duplicate') {
                    if (params.duplicateStrategy !== 'update_safe' || !n.existingId) {
                        skippedRows++;
                        continue;
                    }
                    if (params.entityType === 'parties') {
                        const existing = this.masters.listParties().find((p) => p.id === n.existingId);
                        if (!existing) {
                            skippedRows++;
                            continue;
                        }
                        // Safe update: never overwrite existing opening_balance, balance_type, or current_balance
                        this.masters.saveParty({
                            id: existing.id,
                            name: existing.name,
                            type: n.type,
                            phone: n.phone || existing.phone,
                            email: n.email || existing.email,
                            gstin: n.gstin || existing.gstin,
                            gst_type: (n.gstin ? 'regular' : existing.gst_type),
                            state_code: n.state_code || existing.state_code,
                            address: n.address || existing.address,
                            shipping_address: n.shipping_address || existing.shipping_address,
                            credit_limit: existing.credit_limit,
                            credit_limit_enabled: existing.credit_limit_enabled,
                            opening_balance: existing.opening_balance,
                            balance_type: existing.balance_type,
                            opening_date: existing.opening_date,
                        });
                        updatedRows++;
                        continue;
                    }
                    if (params.entityType === 'items') {
                        const existing = this.masters.listItems().find((it) => it.id === n.existingId);
                        if (!existing) {
                            skippedRows++;
                            continue;
                        }
                        // Safe update: never overwrite existing opening_stock or current_stock
                        this.masters.saveItem({
                            id: existing.id,
                            type: existing.type,
                            name: existing.name,
                            sku: n.sku || existing.sku,
                            barcode: n.barcode || existing.barcode,
                            description: n.description || existing.description,
                            hsn_sac: n.hsn_sac || existing.hsn_sac,
                            unit: n.unit || existing.unit,
                            tax_rate_id: n.tax_rate_id ?? existing.tax_rate_id,
                            purchase_price: n.purchase_price > 0 ? n.purchase_price : existing.purchase_price,
                            sale_price: n.sale_price > 0 ? n.sale_price : existing.sale_price,
                            opening_stock: existing.opening_stock,
                        });
                        updatedRows++;
                        continue;
                    }
                    skippedRows++;
                    continue;
                }
                // Valid new row
                if (params.entityType === 'parties') {
                    this.masters.saveParty({
                        name: n.name,
                        type: n.type,
                        phone: n.phone,
                        email: n.email,
                        gstin: n.gstin,
                        gst_type: n.gst_type,
                        state_code: n.state_code,
                        address: n.address,
                        shipping_address: n.shipping_address,
                        credit_limit: n.credit_limit,
                        credit_limit_enabled: n.credit_limit_enabled,
                        opening_balance: n.opening_balance,
                        balance_type: n.balance_type,
                        opening_date: n.opening_date || undefined,
                    });
                    importedRows++;
                }
                else if (params.entityType === 'items') {
                    const openStock = n.opening_stock;
                    const openVal = n.opening_stock_value;
                    const purPrice = n.purchase_price;
                    const effectivePurPrice = openStock > 0 && openVal > 0 && purPrice === 0
                        ? Number((openVal / openStock).toFixed(2))
                        : purPrice;
                    this.masters.saveItem({
                        type: n.type,
                        name: n.name,
                        sku: n.sku,
                        barcode: n.barcode,
                        description: n.description,
                        hsn_sac: n.hsn_sac,
                        unit: n.unit,
                        tax_rate_id: n.tax_rate_id,
                        purchase_price: effectivePurPrice,
                        sale_price: n.sale_price,
                        opening_stock: openStock,
                        opening_date: n.opening_date || undefined,
                        opening_warehouse_id: n.opening_warehouse_id,
                    });
                    importedRows++;
                }
                else {
                    // opening_balances
                    const entryType = n.entryType;
                    const name = n.name;
                    const amount = n.amount;
                    const qty = n.qty;
                    const asOfDate = n.asOfDate || new Date().toISOString().slice(0, 10);
                    const warehouseId = n.warehouseId;
                    if (entryType === 'customer_receivable' || entryType === 'supplier_payable') {
                        const existing = this.masters.listParties().find((p) => p.name.toLowerCase() === name.toLowerCase());
                        if (existing) {
                            this.masters.saveParty({
                                id: existing.id,
                                name: existing.name,
                                type: existing.type,
                                phone: existing.phone,
                                email: existing.email,
                                gstin: existing.gstin,
                                gst_type: existing.gst_type,
                                state_code: existing.state_code,
                                address: existing.address,
                                shipping_address: existing.shipping_address,
                                opening_balance: amount,
                                balance_type: entryType === 'customer_receivable' ? 'receivable' : 'payable',
                                opening_date: asOfDate,
                            });
                        }
                        else {
                            this.masters.saveParty({
                                name,
                                type: entryType === 'customer_receivable' ? 'customer' : 'supplier',
                                opening_balance: amount,
                                balance_type: entryType === 'customer_receivable' ? 'receivable' : 'payable',
                                opening_date: asOfDate,
                            });
                        }
                    }
                    else if (entryType === 'inventory') {
                        const existing = this.masters.listItems().find((it) => it.name.toLowerCase() === name.toLowerCase());
                        if (existing) {
                            this.masters.saveItem({
                                id: existing.id,
                                type: 'product',
                                name: existing.name,
                                unit: existing.unit,
                                tax_rate_id: existing.tax_rate_id,
                                purchase_price: qty > 0 ? Number((amount / qty).toFixed(2)) : existing.purchase_price,
                                sale_price: existing.sale_price,
                                opening_stock: qty,
                                opening_date: asOfDate,
                                opening_warehouse_id: warehouseId,
                            });
                        }
                        else {
                            this.masters.saveItem({
                                type: 'product',
                                name,
                                unit: 'PCS',
                                purchase_price: qty > 0 ? Number((amount / qty).toFixed(2)) : 0,
                                sale_price: qty > 0 ? Number((amount / qty).toFixed(2)) : 0,
                                opening_stock: qty,
                                opening_date: asOfDate,
                                opening_warehouse_id: warehouseId,
                            });
                        }
                    }
                    else if (entryType === 'cash') {
                        const cashAcctId = this.journal.getAccountIdByName('Cash in Hand');
                        const obEqId = this.journal.getAccountIdByName('Opening Balance Equity');
                        const amtP = (0, money_1.toPaise)(amount);
                        this.journal.postJournalBatch({
                            entry_date: asOfDate,
                            source_type: 'opening_balance',
                            source_id: 0,
                            narration: `Imported opening cash balance (${asOfDate})`,
                            lines: [
                                { account_id: cashAcctId, debit_paise: amtP, credit_paise: 0 },
                                { account_id: obEqId, debit_paise: 0, credit_paise: amtP },
                            ],
                        });
                    }
                    else if (entryType === 'bank') {
                        const bank = this.payments.listBankAccounts().find((b) => b.account_name.toLowerCase() === name.toLowerCase()) ??
                            this.payments.saveBankAccount({ account_name: name, bank_name: name });
                        const obEqId = this.journal.getAccountIdByName('Opening Balance Equity');
                        const amtP = (0, money_1.toPaise)(amount);
                        this.journal.postJournalBatch({
                            entry_date: asOfDate,
                            source_type: 'opening_balance',
                            source_id: bank.id,
                            narration: `Imported opening bank balance for ${bank.account_name} (${asOfDate})`,
                            lines: [
                                { account_id: bank.account_id, debit_paise: amtP, credit_paise: 0 },
                                { account_id: obEqId, debit_paise: 0, credit_paise: amtP },
                            ],
                        });
                    }
                    importedRows++;
                }
            }
        });
        return {
            totalRows: preview.totalRows,
            validRows: preview.validRows,
            invalidRows: preview.invalidRows,
            duplicateRows: preview.duplicateRows,
            importedRows,
            updatedRows,
            skippedRows,
            errors,
        };
    }
}
exports.ImportDal = ImportDal;
