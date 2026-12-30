"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TransactionsDal = void 0;
const fiscalYear_1 = require("../../shared/fiscalYear");
const money_1 = require("../../shared/money");
const gst_1 = require("../../shared/gst");
const sqlHelpers_1 = require("./sqlHelpers");
const TXN_PREFIX = {
    sale: 'INV',
    purchase: 'PUR',
    estimate: 'EST',
    proforma: 'PRF',
    sale_order: 'SO',
    purchase_order: 'PO',
    delivery_challan: 'DC',
    sale_return: 'CN',
    purchase_return: 'DN',
    credit_note: 'CN',
    debit_note: 'DN',
    payment_in: 'RCP',
    payment_out: 'PAY',
    expense: 'EXP',
};
function mapTxnRow(r) {
    return {
        id: r.id,
        txn_type: r.txn_type,
        txn_number: r.txn_number,
        txn_date: r.txn_date,
        due_date: r.due_date ?? null,
        payment_terms: r.payment_terms ?? '',
        warehouse_id: r.warehouse_id ?? null,
        party_id: r.party_id,
        party_name: r.party_name,
        party_gstin: r.party_gstin,
        party_state_code: r.party_state_code,
        party_address: r.party_address,
        party_shipping_address: r.party_shipping_address,
        subtotal: (0, money_1.fromPaise)(r.subtotal_paise),
        discount_amount: (0, money_1.fromPaise)(r.discount_paise),
        tax_amount: (0, money_1.fromPaise)(r.tax_paise),
        cgst_amount: (0, money_1.fromPaise)(r.cgst_paise ?? 0),
        sgst_amount: (0, money_1.fromPaise)(r.sgst_paise ?? 0),
        utgst_amount: (0, money_1.fromPaise)(r.utgst_paise ?? 0),
        igst_amount: (0, money_1.fromPaise)(r.igst_paise ?? 0),
        cess_amount: (0, money_1.fromPaise)(r.cess_paise ?? 0),
        place_of_supply_state_code: r.place_of_supply_state_code ?? '',
        pos_override_reason: r.pos_override_reason ?? '',
        supply_type: r.supply_type ?? 'intra_state',
        note_direction: r.note_direction ?? '',
        note_reason: r.note_reason ?? '',
        affect_inventory: r.affect_inventory === undefined ? true : r.affect_inventory === 1,
        is_rcm: r.is_rcm === 1,
        rcm_rule_code: r.rcm_rule_code ?? '',
        rcm_itc_eligible: r.rcm_itc_eligible === 1,
        rcm_settled_amount: (0, money_1.fromPaise)(r.rcm_settled_paise ?? 0),
        export_type: r.export_type ?? '',
        export_gst_mode: r.export_gst_mode ?? '',
        shipping_bill_no: r.shipping_bill_no ?? '',
        shipping_bill_date: r.shipping_bill_date ?? '',
        export_currency: r.export_currency ?? 'INR',
        exchange_rate: r.exchange_rate ?? 1,
        foreign_total_amount: r.foreign_total_amount ?? 0,
        recipient_country: r.recipient_country ?? '',
        original_txn_id: r.original_txn_id ?? null,
        credit_note_tax_mode: r.credit_note_tax_mode ?? 'gst_tax_adjust',
        original_supply_fy: r.original_supply_fy ?? '',
        recipient_registered: r.recipient_registered === 1,
        recipient_itc_reversed: r.recipient_itc_reversed === 1,
        itc_reversal_ref: r.itc_reversal_ref ?? '',
        tax_incidence_not_passed: r.tax_incidence_not_passed === 1,
        output_tax_adj_eligible: r.output_tax_adj_eligible !== 0,
        ineligibility_reason: r.ineligibility_reason ?? '',
        sec34_rule_version: r.sec34_rule_version ?? '',
        lut_bond_ref: r.lut_bond_ref ?? '',
        round_off: (0, money_1.fromPaise)(r.round_off_paise),
        total_amount: (0, money_1.fromPaise)(r.total_paise),
        paid_amount: (0, money_1.fromPaise)(r.paid_paise),
        balance_due: (0, money_1.fromPaise)(r.balance_due_paise),
        status: r.status,
        notes: r.notes,
        terms: r.terms ?? '',
        warehouse_name: r.warehouse_name ?? undefined,
        created_at: r.created_at,
    };
}
function mapTxnItemRow(r) {
    return {
        id: r.id,
        transaction_id: r.transaction_id,
        item_id: r.item_id,
        description: r.description,
        qty: (0, money_1.fromMilli)(r.qty_milli),
        unit_price: (0, money_1.fromPaise)(r.unit_price_paise),
        discount_percent: r.discount_percent,
        tax_rate_id: r.tax_rate_id,
        tax_amount: (0, money_1.fromPaise)(r.tax_paise),
        cgst_amount: (0, money_1.fromPaise)(r.cgst_paise ?? 0),
        sgst_amount: (0, money_1.fromPaise)(r.sgst_paise ?? 0),
        utgst_amount: (0, money_1.fromPaise)(r.utgst_paise ?? 0),
        igst_amount: (0, money_1.fromPaise)(r.igst_paise ?? 0),
        cess_amount: (0, money_1.fromPaise)(r.cess_paise ?? 0),
        tax_classification: r.tax_classification ?? 'taxable',
        line_total: (0, money_1.fromPaise)(r.line_total_paise),
        item_name: r.item_name,
        unit: r.unit,
        hsn_sac: r.hsn_sac,
        tax_rate_name: r.tax_rate_name,
        tax_rate_percent: r.tax_rate_percent,
    };
}
function getStockDirection(txnType, affectInventory = true, noteDirection = '') {
    if (!affectInventory)
        return 0;
    if (txnType === 'sale' || txnType === 'purchase_return' || txnType === 'delivery_challan') {
        return -1;
    }
    if (txnType === 'purchase' || txnType === 'sale_return')
        return 1;
    if (txnType === 'credit_note')
        return noteDirection === 'purchase' ? -1 : 1;
    if (txnType === 'debit_note')
        return noteDirection === 'purchase' ? 1 : -1;
    return 0;
}
class TransactionsDal {
    getDb;
    persist;
    inventory;
    journal;
    payments;
    advancedInventory;
    getCompany;
    constructor(getDb, persist, inventory, journal, payments, advancedInventory, getCompany) {
        this.getDb = getDb;
        this.persist = persist;
        this.inventory = inventory;
        this.journal = journal;
        this.payments = payments;
        this.advancedInventory = advancedInventory;
        this.getCompany = getCompany;
    }
    getNextTxnNumber(txnType, fyKey) {
        const db = this.getDb();
        let resolvedFy = fyKey;
        if (!resolvedFy) {
            const fyAware = (0, sqlHelpers_1.queryOne)(db, "SELECT value FROM app_settings WHERE key = 'fy_aware_numbering'")?.value ===
                'true';
            resolvedFy = fyAware
                ? (0, sqlHelpers_1.queryOne)(db, "SELECT value FROM app_settings WHERE key = 'active_fy_key'")?.value ||
                    'default'
                : 'default';
        }
        const seq = (0, sqlHelpers_1.queryOne)(db, 'SELECT prefix, next_num FROM txn_sequences WHERE txn_type = ? AND fy_key = ?', [txnType, resolvedFy]);
        const prefix = seq?.prefix ?? TXN_PREFIX[txnType];
        let candidateNum = seq?.next_num ?? 1;
        let formatted = `${prefix}-${String(candidateNum).padStart(4, '0')}`;
        while ((0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM transactions WHERE txn_type = ? AND fy_key = ? AND txn_number = ? LIMIT 1', [txnType, resolvedFy, formatted])) {
            candidateNum += 1;
            formatted = `${prefix}-${String(candidateNum).padStart(4, '0')}`;
        }
        return formatted;
    }
    allocateTxnNumber(txnType, fyKey = 'default') {
        const db = this.getDb();
        let seq = (0, sqlHelpers_1.queryOne)(db, 'SELECT prefix, next_num FROM txn_sequences WHERE txn_type = ? AND fy_key = ?', [txnType, fyKey]);
        if (!seq) {
            const prefix = TXN_PREFIX[txnType] || txnType.slice(0, 3).toUpperCase();
            db.run('INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES (?, ?, ?, 1)', [txnType, fyKey, prefix]);
            seq = { prefix, next_num: 1 };
        }
        let candidateNum = seq.next_num;
        let formatted = `${seq.prefix}-${String(candidateNum).padStart(4, '0')}`;
        while ((0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM transactions WHERE txn_type = ? AND fy_key = ? AND txn_number = ? LIMIT 1', [txnType, fyKey, formatted])) {
            candidateNum += 1;
            formatted = `${seq.prefix}-${String(candidateNum).padStart(4, '0')}`;
        }
        db.run('UPDATE txn_sequences SET next_num = ? WHERE txn_type = ? AND fy_key = ?', [
            candidateNum + 1,
            txnType,
            fyKey,
        ]);
        return formatted;
    }
    syncSequencePastNumber(txnType, fyKey, txnNumber) {
        const db = this.getDb();
        let seq = (0, sqlHelpers_1.queryOne)(db, 'SELECT prefix, next_num FROM txn_sequences WHERE txn_type = ? AND fy_key = ?', [txnType, fyKey]);
        if (!seq) {
            const prefix = TXN_PREFIX[txnType] || txnType.slice(0, 3).toUpperCase();
            db.run('INSERT OR IGNORE INTO txn_sequences (txn_type, fy_key, prefix, next_num) VALUES (?, ?, ?, 1)', [txnType, fyKey, prefix]);
            seq = { prefix, next_num: 1 };
        }
        const match = txnNumber.match(/-(\d+)$/);
        if (match) {
            const usedNum = Number(match[1]);
            if (Number.isInteger(usedNum) && usedNum >= seq.next_num) {
                db.run('UPDATE txn_sequences SET next_num = ? WHERE txn_type = ? AND fy_key = ?', [
                    usedNum + 1,
                    txnType,
                    fyKey,
                ]);
            }
        }
    }
    buildTxnListFilter(txnTypes, opts) {
        const where = [];
        const params = [];
        if (txnTypes && txnTypes.length > 0) {
            const placeholders = txnTypes.map(() => '?').join(', ');
            where.push(`t.txn_type IN (${placeholders})`);
            params.push(...txnTypes);
        }
        const q = opts?.search?.trim().toLowerCase();
        if (q) {
            const like = `%${q}%`;
            where.push("(LOWER(t.txn_number) LIKE ? OR LOWER(COALESCE(p.name, '')) LIKE ?)");
            params.push(like, like);
        }
        const fromDate = opts?.fromDate?.trim();
        if (fromDate) {
            where.push('t.txn_date >= ?');
            params.push(fromDate);
        }
        const toDate = opts?.toDate?.trim();
        if (toDate) {
            where.push('t.txn_date <= ?');
            params.push(toDate);
        }
        return {
            whereClause: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '',
            params,
        };
    }
    listTransactions(txnTypes, opts) {
        const db = this.getDb();
        if (opts?.limit !== undefined && (!Number.isFinite(opts.limit) || opts.limit <= 0 || opts.limit > 5000)) {
            throw new Error('Pagination limit must be between 1 and 5000.');
        }
        if (opts?.offset !== undefined && (!Number.isFinite(opts.offset) || opts.offset < 0)) {
            throw new Error('Pagination offset must be non-negative.');
        }
        const hasLimit = typeof opts?.limit === 'number' && opts.limit > 0;
        const limitVal = hasLimit ? Math.floor(opts.limit) : 0;
        const offsetVal = hasLimit && typeof opts?.offset === 'number' ? Math.floor(opts.offset) : 0;
        const limitClause = hasLimit ? ' LIMIT ? OFFSET ?' : '';
        const limitParams = hasLimit ? [limitVal, offsetVal] : [];
        const { whereClause, params } = this.buildTxnListFilter(txnTypes, opts);
        return (0, sqlHelpers_1.queryAll)(db, `SELECT t.*, p.name AS party_name, p.gstin AS party_gstin, p.state_code AS party_state_code,
              w.name AS warehouse_name
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       LEFT JOIN warehouses w ON w.id = t.warehouse_id
       ${whereClause}
       ORDER BY t.txn_date DESC, t.id DESC${limitClause}`, [...params, ...limitParams]).map(mapTxnRow);
    }
    listTransactionsPage(txnTypes, opts) {
        const db = this.getDb();
        const limit = opts?.limit ?? 100;
        const offset = opts?.offset ?? 0;
        if (!Number.isFinite(limit) || limit <= 0 || limit > 5000) {
            throw new Error('Pagination limit must be between 1 and 5000.');
        }
        if (!Number.isFinite(offset) || offset < 0) {
            throw new Error('Pagination offset must be non-negative.');
        }
        const { whereClause, params } = this.buildTxnListFilter(txnTypes, opts);
        const totalRow = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       ${whereClause}`, params);
        const rows = this.listTransactions(txnTypes, {
            limit,
            offset,
            search: opts?.search,
            fromDate: opts?.fromDate,
            toDate: opts?.toDate,
        });
        return { rows, total: totalRow?.cnt ?? 0 };
    }
    getTransactionDetail(txnId) {
        const db = this.getDb();
        const txn = (0, sqlHelpers_1.queryOne)(db, `SELECT t.*, p.name AS party_name, p.gstin AS party_gstin, p.state_code AS party_state_code,
              p.address AS party_address, p.shipping_address AS party_shipping_address,
              w.name AS warehouse_name
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       LEFT JOIN warehouses w ON w.id = t.warehouse_id
       WHERE t.id = ?`, [txnId]);
        if (!txn)
            throw new Error(`Transaction ${txnId} not found.`);
        const items = (0, sqlHelpers_1.queryAll)(db, `SELECT ti.*, i.name AS item_name, i.unit AS unit, i.hsn_sac AS hsn_sac,
              tr.name AS tax_rate_name, tr.rate_percent AS tax_rate_percent
       FROM transaction_items ti
       LEFT JOIN items i ON i.id = ti.item_id
       LEFT JOIN tax_rates tr ON tr.id = ti.tax_rate_id
       WHERE ti.transaction_id = ?
       ORDER BY ti.id ASC`, [txnId]).map(mapTxnItemRow);
        return { ...mapTxnRow(txn), items };
    }
    createTransaction(input) {
        const db = this.getDb();
        const txnDate = input.txn_date || new Date().toISOString().slice(0, 10);
        const discountPaise = (0, money_1.toPaise)(Number(input.discount_amount ?? 0));
        const roundOffPaise = (0, money_1.toPaise)(Number(input.round_off ?? 0));
        let subtotalPaise = 0;
        let taxPaise = 0;
        let cessPaise = 0;
        for (const line of input.items) {
            const lineTotalP = (0, money_1.toPaise)(Number(line.line_total));
            const lineTaxP = (0, money_1.toPaise)(Number(line.tax_amount));
            const lineCessP = (0, money_1.toPaise)(Number(line.cess_amount ?? 0));
            subtotalPaise += lineTotalP - lineTaxP - lineCessP;
            taxPaise += lineTaxP;
            cessPaise += lineCessP;
        }
        const totalPaise = Math.max(0, subtotalPaise + taxPaise + cessPaise - discountPaise + roundOffPaise);
        const isPaymentOrExpense = input.txn_type === 'payment_in' ||
            input.txn_type === 'payment_out' ||
            input.txn_type === 'expense';
        const immediatePaidPaise = isPaymentOrExpense
            ? totalPaise
            : Math.min(totalPaise, Math.max(0, (0, money_1.toPaise)(Number(input.paid_amount ?? 0))));
        let txnId = 0;
        let txnNumber = input.txn_number?.trim() || '';
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            const periodFy = this.journal.assertDateNotLocked(txnDate);
            const fyAware = (0, sqlHelpers_1.queryOne)(db, "SELECT value FROM app_settings WHERE key = 'fy_aware_numbering'")?.value ===
                'true';
            const numFyKey = fyAware ? periodFy : 'default';
            if (!txnNumber) {
                txnNumber = this.allocateTxnNumber(input.txn_type, numFyKey);
            }
            else {
                this.syncSequencePastNumber(input.txn_type, numFyKey, txnNumber);
            }
            let effectiveTerms = input.payment_terms ?? '';
            if (!effectiveTerms && input.party_id && (input.txn_type === 'sale' || input.txn_type === 'purchase')) {
                const partyRow = (0, sqlHelpers_1.queryOne)(db, 'SELECT default_payment_terms FROM parties WHERE id = ?', [input.party_id]);
                effectiveTerms = partyRow?.default_payment_terms ?? '';
            }
            const dueDate = input.txn_type === 'sale' || input.txn_type === 'purchase'
                ? (0, fiscalYear_1.computeDueDate)(txnDate, effectiveTerms, input.due_date)
                : input.due_date?.trim() || null;
            const isOrderOrChallan = input.txn_type === 'purchase_order' ||
                input.txn_type === 'sale_order' ||
                input.txn_type === 'delivery_challan';
            const isDraft = Boolean(input.is_draft) && isOrderOrChallan;
            const initialStatus = isDraft
                ? 'draft'
                : input.txn_type === 'estimate'
                    ? 'open'
                    : totalPaise === 0
                        ? 'paid'
                        : 'open';
            const initialBalanceDuePaise = isOrderOrChallan || input.txn_type === 'estimate' || input.txn_type === 'proforma'
                ? 0
                : totalPaise;
            const isNote = input.txn_type === 'credit_note' || input.txn_type === 'debit_note';
            const affectInventory = isNote ? Boolean(input.affect_inventory) : input.affect_inventory !== false;
            const noteDirection = input.note_direction ?? '';
            const noteReason = input.note_reason ?? '';
            const creditNoteTaxMode = input.credit_note_tax_mode ?? 'gst_tax_adjust';
            const originalTxnId = input.original_txn_id ?? null;
            if (input.txn_type === 'credit_note' && creditNoteTaxMode === 'commercial_no_tax' && (taxPaise > 0 || cessPaise > 0)) {
                throw new Error('Commercial credit notes (without GST adjustment) cannot include GST or Cess tax amounts.');
            }
            let linkedOrigFy = '';
            if (isNote && originalTxnId !== null) {
                const orig = (0, sqlHelpers_1.queryOne)(db, `SELECT id, txn_type, txn_date, party_id, subtotal_paise, discount_paise, tax_paise, cess_paise, total_paise, status
           FROM transactions WHERE id = ?`, [originalTxnId]);
                if (!orig) {
                    throw new Error('Original invoice/bill referenced by this note was not found.');
                }
                if (orig.status === 'cancelled' || orig.status === 'draft') {
                    throw new Error(`Cannot issue a ${input.txn_type.replace('_', ' ')} against a ${orig.status} document.`);
                }
                if (input.party_id != null && orig.party_id != null && orig.party_id !== input.party_id) {
                    throw new Error('Note party must match the original invoice/bill party.');
                }
                linkedOrigFy = (0, fiscalYear_1.getFiscalYearForDate)(orig.txn_date).fyKey;
                if (input.txn_type === 'credit_note') {
                    const prev = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(total_paise), 0) AS tot,
                    COALESCE(SUM(subtotal_paise - discount_paise), 0) AS taxable,
                    COALESCE(SUM(tax_paise), 0) AS tax,
                    COALESCE(SUM(cess_paise), 0) AS cess
             FROM transactions
             WHERE original_txn_id = ? AND txn_type = 'credit_note' AND status != 'cancelled'`, [originalTxnId]) ?? { tot: 0, taxable: 0, tax: 0, cess: 0 };
                    const origTaxable = Math.max(0, orig.subtotal_paise - orig.discount_paise);
                    const noteTaxable = Math.max(0, subtotalPaise - discountPaise);
                    if (prev.taxable + noteTaxable > origTaxable) {
                        throw new Error(`Cumulative credit-note taxable value (${(0, money_1.fromPaise)(prev.taxable + noteTaxable)}) exceeds original taxable value (${(0, money_1.fromPaise)(origTaxable)}).`);
                    }
                    if (prev.tax + taxPaise > orig.tax_paise) {
                        throw new Error(`Cumulative credit-note GST (${(0, money_1.fromPaise)(prev.tax + taxPaise)}) exceeds original GST (${(0, money_1.fromPaise)(orig.tax_paise)}).`);
                    }
                    if (prev.cess + cessPaise > orig.cess_paise) {
                        throw new Error(`Cumulative credit-note Cess (${(0, money_1.fromPaise)(prev.cess + cessPaise)}) exceeds original Cess (${(0, money_1.fromPaise)(orig.cess_paise)}).`);
                    }
                    if (prev.tot + totalPaise > orig.total_paise) {
                        throw new Error(`Cumulative credit notes (${(0, money_1.fromPaise)(prev.tot + totalPaise)}) exceed original document total (${(0, money_1.fromPaise)(orig.total_paise)}).`);
                    }
                }
            }
            const partyGstinRow = input.party_id
                ? (0, sqlHelpers_1.queryOne)(db, 'SELECT gstin FROM parties WHERE id = ?', [input.party_id])
                : undefined;
            const recipientGstin = (partyGstinRow?.gstin || '').trim();
            const recipientRegistered = recipientGstin.length === 15;
            const originalSupplyFy = input.original_supply_fy?.trim() || linkedOrigFy || (0, fiscalYear_1.getFiscalYearForDate)(txnDate).fyKey;
            const recipientItcReversed = Boolean(input.recipient_itc_reversed);
            const itcReversalRef = input.itc_reversal_ref?.trim() ?? '';
            const taxIncidenceNotPassed = Boolean(input.tax_incidence_not_passed);
            let outputTaxAdjEligible = true;
            let ineligibilityReason = '';
            let sec34RuleVersion = '';
            if (input.txn_type === 'credit_note' && noteDirection !== 'purchase') {
                const evalRes = (0, gst_1.evaluateSection34Eligibility)({
                    noteDate: txnDate,
                    noteReason,
                    creditNoteTaxMode,
                    originalSupplyFy,
                    recipientRegistered,
                    recipientItcReversed,
                    itcReversalRef,
                    taxIncidenceNotPassed,
                });
                sec34RuleVersion = evalRes.ruleVersion;
                outputTaxAdjEligible = evalRes.eligible;
                ineligibilityReason = evalRes.ineligibilityReason;
                if (creditNoteTaxMode === 'gst_tax_adjust' && !evalRes.eligible && (taxPaise > 0 || cessPaise > 0)) {
                    throw new Error(evalRes.ineligibilityReason);
                }
            }
            const isRcm = Boolean(input.is_rcm);
            const rcmRuleCode = input.rcm_rule_code?.trim() ?? '';
            const rcmItcEligible = isRcm && (input.rcm_itc_eligible ?? true);
            const exportType = input.export_type ?? '';
            const exportGstMode = input.export_gst_mode ?? '';
            const effectiveStockDir = getStockDirection(input.txn_type, affectInventory, noteDirection);
            const resolvedWarehouseId = effectiveStockDir !== 0 || isOrderOrChallan
                ? (input.warehouse_id ?? this.inventory.getDefaultWarehouseId())
                : (input.warehouse_id ?? null);
            const company = this.getCompany?.();
            const regType = company?.gst_registration_type ?? 'regular';
            const isItcEligible = regType === 'regular';
            const supplierStateCode = company?.state_code || '29';
            const partyStateRow = input.party_id
                ? (0, sqlHelpers_1.queryOne)(db, 'SELECT state_code FROM parties WHERE id = ?', [input.party_id])
                : undefined;
            const explicitPos = input.place_of_supply_state_code?.trim() || '';
            const posState = explicitPos || partyStateRow?.state_code || supplierStateCode;
            const posOverrideReason = input.pos_override_reason?.trim() || '';
            if (explicitPos &&
                partyStateRow?.state_code &&
                explicitPos.padStart(2, '0') !== partyStateRow.state_code.padStart(2, '0') &&
                !posOverrideReason) {
                throw new Error('Place of supply override reason is required when Place of Supply differs from party state.');
            }
            if (exportType) {
                const expCheck = (0, gst_1.validateExportSupply)({
                    exportType,
                    exportGstMode,
                    recipientCountry: input.recipient_country,
                    partyStateCode: posState,
                    exportCurrency: input.export_currency,
                    exchangeRate: input.exchange_rate,
                    notDistinctPerson: input.not_distinct_person,
                });
                if (!expCheck.valid)
                    throw new Error(expCheck.error);
                if (exportGstMode === 'lut_bond' && (taxPaise > 0 || cessPaise > 0)) {
                    throw new Error('Zero-rated supply under LUT/Bond cannot charge IGST or Cess.');
                }
            }
            const { supplyType, taxScheme, placeOfSupplyStateCode } = (0, gst_1.determineSupplyType)({
                supplierStateCode,
                placeOfSupplyStateCode: posState,
                registrationType: regType,
            });
            if ((input.txn_type === 'sale' || input.txn_type === 'sale_return') && !isItcEligible) {
                if (taxPaise > 0) {
                    throw new Error(`${regType === 'composition' ? 'Composition' : 'Unregistered'} taxpayers cannot charge GST on outward supplies.`);
                }
                if (regType === 'composition' && input.txn_type === 'sale' && supplyType === 'inter_state') {
                    throw new Error('Composition taxpayers cannot make inter-state outward supplies (Section 10(2)(c) CGST Act).');
                }
            }
            let hdrCgstPaise = 0;
            let hdrSgstPaise = 0;
            let hdrUtgstPaise = 0;
            let hdrIgstPaise = 0;
            const lineTaxSplits = input.items.map((line) => {
                const lineTaxP = (0, money_1.toPaise)(Number(line.tax_amount));
                let cgst = (0, money_1.toPaise)(Number(line.cgst_amount ?? 0));
                let sgst = (0, money_1.toPaise)(Number(line.sgst_amount ?? 0));
                let utgst = (0, money_1.toPaise)(Number(line.utgst_amount ?? 0));
                let igst = (0, money_1.toPaise)(Number(line.igst_amount ?? 0));
                if (cgst + sgst + utgst + igst === 0 && lineTaxP > 0) {
                    if (taxScheme === 'igst') {
                        igst = lineTaxP;
                    }
                    else if (taxScheme === 'cgst_utgst') {
                        cgst = Math.floor(lineTaxP / 2);
                        utgst = lineTaxP - cgst;
                    }
                    else {
                        cgst = Math.floor(lineTaxP / 2);
                        sgst = lineTaxP - cgst;
                    }
                }
                hdrCgstPaise += cgst;
                hdrSgstPaise += sgst;
                hdrUtgstPaise += utgst;
                hdrIgstPaise += igst;
                return { cgst, sgst, utgst, igst };
            });
            const supplierBalanceDuePaise = isRcm
                ? Math.max(0, initialBalanceDuePaise - taxPaise - cessPaise)
                : initialBalanceDuePaise;
            db.run(`INSERT INTO transactions (
          txn_type, fy_key, txn_number, txn_date, due_date, payment_terms, warehouse_id, party_id,
          place_of_supply_state_code, pos_override_reason, supply_type,
          note_direction, note_reason, credit_note_tax_mode, original_txn_id,
          recipient_gstin, recipient_registered, original_supply_fy,
          recipient_itc_reversed, itc_reversal_ref, tax_incidence_not_passed,
          output_tax_adj_eligible, ineligibility_reason, sec34_rule_version,
          affect_inventory,
          is_rcm, rcm_rule_code, rcm_itc_eligible, rcm_settled_paise,
          export_type, export_gst_mode, lut_bond_ref, shipping_bill_no, shipping_bill_date,
          export_currency, exchange_rate, foreign_total_amount, recipient_country,
          subtotal_paise, discount_paise, tax_paise, cgst_paise, sgst_paise, utgst_paise, igst_paise, cess_paise,
          round_off_paise, total_paise, paid_paise, balance_due_paise, status, notes, terms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`, [
                input.txn_type,
                numFyKey,
                txnNumber,
                txnDate,
                dueDate,
                effectiveTerms,
                resolvedWarehouseId,
                input.party_id ?? null,
                placeOfSupplyStateCode,
                posOverrideReason,
                exportType ? 'inter_state' : supplyType,
                noteDirection,
                noteReason,
                creditNoteTaxMode,
                originalTxnId,
                recipientGstin,
                recipientRegistered ? 1 : 0,
                originalSupplyFy,
                recipientItcReversed ? 1 : 0,
                itcReversalRef,
                taxIncidenceNotPassed ? 1 : 0,
                outputTaxAdjEligible ? 1 : 0,
                ineligibilityReason,
                sec34RuleVersion,
                affectInventory ? 1 : 0,
                isRcm ? 1 : 0,
                rcmRuleCode,
                rcmItcEligible ? 1 : 0,
                exportType,
                exportGstMode,
                input.lut_bond_ref?.trim() ?? '',
                input.shipping_bill_no?.trim() ?? '',
                input.shipping_bill_date?.trim() ?? '',
                input.export_currency?.trim() || 'INR',
                Number(input.exchange_rate ?? 1),
                Number(input.foreign_total_amount ?? 0),
                input.recipient_country?.trim() ?? '',
                subtotalPaise,
                discountPaise,
                taxPaise,
                hdrCgstPaise,
                hdrSgstPaise,
                hdrUtgstPaise,
                hdrIgstPaise,
                cessPaise,
                roundOffPaise,
                totalPaise,
                supplierBalanceDuePaise,
                initialStatus,
                input.notes?.trim() ?? '',
                input.terms?.trim() ?? '',
            ]);
            txnId = (0, sqlHelpers_1.lastInsertId)(db);
            const stockDir = isDraft ? 0 : effectiveStockDir;
            let totalCogsPaise = 0;
            let totalReturnCogsPaise = 0;
            let productPurchasePaise = 0;
            let servicePurchasePaise = 0;
            const insertedLineIds = [];
            const touchedParentIds = new Set();
            for (let idx = 0; idx < input.items.length; idx++) {
                const line = input.items[idx];
                const qtyMilli = (0, money_1.toMilli)(Number(line.qty));
                const unitPricePaise = (0, money_1.toPaise)(Number(line.unit_price));
                const lineTaxPaise = (0, money_1.toPaise)(Number(line.tax_amount));
                const lineCessPaise = (0, money_1.toPaise)(Number(line.cess_amount ?? 0));
                const lineTotalPaise = (0, money_1.toPaise)(Number(line.line_total));
                const effectivePurchaseLinePaise = !isItcEligible && (input.txn_type === 'purchase' || input.txn_type === 'purchase_return')
                    ? lineTotalPaise
                    : lineTotalPaise - lineTaxPaise - lineCessPaise;
                const lineNetTaxablePaise = effectivePurchaseLinePaise;
                const itemMeta = line.item_id
                    ? (0, sqlHelpers_1.queryOne)(db, 'SELECT tax_classification FROM items WHERE id = ?', [line.item_id])
                    : undefined;
                const lineClass = exportType
                    ? 'zero_rated'
                    : (line.tax_classification ?? itemMeta?.tax_classification ?? 'taxable');
                const split = lineTaxSplits[idx];
                db.run(`INSERT INTO transaction_items (
            transaction_id, item_id, description, qty_milli, unit_price_paise, discount_percent,
            tax_rate_id, tax_classification, tax_paise, cgst_paise, sgst_paise, utgst_paise, igst_paise, cess_paise,
            line_total_paise, cogs_paise
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`, [
                    txnId,
                    line.item_id ?? null,
                    line.description.trim() || 'Item',
                    qtyMilli,
                    unitPricePaise,
                    Number(line.discount_percent ?? 0),
                    line.tax_rate_id ?? null,
                    lineClass,
                    lineTaxPaise,
                    split.cgst,
                    split.sgst,
                    split.utgst,
                    split.igst,
                    lineCessPaise,
                    lineTotalPaise,
                ]);
                const txnItemId = (0, sqlHelpers_1.lastInsertId)(db);
                insertedLineIds.push(txnItemId);
                // Link parent document lines if provided and compute already-shipped qty
                let alreadyShippedMilli = 0;
                let preShippedCogsPaise = 0;
                let linkedCostMicros;
                const matchingLinks = (input.source_links ?? []).filter((l) => l.line_index === idx);
                for (const link of matchingLinks) {
                    const convMilli = (0, money_1.toMilli)(link.converted_qty);
                    if (convMilli <= 0) {
                        throw new Error(`Converted quantity must be positive for parent line ${link.parent_item_id}.`);
                    }
                    const parentItem = (0, sqlHelpers_1.queryOne)(db, 'SELECT qty_milli, transaction_id, cogs_paise FROM transaction_items WHERE id = ?', [link.parent_item_id]);
                    if (!parentItem)
                        throw new Error(`Parent line ${link.parent_item_id} not found.`);
                    if (parentItem.transaction_id !== link.parent_txn_id) {
                        throw new Error(`Parent line ${link.parent_item_id} does not belong to parent document #${link.parent_txn_id}.`);
                    }
                    const prevConv = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(dl.converted_qty_milli), 0) AS total
               FROM document_links dl
               JOIN transactions ct ON ct.id = dl.child_txn_id
               WHERE dl.parent_item_id = ? AND ct.status != 'cancelled'`, [link.parent_item_id])?.total ?? 0;
                    if (prevConv + convMilli > parentItem.qty_milli) {
                        throw new Error(`Over-conversion on parent line ${link.parent_item_id}: ${prevConv + convMilli} > ${parentItem.qty_milli}.`);
                    }
                    const parentTxn = (0, sqlHelpers_1.queryOne)(db, 'SELECT txn_type, status FROM transactions WHERE id = ?', [link.parent_txn_id]);
                    if (!parentTxn)
                        throw new Error(`Parent document #${link.parent_txn_id} not found.`);
                    if (parentTxn.status === 'draft' ||
                        parentTxn.status === 'cancelled' ||
                        parentTxn.status === 'completed' ||
                        parentTxn.status === 'converted') {
                        throw new Error(`Cannot convert from ${parentTxn.status} document #${link.parent_txn_id}.`);
                    }
                    if (input.txn_type === 'sale_return' && parentTxn.txn_type !== 'sale') {
                        throw new Error(`Sales return can only link to a sale invoice (parent #${link.parent_txn_id} is ${parentTxn.txn_type}).`);
                    }
                    if (input.txn_type === 'purchase' && parentTxn.txn_type !== 'purchase_order') {
                        throw new Error(`Purchase receipt can only link to a purchase order (parent #${link.parent_txn_id} is ${parentTxn.txn_type}).`);
                    }
                    if (input.txn_type === 'delivery_challan' && parentTxn.txn_type !== 'sale_order') {
                        throw new Error(`Delivery challan can only link to a sales order (parent #${link.parent_txn_id} is ${parentTxn.txn_type}).`);
                    }
                    if (input.txn_type === 'sale' &&
                        parentTxn.txn_type !== 'sale_order' &&
                        parentTxn.txn_type !== 'delivery_challan' &&
                        parentTxn.txn_type !== 'estimate' &&
                        parentTxn.txn_type !== 'proforma') {
                        throw new Error(`Sale invoice cannot convert from ${parentTxn.txn_type} #${link.parent_txn_id}.`);
                    }
                    db.run(`INSERT INTO document_links (parent_txn_id, parent_item_id, child_txn_id, child_item_id, converted_qty_milli)
             VALUES (?, ?, ?, ?, ?)`, [link.parent_txn_id, link.parent_item_id, txnId, txnItemId, convMilli]);
                    touchedParentIds.add(link.parent_txn_id);
                    if (parentTxn.txn_type === 'delivery_challan') {
                        alreadyShippedMilli += convMilli;
                        if (parentItem.cogs_paise > 0 && parentItem.qty_milli > 0) {
                            preShippedCogsPaise += Math.round((parentItem.cogs_paise * convMilli) / parentItem.qty_milli);
                        }
                    }
                    if (input.txn_type === 'sale_return' && parentItem.cogs_paise > 0 && parentItem.qty_milli > 0) {
                        linkedCostMicros = Math.round((parentItem.cogs_paise * 10_000_000) / parentItem.qty_milli);
                    }
                }
                const item = line.item_id
                    ? (0, sqlHelpers_1.queryOne)(db, 'SELECT id, type, track_batch_expiry FROM items WHERE id = ?', [line.item_id])
                    : undefined;
                if (item?.type === 'product') {
                    productPurchasePaise += lineNetTaxablePaise;
                    if (preShippedCogsPaise > 0 && input.txn_type === 'sale') {
                        db.run('UPDATE transaction_items SET cogs_paise = ? WHERE id = ?', [
                            preShippedCogsPaise,
                            txnItemId,
                        ]);
                        totalCogsPaise += preShippedCogsPaise;
                    }
                    if (stockDir !== 0) {
                        const effectiveQtyMilli = Math.max(0, qtyMilli - alreadyShippedMilli);
                        if (effectiveQtyMilli > 0) {
                            const mv = this.inventory.recordMovement({
                                item_id: item.id,
                                transaction_id: txnId,
                                transaction_item_id: txnItemId,
                                warehouse_id: resolvedWarehouseId,
                                movement_kind: stockDir < 0 ? 'issue' : 'receipt',
                                source_event_key: `txn_item:${txnItemId}:${stockDir < 0 ? 'issue' : 'receipt'}`,
                                qty_delta_milli: stockDir * effectiveQtyMilli,
                                unit_cost_micros: input.txn_type === 'purchase'
                                    ? (!isItcEligible && qtyMilli > 0
                                        ? Math.round((lineTotalPaise * 1_000_000_000) / qtyMilli / 100)
                                        : (0, money_1.toMicros)(Number(line.unit_price)))
                                    : input.txn_type === 'sale_return'
                                        ? linkedCostMicros
                                        : undefined,
                                movement_date: txnDate,
                                reason: `${txnNumber} (${input.txn_type})`,
                            });
                            if (item.track_batch_expiry === 1 && this.advancedInventory) {
                                const whId = resolvedWarehouseId ?? this.inventory.getDefaultWarehouseId();
                                if (input.txn_type === 'purchase') {
                                    const batchNum = line.batch_number?.trim();
                                    if (!batchNum) {
                                        throw new Error(`Batch number is required for batch-tracked item #${item.id}.`);
                                    }
                                    const mfgDate = line.mfg_date?.trim() ?? '';
                                    const expDate = line.expiry_date?.trim() ?? '';
                                    if (mfgDate && expDate && expDate < mfgDate) {
                                        throw new Error(`Expiry date (${expDate}) cannot precede manufacturing date (${mfgDate}).`);
                                    }
                                    this.advancedInventory.receiveBatchInCurrentTx({
                                        item_id: item.id,
                                        warehouse_id: whId,
                                        batch_number: batchNum,
                                        mfg_date: mfgDate,
                                        expiry_date: expDate,
                                        qty_milli: effectiveQtyMilli,
                                        unit_cost_micros: mv.unitCostMicros,
                                        purchase_txn_id: txnId,
                                        stock_movement_id: mv.movementId,
                                        movement_date: txnDate,
                                        reason: `${txnNumber} (purchase)`,
                                    });
                                }
                                else if (input.txn_type === 'sale' ||
                                    input.txn_type === 'delivery_challan' ||
                                    input.txn_type === 'purchase_return') {
                                    this.advancedInventory.consumeBatchesFefoInCurrentTx({
                                        item_id: item.id,
                                        warehouse_id: whId,
                                        qty_milli: effectiveQtyMilli,
                                        movement_date: txnDate,
                                        stock_movement_id: mv.movementId,
                                        reason: `${txnNumber} (${input.txn_type})`,
                                    });
                                }
                                else if (input.txn_type === 'sale_return') {
                                    if (matchingLinks.length > 0) {
                                        this.advancedInventory.restoreBatchesForSaleReturnInCurrentTx({
                                            parent_txn_item_id: matchingLinks[0].parent_item_id,
                                            return_stock_movement_id: mv.movementId,
                                            return_qty_milli: effectiveQtyMilli,
                                            movement_date: txnDate,
                                            reason: `${txnNumber} (sale_return)`,
                                        });
                                    }
                                    else {
                                        const retBatch = line.batch_number?.trim();
                                        if (!retBatch) {
                                            throw new Error(`Batch number is required for standalone sales return of batch-tracked item #${item.id}.`);
                                        }
                                        const expDate = line.expiry_date?.trim() ?? '';
                                        if (expDate && expDate < txnDate) {
                                            throw new Error(`Cannot assign expired batch (${expDate}) on standalone sales return.`);
                                        }
                                        this.advancedInventory.receiveBatchInCurrentTx({
                                            item_id: item.id,
                                            warehouse_id: whId,
                                            batch_number: retBatch,
                                            mfg_date: line.mfg_date?.trim() ?? '',
                                            expiry_date: expDate,
                                            qty_milli: effectiveQtyMilli,
                                            unit_cost_micros: mv.unitCostMicros,
                                            purchase_txn_id: txnId,
                                            stock_movement_id: mv.movementId,
                                            movement_date: txnDate,
                                            reason: `${txnNumber} (standalone sale_return)`,
                                        });
                                    }
                                }
                            }
                            if (mv.cogsPaise > 0) {
                                db.run('UPDATE transaction_items SET cogs_paise = ? WHERE id = ?', [
                                    mv.cogsPaise,
                                    txnItemId,
                                ]);
                                totalCogsPaise += mv.cogsPaise;
                            }
                            else if ((input.txn_type === 'sale_return' ||
                                (input.txn_type === 'credit_note' && noteDirection === 'sale' && affectInventory)) &&
                                mv.unitCostMicros > 0) {
                                const retCogs = (0, money_1.computeCogsPaise)(effectiveQtyMilli, mv.unitCostMicros);
                                db.run('UPDATE transaction_items SET cogs_paise = ? WHERE id = ?', [
                                    retCogs,
                                    txnItemId,
                                ]);
                                totalReturnCogsPaise += retCogs;
                            }
                        }
                    }
                }
                else {
                    servicePurchasePaise += lineNetTaxablePaise;
                }
            }
            // Post balanced double-entry journals for financial transactions
            if (input.txn_type === 'sale' && totalPaise > 0) {
                const lines = [
                    {
                        account_id: this.journal.getAccountIdByName('Accounts Receivable'),
                        party_id: input.party_id ?? null,
                        transaction_id: txnId,
                        debit_paise: totalPaise,
                        credit_paise: 0,
                    },
                ];
                const netSalesPaise = Math.max(0, subtotalPaise - discountPaise);
                if (netSalesPaise > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Sales Account'),
                        transaction_id: txnId,
                        debit_paise: 0,
                        credit_paise: netSalesPaise,
                    });
                }
                if (taxPaise > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Output GST Payable'),
                        transaction_id: txnId,
                        debit_paise: 0,
                        credit_paise: taxPaise,
                    });
                }
                if (cessPaise > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Output Cess Payable'),
                        transaction_id: txnId,
                        debit_paise: 0,
                        credit_paise: cessPaise,
                    });
                }
                if (roundOffPaise !== 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Rounding Off'),
                        transaction_id: txnId,
                        debit_paise: roundOffPaise < 0 ? Math.abs(roundOffPaise) : 0,
                        credit_paise: roundOffPaise > 0 ? roundOffPaise : 0,
                    });
                }
                if (totalCogsPaise > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Cost of Goods Sold'),
                        transaction_id: txnId,
                        debit_paise: totalCogsPaise,
                        credit_paise: 0,
                    }, {
                        account_id: this.journal.getAccountIdByName('Inventory Asset'),
                        transaction_id: txnId,
                        debit_paise: 0,
                        credit_paise: totalCogsPaise,
                    });
                }
                this.journal.postJournalBatch({
                    entry_date: txnDate,
                    source_type: 'transaction',
                    source_id: txnId,
                    narration: `${txnNumber} (sale)`,
                    lines,
                });
            }
            else if (input.txn_type === 'purchase' && totalPaise > 0) {
                const lines = [];
                const prodDisc = subtotalPaise > 0 ? Math.round((discountPaise * productPurchasePaise) / subtotalPaise) : 0;
                const svcDisc = discountPaise - prodDisc;
                const netProd = Math.max(0, productPurchasePaise - prodDisc);
                const netSvc = Math.max(0, servicePurchasePaise - svcDisc);
                if (netProd > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Inventory Asset'),
                        transaction_id: txnId,
                        debit_paise: netProd,
                        credit_paise: 0,
                    });
                }
                if (netSvc > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Purchase Account'),
                        transaction_id: txnId,
                        debit_paise: netSvc,
                        credit_paise: 0,
                    });
                }
                if (!isRcm) {
                    if (taxPaise > 0 && isItcEligible) {
                        lines.push({
                            account_id: this.journal.getAccountIdByName('Input GST Credit'),
                            transaction_id: txnId,
                            debit_paise: taxPaise,
                            credit_paise: 0,
                        });
                    }
                    if (cessPaise > 0 && isItcEligible) {
                        lines.push({
                            account_id: this.journal.getAccountIdByName('Input Cess Credit'),
                            transaction_id: txnId,
                            debit_paise: cessPaise,
                            credit_paise: 0,
                        });
                    }
                }
                const apCreditPaise = isRcm ? Math.max(0, totalPaise - taxPaise - cessPaise) : totalPaise;
                if (apCreditPaise > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Accounts Payable'),
                        party_id: input.party_id ?? null,
                        transaction_id: txnId,
                        debit_paise: 0,
                        credit_paise: apCreditPaise,
                    });
                }
                this.journal.postJournalBatch({
                    entry_date: txnDate,
                    source_type: 'transaction',
                    source_id: txnId,
                    narration: `${txnNumber} (purchase)`,
                    lines,
                });
                // RCM Tax Liability + Eligible ITC Posting
                const rcmTaxTotal = taxPaise + cessPaise;
                if (isRcm && rcmTaxTotal > 0) {
                    const rcmPayableId = this.journal.getAccountIdByName('RCM GST Payable');
                    if (rcmItcEligible && isItcEligible) {
                        const clearingId = this.journal.getAccountIdByName('RCM ITC Clearing');
                        this.journal.postJournalBatch({
                            entry_date: txnDate,
                            source_type: 'transaction',
                            source_id: txnId,
                            narration: `RCM Liability (ITC Pending Cash Settlement): ${txnNumber} (${rcmRuleCode || 'RCM'})`,
                            lines: [
                                { account_id: clearingId, transaction_id: txnId, debit_paise: rcmTaxTotal, credit_paise: 0 },
                                { account_id: rcmPayableId, transaction_id: txnId, debit_paise: 0, credit_paise: rcmTaxTotal },
                            ],
                        });
                    }
                    else {
                        this.journal.postJournalBatch({
                            entry_date: txnDate,
                            source_type: 'transaction',
                            source_id: txnId,
                            narration: `RCM Ineligible Tax Liability: ${txnNumber}`,
                            lines: [
                                { account_id: this.journal.getAccountIdByName('Purchase Account'), transaction_id: txnId, debit_paise: rcmTaxTotal, credit_paise: 0 },
                                { account_id: rcmPayableId, transaction_id: txnId, debit_paise: 0, credit_paise: rcmTaxTotal },
                            ],
                        });
                    }
                }
            }
            else if (input.txn_type === 'sale_return' && totalPaise > 0) {
                const netSalesPaise = Math.max(0, subtotalPaise - discountPaise);
                const lines = [];
                if (netSalesPaise > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Sales Account'),
                        transaction_id: txnId,
                        debit_paise: netSalesPaise,
                        credit_paise: 0,
                    });
                }
                if (taxPaise > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Output GST Payable'),
                        transaction_id: txnId,
                        debit_paise: taxPaise,
                        credit_paise: 0,
                    });
                }
                if (cessPaise > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Output Cess Payable'),
                        transaction_id: txnId,
                        debit_paise: cessPaise,
                        credit_paise: 0,
                    });
                }
                lines.push({
                    account_id: this.journal.getAccountIdByName('Accounts Receivable'),
                    party_id: input.party_id ?? null,
                    transaction_id: txnId,
                    debit_paise: 0,
                    credit_paise: totalPaise,
                });
                this.journal.postJournalBatch({
                    entry_date: txnDate,
                    source_type: 'transaction',
                    source_id: txnId,
                    narration: `${txnNumber} (sale_return)`,
                    lines,
                });
                if (totalReturnCogsPaise > 0) {
                    this.journal.postJournalBatch({
                        entry_date: txnDate,
                        source_type: 'transaction',
                        source_id: txnId,
                        narration: `Inventory Restore & COGS Reversal: ${txnNumber}`,
                        lines: [
                            {
                                account_id: this.journal.getAccountIdByName('Inventory Asset'),
                                transaction_id: txnId,
                                debit_paise: totalReturnCogsPaise,
                                credit_paise: 0,
                            },
                            {
                                account_id: this.journal.getAccountIdByName('Cost of Goods Sold'),
                                transaction_id: txnId,
                                debit_paise: 0,
                                credit_paise: totalReturnCogsPaise,
                            },
                        ],
                    });
                }
            }
            else if (input.txn_type === 'purchase_return' && totalPaise > 0) {
                const netProd = Math.max(0, (isItcEligible ? subtotalPaise : subtotalPaise + taxPaise) - discountPaise);
                const carryingPaise = totalCogsPaise;
                const variancePaise = netProd - carryingPaise;
                const lines = [
                    {
                        account_id: this.journal.getAccountIdByName('Accounts Payable'),
                        party_id: input.party_id ?? null,
                        transaction_id: txnId,
                        debit_paise: totalPaise,
                        credit_paise: 0,
                    },
                ];
                if (carryingPaise > 0) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Inventory Asset'),
                        transaction_id: txnId,
                        debit_paise: 0,
                        credit_paise: carryingPaise,
                    });
                }
                if (variancePaise !== 0) {
                    const purAccId = this.journal.getAccountIdByName('Purchase Account');
                    lines.push({
                        account_id: purAccId,
                        transaction_id: txnId,
                        debit_paise: variancePaise < 0 ? -variancePaise : 0,
                        credit_paise: variancePaise > 0 ? variancePaise : 0,
                    });
                }
                if (taxPaise > 0 && isItcEligible) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Input GST Credit'),
                        transaction_id: txnId,
                        debit_paise: 0,
                        credit_paise: taxPaise,
                    });
                }
                if (cessPaise > 0 && isItcEligible) {
                    lines.push({
                        account_id: this.journal.getAccountIdByName('Input Cess Credit'),
                        transaction_id: txnId,
                        debit_paise: 0,
                        credit_paise: cessPaise,
                    });
                }
                this.journal.postJournalBatch({
                    entry_date: txnDate,
                    source_type: 'transaction',
                    source_id: txnId,
                    narration: `${txnNumber} (purchase_return)`,
                    lines,
                });
            }
            else if (input.txn_type === 'credit_note' && totalPaise > 0) {
                const isPurch = noteDirection === 'purchase';
                const netBase = Math.max(0, subtotalPaise - discountPaise);
                const lines = [];
                if (isPurch) {
                    lines.push({ account_id: this.journal.getAccountIdByName('Accounts Payable'), party_id: input.party_id ?? null, transaction_id: txnId, debit_paise: totalPaise, credit_paise: 0 });
                    if (netBase > 0)
                        lines.push({ account_id: this.journal.getAccountIdByName(affectInventory ? 'Inventory Asset' : 'Purchase Account'), transaction_id: txnId, debit_paise: 0, credit_paise: netBase });
                    if (taxPaise > 0 && isItcEligible)
                        lines.push({ account_id: this.journal.getAccountIdByName('Input GST Credit'), transaction_id: txnId, debit_paise: 0, credit_paise: taxPaise });
                    if (cessPaise > 0 && isItcEligible)
                        lines.push({ account_id: this.journal.getAccountIdByName('Input Cess Credit'), transaction_id: txnId, debit_paise: 0, credit_paise: cessPaise });
                }
                else {
                    if (netBase > 0)
                        lines.push({ account_id: this.journal.getAccountIdByName('Sales Account'), transaction_id: txnId, debit_paise: netBase, credit_paise: 0 });
                    if (taxPaise > 0)
                        lines.push({ account_id: this.journal.getAccountIdByName('Output GST Payable'), transaction_id: txnId, debit_paise: taxPaise, credit_paise: 0 });
                    if (cessPaise > 0)
                        lines.push({ account_id: this.journal.getAccountIdByName('Output Cess Payable'), transaction_id: txnId, debit_paise: cessPaise, credit_paise: 0 });
                    lines.push({ account_id: this.journal.getAccountIdByName('Accounts Receivable'), party_id: input.party_id ?? null, transaction_id: txnId, debit_paise: 0, credit_paise: totalPaise });
                }
                this.journal.postJournalBatch({ entry_date: txnDate, source_type: 'transaction', source_id: txnId, narration: `${txnNumber} (credit_note: ${noteReason || 'adjustment'})`, lines });
                if (!isPurch && totalReturnCogsPaise > 0) {
                    this.journal.postJournalBatch({
                        entry_date: txnDate,
                        source_type: 'transaction',
                        source_id: txnId,
                        narration: `Inventory Restore & COGS Reversal: ${txnNumber}`,
                        lines: [
                            { account_id: this.journal.getAccountIdByName('Inventory Asset'), transaction_id: txnId, debit_paise: totalReturnCogsPaise, credit_paise: 0 },
                            { account_id: this.journal.getAccountIdByName('Cost of Goods Sold'), transaction_id: txnId, debit_paise: 0, credit_paise: totalReturnCogsPaise },
                        ],
                    });
                }
            }
            else if (input.txn_type === 'debit_note' && totalPaise > 0) {
                const isPurch = noteDirection === 'purchase';
                const netBase = Math.max(0, subtotalPaise - discountPaise);
                const lines = [];
                if (isPurch) {
                    if (netBase > 0)
                        lines.push({ account_id: this.journal.getAccountIdByName(affectInventory ? 'Inventory Asset' : 'Purchase Account'), transaction_id: txnId, debit_paise: netBase, credit_paise: 0 });
                    if (taxPaise > 0 && isItcEligible)
                        lines.push({ account_id: this.journal.getAccountIdByName('Input GST Credit'), transaction_id: txnId, debit_paise: taxPaise, credit_paise: 0 });
                    if (cessPaise > 0 && isItcEligible)
                        lines.push({ account_id: this.journal.getAccountIdByName('Input Cess Credit'), transaction_id: txnId, debit_paise: cessPaise, credit_paise: 0 });
                    lines.push({ account_id: this.journal.getAccountIdByName('Accounts Payable'), party_id: input.party_id ?? null, transaction_id: txnId, debit_paise: 0, credit_paise: totalPaise });
                }
                else {
                    lines.push({ account_id: this.journal.getAccountIdByName('Accounts Receivable'), party_id: input.party_id ?? null, transaction_id: txnId, debit_paise: totalPaise, credit_paise: 0 });
                    if (netBase > 0)
                        lines.push({ account_id: this.journal.getAccountIdByName('Sales Account'), transaction_id: txnId, debit_paise: 0, credit_paise: netBase });
                    if (taxPaise > 0)
                        lines.push({ account_id: this.journal.getAccountIdByName('Output GST Payable'), transaction_id: txnId, debit_paise: 0, credit_paise: taxPaise });
                    if (cessPaise > 0)
                        lines.push({ account_id: this.journal.getAccountIdByName('Output Cess Payable'), transaction_id: txnId, debit_paise: 0, credit_paise: cessPaise });
                }
                this.journal.postJournalBatch({ entry_date: txnDate, source_type: 'transaction', source_id: txnId, narration: `${txnNumber} (debit_note: ${noteReason || 'adjustment'})`, lines });
                if (!isPurch && totalCogsPaise > 0) {
                    this.journal.postJournalBatch({
                        entry_date: txnDate,
                        source_type: 'transaction',
                        source_id: txnId,
                        narration: `COGS & Inventory Reduction: ${txnNumber}`,
                        lines: [
                            { account_id: this.journal.getAccountIdByName('Cost of Goods Sold'), transaction_id: txnId, debit_paise: totalCogsPaise, credit_paise: 0 },
                            { account_id: this.journal.getAccountIdByName('Inventory Asset'), transaction_id: txnId, debit_paise: 0, credit_paise: totalCogsPaise },
                        ],
                    });
                }
            }
            else if (input.txn_type === 'expense' && totalPaise > 0) {
                const cashId = this.journal.getAccountIdByName('Cash in Hand');
                const expId = this.journal.getAccountIdByName('Operating Expenses');
                this.journal.postJournalBatch({
                    entry_date: txnDate,
                    source_type: 'transaction',
                    source_id: txnId,
                    narration: `${txnNumber} - ${input.notes?.trim() || 'Expense'}`,
                    lines: [
                        { account_id: expId, transaction_id: txnId, debit_paise: totalPaise, credit_paise: 0 },
                        { account_id: cashId, transaction_id: txnId, debit_paise: 0, credit_paise: totalPaise },
                    ],
                });
                db.run("UPDATE transactions SET paid_paise = ?, balance_due_paise = 0, status = 'paid' WHERE id = ?", [
                    totalPaise,
                    txnId,
                ]);
            }
            // Reconcile historical COGS for any backdated inbound/return inventory movements
            if (!isDraft &&
                (input.txn_type === 'purchase' ||
                    input.txn_type === 'purchase_return' ||
                    input.txn_type === 'sale_return' ||
                    input.txn_type === 'credit_note')) {
                const itemIds = [...new Set(input.items.map((l) => l.item_id).filter((id) => Boolean(id)))];
                for (const iid of itemIds) {
                    this.inventory.reconcileHistoricalCogsForItem(iid, {
                        movementDate: txnDate,
                        sourceEventKey: `${input.txn_type}:${txnNumber}`,
                    });
                }
            }
            // Immediate payment / sales return refund / standalone payment_in / payment_out
            if ((input.txn_type === 'sale' || input.txn_type === 'purchase' || input.txn_type === 'sale_return') &&
                immediatePaidPaise > 0) {
                const cashId = this.journal.getAccountIdByName('Cash in Hand');
                const payAccId = input.payment_account_id ?? cashId;
                const payMode = input.payment_mode ?? 'cash';
                this.payments.recordPaymentInCurrentTx({
                    payment_date: txnDate,
                    direction: input.txn_type === 'sale' ? 'in' : 'out',
                    party_id: input.party_id ?? null,
                    payment_mode: payMode,
                    account_id: payAccId,
                    amount: (0, money_1.fromPaise)(immediatePaidPaise),
                    notes: input.txn_type === 'sale_return'
                        ? input.notes?.trim() || `Refund for ${txnNumber}`
                        : `Payment with ${txnNumber}`,
                    allocations: [{ transaction_id: txnId, allocated_amount: (0, money_1.fromPaise)(immediatePaidPaise) }],
                });
            }
            else if ((input.txn_type === 'payment_in' || input.txn_type === 'payment_out') &&
                totalPaise > 0) {
                const cashId = this.journal.getAccountIdByName('Cash in Hand');
                this.payments.recordPaymentInCurrentTx({
                    payment_date: txnDate,
                    direction: input.txn_type === 'payment_in' ? 'in' : 'out',
                    party_id: input.party_id ?? null,
                    payment_mode: 'cash',
                    account_id: cashId,
                    amount: (0, money_1.fromPaise)(totalPaise),
                    notes: input.notes?.trim() || txnNumber,
                });
                db.run("UPDATE transactions SET paid_paise = ?, balance_due_paise = 0, status = 'paid' WHERE id = ?", [
                    totalPaise,
                    txnId,
                ]);
            }
            for (const parentId of touchedParentIds) {
                this.refreshParentDocumentStatus(parentId);
            }
            if (input.party_id && input.txn_type !== 'estimate' && !isOrderOrChallan) {
                this.payments.reconcilePartyBalanceFromLedger(input.party_id);
            }
            this.journal.recordAuditLog({
                entity_type: 'transaction',
                entity_id: txnId,
                action: 'create',
                after: { txn_type: input.txn_type, txn_number: txnNumber, txn_date: txnDate, total_paise: totalPaise, status: initialStatus },
                ref_type: 'transaction',
                ref_id: txnId,
            });
        });
        this.persist();
        return this.getTransactionDetail(txnId);
    }
    refreshParentDocumentStatus(parentTxnId) {
        const db = this.getDb();
        const parent = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, txn_type, status FROM transactions WHERE id = ?', [parentTxnId]);
        if (!parent || parent.status === 'cancelled' || parent.status === 'draft')
            return;
        if (parent.txn_type !== 'purchase_order' &&
            parent.txn_type !== 'sale_order' &&
            parent.txn_type !== 'delivery_challan') {
            return;
        }
        const lines = (0, sqlHelpers_1.queryAll)(db, 'SELECT id, qty_milli FROM transaction_items WHERE transaction_id = ?', [parentTxnId]);
        if (lines.length === 0)
            return;
        let allFulfilled = true;
        let anyFulfilled = false;
        for (const line of lines) {
            const converted = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(dl.converted_qty_milli), 0) AS total
           FROM document_links dl
           JOIN transactions ct ON ct.id = dl.child_txn_id
           WHERE dl.parent_item_id = ? AND ct.status != 'cancelled'`, [line.id])?.total ?? 0;
            if (converted > 0)
                anyFulfilled = true;
            if (converted < line.qty_milli)
                allFulfilled = false;
        }
        const nextStatus = allFulfilled
            ? parent.txn_type === 'delivery_challan'
                ? 'converted'
                : 'completed'
            : anyFulfilled
                ? 'partial'
                : 'open';
        db.run('UPDATE transactions SET status = ? WHERE id = ?', [nextStatus, parentTxnId]);
    }
    updateOrderOrChallan(input) {
        const db = this.getDb();
        const existing = this.getTransactionDetail(input.id);
        if (existing.txn_type !== 'purchase_order' &&
            existing.txn_type !== 'sale_order' &&
            existing.txn_type !== 'delivery_challan') {
            throw new Error('Only Purchase Orders, Sales Orders, and Delivery Challans can be edited via this method.');
        }
        if (existing.status === 'cancelled' || existing.status === 'completed' || existing.status === 'converted') {
            throw new Error(`Cannot edit a ${existing.status} document.`);
        }
        if (existing.txn_type === 'delivery_challan' && existing.status !== 'draft') {
            throw new Error('Delivered challans are immutable. Cancel and create a new challan instead.');
        }
        const activeChildCount = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt
         FROM document_links dl
         JOIN transactions ct ON ct.id = dl.child_txn_id
         WHERE dl.parent_txn_id = ? AND ct.status != 'cancelled'`, [existing.id])?.cnt ?? 0;
        if (activeChildCount > 0) {
            throw new Error('Cannot edit a document that already has active linked receipts, challans, or invoices.');
        }
        const txnDate = input.txn_date || existing.txn_date;
        const discountPaise = (0, money_1.toPaise)(Number(input.discount_amount ?? 0));
        const roundOffPaise = (0, money_1.toPaise)(Number(input.round_off ?? 0));
        let subtotalPaise = 0;
        let taxPaise = 0;
        for (const line of input.items) {
            const lineTotalP = (0, money_1.toPaise)(Number(line.line_total));
            const lineTaxP = (0, money_1.toPaise)(Number(line.tax_amount));
            subtotalPaise += lineTotalP - lineTaxP;
            taxPaise += lineTaxP;
        }
        const totalPaise = Math.max(0, subtotalPaise + taxPaise - discountPaise + roundOffPaise);
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            this.journal.assertDateNotLocked(existing.txn_date);
            this.journal.assertDateNotLocked(txnDate);
            const nextStatus = input.publish
                ? 'open'
                : input.is_draft
                    ? 'draft'
                    : existing.status;
            const resolvedWarehouseId = input.warehouse_id ?? existing.warehouse_id ?? this.inventory.getDefaultWarehouseId();
            db.run(`UPDATE transactions
         SET txn_date = ?, due_date = ?, warehouse_id = ?, party_id = ?,
             subtotal_paise = ?, discount_paise = ?, tax_paise = ?, round_off_paise = ?,
             total_paise = ?, status = ?, notes = ?, terms = ?
         WHERE id = ?`, [
                txnDate,
                input.due_date?.trim() || null,
                resolvedWarehouseId,
                input.party_id ?? null,
                subtotalPaise,
                discountPaise,
                taxPaise,
                roundOffPaise,
                totalPaise,
                nextStatus,
                input.notes?.trim() ?? '',
                input.terms?.trim() ?? '',
                existing.id,
            ]);
            db.run('DELETE FROM transaction_items WHERE transaction_id = ?', [existing.id]);
            const shouldDeductStock = existing.txn_type === 'delivery_challan' && nextStatus !== 'draft';
            for (const line of input.items) {
                const qtyMilli = (0, money_1.toMilli)(Number(line.qty));
                const unitPricePaise = (0, money_1.toPaise)(Number(line.unit_price));
                const lineTaxPaise = (0, money_1.toPaise)(Number(line.tax_amount));
                const lineTotalPaise = (0, money_1.toPaise)(Number(line.line_total));
                db.run(`INSERT INTO transaction_items (
            transaction_id, item_id, description, qty_milli, unit_price_paise, discount_percent,
            tax_rate_id, tax_paise, line_total_paise, cogs_paise
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`, [
                    existing.id,
                    line.item_id ?? null,
                    line.description.trim() || 'Item',
                    qtyMilli,
                    unitPricePaise,
                    Number(line.discount_percent ?? 0),
                    line.tax_rate_id ?? null,
                    lineTaxPaise,
                    lineTotalPaise,
                ]);
                const txnItemId = (0, sqlHelpers_1.lastInsertId)(db);
                if (shouldDeductStock && line.item_id) {
                    const item = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, type FROM items WHERE id = ?', [line.item_id]);
                    if (item?.type === 'product' && qtyMilli > 0) {
                        const mv = this.inventory.recordMovement({
                            item_id: item.id,
                            transaction_id: existing.id,
                            transaction_item_id: txnItemId,
                            warehouse_id: resolvedWarehouseId,
                            movement_kind: 'issue',
                            source_event_key: `txn_item:${txnItemId}:issue`,
                            qty_delta_milli: -qtyMilli,
                            movement_date: txnDate,
                            reason: `${existing.txn_number} (delivery_challan)`,
                        });
                        if (mv.cogsPaise > 0) {
                            db.run('UPDATE transaction_items SET cogs_paise = ? WHERE id = ?', [mv.cogsPaise, txnItemId]);
                        }
                    }
                }
            }
            this.journal.recordAuditLog({
                entity_type: 'transaction',
                entity_id: existing.id,
                action: input.publish ? 'publish' : 'update',
                before: { status: existing.status, total: existing.total_amount },
                after: { status: nextStatus, total_paise: totalPaise },
                ref_type: 'transaction',
                ref_id: existing.id,
            });
        });
        this.persist();
        return this.getTransactionDetail(existing.id);
    }
    cancelTransaction(txnId, reason = '') {
        const db = this.getDb();
        const detail = this.getTransactionDetail(txnId);
        if (detail.status === 'cancelled') {
            throw new Error('This document is already cancelled.');
        }
        if (detail.is_rcm && (detail.rcm_settled_amount ?? 0) > 0) {
            throw new Error('Reverse active RCM government tax settlements before cancelling this RCM purchase.');
        }
        const activeChildCount = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt
         FROM document_links dl
         JOIN transactions ct ON ct.id = dl.child_txn_id
         WHERE dl.parent_txn_id = ? AND ct.status != 'cancelled'`, [txnId])?.cnt ?? 0;
        if (activeChildCount > 0) {
            throw new Error('Cannot cancel a document that has active linked receipts, challans, or invoices.');
        }
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            this.journal.assertDateNotLocked(detail.txn_date);
            // Reverse any associated journals immutably
            const journals = (0, sqlHelpers_1.queryAll)(db, "SELECT id FROM journal_entries WHERE source_type = 'transaction' AND source_id = ? AND is_reversal = 0", [txnId]);
            for (const j of journals) {
                const rev = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM journal_entries WHERE reversed_journal_id = ?', [j.id]);
                if (!rev) {
                    this.journal.reverseJournal(j.id, detail.txn_date, reason || `Cancelled ${detail.txn_number}`);
                }
            }
            // Compensating stock movements without deleting historical records
            const origMovements = (0, sqlHelpers_1.queryAll)(db, "SELECT id, item_id, warehouse_id, qty_delta_milli, unit_cost_micros FROM stock_movements WHERE transaction_id = ? AND movement_kind != 'reversal'", [txnId]);
            for (const m of origMovements) {
                const revMv = this.inventory.recordMovement({
                    item_id: m.item_id,
                    transaction_id: txnId,
                    warehouse_id: m.warehouse_id,
                    movement_kind: 'reversal',
                    source_event_key: `cancel_reversal:${m.id}`,
                    qty_delta_milli: -m.qty_delta_milli,
                    unit_cost_micros: m.unit_cost_micros,
                    movement_date: detail.txn_date,
                    reason: `Cancel ${detail.txn_number}${reason ? `: ${reason}` : ''}`,
                });
                this.advancedInventory?.restoreBatchesForMovementInCurrentTx({
                    orig_stock_movement_id: m.id,
                    rev_stock_movement_id: revMv.movementId,
                    movement_date: detail.txn_date,
                    reason: `Cancel ${detail.txn_number}`,
                });
            }
            db.run("UPDATE transactions SET status = 'cancelled', balance_due_paise = 0 WHERE id = ?", [txnId]);
            // Refresh any parent order/challan statuses
            const parentRows = (0, sqlHelpers_1.queryAll)(db, 'SELECT DISTINCT parent_txn_id FROM document_links WHERE child_txn_id = ?', [txnId]);
            for (const pr of parentRows) {
                this.refreshParentDocumentStatus(pr.parent_txn_id);
            }
            if (detail.party_id) {
                this.payments.reconcilePartyBalanceFromLedger(detail.party_id);
            }
            this.journal.recordAuditLog({
                entity_type: 'transaction',
                entity_id: txnId,
                action: 'cancel',
                reason,
                before: { status: detail.status },
                after: { status: 'cancelled' },
                ref_type: 'transaction',
                ref_id: txnId,
            });
        });
        this.persist();
        return this.getTransactionDetail(txnId);
    }
    getDocumentConversionContext(parentTxnId) {
        const db = this.getDb();
        const parent = this.getTransactionDetail(parentTxnId);
        const rawLines = (0, sqlHelpers_1.queryAll)(db, `SELECT ti.id AS parent_item_id, ti.item_id, i.type AS item_type, ti.description,
              ti.qty_milli, ti.unit_price_paise, ti.discount_percent, ti.tax_rate_id,
              tr.name AS tax_rate_name, tr.rate_percent AS tax_rate_percent,
              i.unit AS unit, i.hsn_sac AS hsn_sac
       FROM transaction_items ti
       LEFT JOIN items i ON i.id = ti.item_id
       LEFT JOIN tax_rates tr ON tr.id = ti.tax_rate_id
       WHERE ti.transaction_id = ?
       ORDER BY ti.id ASC`, [parentTxnId]);
        const lines = rawLines.map((rl) => {
            const convertedMilli = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(dl.converted_qty_milli), 0) AS total
           FROM document_links dl
           JOIN transactions ct ON ct.id = dl.child_txn_id
           WHERE dl.parent_item_id = ? AND ct.status != 'cancelled'`, [rl.parent_item_id])?.total ?? 0;
            const remainingMilli = Math.max(0, rl.qty_milli - convertedMilli);
            return {
                parent_item_id: rl.parent_item_id,
                item_id: rl.item_id,
                item_type: rl.item_type,
                description: rl.description,
                ordered_qty: (0, money_1.fromMilli)(rl.qty_milli),
                converted_qty: (0, money_1.fromMilli)(convertedMilli),
                remaining_qty: (0, money_1.fromMilli)(remainingMilli),
                unit_price: (0, money_1.fromPaise)(rl.unit_price_paise),
                discount_percent: rl.discount_percent,
                tax_rate_id: rl.tax_rate_id,
                tax_rate_name: rl.tax_rate_name ?? 'GST 0%',
                tax_rate_percent: rl.tax_rate_percent ?? 0,
                unit: rl.unit ?? 'PCS',
                hsn_sac: rl.hsn_sac ?? '',
            };
        });
        const childRows = (0, sqlHelpers_1.queryAll)(db, `SELECT ct.id, ct.txn_type, ct.txn_number, ct.txn_date, ct.total_paise, ct.status,
              SUM(dl.converted_qty_milli) AS converted_milli
       FROM document_links dl
       JOIN transactions ct ON ct.id = dl.child_txn_id
       WHERE dl.parent_txn_id = ?
       GROUP BY ct.id
       ORDER BY ct.txn_date DESC, ct.id DESC`, [parentTxnId]);
        const linked_children = childRows.map((c) => ({
            id: c.id,
            txn_type: c.txn_type,
            txn_number: c.txn_number,
            txn_date: c.txn_date,
            total_amount: (0, money_1.fromPaise)(c.total_paise),
            status: c.status,
            converted_qty: (0, money_1.fromMilli)(c.converted_milli),
        }));
        return { parent, lines, linked_children };
    }
    convertEstimateToSale(estimateId) {
        const est = this.getTransactionDetail(estimateId);
        if (est.txn_type !== 'estimate') {
            throw new Error('Only estimates can be converted to sales invoices.');
        }
        if (est.status === 'converted') {
            throw new Error('This estimate has already been converted.');
        }
        const createdSale = this.createTransaction({
            txn_type: 'sale',
            txn_date: new Date().toISOString().slice(0, 10),
            party_id: est.party_id,
            discount_amount: est.discount_amount,
            round_off: est.round_off,
            paid_amount: 0,
            notes: `Converted from ${est.txn_number}${est.notes ? ` — ${est.notes}` : ''}`,
            items: est.items.map((it) => ({
                item_id: it.item_id,
                description: it.description,
                qty: it.qty,
                unit_price: it.unit_price,
                discount_percent: it.discount_percent,
                tax_rate_id: it.tax_rate_id,
                tax_amount: it.tax_amount,
                line_total: it.line_total,
            })),
        });
        const db = this.getDb();
        db.run("UPDATE transactions SET status = 'converted' WHERE id = ?", [estimateId]);
        this.persist();
        return createdSale;
    }
    deleteTransaction(txnId) {
        const db = this.getDb();
        const detail = this.getTransactionDetail(txnId);
        const hasChildren = (0, sqlHelpers_1.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM document_links WHERE parent_txn_id = ?', [txnId]);
        if (hasChildren && hasChildren.cnt > 0) {
            throw new Error('Cannot delete a document that has linked child invoices/challans.');
        }
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            this.journal.assertDateNotLocked(detail.txn_date);
            // Reverse any associated journals immutably & detach transaction_id FK so journal history stays intact
            const journals = (0, sqlHelpers_1.queryAll)(db, "SELECT id FROM journal_entries WHERE source_type = 'transaction' AND source_id = ? AND is_reversal = 0", [txnId]);
            for (const j of journals) {
                const rev = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM journal_entries WHERE reversed_journal_id = ?', [j.id]);
                if (!rev) {
                    this.journal.reverseJournal(j.id, detail.txn_date, `Reversal on delete of ${detail.txn_number}`);
                }
            }
            db.run('UPDATE ledger_entries SET transaction_id = NULL WHERE transaction_id = ?', [txnId]);
            // Reverse any associated payment allocations/payments
            const linkedPaymentIds = (0, sqlHelpers_1.queryAll)(db, 'SELECT DISTINCT payment_id FROM payment_allocations WHERE transaction_id = ?', [txnId]);
            for (const lp of linkedPaymentIds) {
                const pJournals = (0, sqlHelpers_1.queryAll)(db, "SELECT id FROM journal_entries WHERE source_type = 'payment' AND source_id = ? AND is_reversal = 0", [lp.payment_id]);
                for (const pj of pJournals) {
                    const rev = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM journal_entries WHERE reversed_journal_id = ?', [pj.id]);
                    if (!rev) {
                        this.journal.reverseJournal(pj.id, detail.txn_date, `Reversal of payment #${lp.payment_id}`);
                    }
                }
                db.run("UPDATE payments SET cheque_status = 'reversed' WHERE id = ?", [lp.payment_id]);
            }
            const parentRows = (0, sqlHelpers_1.queryAll)(db, 'SELECT DISTINCT parent_txn_id FROM document_links WHERE child_txn_id = ?', [txnId]);
            // Record compensating reversal stock movements before deleting transaction
            const origMovements = (0, sqlHelpers_1.queryAll)(db, "SELECT id, item_id, warehouse_id, qty_delta_milli, unit_cost_micros FROM stock_movements WHERE transaction_id = ? AND movement_kind != 'reversal'", [txnId]);
            db.run('UPDATE stock_movements SET transaction_id = NULL, transaction_item_id = NULL WHERE transaction_id = ?', [
                txnId,
            ]);
            for (const m of origMovements) {
                const revMv = this.inventory.recordMovement({
                    item_id: m.item_id,
                    warehouse_id: m.warehouse_id,
                    movement_kind: 'reversal',
                    source_event_key: `reversal:${m.id}`,
                    qty_delta_milli: -m.qty_delta_milli,
                    unit_cost_micros: m.unit_cost_micros,
                    movement_date: detail.txn_date,
                    reason: `Reversal of ${detail.txn_number}`,
                });
                this.advancedInventory?.restoreBatchesForMovementInCurrentTx({
                    orig_stock_movement_id: m.id,
                    rev_stock_movement_id: revMv.movementId,
                    movement_date: detail.txn_date,
                    reason: `Reversal of ${detail.txn_number}`,
                });
            }
            db.run('DELETE FROM transactions WHERE id = ?', [txnId]);
            for (const pr of parentRows) {
                this.refreshParentDocumentStatus(pr.parent_txn_id);
            }
            if (detail.party_id && detail.txn_type !== 'estimate') {
                this.payments.reconcilePartyBalanceFromLedger(detail.party_id);
            }
            this.journal.recordAuditLog({
                entity_type: 'transaction',
                entity_id: txnId,
                action: 'delete_reverse',
                before: { txn_type: detail.txn_type, txn_number: detail.txn_number, txn_date: detail.txn_date, total_amount: detail.total_amount },
                ref_type: 'transaction',
                ref_id: txnId,
            });
        });
        this.persist();
    }
    listEligibleSalesForReturn() {
        const db = this.getDb();
        const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT t.id, t.txn_number, t.txn_date, t.party_id, p.name AS party_name,
              p.state_code AS party_state_code, t.total_paise, t.balance_due_paise,
              COALESCE((SELECT SUM(ti.qty_milli) FROM transaction_items ti WHERE ti.transaction_id = t.id), 0) AS sold_milli,
              COALESCE((
                SELECT SUM(dl.converted_qty_milli)
                FROM document_links dl
                JOIN transactions ct ON ct.id = dl.child_txn_id
                WHERE dl.parent_txn_id = t.id AND ct.txn_type = 'sale_return' AND ct.status != 'cancelled'
              ), 0) AS returned_milli
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.txn_type = 'sale' AND t.status NOT IN ('draft', 'cancelled')
       ORDER BY t.txn_date DESC, t.id DESC`);
        return rows
            .filter((r) => r.sold_milli - r.returned_milli > 0)
            .map((r) => ({
            id: r.id,
            txn_number: r.txn_number,
            txn_date: r.txn_date,
            party_id: r.party_id,
            party_name: r.party_name || 'Walk-in / Cash',
            party_state_code: r.party_state_code || '',
            total_amount: (0, money_1.fromPaise)(r.total_paise),
            balance_due: (0, money_1.fromPaise)(r.balance_due_paise),
            total_sold_qty: (0, money_1.fromMilli)(r.sold_milli),
            total_returned_qty: (0, money_1.fromMilli)(r.returned_milli),
            remaining_returnable_qty: (0, money_1.fromMilli)(r.sold_milli - r.returned_milli),
        }));
    }
    getSaleReturnContext(saleTxnId) {
        const db = this.getDb();
        const invoice = this.getTransactionDetail(saleTxnId);
        if (invoice.txn_type !== 'sale') {
            throw new Error(`Transaction #${saleTxnId} is not a sales invoice.`);
        }
        const lineRows = (0, sqlHelpers_1.queryAll)(db, `SELECT ti.id, ti.item_id, i.type AS item_type, ti.description, ti.qty_milli,
              ti.unit_price_paise, ti.discount_percent, ti.tax_rate_id,
              tr.name AS tax_rate_name, tr.rate_percent AS tax_rate_percent,
              ti.tax_paise, ti.line_total_paise,
              COALESCE((
                SELECT SUM(dl.converted_qty_milli)
                FROM document_links dl
                JOIN transactions ct ON ct.id = dl.child_txn_id
                WHERE dl.parent_item_id = ti.id AND ct.txn_type = 'sale_return' AND ct.status != 'cancelled'
              ), 0) AS returned_milli
       FROM transaction_items ti
       LEFT JOIN items i ON i.id = ti.item_id
       LEFT JOIN tax_rates tr ON tr.id = ti.tax_rate_id
       WHERE ti.transaction_id = ?
       ORDER BY ti.id ASC`, [saleTxnId]);
        const lines = lineRows.map((r) => {
            const origQty = (0, money_1.fromMilli)(r.qty_milli);
            const retQty = (0, money_1.fromMilli)(r.returned_milli);
            const remQty = (0, money_1.fromMilli)(Math.max(0, r.qty_milli - r.returned_milli));
            return {
                parent_item_id: r.id,
                item_id: r.item_id,
                item_type: r.item_type,
                description: r.description,
                original_qty: origQty,
                returned_qty: retQty,
                remaining_qty: remQty,
                unit_price: (0, money_1.fromPaise)(r.unit_price_paise),
                discount_percent: r.discount_percent,
                tax_rate_id: r.tax_rate_id,
                tax_rate_name: r.tax_rate_name || '0%',
                tax_rate_percent: r.tax_rate_percent ?? 0,
                original_taxable: (0, money_1.fromPaise)(r.line_total_paise - r.tax_paise),
                original_tax_amount: (0, money_1.fromPaise)(r.tax_paise),
                original_line_total: (0, money_1.fromPaise)(r.line_total_paise),
            };
        });
        const retRows = (0, sqlHelpers_1.queryAll)(db, `SELECT ct.id, ct.txn_number, ct.txn_date, ct.total_paise, ct.paid_paise,
              ct.balance_due_paise, ct.status, SUM(dl.converted_qty_milli) AS returned_milli
       FROM document_links dl
       JOIN transactions ct ON ct.id = dl.child_txn_id
       WHERE dl.parent_txn_id = ? AND ct.txn_type = 'sale_return'
       GROUP BY ct.id
       ORDER BY ct.txn_date DESC, ct.id DESC`, [saleTxnId]);
        const linked_returns = retRows.map((r) => ({
            id: r.id,
            txn_number: r.txn_number,
            txn_date: r.txn_date,
            total_amount: (0, money_1.fromPaise)(r.total_paise),
            paid_amount: (0, money_1.fromPaise)(r.paid_paise),
            balance_due: (0, money_1.fromPaise)(r.balance_due_paise),
            status: r.status,
            returned_qty: (0, money_1.fromMilli)(r.returned_milli),
        }));
        return { invoice, lines, linked_returns };
    }
    listRcmRules() {
        const db = this.getDb();
        const rows = (0, sqlHelpers_1.queryAll)(db, 'SELECT * FROM rcm_rules WHERE is_active = 1 ORDER BY id');
        return rows.map((r) => ({
            id: r.id,
            rule_code: r.rule_code,
            supply_category: r.supply_category,
            notification_ref: r.notification_ref,
            default_tax_percent: Number(r.default_tax_percent || 0),
            applies_to_unregistered: r.applies_to_unregistered === 1,
            itc_eligible_default: r.itc_eligible_default === 1,
            is_active: r.is_active === 1,
        }));
    }
    listRcmSettlements(transactionId) {
        const db = this.getDb();
        const rows = (0, sqlHelpers_1.queryAll)(db, 'SELECT * FROM rcm_settlements WHERE transaction_id = ? ORDER BY id DESC', [transactionId]);
        return rows.map((r) => ({
            id: r.id,
            transaction_id: r.transaction_id,
            payment_date: r.payment_date,
            account_id: r.account_id,
            amount: (0, money_1.fromPaise)(r.amount_paise),
            cgst_amount: (0, money_1.fromPaise)(r.cgst_paise),
            sgst_amount: (0, money_1.fromPaise)(r.sgst_paise),
            utgst_amount: (0, money_1.fromPaise)(r.utgst_paise),
            igst_amount: (0, money_1.fromPaise)(r.igst_paise),
            cess_amount: (0, money_1.fromPaise)(r.cess_paise),
            reference_no: r.reference_no,
            notes: r.notes,
            is_reversed: r.is_reversed === 1,
            reversal_reason: r.reversal_reason,
        }));
    }
    getGstCashLedgerBalancePaise() {
        const db = this.getDb();
        const dep = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(cgst_paise), 0) AS cgst,
              COALESCE(SUM(sgst_paise), 0) AS sgst,
              COALESCE(SUM(utgst_paise), 0) AS utgst,
              COALESCE(SUM(igst_paise), 0) AS igst,
              COALESCE(SUM(cess_paise), 0) AS cess,
              COALESCE(SUM(total_paise), 0) AS tot
       FROM gst_cash_ledger_deposits
       WHERE is_reversed = 0`) ?? { cgst: 0, sgst: 0, utgst: 0, igst: 0, cess: 0, tot: 0 };
        const off = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(cgst_paise), 0) AS cgst,
              COALESCE(SUM(sgst_paise), 0) AS sgst,
              COALESCE(SUM(utgst_paise), 0) AS utgst,
              COALESCE(SUM(igst_paise), 0) AS igst,
              COALESCE(SUM(cess_paise), 0) AS cess,
              COALESCE(SUM(amount_paise), 0) AS tot
       FROM rcm_settlements
       WHERE is_reversed = 0`) ?? { cgst: 0, sgst: 0, utgst: 0, igst: 0, cess: 0, tot: 0 };
        return {
            cgst: dep.cgst - off.cgst,
            sgst: dep.sgst - off.sgst,
            utgst: dep.utgst - off.utgst,
            igst: dep.igst - off.igst,
            cess: dep.cess - off.cess,
            total: dep.tot - off.tot,
        };
    }
    getGstCashLedgerBalance() {
        const b = this.getGstCashLedgerBalancePaise();
        return {
            cgst: (0, money_1.fromPaise)(b.cgst),
            sgst: (0, money_1.fromPaise)(b.sgst),
            utgst: (0, money_1.fromPaise)(b.utgst),
            igst: (0, money_1.fromPaise)(b.igst),
            cess: (0, money_1.fromPaise)(b.cess),
            total: (0, money_1.fromPaise)(b.total),
        };
    }
    listGstCashDeposits() {
        const db = this.getDb();
        const rows = (0, sqlHelpers_1.queryAll)(db, 'SELECT * FROM gst_cash_ledger_deposits ORDER BY id DESC');
        return rows.map((r) => ({
            id: r.id,
            deposit_date: r.deposit_date,
            account_id: r.account_id,
            challan_no: r.challan_no,
            cin: r.cin,
            tax_period: r.tax_period,
            cgst_amount: (0, money_1.fromPaise)(r.cgst_paise),
            sgst_amount: (0, money_1.fromPaise)(r.sgst_paise),
            utgst_amount: (0, money_1.fromPaise)(r.utgst_paise),
            igst_amount: (0, money_1.fromPaise)(r.igst_paise),
            cess_amount: (0, money_1.fromPaise)(r.cess_paise),
            total_amount: (0, money_1.fromPaise)(r.total_paise),
            is_reversed: r.is_reversed === 1,
            reversal_reason: r.reversal_reason,
        }));
    }
    depositGstCashLedger(input) {
        const db = this.getDb();
        const challanNo = input.challan_no?.trim() || '';
        if (!challanNo)
            throw new Error('PMT-06 Challan number is required for GST Electronic Cash Ledger deposit.');
        const cin = input.cin?.trim() || '';
        const dupChallan = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM gst_cash_ledger_deposits WHERE challan_no = ? AND is_reversed = 0', [challanNo]);
        if (dupChallan)
            throw new Error(`Duplicate challan number "${challanNo}" in GST Electronic Cash Ledger.`);
        if (cin) {
            const dupCin = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM gst_cash_ledger_deposits WHERE cin = ? AND is_reversed = 0', [cin]);
            if (dupCin)
                throw new Error(`Duplicate CIN "${cin}" in GST Electronic Cash Ledger.`);
        }
        const cgstPaise = (0, money_1.toPaise)(Number(input.cgst_amount ?? 0));
        const sgstPaise = (0, money_1.toPaise)(Number(input.sgst_amount ?? 0));
        const utgstPaise = (0, money_1.toPaise)(Number(input.utgst_amount ?? 0));
        const igstPaise = (0, money_1.toPaise)(Number(input.igst_amount ?? 0));
        const cessPaise = (0, money_1.toPaise)(Number(input.cess_amount ?? 0));
        if (cgstPaise < 0 || sgstPaise < 0 || utgstPaise < 0 || igstPaise < 0 || cessPaise < 0) {
            throw new Error('Tax head deposit amounts cannot be negative.');
        }
        const totalPaise = cgstPaise + sgstPaise + utgstPaise + igstPaise + cessPaise;
        if (totalPaise <= 0) {
            throw new Error('Total GST Electronic Cash Ledger deposit must be greater than zero.');
        }
        const bankOrCashAcc = (0, sqlHelpers_1.queryOne)(db, `SELECT a.id, a.name
       FROM accounts a
       WHERE a.id = ? AND a.group_type = 'asset'
         AND (a.name = 'Cash in Hand' OR EXISTS (SELECT 1 FROM bank_accounts ba WHERE ba.account_id = a.id))`, [input.account_id]);
        if (!bankOrCashAcc) {
            throw new Error('GST Electronic Cash Ledger deposit must be funded from Cash or an active Bank account.');
        }
        this.journal.assertDateNotLocked(input.deposit_date);
        let depositId = 0;
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            const cashLedgerId = this.journal.getAccountIdByName('GST Electronic Cash Ledger');
            const journalId = this.journal.postJournalBatch({
                entry_date: input.deposit_date,
                source_type: 'transaction',
                source_id: 0,
                narration: `GST Cash Ledger Deposit (${challanNo}${cin ? ` / CIN ${cin}` : ''})`,
                lines: [
                    { account_id: cashLedgerId, debit_paise: totalPaise, credit_paise: 0 },
                    { account_id: bankOrCashAcc.id, debit_paise: 0, credit_paise: totalPaise },
                ],
            });
            db.run(`INSERT INTO gst_cash_ledger_deposits (
           deposit_date, account_id, challan_no, cin, tax_period,
           cgst_paise, sgst_paise, utgst_paise, igst_paise, cess_paise, total_paise,
           notes, journal_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
                input.deposit_date,
                bankOrCashAcc.id,
                challanNo,
                cin,
                input.tax_period?.trim() || '',
                cgstPaise,
                sgstPaise,
                utgstPaise,
                igstPaise,
                cessPaise,
                totalPaise,
                input.notes?.trim() || '',
                journalId,
            ]);
            depositId = (0, sqlHelpers_1.lastInsertId)(db);
            this.journal.recordAuditLog({
                entity_type: 'gst_cash_deposit',
                entity_id: depositId,
                action: 'deposit',
                reason: `Deposited ${(0, money_1.fromPaise)(totalPaise)} to GST Electronic Cash Ledger (${challanNo})`,
                after: { challan_no: challanNo, cin, total_paise: totalPaise },
            });
        });
        this.persist();
        return { id: depositId, total_amount: (0, money_1.fromPaise)(totalPaise) };
    }
    reverseGstCashDeposit(depositId, reason) {
        const db = this.getDb();
        const dep = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM gst_cash_ledger_deposits WHERE id = ?', [depositId]);
        if (!dep)
            throw new Error('GST cash ledger deposit not found.');
        if (dep.is_reversed === 1)
            throw new Error('GST cash ledger deposit is already reversed.');
        const bal = this.getGstCashLedgerBalancePaise();
        if (bal.cgst < dep.cgst_paise ||
            bal.sgst < dep.sgst_paise ||
            bal.utgst < dep.utgst_paise ||
            bal.igst < dep.igst_paise ||
            bal.cess < dep.cess_paise) {
            throw new Error('Cannot reverse GST cash ledger deposit: funds have already been utilized by RCM liability offsets. Reverse dependent offsets first.');
        }
        this.journal.assertDateNotLocked(dep.deposit_date);
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            let revJournalId = null;
            if (dep.journal_id) {
                revJournalId = this.journal.reverseJournal(dep.journal_id, dep.deposit_date, reason || `Reversed GST deposit ${dep.challan_no}`);
            }
            db.run(`UPDATE gst_cash_ledger_deposits
         SET is_reversed = 1, reversed_at = datetime('now'), reversal_journal_id = ?, reversal_reason = ?
         WHERE id = ?`, [revJournalId, reason || 'Reversed', dep.id]);
            this.journal.recordAuditLog({
                entity_type: 'gst_cash_deposit',
                entity_id: dep.id,
                action: 'reversal',
                reason: reason || `Reversed GST cash ledger deposit ${dep.challan_no}`,
                after: { challan_no: dep.challan_no, total_paise: dep.total_paise },
            });
        });
        this.persist();
    }
    offsetRcmLiability(input) {
        const db = this.getDb();
        const txn = (0, sqlHelpers_1.queryOne)(db, `SELECT id, txn_number, txn_type, status, is_rcm, rcm_itc_eligible,
              tax_paise, cgst_paise, sgst_paise, utgst_paise, igst_paise, cess_paise, rcm_settled_paise
       FROM transactions WHERE id = ?`, [input.transaction_id]);
        if (!txn)
            throw new Error('Transaction not found.');
        if (txn.status === 'cancelled' || txn.status === 'draft') {
            throw new Error('Cannot offset RCM liability for a draft or cancelled transaction.');
        }
        if (txn.is_rcm !== 1) {
            throw new Error('Transaction is not marked as Reverse Charge (RCM).');
        }
        const amountPaise = (0, money_1.toPaise)(input.amount);
        if (amountPaise <= 0)
            throw new Error('RCM offset amount must be greater than zero.');
        const totalRcmLiability = txn.tax_paise + txn.cess_paise;
        const remaining = totalRcmLiability - txn.rcm_settled_paise;
        if (amountPaise > remaining) {
            throw new Error(`RCM offset (${(0, money_1.fromPaise)(amountPaise)}) exceeds remaining RCM liability (${(0, money_1.fromPaise)(remaining)}).`);
        }
        const refNo = input.reference_no?.trim() || '';
        if (refNo) {
            const dup = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM rcm_settlements WHERE transaction_id = ? AND reference_no = ? AND is_reversed = 0', [txn.id, refNo]);
            if (dup) {
                throw new Error(`Duplicate RCM offset reference "${refNo}" for ${txn.txn_number}.`);
            }
        }
        let cgstPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.cgst_paise) / totalRcmLiability) : 0;
        let sgstPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.sgst_paise) / totalRcmLiability) : 0;
        let utgstPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.utgst_paise) / totalRcmLiability) : 0;
        let igstPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.igst_paise) / totalRcmLiability) : 0;
        const cessPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.cess_paise) / totalRcmLiability) : 0;
        const gstSum = cgstPart + sgstPart + utgstPart + igstPart;
        const gstTarget = amountPaise - cessPart;
        if (gstSum !== gstTarget) {
            const diff = gstTarget - gstSum;
            if (txn.igst_paise > 0)
                igstPart += diff;
            else if (txn.cgst_paise > 0)
                cgstPart += diff;
            else if (txn.sgst_paise > 0)
                sgstPart += diff;
            else if (txn.utgst_paise > 0)
                utgstPart += diff;
            else
                igstPart += diff;
        }
        const avail = this.getGstCashLedgerBalancePaise();
        if (avail.cgst < cgstPart) {
            throw new Error(`Insufficient GST Electronic Cash Ledger balance for CGST (need ${(0, money_1.fromPaise)(cgstPart)}, available ${(0, money_1.fromPaise)(avail.cgst)}).`);
        }
        if (avail.sgst < sgstPart) {
            throw new Error(`Insufficient GST Electronic Cash Ledger balance for SGST (need ${(0, money_1.fromPaise)(sgstPart)}, available ${(0, money_1.fromPaise)(avail.sgst)}).`);
        }
        if (avail.utgst < utgstPart) {
            throw new Error(`Insufficient GST Electronic Cash Ledger balance for UTGST (need ${(0, money_1.fromPaise)(utgstPart)}, available ${(0, money_1.fromPaise)(avail.utgst)}).`);
        }
        if (avail.igst < igstPart) {
            throw new Error(`Insufficient GST Electronic Cash Ledger balance for IGST (need ${(0, money_1.fromPaise)(igstPart)}, available ${(0, money_1.fromPaise)(avail.igst)}).`);
        }
        if (avail.cess < cessPart) {
            throw new Error(`Insufficient GST Electronic Cash Ledger balance for Cess (need ${(0, money_1.fromPaise)(cessPart)}, available ${(0, money_1.fromPaise)(avail.cess)}).`);
        }
        this.journal.assertDateNotLocked(input.offset_date);
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            const rcmPayableId = this.journal.getAccountIdByName('RCM GST Payable');
            const cashLedgerId = this.journal.getAccountIdByName('GST Electronic Cash Ledger');
            const journalLines = [
                { account_id: rcmPayableId, transaction_id: txn.id, debit_paise: amountPaise, credit_paise: 0 },
                { account_id: cashLedgerId, transaction_id: txn.id, debit_paise: 0, credit_paise: amountPaise },
            ];
            const company = this.getCompany?.();
            const isItcCompany = (company?.gst_registration_type ?? 'regular') === 'regular';
            if (txn.rcm_itc_eligible === 1 && isItcCompany && totalRcmLiability > 0) {
                const clearingId = this.journal.getAccountIdByName('RCM ITC Clearing');
                if (gstTarget > 0) {
                    journalLines.push({
                        account_id: this.journal.getAccountIdByName('Input GST Credit'),
                        transaction_id: txn.id,
                        debit_paise: gstTarget,
                        credit_paise: 0,
                    });
                }
                if (cessPart > 0) {
                    journalLines.push({
                        account_id: this.journal.getAccountIdByName('Input Cess Credit'),
                        transaction_id: txn.id,
                        debit_paise: cessPart,
                        credit_paise: 0,
                    });
                }
                journalLines.push({
                    account_id: clearingId,
                    transaction_id: txn.id,
                    debit_paise: 0,
                    credit_paise: amountPaise,
                });
            }
            const journalId = this.journal.postJournalBatch({
                entry_date: input.offset_date,
                source_type: 'transaction',
                source_id: txn.id,
                narration: `RCM liability offset via GST Cash Ledger for ${txn.txn_number}${refNo ? ` (${refNo})` : ''}`,
                lines: journalLines,
            });
            db.run(`INSERT INTO rcm_settlements (
           transaction_id, payment_date, account_id, amount_paise,
           cgst_paise, sgst_paise, utgst_paise, igst_paise, cess_paise,
           reference_no, notes, journal_id, tax_period, offset_type
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cash_ledger')`, [
                txn.id,
                input.offset_date,
                cashLedgerId,
                amountPaise,
                cgstPart,
                sgstPart,
                utgstPart,
                igstPart,
                cessPart,
                refNo,
                input.notes?.trim() || '',
                journalId,
                input.tax_period?.trim() || '',
            ]);
            db.run(`UPDATE transactions SET rcm_settled_paise = rcm_settled_paise + ? WHERE id = ?`, [amountPaise, txn.id]);
            this.journal.recordAuditLog({
                entity_type: 'transaction',
                entity_id: txn.id,
                action: 'rcm_offset',
                reason: `Offset RCM liability of ${(0, money_1.fromPaise)(amountPaise)} via GST Electronic Cash Ledger for ${txn.txn_number}`,
                after: { amount_paise: amountPaise, offset_date: input.offset_date, reference_no: refNo },
            });
        });
        this.persist();
        return this.getTransactionDetail(txn.id);
    }
    settleRcmLiability(input) {
        const db = this.getDb();
        const cashLedgerId = this.journal.getAccountIdByName('GST Electronic Cash Ledger');
        if (input.account_id === cashLedgerId) {
            return this.offsetRcmLiability({
                transaction_id: input.transaction_id,
                offset_date: input.payment_date,
                amount: input.amount,
                reference_no: input.reference_no,
                notes: input.notes,
            });
        }
        const txn = (0, sqlHelpers_1.queryOne)(db, `SELECT id, txn_number, tax_paise, cgst_paise, sgst_paise, utgst_paise, igst_paise, cess_paise, rcm_settled_paise
       FROM transactions WHERE id = ?`, [input.transaction_id]);
        if (!txn)
            throw new Error('Transaction not found.');
        const bankOrCashAcc = (0, sqlHelpers_1.queryOne)(db, `SELECT a.id FROM accounts a
       WHERE a.id = ? AND a.group_type = 'asset'
         AND (a.name = 'Cash in Hand' OR EXISTS (SELECT 1 FROM bank_accounts ba WHERE ba.account_id = a.id))`, [input.account_id]);
        if (!bankOrCashAcc) {
            throw new Error('RCM tax liability must be paid via Cash or an active Bank account (cannot use ITC or clearing accounts).');
        }
        const amountPaise = (0, money_1.toPaise)(input.amount);
        if (amountPaise <= 0)
            throw new Error('RCM settlement amount must be greater than zero.');
        const totalRcmLiability = txn.tax_paise + txn.cess_paise;
        const remaining = totalRcmLiability - txn.rcm_settled_paise;
        if (amountPaise > remaining) {
            throw new Error(`RCM settlement (${(0, money_1.fromPaise)(amountPaise)}) exceeds remaining RCM liability (${(0, money_1.fromPaise)(remaining)}).`);
        }
        const refNo = input.reference_no?.trim() || '';
        if (refNo) {
            const dup = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM rcm_settlements WHERE transaction_id = ? AND reference_no = ? AND is_reversed = 0', [txn.id, refNo]);
            if (dup) {
                throw new Error(`Duplicate RCM government payment reference "${refNo}" for ${txn.txn_number}.`);
            }
        }
        let cgstPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.cgst_paise) / totalRcmLiability) : 0;
        let sgstPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.sgst_paise) / totalRcmLiability) : 0;
        let utgstPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.utgst_paise) / totalRcmLiability) : 0;
        let igstPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.igst_paise) / totalRcmLiability) : 0;
        const cessPart = totalRcmLiability > 0 ? Math.round((amountPaise * txn.cess_paise) / totalRcmLiability) : 0;
        const gstSum = cgstPart + sgstPart + utgstPart + igstPart;
        const gstTarget = amountPaise - cessPart;
        if (gstSum !== gstTarget) {
            const diff = gstTarget - gstSum;
            if (txn.igst_paise > 0)
                igstPart += diff;
            else if (txn.cgst_paise > 0)
                cgstPart += diff;
            else if (txn.sgst_paise > 0)
                sgstPart += diff;
            else if (txn.utgst_paise > 0)
                utgstPart += diff;
            else
                igstPart += diff;
        }
        const challanNo = refNo ? `PMT06-${refNo}` : `PMT06-${txn.txn_number}-${Date.now()}`;
        this.depositGstCashLedger({
            deposit_date: input.payment_date,
            account_id: input.account_id,
            challan_no: challanNo,
            cgst_amount: (0, money_1.fromPaise)(cgstPart),
            sgst_amount: (0, money_1.fromPaise)(sgstPart),
            utgst_amount: (0, money_1.fromPaise)(utgstPart),
            igst_amount: (0, money_1.fromPaise)(igstPart),
            cess_amount: (0, money_1.fromPaise)(cessPart),
            notes: input.notes,
        });
        return this.offsetRcmLiability({
            transaction_id: input.transaction_id,
            offset_date: input.payment_date,
            amount: input.amount,
            reference_no: input.reference_no,
            notes: input.notes,
        });
    }
    reverseRcmSettlement(settlementId, reason) {
        const db = this.getDb();
        const s = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM rcm_settlements WHERE id = ?', [settlementId]);
        if (!s)
            throw new Error('RCM settlement record not found.');
        if (s.is_reversed === 1)
            throw new Error('This RCM settlement is already reversed.');
        this.journal.assertDateNotLocked(s.payment_date);
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            let revJournalId = null;
            if (s.journal_id) {
                revJournalId = this.journal.reverseJournal(s.journal_id, s.payment_date, reason || `Reversed RCM settlement #${s.id}`);
            }
            db.run(`UPDATE rcm_settlements
         SET is_reversed = 1, reversed_at = datetime('now'), reversal_journal_id = ?, reversal_reason = ?
         WHERE id = ?`, [revJournalId, reason || 'Reversed', s.id]);
            db.run(`UPDATE transactions SET rcm_settled_paise = MAX(0, rcm_settled_paise - ?) WHERE id = ?`, [s.amount_paise, s.transaction_id]);
            this.journal.recordAuditLog({
                entity_type: 'transaction',
                entity_id: s.transaction_id,
                action: 'rcm_settlement_reversal',
                reason: reason || `Reversed RCM settlement #${s.id}`,
                after: { settlement_id: s.id, amount_paise: s.amount_paise, reference_no: s.reference_no },
            });
        });
        this.persist();
        return this.getTransactionDetail(s.transaction_id);
    }
}
exports.TransactionsDal = TransactionsDal;
