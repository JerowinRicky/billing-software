"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReportsDal = void 0;
const fiscalYear_1 = require("../../shared/fiscalYear");
const money_1 = require("../../shared/money");
const sqlHelpers_1 = require("./sqlHelpers");
function mapTxnRow(r) {
    return {
        id: r.id,
        txn_type: r.txn_type,
        txn_number: r.txn_number,
        txn_date: r.txn_date,
        party_id: r.party_id,
        party_name: r.party_name,
        party_gstin: r.party_gstin,
        party_state_code: r.party_state_code,
        subtotal: (0, money_1.fromPaise)(r.subtotal_paise),
        discount_amount: (0, money_1.fromPaise)(r.discount_paise),
        tax_amount: (0, money_1.fromPaise)(r.tax_paise),
        round_off: (0, money_1.fromPaise)(r.round_off_paise),
        total_amount: (0, money_1.fromPaise)(r.total_paise),
        paid_amount: (0, money_1.fromPaise)(r.paid_paise),
        balance_due: (0, money_1.fromPaise)(r.balance_due_paise),
        status: r.status,
        notes: r.notes,
        created_at: r.created_at,
    };
}
function round2(v) {
    return Math.round(v * 100) / 100;
}
function buildTxnFilterSql(filter, alias = 't') {
    const parts = [`${alias}.txn_date >= ?`, `${alias}.txn_date <= ?`];
    const params = [filter.fromDate, filter.toDate];
    if (filter.status && filter.status !== 'all') {
        parts.push(`${alias}.status = ?`);
        params.push(filter.status);
    }
    else if (!filter.status) {
        parts.push(`${alias}.status NOT IN ('draft', 'cancelled')`);
    }
    if (filter.partyId) {
        parts.push(`${alias}.party_id = ?`);
        params.push(filter.partyId);
    }
    if (filter.txnType) {
        parts.push(`${alias}.txn_type = ?`);
        params.push(filter.txnType);
    }
    if (filter.fyKey) {
        parts.push(`${alias}.fy_key = ?`);
        params.push(filter.fyKey);
    }
    return { clause: parts.join(' AND '), params };
}
class ReportsDal {
    getDb;
    getCompany;
    constructor(getDb, getCompany) {
        this.getDb = getDb;
        this.getCompany = getCompany;
    }
    getDaybook(filter) {
        const { clause, params } = buildTxnFilterSql(filter, 't');
        return (0, sqlHelpers_1.queryAll)(this.getDb(), `SELECT t.*, p.name AS party_name, p.gstin AS party_gstin, p.state_code AS party_state_code
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE ${clause}
       ORDER BY t.txn_date DESC, t.id DESC`, params).map(mapTxnRow);
    }
    getSalesRegister(filter) {
        const { clause, params } = buildTxnFilterSql(filter, 't');
        return (0, sqlHelpers_1.queryAll)(this.getDb(), `SELECT t.*, p.name AS party_name, p.gstin AS party_gstin, p.state_code AS party_state_code
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.txn_type IN ('sale', 'sale_return') AND ${clause}
       ORDER BY t.txn_date DESC, t.id DESC`, params).map(mapTxnRow);
    }
    getPurchaseRegister(filter) {
        const { clause, params } = buildTxnFilterSql(filter, 't');
        return (0, sqlHelpers_1.queryAll)(this.getDb(), `SELECT t.*, p.name AS party_name, p.gstin AS party_gstin, p.state_code AS party_state_code
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.txn_type IN ('purchase', 'purchase_return') AND ${clause}
       ORDER BY t.txn_date DESC, t.id DESC`, params).map(mapTxnRow);
    }
    getExpenseSummary(filter) {
        const { clause, params } = buildTxnFilterSql(filter, 't');
        return (0, sqlHelpers_1.queryAll)(this.getDb(), `SELECT t.*, p.name AS party_name, p.gstin AS party_gstin, p.state_code AS party_state_code
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.txn_type = 'expense' AND ${clause}
       ORDER BY t.txn_date DESC, t.id DESC`, params).map(mapTxnRow);
    }
    getGeneralLedger(filter) {
        const db = this.getDb();
        let accountName = 'All Accounts';
        let normalBalance = 'debit';
        let openingPaise = 0;
        if (filter.accountId) {
            const acc = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, name, normal_balance FROM accounts WHERE id = ?', [filter.accountId]);
            if (!acc)
                throw new Error(`Account ${filter.accountId} not found.`);
            accountName = acc.name;
            normalBalance = acc.normal_balance;
            const opRow = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(l.debit_paise), 0) AS dr, COALESCE(SUM(l.credit_paise), 0) AS cr
         FROM ledger_entries l
         JOIN journal_entries j ON j.id = l.journal_id
         WHERE l.account_id = ? AND j.entry_date < ?`, [filter.accountId, filter.fromDate]);
            const dr = opRow?.dr ?? 0;
            const cr = opRow?.cr ?? 0;
            openingPaise = normalBalance === 'debit' ? dr - cr : cr - dr;
        }
        const whereParts = ['j.entry_date >= ?', 'j.entry_date <= ?'];
        const params = [filter.fromDate, filter.toDate];
        if (filter.accountId) {
            whereParts.push('l.account_id = ?');
            params.push(filter.accountId);
        }
        if (filter.partyId) {
            whereParts.push('l.party_id = ?');
            params.push(filter.partyId);
        }
        const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT l.id, l.journal_id, j.entry_date, j.source_type, j.source_id,
              l.account_id, a.code AS account_code, a.name AS account_name,
              l.party_id, p.name AS party_name, l.narration, l.debit_paise, l.credit_paise
       FROM ledger_entries l
       JOIN journal_entries j ON j.id = l.journal_id
       JOIN accounts a ON a.id = l.account_id
       LEFT JOIN parties p ON p.id = l.party_id
       WHERE ${whereParts.join(' AND ')}
       ORDER BY j.entry_date ASC, l.id ASC`, params);
        let runningPaise = openingPaise;
        let totalDebitPaise = 0;
        let totalCreditPaise = 0;
        const lines = rows.map((r) => {
            totalDebitPaise += r.debit_paise;
            totalCreditPaise += r.credit_paise;
            runningPaise +=
                normalBalance === 'debit'
                    ? r.debit_paise - r.credit_paise
                    : r.credit_paise - r.debit_paise;
            return {
                id: r.id,
                journal_id: r.journal_id,
                entry_date: r.entry_date,
                source_type: r.source_type,
                source_id: r.source_id,
                account_id: r.account_id,
                account_code: r.account_code,
                account_name: r.account_name,
                party_id: r.party_id,
                party_name: r.party_name || '',
                narration: r.narration,
                debit: (0, money_1.fromPaise)(r.debit_paise),
                credit: (0, money_1.fromPaise)(r.credit_paise),
                running_balance: (0, money_1.fromPaise)(runningPaise),
            };
        });
        return {
            account_id: filter.accountId ?? null,
            account_name: accountName,
            normal_balance: normalBalance,
            opening_balance: (0, money_1.fromPaise)(openingPaise),
            total_debit: (0, money_1.fromPaise)(totalDebitPaise),
            total_credit: (0, money_1.fromPaise)(totalCreditPaise),
            closing_balance: (0, money_1.fromPaise)(runningPaise),
            lines,
        };
    }
    getTrialBalance(filter) {
        const db = this.getDb();
        const accounts = (0, sqlHelpers_1.queryAll)(db, 'SELECT id, code, name, group_type, normal_balance FROM accounts ORDER BY code ASC, id ASC');
        const opRows = (0, sqlHelpers_1.queryAll)(db, `SELECT l.account_id, COALESCE(SUM(l.debit_paise), 0) AS dr, COALESCE(SUM(l.credit_paise), 0) AS cr
       FROM ledger_entries l
       JOIN journal_entries j ON j.id = l.journal_id
       WHERE j.entry_date < ?
       GROUP BY l.account_id`, [filter.fromDate]);
        const perRows = (0, sqlHelpers_1.queryAll)(db, `SELECT l.account_id, COALESCE(SUM(l.debit_paise), 0) AS dr, COALESCE(SUM(l.credit_paise), 0) AS cr
       FROM ledger_entries l
       JOIN journal_entries j ON j.id = l.journal_id
       WHERE j.entry_date >= ? AND j.entry_date <= ?
       GROUP BY l.account_id`, [filter.fromDate, filter.toDate]);
        const opMap = new Map();
        for (const r of opRows)
            opMap.set(r.account_id, { dr: r.dr, cr: r.cr });
        const perMap = new Map();
        for (const r of perRows)
            perMap.set(r.account_id, { dr: r.dr, cr: r.cr });
        let totalOpDr = 0;
        let totalOpCr = 0;
        let totalPerDr = 0;
        let totalPerCr = 0;
        let totalClDr = 0;
        let totalClCr = 0;
        const rows = accounts.map((a) => {
            const op = opMap.get(a.id) ?? { dr: 0, cr: 0 };
            const per = perMap.get(a.id) ?? { dr: 0, cr: 0 };
            const opNet = op.dr - op.cr;
            const opDr = opNet > 0 ? opNet : 0;
            const opCr = opNet < 0 ? -opNet : 0;
            const clNet = op.dr + per.dr - (op.cr + per.cr);
            const clDr = clNet > 0 ? clNet : 0;
            const clCr = clNet < 0 ? -clNet : 0;
            totalOpDr += opDr;
            totalOpCr += opCr;
            totalPerDr += per.dr;
            totalPerCr += per.cr;
            totalClDr += clDr;
            totalClCr += clCr;
            return {
                account_id: a.id,
                code: a.code,
                name: a.name,
                group_type: a.group_type,
                normal_balance: a.normal_balance,
                opening_debit: (0, money_1.fromPaise)(opDr),
                opening_credit: (0, money_1.fromPaise)(opCr),
                period_debit: (0, money_1.fromPaise)(per.dr),
                period_credit: (0, money_1.fromPaise)(per.cr),
                closing_debit: (0, money_1.fromPaise)(clDr),
                closing_credit: (0, money_1.fromPaise)(clCr),
            };
        });
        return {
            fromDate: filter.fromDate,
            toDate: filter.toDate,
            rows,
            total_opening_debit: (0, money_1.fromPaise)(totalOpDr),
            total_opening_credit: (0, money_1.fromPaise)(totalOpCr),
            total_period_debit: (0, money_1.fromPaise)(totalPerDr),
            total_period_credit: (0, money_1.fromPaise)(totalPerCr),
            total_closing_debit: (0, money_1.fromPaise)(totalClDr),
            total_closing_credit: (0, money_1.fromPaise)(totalClCr),
            is_balanced: totalOpDr === totalOpCr && totalPerDr === totalPerCr && totalClDr === totalClCr,
        };
    }
    getProfitAndLoss(filter) {
        const db = this.getDb();
        const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT a.code, a.group_type,
              COALESCE(SUM(l.debit_paise), 0) AS dr,
              COALESCE(SUM(l.credit_paise), 0) AS cr
       FROM accounts a
       LEFT JOIN ledger_entries l ON l.account_id = a.id
       LEFT JOIN journal_entries j ON j.id = l.journal_id
       WHERE a.group_type IN ('income', 'expense')
         AND (j.id IS NULL OR (j.entry_date >= ? AND j.entry_date <= ?))
       GROUP BY a.id`, [filter.fromDate, filter.toDate]);
        let netSalesPaise = 0;
        let directCostsPaise = 0;
        let cogsPaise = 0;
        let operatingExpPaise = 0;
        let otherIncomePaise = 0;
        for (const r of rows) {
            if (r.code === '4000') {
                netSalesPaise += r.cr - r.dr;
            }
            else if (r.group_type === 'income') {
                otherIncomePaise += r.cr - r.dr;
            }
            else if (r.code === '5000') {
                directCostsPaise += r.dr - r.cr;
            }
            else if (r.code === '5100') {
                cogsPaise += r.dr - r.cr;
            }
            else if (r.group_type === 'expense') {
                operatingExpPaise += r.dr - r.cr;
            }
        }
        // Break out posted sales returns (net of tax) from sale_return transactions in period
        const saleReturnsRow = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(subtotal_paise - discount_paise), 0) AS total
       FROM transactions
       WHERE txn_type = 'sale_return'
         AND status NOT IN ('draft', 'cancelled')
         AND txn_date >= ? AND txn_date <= ?`, [filter.fromDate, filter.toDate]);
        const salesReturnsPaise = saleReturnsRow?.total ?? 0;
        const grossRevenuePaise = netSalesPaise + salesReturnsPaise;
        const grossProfitPaise = netSalesPaise - directCostsPaise - cogsPaise;
        const netProfitPaise = grossProfitPaise + otherIncomePaise - operatingExpPaise;
        return {
            fromDate: filter.fromDate,
            toDate: filter.toDate,
            revenue: (0, money_1.fromPaise)(grossRevenuePaise),
            sales_returns: (0, money_1.fromPaise)(salesReturnsPaise),
            net_revenue: (0, money_1.fromPaise)(netSalesPaise),
            direct_costs: (0, money_1.fromPaise)(directCostsPaise),
            cost_of_goods_sold: (0, money_1.fromPaise)(cogsPaise),
            gross_profit: (0, money_1.fromPaise)(grossProfitPaise),
            operating_expenses: (0, money_1.fromPaise)(operatingExpPaise),
            other_income: (0, money_1.fromPaise)(otherIncomePaise),
            net_profit: (0, money_1.fromPaise)(netProfitPaise),
        };
    }
    getBalanceSheet(asOfDate) {
        const db = this.getDb();
        const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT a.id, a.code, a.name, a.group_type,
              COALESCE(SUM(CASE WHEN j.entry_date <= ? THEN l.debit_paise ELSE 0 END), 0) AS dr,
              COALESCE(SUM(CASE WHEN j.entry_date <= ? THEN l.credit_paise ELSE 0 END), 0) AS cr
       FROM accounts a
       LEFT JOIN ledger_entries l ON l.account_id = a.id
       LEFT JOIN journal_entries j ON j.id = l.journal_id
       GROUP BY a.id
       ORDER BY a.code ASC, a.id ASC`, [asOfDate, asOfDate]);
        const assets = [];
        const liabilities = [];
        const equity = [];
        let totalAssetsPaise = 0;
        let totalLiabilitiesPaise = 0;
        let totalEquityAccountsPaise = 0;
        let profitPaise = 0;
        for (const r of rows) {
            if (r.group_type === 'asset') {
                const amt = r.dr - r.cr;
                totalAssetsPaise += amt;
                assets.push({ account_id: r.id, code: r.code, name: r.name, amount: (0, money_1.fromPaise)(amt) });
            }
            else if (r.group_type === 'liability') {
                const amt = r.cr - r.dr;
                totalLiabilitiesPaise += amt;
                liabilities.push({ account_id: r.id, code: r.code, name: r.name, amount: (0, money_1.fromPaise)(amt) });
            }
            else if (r.group_type === 'equity') {
                const amt = r.cr - r.dr;
                totalEquityAccountsPaise += amt;
                equity.push({ account_id: r.id, code: r.code, name: r.name, amount: (0, money_1.fromPaise)(amt) });
            }
            else if (r.group_type === 'income') {
                profitPaise += r.cr - r.dr;
            }
            else if (r.group_type === 'expense') {
                profitPaise -= r.dr - r.cr;
            }
        }
        const totalEquityPaise = totalEquityAccountsPaise + profitPaise;
        return {
            asOfDate,
            assets,
            liabilities,
            equity,
            current_period_profit: (0, money_1.fromPaise)(profitPaise),
            total_assets: (0, money_1.fromPaise)(totalAssetsPaise),
            total_liabilities: (0, money_1.fromPaise)(totalLiabilitiesPaise),
            total_equity: (0, money_1.fromPaise)(totalEquityPaise),
            is_balanced: totalAssetsPaise === totalLiabilitiesPaise + totalEquityPaise,
        };
    }
    getCashFlowStatement(filter) {
        const db = this.getDb();
        const cashBankIds = (0, sqlHelpers_1.queryAll)(db, "SELECT id FROM accounts WHERE code = '1010' OR code LIKE '102%'").map((r) => r.id);
        if (cashBankIds.length === 0) {
            return {
                fromDate: filter.fromDate,
                toDate: filter.toDate,
                opening_cash_and_bank: 0,
                inflows_from_customers: 0,
                outflows_to_suppliers_and_expenses: 0,
                other_inflows: 0,
                other_outflows: 0,
                net_cash_flow: 0,
                closing_cash_and_bank: 0,
            };
        }
        const placeholders = cashBankIds.map(() => '?').join(', ');
        const opRow = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(l.debit_paise - l.credit_paise), 0) AS net
       FROM ledger_entries l
       JOIN journal_entries j ON j.id = l.journal_id
       WHERE l.account_id IN (${placeholders}) AND j.entry_date < ?`, [...cashBankIds, filter.fromDate]);
        const openingPaise = opRow?.net ?? 0;
        // Inspect period cash/bank entries, excluding internal Cash <-> Bank transfers
        const periodRows = (0, sqlHelpers_1.queryAll)(db, `SELECT l.journal_id, j.source_type, j.source_id, l.debit_paise, l.credit_paise,
              p.direction AS pay_dir
       FROM ledger_entries l
       JOIN journal_entries j ON j.id = l.journal_id
       LEFT JOIN payments p ON j.source_type = 'payment' AND p.id = j.source_id
       WHERE l.account_id IN (${placeholders})
         AND j.entry_date >= ? AND j.entry_date <= ?`, [...cashBankIds, filter.fromDate, filter.toDate]);
        let inflowsCustPaise = 0;
        let outflowsSuppExpPaise = 0;
        let otherInPaise = 0;
        let otherOutPaise = 0;
        let netPeriodPaise = 0;
        for (const r of periodRows) {
            netPeriodPaise += r.debit_paise - r.credit_paise;
            if (r.pay_dir === 'transfer')
                continue;
            if (r.debit_paise > 0) {
                if (r.source_type === 'payment' || r.source_type === 'transaction' || r.source_type === 'advance') {
                    inflowsCustPaise += r.debit_paise;
                }
                else {
                    otherInPaise += r.debit_paise;
                }
            }
            if (r.credit_paise > 0) {
                if (r.source_type === 'payment' || r.source_type === 'transaction' || r.source_type === 'advance') {
                    outflowsSuppExpPaise += r.credit_paise;
                }
                else {
                    otherOutPaise += r.credit_paise;
                }
            }
        }
        return {
            fromDate: filter.fromDate,
            toDate: filter.toDate,
            opening_cash_and_bank: (0, money_1.fromPaise)(openingPaise),
            inflows_from_customers: (0, money_1.fromPaise)(inflowsCustPaise),
            outflows_to_suppliers_and_expenses: (0, money_1.fromPaise)(outflowsSuppExpPaise),
            other_inflows: (0, money_1.fromPaise)(otherInPaise),
            other_outflows: (0, money_1.fromPaise)(otherOutPaise),
            net_cash_flow: (0, money_1.fromPaise)(netPeriodPaise),
            closing_cash_and_bank: (0, money_1.fromPaise)(openingPaise + netPeriodPaise),
        };
    }
    getPartyOutstanding(filter) {
        const db = this.getDb();
        const custAdvId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Customer Advances'")?.id;
        const suppAdvId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Supplier Advances'")?.id;
        const parties = (0, sqlHelpers_1.queryAll)(db, filter?.partyId
            ? 'SELECT id, name, type, opening_balance_paise, balance_type FROM parties WHERE id = ? ORDER BY name COLLATE NOCASE ASC'
            : 'SELECT id, name, type, opening_balance_paise, balance_type FROM parties ORDER BY name COLLATE NOCASE ASC', filter?.partyId ? [filter.partyId] : []);
        return parties.map((p) => {
            const txnRec = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(balance_due_paise), 0) AS bal
           FROM transactions
           WHERE party_id = ? AND txn_type = 'sale' AND status NOT IN ('draft', 'cancelled')`, [p.id])?.bal ?? 0;
            const obRec = p.balance_type === 'receivable' ? p.opening_balance_paise : 0;
            const recPaise = txnRec + obRec;
            const txnPay = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(balance_due_paise), 0) AS bal
           FROM transactions
           WHERE party_id = ? AND txn_type = 'purchase' AND status NOT IN ('draft', 'cancelled')`, [p.id])?.bal ?? 0;
            const obPay = p.balance_type === 'payable' ? p.opening_balance_paise : 0;
            const payPaise = txnPay + obPay;
            const custAdvPaise = custAdvId
                ? Math.max(0, (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(credit_paise - debit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND party_id = ?', [custAdvId, p.id])?.bal ?? 0)
                : 0;
            const suppAdvPaise = suppAdvId
                ? Math.max(0, (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND party_id = ?', [suppAdvId, p.id])?.bal ?? 0)
                : 0;
            const netPaise = recPaise - custAdvPaise - (payPaise - suppAdvPaise);
            return {
                party_id: p.id,
                party_name: p.name,
                party_type: p.type,
                receivable_due: (0, money_1.fromPaise)(recPaise),
                payable_due: (0, money_1.fromPaise)(payPaise),
                customer_advance: (0, money_1.fromPaise)(custAdvPaise),
                supplier_advance: (0, money_1.fromPaise)(suppAdvPaise),
                net_outstanding: (0, money_1.fromPaise)(netPaise),
            };
        });
    }
    getStockSummary(filter) {
        const db = this.getDb();
        if (filter?.warehouseId) {
            const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT i.id, i.name, i.sku, i.hsn_sac, i.unit,
                COALESCE(SUM(sm.qty_delta_milli), 0) AS wh_stock_milli,
                i.min_stock_milli, i.purchase_price_paise, i.avg_cost_micros, i.sale_price_paise
         FROM items i
         LEFT JOIN stock_movements sm ON sm.item_id = i.id AND sm.warehouse_id = ?
         WHERE i.type = 'product' ${filter.itemId ? 'AND i.id = ?' : ''}
         GROUP BY i.id
         ORDER BY i.name COLLATE NOCASE ASC`, filter.itemId ? [filter.warehouseId, filter.itemId] : [filter.warehouseId]);
            return rows.map((r) => {
                const stock = (0, money_1.fromMilli)(r.wh_stock_milli);
                const effectiveCostPaise = r.avg_cost_micros > 0
                    ? (0, money_1.computeCogsPaise)(r.wh_stock_milli, r.avg_cost_micros)
                    : Math.round((r.wh_stock_milli * r.purchase_price_paise) / 1000);
                const unitCost = r.avg_cost_micros > 0 ? r.avg_cost_micros / 1_000_000 : (0, money_1.fromPaise)(r.purchase_price_paise);
                return {
                    id: r.id,
                    name: r.name,
                    sku: r.sku,
                    hsn_sac: r.hsn_sac,
                    unit: r.unit,
                    current_stock: stock,
                    min_stock: (0, money_1.fromMilli)(r.min_stock_milli),
                    purchase_price: round2(unitCost),
                    sale_price: (0, money_1.fromPaise)(r.sale_price_paise),
                    stock_value: (0, money_1.fromPaise)(effectiveCostPaise),
                    is_low_stock: r.min_stock_milli > 0 && r.wh_stock_milli <= r.min_stock_milli,
                };
            });
        }
        const rows = (0, sqlHelpers_1.queryAll)(this.getDb(), filter?.itemId
            ? `SELECT id, name, sku, hsn_sac, unit, current_stock_milli, min_stock_milli, purchase_price_paise, avg_cost_micros, sale_price_paise
           FROM items
           WHERE type = 'product' AND id = ?
           ORDER BY name COLLATE NOCASE ASC`
            : `SELECT id, name, sku, hsn_sac, unit, current_stock_milli, min_stock_milli, purchase_price_paise, avg_cost_micros, sale_price_paise
           FROM items
           WHERE type = 'product'
           ORDER BY name COLLATE NOCASE ASC`, filter?.itemId ? [filter.itemId] : []);
        return rows.map((r) => {
            const stock = (0, money_1.fromMilli)(r.current_stock_milli);
            const effectiveCostPaise = r.avg_cost_micros > 0
                ? (0, money_1.computeCogsPaise)(r.current_stock_milli, r.avg_cost_micros)
                : Math.round((r.current_stock_milli * r.purchase_price_paise) / 1000);
            const unitCost = r.avg_cost_micros > 0 ? r.avg_cost_micros / 1_000_000 : (0, money_1.fromPaise)(r.purchase_price_paise);
            return {
                id: r.id,
                name: r.name,
                sku: r.sku,
                hsn_sac: r.hsn_sac,
                unit: r.unit,
                current_stock: stock,
                min_stock: (0, money_1.fromMilli)(r.min_stock_milli),
                purchase_price: round2(unitCost),
                sale_price: (0, money_1.fromPaise)(r.sale_price_paise),
                stock_value: (0, money_1.fromPaise)(effectiveCostPaise),
                is_low_stock: r.min_stock_milli > 0 && r.current_stock_milli <= r.min_stock_milli,
            };
        });
    }
    getStockMovementsReport(filter) {
        const parts = ['sm.movement_date >= ?', 'sm.movement_date <= ?'];
        const params = [filter.fromDate, filter.toDate];
        if (filter.itemId) {
            parts.push('sm.item_id = ?');
            params.push(filter.itemId);
        }
        if (filter.warehouseId) {
            parts.push('sm.warehouse_id = ?');
            params.push(filter.warehouseId);
        }
        const rows = (0, sqlHelpers_1.queryAll)(this.getDb(), `SELECT sm.id, sm.movement_date, sm.item_id, i.name AS item_name, sm.warehouse_id,
              w.name AS warehouse_name,
              sm.movement_kind, sm.qty_delta_milli, sm.unit_cost_micros,
              sm.transaction_id, sm.source_event_key
       FROM stock_movements sm
       JOIN items i ON i.id = sm.item_id
       LEFT JOIN warehouses w ON w.id = sm.warehouse_id
       WHERE ${parts.join(' AND ')}
       ORDER BY sm.movement_date ASC, sm.id ASC`, params);
        return rows.map((r) => {
            const valuePaise = Math.round((r.qty_delta_milli * r.unit_cost_micros) / 1_000_000_000);
            return {
                id: r.id,
                movement_date: r.movement_date,
                item_id: r.item_id,
                item_name: r.item_name,
                warehouse_name: r.warehouse_name || (r.warehouse_id ? `Warehouse #${r.warehouse_id}` : 'Main Warehouse'),
                movement_kind: r.movement_kind,
                qty_delta: (0, money_1.fromMilli)(r.qty_delta_milli),
                unit_cost: r.unit_cost_micros / 1_000_000,
                total_value: (0, money_1.fromPaise)(valuePaise),
                source_type: r.transaction_id ? 'transaction' : 'stock_adjustment',
                source_id: r.transaction_id,
            };
        });
    }
    getPaymentRegister(filter) {
        const parts = ['p.payment_date >= ?', 'p.payment_date <= ?'];
        const params = [filter.fromDate, filter.toDate];
        if (filter.partyId) {
            parts.push('p.party_id = ?');
            params.push(filter.partyId);
        }
        if (filter.paymentMode) {
            parts.push('p.payment_mode = ?');
            params.push(filter.paymentMode);
        }
        const rows = (0, sqlHelpers_1.queryAll)(this.getDb(), `SELECT p.id, p.payment_number, p.payment_date, p.direction, p.payment_mode,
              p.party_id, pt.name AS party_name, a.name AS account_name,
              p.amount_paise, p.cheque_status,
              COALESCE((SELECT SUM(pa.allocated_paise) FROM payment_allocations pa WHERE pa.payment_id = p.id), 0) AS allocated_paise
       FROM payments p
       LEFT JOIN parties pt ON pt.id = p.party_id
       JOIN accounts a ON a.id = p.account_id
       WHERE ${parts.join(' AND ')}
       ORDER BY p.payment_date DESC, p.id DESC`, params);
        return rows.map((r) => ({
            id: r.id,
            payment_number: r.payment_number,
            payment_date: r.payment_date,
            direction: r.direction,
            payment_mode: r.payment_mode,
            party_id: r.party_id,
            party_name: r.party_name || 'Walk-in / Transfer',
            account_name: r.account_name,
            amount: (0, money_1.fromPaise)(r.amount_paise),
            allocated_amount: (0, money_1.fromPaise)(r.allocated_paise),
            unallocated_amount: (0, money_1.fromPaise)(Math.max(0, r.amount_paise - r.allocated_paise)),
            cheque_status: r.cheque_status,
        }));
    }
    getGstReport(filter) {
        const company = this.getCompany();
        const rows = (0, sqlHelpers_1.queryAll)(this.getDb(), `SELECT t.*, p.name AS party_name, p.gstin AS party_gstin, p.state_code AS party_state_code
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.txn_type IN ('sale', 'purchase', 'sale_return', 'purchase_return')
         AND t.status NOT IN ('draft', 'cancelled')
         AND t.txn_date >= ? AND t.txn_date <= ?
       ORDER BY t.txn_date DESC, t.id DESC`, [filter.fromDate, filter.toDate]).map(mapTxnRow);
        const toGstRow = (t) => {
            const partyState = t.place_of_supply_state_code || t.party_state_code || '';
            const isInterState = t.supply_type === 'inter_state' ||
                (t.igst_amount ?? 0) > 0 ||
                (Boolean(partyState) && partyState !== company.state_code);
            const taxable = round2(Math.max(0, t.subtotal - t.discount_amount));
            const savedTotal = (t.cgst_amount ?? 0) + (t.sgst_amount ?? 0) + (t.utgst_amount ?? 0) + (t.igst_amount ?? 0);
            const igst = savedTotal > 0 ? round2(t.igst_amount ?? 0) : (isInterState ? round2(t.tax_amount) : 0);
            const cgst = savedTotal > 0 ? round2(t.cgst_amount ?? 0) : (isInterState ? 0 : round2(t.tax_amount / 2));
            const sgst = savedTotal > 0 ? round2((t.sgst_amount ?? 0) + (t.utgst_amount ?? 0)) : (isInterState ? 0 : round2(t.tax_amount - cgst));
            return {
                id: t.id,
                txn_number: t.txn_number,
                txn_date: t.txn_date,
                txn_type: t.txn_type,
                party_name: t.party_name || 'Walk-in / Cash',
                party_gstin: t.party_gstin || '',
                party_state_code: partyState,
                is_inter_state: isInterState,
                taxable_value: taxable,
                cgst,
                sgst,
                igst,
                total_amount: t.total_amount,
            };
        };
        const outwardInvoices = rows
            .filter((r) => r.txn_type === 'sale' || r.txn_type === 'sale_return')
            .map(toGstRow);
        const inwardBills = rows
            .filter((r) => r.txn_type === 'purchase' || r.txn_type === 'purchase_return')
            .map(toGstRow);
        const sumSign = (list, signReturn) => list.reduce((acc, r) => {
            const sign = signReturn && (r.txn_type === 'sale_return' || r.txn_type === 'purchase_return')
                ? -1
                : 1;
            acc.taxable = round2(acc.taxable + sign * r.taxable_value);
            acc.cgst = round2(acc.cgst + sign * r.cgst);
            acc.sgst = round2(acc.sgst + sign * r.sgst);
            acc.igst = round2(acc.igst + sign * r.igst);
            return acc;
        }, { taxable: 0, cgst: 0, sgst: 0, igst: 0 });
        const outTotals = sumSign(outwardInvoices, true);
        const inTotals = sumSign(inwardBills, true);
        const outwardTax = outTotals.cgst + outTotals.sgst + outTotals.igst;
        const inwardTax = inTotals.cgst + inTotals.sgst + inTotals.igst;
        return {
            outwardInvoices,
            inwardBills,
            totals: {
                outwardTaxable: outTotals.taxable,
                outwardCgst: outTotals.cgst,
                outwardSgst: outTotals.sgst,
                outwardIgst: outTotals.igst,
                inwardTaxable: inTotals.taxable,
                inwardCgst: inTotals.cgst,
                inwardSgst: inTotals.sgst,
                inwardIgst: inTotals.igst,
                netTaxPayable: round2(outwardTax - inwardTax),
            },
        };
    }
    getFinancialReport(filter) {
        const db = this.getDb();
        const pnl = this.getProfitAndLoss(filter);
        const cashFlow = this.getCashFlowStatement(filter);
        const partyOut = this.getPartyOutstanding();
        const sumTxn = (txnType) => (0, money_1.fromPaise)((0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(total_paise), 0) AS total
           FROM transactions
           WHERE txn_type = ? AND status NOT IN ('draft', 'cancelled') AND txn_date >= ? AND txn_date <= ?`, [txnType, filter.fromDate, filter.toDate])?.total ?? 0);
        const purchasesTotal = round2(sumTxn('purchase'));
        const purchaseReturnsTotal = round2(sumTxn('purchase_return'));
        const netPurchases = round2(purchasesTotal - purchaseReturnsTotal);
        const closingStockValue = round2(this.getStockSummary().reduce((acc, s) => acc + s.stock_value, 0));
        const receivablesTotal = round2(partyOut.reduce((acc, p) => acc + p.receivable_due, 0));
        const payablesTotal = round2(partyOut.reduce((acc, p) => acc + p.payable_due, 0));
        return {
            salesTotal: pnl.revenue,
            saleReturnsTotal: pnl.sales_returns,
            netSales: pnl.net_revenue,
            purchasesTotal,
            purchaseReturnsTotal,
            netPurchases,
            expensesTotal: pnl.operating_expenses,
            closingStockValue,
            grossProfit: pnl.gross_profit,
            netProfit: pnl.net_profit,
            receivablesTotal,
            payablesTotal,
            cashCollected: cashFlow.inflows_from_customers,
            cashPaidOut: cashFlow.outflows_to_suppliers_and_expenses,
        };
    }
    getDashboardAnalytics(filter) {
        const db = this.getDb();
        const granularity = filter.granularity ?? 'monthly';
        const pnl = this.getProfitAndLoss(filter);
        const sumTxnPeriod = (txnType) => (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(total_paise), 0) AS total
         FROM transactions
         WHERE txn_type = ? AND status NOT IN ('draft', 'cancelled')
           AND txn_date >= ? AND txn_date <= ?`, [txnType, filter.fromDate, filter.toDate])?.total ?? 0;
        const totalPurchasesPaise = sumTxnPeriod('purchase') - sumTxnPeriod('purchase_return');
        const paySums = (0, sqlHelpers_1.queryAll)(db, `SELECT direction, COALESCE(SUM(amount_paise), 0) AS total
       FROM payments
       WHERE cheque_status NOT IN ('bounced', 'reversed')
         AND payment_date >= ? AND payment_date <= ?
         AND direction IN ('in', 'out')
       GROUP BY direction`, [filter.fromDate, filter.toDate]);
        let receivedPaise = 0;
        let paidPaise = 0;
        for (const r of paySums) {
            if (r.direction === 'in')
                receivedPaise = r.total;
            if (r.direction === 'out')
                paidPaise = r.total;
        }
        // Current balances (as-of now, authoritative ledger accounts + stock valuation)
        const cashInHandPaise = (0, sqlHelpers_1.queryOne)(db, "SELECT current_balance_paise AS bal FROM accounts WHERE code = '1010'")?.bal ?? 0;
        const bankBalancePaise = (0, sqlHelpers_1.queryOne)(db, "SELECT COALESCE(SUM(current_balance_paise), 0) AS bal FROM accounts WHERE code LIKE '102%'")?.bal ?? 0;
        const custOutstandingPaise = (0, sqlHelpers_1.queryOne)(db, "SELECT current_balance_paise AS bal FROM accounts WHERE code = '1100'")?.bal ?? 0;
        const suppOutstandingPaise = (0, sqlHelpers_1.queryOne)(db, "SELECT current_balance_paise AS bal FROM accounts WHERE code = '2100'")?.bal ?? 0;
        const stockRows = this.getStockSummary();
        const stockValue = round2(stockRows.reduce((s, r) => s + r.stock_value, 0));
        const invStats = (0, sqlHelpers_1.queryOne)(db, `SELECT
         COUNT(*) AS total_products,
         COALESCE(SUM(CASE WHEN min_stock_milli > 0 AND current_stock_milli > 0 AND current_stock_milli <= min_stock_milli THEN 1 ELSE 0 END), 0) AS low_stock,
         COALESCE(SUM(CASE WHEN current_stock_milli = 0 THEN 1 ELSE 0 END), 0) AS out_of_stock,
         COALESCE(SUM(CASE WHEN current_stock_milli < 0 THEN 1 ELSE 0 END), 0) AS neg_stock
       FROM items
       WHERE type = 'product'`);
        const negStockSetting = (0, sqlHelpers_1.queryOne)(db, "SELECT value FROM app_settings WHERE key = 'allow_negative_stock'")?.value;
        const negativeStockAllowed = negStockSetting === '1' || negStockSetting === 'true';
        // Alerts from real persisted data
        const custAlert = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt, COALESCE(SUM(current_balance_paise), 0) AS amt
       FROM parties WHERE balance_type = 'receivable' AND current_balance_paise > 0`);
        const suppAlert = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt, COALESCE(SUM(current_balance_paise), 0) AS amt
       FROM parties WHERE balance_type = 'payable' AND current_balance_paise > 0`);
        const unpaidInvAlert = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt, COALESCE(SUM(balance_due_paise), 0) AS amt
       FROM transactions WHERE txn_type = 'sale' AND status IN ('open', 'partial') AND balance_due_paise > 0`);
        const todayStr = (0, fiscalYear_1.formatLocalYmd)(new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate());
        const overdueRecAlert = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt, COALESCE(SUM(balance_due_paise), 0) AS amt
       FROM transactions
       WHERE txn_type = 'sale' AND status IN ('open', 'partial') AND balance_due_paise > 0
         AND due_date IS NOT NULL AND due_date < ?`, [todayStr]);
        const overduePayAlert = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt, COALESCE(SUM(balance_due_paise), 0) AS amt
       FROM transactions
       WHERE txn_type = 'purchase' AND status IN ('open', 'partial') AND balance_due_paise > 0
         AND due_date IS NOT NULL AND due_date < ?`, [todayStr]);
        const pendingChequeAlert = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_paise), 0) AS amt
       FROM payments WHERE payment_mode = 'cheque' AND cheque_status = 'open'`);
        const unbalancedJournals = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt FROM (
         SELECT j.id, SUM(l.debit_paise) AS dr, SUM(l.credit_paise) AS cr
         FROM journal_entries j
         JOIN ledger_entries l ON l.journal_id = j.id
         GROUP BY j.id
         HAVING dr != cr
       )`)?.cnt ?? 0;
        // Trend SQL aggregation
        const bucketExpr = (col) => granularity === 'daily'
            ? `substr(${col}, 1, 10)`
            : granularity === 'weekly'
                ? `strftime('%Y-W%W', ${col})`
                : `substr(${col}, 1, 7)`;
        const txnTrendRows = (0, sqlHelpers_1.queryAll)(db, `SELECT ${bucketExpr('txn_date')} AS bucket, txn_type, COALESCE(SUM(total_paise), 0) AS total
       FROM transactions
       WHERE txn_type IN ('sale', 'sale_return', 'purchase', 'purchase_return')
         AND status NOT IN ('draft', 'cancelled')
         AND txn_date >= ? AND txn_date <= ?
       GROUP BY bucket, txn_type`, [filter.fromDate, filter.toDate]);
        const ledgerTrendRows = (0, sqlHelpers_1.queryAll)(db, `SELECT ${bucketExpr('j.entry_date')} AS bucket, a.code, a.group_type,
              COALESCE(SUM(l.debit_paise), 0) AS dr, COALESCE(SUM(l.credit_paise), 0) AS cr
       FROM ledger_entries l
       JOIN journal_entries j ON j.id = l.journal_id
       JOIN accounts a ON a.id = l.account_id
       WHERE j.entry_date >= ? AND j.entry_date <= ?
         AND (a.group_type IN ('income', 'expense') OR a.code = '1100')
       GROUP BY bucket, a.code, a.group_type`, [filter.fromDate, filter.toDate]);
        const payTrendRows = (0, sqlHelpers_1.queryAll)(db, `SELECT ${bucketExpr('payment_date')} AS bucket, COALESCE(SUM(amount_paise), 0) AS total
       FROM payments
       WHERE direction = 'in' AND cheque_status NOT IN ('bounced', 'reversed')
         AND payment_date >= ? AND payment_date <= ?
       GROUP BY bucket`, [filter.fromDate, filter.toDate]);
        const bucketMap = new Map();
        const ensureBucket = (b) => {
            let entry = bucketMap.get(b);
            if (!entry) {
                entry = { sales: 0, purchases: 0, revenue: 0, expenses: 0, cogs: 0, collections: 0, rec: 0 };
                bucketMap.set(b, entry);
            }
            return entry;
        };
        for (const r of txnTrendRows) {
            const b = ensureBucket(r.bucket);
            if (r.txn_type === 'sale')
                b.sales += r.total;
            else if (r.txn_type === 'sale_return')
                b.sales -= r.total;
            else if (r.txn_type === 'purchase')
                b.purchases += r.total;
            else if (r.txn_type === 'purchase_return')
                b.purchases -= r.total;
        }
        for (const r of ledgerTrendRows) {
            const b = ensureBucket(r.bucket);
            if (r.group_type === 'income')
                b.revenue += r.cr - r.dr;
            else if (r.code === '5100' || r.code === '5000')
                b.cogs += r.dr - r.cr;
            else if (r.group_type === 'expense')
                b.expenses += r.dr - r.cr;
            else if (r.code === '1100')
                b.rec += r.dr - r.cr;
        }
        for (const r of payTrendRows) {
            ensureBucket(r.bucket).collections += r.total;
        }
        const trends = Array.from(bucketMap.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([bucket, v]) => ({
            bucket,
            sales: (0, money_1.fromPaise)(v.sales),
            purchases: (0, money_1.fromPaise)(v.purchases),
            revenue: (0, money_1.fromPaise)(v.revenue),
            expenses: (0, money_1.fromPaise)(v.expenses + v.cogs),
            net_profit: (0, money_1.fromPaise)(v.revenue - v.cogs - v.expenses),
            collections: (0, money_1.fromPaise)(v.collections),
            receivables_change: (0, money_1.fromPaise)(v.rec),
        }));
        const salesByTypeRows = (0, sqlHelpers_1.queryAll)(db, `SELECT txn_type, COUNT(*) AS cnt, COALESCE(SUM(total_paise), 0) AS total
       FROM transactions
       WHERE txn_type IN ('sale', 'sale_return')
         AND status NOT IN ('draft', 'cancelled')
         AND txn_date >= ? AND txn_date <= ?
       GROUP BY txn_type`, [filter.fromDate, filter.toDate]);
        const sales_by_type = salesByTypeRows.map((r) => ({
            txn_type: r.txn_type,
            count: r.cnt,
            amount: (0, money_1.fromPaise)(r.total),
        }));
        const topCustRows = (0, sqlHelpers_1.queryAll)(db, `SELECT t.party_id, COALESCE(p.name, 'Walk-in / Cash') AS party_name,
              COUNT(*) AS cnt,
              COALESCE(SUM(CASE WHEN t.txn_type = 'sale' THEN t.total_paise ELSE -t.total_paise END), 0) AS total
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.txn_type IN ('sale', 'sale_return')
         AND t.status NOT IN ('draft', 'cancelled')
         AND t.txn_date >= ? AND t.txn_date <= ?
       GROUP BY t.party_id
       ORDER BY total DESC
       LIMIT 5`, [filter.fromDate, filter.toDate]);
        const top_customers = topCustRows.map((r) => ({
            party_id: r.party_id,
            party_name: r.party_name || 'Walk-in / Cash',
            invoice_count: r.cnt,
            sales_amount: (0, money_1.fromPaise)(r.total),
        }));
        return {
            fromDate: filter.fromDate,
            toDate: filter.toDate,
            granularity,
            period_kpis: {
                total_sales: pnl.revenue,
                total_purchases: (0, money_1.fromPaise)(totalPurchasesPaise),
                total_expenses: pnl.operating_expenses,
                sales_returns: pnl.sales_returns,
                net_sales: pnl.net_revenue,
                amount_received: (0, money_1.fromPaise)(receivedPaise),
                amount_paid: (0, money_1.fromPaise)(paidPaise),
            },
            current_balances: {
                customer_outstanding: (0, money_1.fromPaise)(custOutstandingPaise),
                supplier_outstanding: (0, money_1.fromPaise)(suppOutstandingPaise),
                cash_in_hand: (0, money_1.fromPaise)(cashInHandPaise),
                bank_balance: (0, money_1.fromPaise)(bankBalancePaise),
                current_stock_value: stockValue,
            },
            inventory_overview: {
                total_products: invStats?.total_products ?? 0,
                stock_value: stockValue,
                low_stock_count: invStats?.low_stock ?? 0,
                out_of_stock_count: invStats?.out_of_stock ?? 0,
                negative_stock_count: invStats?.neg_stock ?? 0,
            },
            alerts: {
                customers_with_outstanding_count: custAlert?.cnt ?? 0,
                customers_with_outstanding_amount: (0, money_1.fromPaise)(custAlert?.amt ?? 0),
                suppliers_with_outstanding_count: suppAlert?.cnt ?? 0,
                suppliers_with_outstanding_amount: (0, money_1.fromPaise)(suppAlert?.amt ?? 0),
                low_stock_count: invStats?.low_stock ?? 0,
                out_of_stock_count: invStats?.out_of_stock ?? 0,
                negative_stock_count: invStats?.neg_stock ?? 0,
                negative_stock_allowed: negativeStockAllowed,
                unpaid_partial_invoices_count: unpaidInvAlert?.cnt ?? 0,
                unpaid_partial_invoices_amount: (0, money_1.fromPaise)(unpaidInvAlert?.amt ?? 0),
                overdue_receivables_count: overdueRecAlert?.cnt ?? 0,
                overdue_receivables_amount: (0, money_1.fromPaise)(overdueRecAlert?.amt ?? 0),
                overdue_payables_count: overduePayAlert?.cnt ?? 0,
                overdue_payables_amount: (0, money_1.fromPaise)(overduePayAlert?.amt ?? 0),
                pending_cheques_count: pendingChequeAlert?.cnt ?? 0,
                pending_cheques_amount: (0, money_1.fromPaise)(pendingChequeAlert?.amt ?? 0),
                accounting_balanced: unbalancedJournals === 0,
            },
            trends,
            sales_by_type,
            top_customers,
            reorder_alerts: (() => {
                const rrRows = (0, sqlHelpers_1.queryAll)(db, `SELECT rr.*, i.name AS item_name, i.sku, w.name AS warehouse_name, p.name AS preferred_supplier_name,
                  COALESCE((SELECT SUM(sm.qty_delta_milli) FROM stock_movements sm WHERE sm.item_id = rr.item_id AND sm.warehouse_id = rr.warehouse_id), 0) AS current_milli
           FROM reorder_rules rr
           JOIN items i ON i.id = rr.item_id
           JOIN warehouses w ON w.id = rr.warehouse_id
           LEFT JOIN parties p ON p.id = rr.preferred_supplier_id
           WHERE w.is_active = 1 AND i.type = 'product'
           ORDER BY w.name COLLATE NOCASE ASC, i.name COLLATE NOCASE ASC`);
                const list = [];
                for (const r of rrRows) {
                    const currentQty = (0, money_1.fromMilli)(r.current_milli);
                    const minStock = (0, money_1.fromMilli)(r.min_stock_milli);
                    const reorderLevel = (0, money_1.fromMilli)(r.reorder_level_milli);
                    const prefReorder = (0, money_1.fromMilli)(r.preferred_reorder_qty_milli);
                    const maxStock = (0, money_1.fromMilli)(r.max_stock_milli);
                    const alertStatus = currentQty <= 0
                        ? 'out_of_stock'
                        : reorderLevel > 0 && currentQty <= reorderLevel
                            ? 'below_reorder'
                            : minStock > 0 && currentQty <= minStock
                                ? 'low_stock'
                                : 'ok';
                    if (alertStatus === 'ok')
                        continue;
                    const suggested = Math.max(prefReorder, maxStock > currentQty ? maxStock - currentQty : 0);
                    list.push({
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
                    });
                }
                return list;
            })(),
        };
    }
    getAgingReport(partyType, asOfDate, partyId) {
        const db = this.getDb();
        const txnType = partyType === 'customer' ? 'sale' : 'purchase';
        const params = [asOfDate, txnType, asOfDate];
        let partyClause = '';
        if (partyId) {
            partyClause = 'AND t.party_id = ?';
            params.push(partyId);
        }
        const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT t.id, t.party_id, COALESCE(p.name, 'Walk-in / Cash') AS party_name,
              t.due_date, t.total_paise,
              COALESCE((
                SELECT SUM(pa.allocated_paise)
                FROM payment_allocations pa
                JOIN payments pm ON pm.id = pa.payment_id
                WHERE pa.transaction_id = t.id
                  AND COALESCE(pa.allocation_date, pm.payment_date) <= ?
                  AND (
                    pm.cheque_status NOT IN ('bounced', 'reversed')
                    OR (pm.reversed_at_date IS NOT NULL AND pm.reversed_at_date > ?)
                  )
              ), 0) AS paid_as_of_paise
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.txn_type = ?
         AND t.status NOT IN ('draft', 'cancelled')
         AND t.txn_date <= ?
         ${partyClause}
       ORDER BY party_name COLLATE NOCASE ASC`, [asOfDate, asOfDate, txnType, asOfDate, ...(partyId ? [partyId] : [])]);
        const byParty = new Map();
        for (const r of rows) {
            const duePaise = Math.max(0, r.total_paise - r.paid_as_of_paise);
            if (duePaise <= 0)
                continue;
            const key = String(r.party_id ?? 'walkin');
            let entry = byParty.get(key);
            if (!entry) {
                entry = {
                    party_id: r.party_id,
                    party_name: r.party_name || 'Walk-in / Cash',
                    not_due: 0,
                    days_1_30: 0,
                    days_31_60: 0,
                    days_61_90: 0,
                    above_90: 0,
                    total: 0,
                };
                byParty.set(key, entry);
            }
            const daysOverdue = r.due_date ? (0, fiscalYear_1.diffDaysLocal)(asOfDate, r.due_date) : 0;
            if (!r.due_date || daysOverdue <= 0)
                entry.not_due += duePaise;
            else if (daysOverdue <= 30)
                entry.days_1_30 += duePaise;
            else if (daysOverdue <= 60)
                entry.days_31_60 += duePaise;
            else if (daysOverdue <= 90)
                entry.days_61_90 += duePaise;
            else
                entry.above_90 += duePaise;
            entry.total += duePaise;
        }
        let totNotDue = 0;
        let tot1_30 = 0;
        let tot31_60 = 0;
        let tot61_90 = 0;
        let totAbove90 = 0;
        let totAll = 0;
        const agingRows = Array.from(byParty.values()).map((e) => {
            totNotDue += e.not_due;
            tot1_30 += e.days_1_30;
            tot31_60 += e.days_31_60;
            tot61_90 += e.days_61_90;
            totAbove90 += e.above_90;
            totAll += e.total;
            return {
                party_id: e.party_id,
                party_name: e.party_name,
                not_due: (0, money_1.fromPaise)(e.not_due),
                days_1_30: (0, money_1.fromPaise)(e.days_1_30),
                days_31_60: (0, money_1.fromPaise)(e.days_31_60),
                days_61_90: (0, money_1.fromPaise)(e.days_61_90),
                above_90: (0, money_1.fromPaise)(e.above_90),
                total_outstanding: (0, money_1.fromPaise)(e.total),
            };
        });
        return {
            party_type: partyType,
            asOfDate,
            rows: agingRows,
            totals: {
                not_due: (0, money_1.fromPaise)(totNotDue),
                days_1_30: (0, money_1.fromPaise)(tot1_30),
                days_31_60: (0, money_1.fromPaise)(tot31_60),
                days_61_90: (0, money_1.fromPaise)(tot61_90),
                above_90: (0, money_1.fromPaise)(totAbove90),
                total_outstanding: (0, money_1.fromPaise)(totAll),
            },
        };
    }
    getDueDateRegister(filter) {
        const db = this.getDb();
        const asOfDate = filter.toDate;
        const parts = [
            "t.txn_type IN ('sale', 'purchase')",
            "t.status NOT IN ('draft', 'cancelled')",
            't.txn_date >= ?',
            't.txn_date <= ?',
        ];
        const params = [asOfDate, asOfDate, filter.fromDate, filter.toDate];
        if (filter.partyId) {
            parts.push('t.party_id = ?');
            params.push(filter.partyId);
        }
        if (filter.txnType) {
            parts.push('t.txn_type = ?');
            params.push(filter.txnType);
        }
        const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT t.id, t.txn_type, t.txn_number, t.txn_date, t.due_date, t.payment_terms,
              t.party_id, COALESCE(p.name, 'Walk-in / Cash') AS party_name,
              t.total_paise, t.status,
              COALESCE((
                SELECT SUM(pa.allocated_paise)
                FROM payment_allocations pa
                JOIN payments pm ON pm.id = pa.payment_id
                WHERE pa.transaction_id = t.id
                  AND COALESCE(pa.allocation_date, pm.payment_date) <= ?
                  AND (
                    pm.cheque_status NOT IN ('bounced', 'reversed')
                    OR (pm.reversed_at_date IS NOT NULL AND pm.reversed_at_date > ?)
                  )
              ), 0) AS paid_as_of_paise
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE ${parts.join(' AND ')}
       ORDER BY COALESCE(t.due_date, t.txn_date) ASC, t.id ASC`, params);
        return rows
            .map((r) => {
            const duePaise = Math.max(0, r.total_paise - r.paid_as_of_paise);
            const daysOverdue = duePaise > 0 && r.due_date ? Math.max(0, (0, fiscalYear_1.diffDaysLocal)(asOfDate, r.due_date)) : 0;
            return {
                id: r.id,
                txn_type: r.txn_type,
                txn_number: r.txn_number,
                txn_date: r.txn_date,
                due_date: r.due_date,
                payment_terms: r.payment_terms,
                party_id: r.party_id,
                party_name: r.party_name || 'Walk-in / Cash',
                days_overdue: daysOverdue,
                total_amount: (0, money_1.fromPaise)(r.total_paise),
                paid_amount: (0, money_1.fromPaise)(r.paid_as_of_paise),
                balance_due: (0, money_1.fromPaise)(duePaise),
                status: r.status,
            };
        })
            .filter((r) => r.balance_due > 0);
    }
    getFinancialYearSummary(fyKey) {
        const db = this.getDb();
        const row = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, fy_key, label, start_date, end_date, is_locked, locked_at FROM accounting_periods WHERE fy_key = ?', [fyKey]);
        if (!row)
            throw new Error(`Accounting period ${fyKey} not found.`);
        const period = { ...row, is_locked: row.is_locked === 1 };
        const outsideCount = (0, sqlHelpers_1.queryOne)(db, `SELECT COUNT(*) AS cnt FROM transactions
         WHERE status NOT IN ('draft', 'cancelled') AND (txn_date < ? OR txn_date > ?)`, [period.start_date, period.end_date])?.cnt ?? 0;
        return {
            period,
            profit_and_loss: this.getProfitAndLoss({ fromDate: period.start_date, toDate: period.end_date }),
            balance_sheet: this.getBalanceSheet(period.end_date),
            cash_flow: this.getCashFlowStatement({ fromDate: period.start_date, toDate: period.end_date }),
            outside_period_txn_count: outsideCount,
        };
    }
    getReconciliationDiagnostics() {
        const db = this.getDb();
        const checks = [];
        // 1. Every posted journal balances
        const unbal = (0, sqlHelpers_1.queryAll)(db, `SELECT j.id FROM journal_entries j
       JOIN ledger_entries l ON l.journal_id = j.id
       GROUP BY j.id
       HAVING SUM(l.debit_paise) != SUM(l.credit_paise)`);
        checks.push({
            id: 'journals_balanced',
            title: 'Journal Debit = Credit Balance',
            status: unbal.length === 0 ? 'passed' : 'failed',
            summary: unbal.length === 0 ? 'All posted journals balance.' : `${unbal.length} unbalanced journal(s).`,
            affected_ids: unbal.map((r) => r.id),
        });
        // 2. Every journal line references a valid account
        const badAcc = (0, sqlHelpers_1.queryAll)(db, `SELECT l.id FROM ledger_entries l
       LEFT JOIN accounts a ON a.id = l.account_id
       WHERE l.account_id IS NULL OR a.id IS NULL`);
        checks.push({
            id: 'valid_accounts',
            title: 'Valid Account References',
            status: badAcc.length === 0 ? 'passed' : 'failed',
            summary: badAcc.length === 0 ? 'All ledger lines reference valid accounts.' : `${badAcc.length} invalid account ref(s).`,
            affected_ids: badAcc.map((r) => r.id),
        });
        // 3. No duplicate reversal journals
        const dupRev = (0, sqlHelpers_1.queryAll)(db, `SELECT reversed_journal_id FROM journal_entries
       WHERE reversed_journal_id IS NOT NULL
       GROUP BY reversed_journal_id HAVING COUNT(*) > 1`);
        checks.push({
            id: 'no_duplicate_reversals',
            title: 'No Duplicate Reversal Journals',
            status: dupRev.length === 0 ? 'passed' : 'failed',
            summary: dupRev.length === 0 ? 'No duplicate reversals found.' : `${dupRev.length} duplicate reversal(s).`,
            affected_ids: dupRev.map((r) => r.reversed_journal_id),
        });
        // 4. Payment allocations reference valid payments & transactions
        const badAlloc = (0, sqlHelpers_1.queryAll)(db, `SELECT pa.id FROM payment_allocations pa
       LEFT JOIN payments p ON p.id = pa.payment_id
       LEFT JOIN transactions t ON t.id = pa.transaction_id
       WHERE p.id IS NULL OR t.id IS NULL`);
        checks.push({
            id: 'valid_allocations',
            title: 'Valid Payment Allocation References',
            status: badAlloc.length === 0 ? 'passed' : 'failed',
            summary: badAlloc.length === 0 ? 'All payment allocations reference valid records.' : `${badAlloc.length} orphan allocation(s).`,
            affected_ids: badAlloc.map((r) => r.id),
        });
        // 5. Allocations do not exceed payment amounts
        const overAlloc = (0, sqlHelpers_1.queryAll)(db, `SELECT p.id FROM payments p
       JOIN payment_allocations pa ON pa.payment_id = p.id
       GROUP BY p.id
       HAVING SUM(pa.allocated_paise) > p.amount_paise`);
        checks.push({
            id: 'no_over_allocation',
            title: 'Payment Allocations <= Payment Amount',
            status: overAlloc.length === 0 ? 'passed' : 'failed',
            summary: overAlloc.length === 0 ? 'No over-allocated payments.' : `${overAlloc.length} over-allocated payment(s).`,
            affected_ids: overAlloc.map((r) => r.id),
        });
        // 6. Customer & Supplier advances reconcile
        const custAdvId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Customer Advances'")?.id ?? 0;
        const suppAdvId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Supplier Advances'")?.id ?? 0;
        const custAdvLedger = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(credit_paise - debit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ?', [custAdvId])?.bal ?? 0;
        const custAdvPay = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(p.amount_paise - COALESCE((SELECT SUM(pa.allocated_paise) FROM payment_allocations pa WHERE pa.payment_id = p.id), 0)), 0) AS bal
         FROM payments p WHERE p.direction = 'in' AND p.cheque_status NOT IN ('bounced', 'reversed')`)?.bal ?? 0;
        const suppAdvLedger = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ?', [suppAdvId])?.bal ?? 0;
        const suppAdvPay = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(p.amount_paise - COALESCE((SELECT SUM(pa.allocated_paise) FROM payment_allocations pa WHERE pa.payment_id = p.id), 0)), 0) AS bal
         FROM payments p WHERE p.direction = 'out' AND p.cheque_status NOT IN ('bounced', 'reversed')`)?.bal ?? 0;
        const advMismatch = custAdvLedger !== custAdvPay || suppAdvLedger !== suppAdvPay;
        checks.push({
            id: 'advances_reconcile',
            title: 'Customer & Supplier Advances Reconciliation',
            status: advMismatch ? 'warning' : 'passed',
            summary: advMismatch
                ? `Cust Adv ledger=${custAdvLedger} vs pay=${custAdvPay}; Supp Adv ledger=${suppAdvLedger} vs pay=${suppAdvPay}.`
                : 'Customer and Supplier advances reconcile with unallocated payments.',
            affected_ids: [],
        });
        // 7. Cash & Bank balances agree with ledger
        const cashBankMismatch = (0, sqlHelpers_1.queryAll)(db, `SELECT a.id FROM accounts a
       LEFT JOIN ledger_entries l ON l.account_id = a.id
       WHERE a.code = '1010' OR a.code LIKE '102%'
       GROUP BY a.id
       HAVING a.current_balance_paise != COALESCE(SUM(l.debit_paise - l.credit_paise), 0)`);
        checks.push({
            id: 'cash_bank_ledger',
            title: 'Cash & Bank Balances vs. Ledger',
            status: cashBankMismatch.length === 0 ? 'passed' : 'failed',
            summary: cashBankMismatch.length === 0 ? 'All Cash & Bank account caches match ledger.' : `${cashBankMismatch.length} account cache mismatch(es).`,
            affected_ids: cashBankMismatch.map((r) => r.id),
        });
        // 8. Inventory quantity agrees with stock movements
        const qtyMismatch = (0, sqlHelpers_1.queryAll)(db, `SELECT i.id FROM items i
       LEFT JOIN stock_movements sm ON sm.item_id = i.id
       WHERE i.type = 'product'
       GROUP BY i.id
       HAVING i.current_stock_milli != COALESCE(SUM(sm.qty_delta_milli), 0)`);
        checks.push({
            id: 'inventory_qty',
            title: 'Inventory Quantity vs. Stock Movements',
            status: qtyMismatch.length === 0 ? 'passed' : 'failed',
            summary: qtyMismatch.length === 0 ? 'All product quantities match stock movements.' : `${qtyMismatch.length} product qty mismatch(es).`,
            affected_ids: qtyMismatch.map((r) => r.id),
        });
        // 9. Inventory valuation vs Inventory Asset ledger
        const invAssetId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Inventory Asset'")?.id ?? 0;
        const invLedgerPaise = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ?', [invAssetId])?.bal ?? 0;
        const wacItems = (0, sqlHelpers_1.queryAll)(db, "SELECT current_stock_milli, avg_cost_micros, purchase_price_paise FROM items WHERE type = 'product'");
        const wacTotalPaise = wacItems.reduce((s, r) => s +
            (r.avg_cost_micros > 0
                ? (0, money_1.computeCogsPaise)(r.current_stock_milli, r.avg_cost_micros)
                : Math.round((r.current_stock_milli * r.purchase_price_paise) / 1000)), 0);
        const unbilledDcRows = (0, sqlHelpers_1.queryAll)(db, `SELECT ti.qty_milli, ti.cogs_paise,
              COALESCE((
                SELECT SUM(dl.converted_qty_milli)
                FROM document_links dl
                JOIN transactions ct ON ct.id = dl.child_txn_id
                WHERE dl.parent_item_id = ti.id AND ct.status != 'cancelled'
              ), 0) AS invoiced_milli
       FROM transaction_items ti
       JOIN transactions t ON t.id = ti.transaction_id
       WHERE t.txn_type = 'delivery_challan' AND t.status NOT IN ('draft', 'cancelled') AND ti.cogs_paise > 0`);
        const unbilledDcCogsPaise = unbilledDcRows.reduce((s, r) => {
            const remMilli = Math.max(0, r.qty_milli - r.invoiced_milli);
            return s + (r.qty_milli > 0 ? Math.round((r.cogs_paise * remMilli) / r.qty_milli) : 0);
        }, 0);
        const invDiffPaise = Math.abs(invLedgerPaise - (wacTotalPaise + unbilledDcCogsPaise));
        checks.push({
            id: 'inventory_valuation',
            title: 'Inventory WAC Valuation vs. Inventory Asset',
            status: invDiffPaise <= 10 ? 'passed' : 'warning',
            summary: invDiffPaise <= 10
                ? unbilledDcCogsPaise > 0
                    ? `Inventory Asset (${(0, money_1.fromPaise)(invLedgerPaise)}) matches WAC (${(0, money_1.fromPaise)(wacTotalPaise)}) + unbilled Delivery Challans (${(0, money_1.fromPaise)(unbilledDcCogsPaise)}).`
                    : 'Inventory Asset ledger matches WAC stock valuation.'
                : `Inventory Asset (${(0, money_1.fromPaise)(invLedgerPaise)}) vs WAC + unbilled DCs (${(0, money_1.fromPaise)(wacTotalPaise + unbilledDcCogsPaise)}).`,
            affected_ids: [],
        });
        // 10. Transaction caches agree with payment allocations
        const txnMismatch = (0, sqlHelpers_1.queryAll)(db, `SELECT t.id FROM transactions t
       WHERE t.txn_type IN ('sale', 'purchase', 'sale_return', 'purchase_return')
         AND t.status NOT IN ('draft', 'cancelled')
         AND t.paid_paise != MIN(t.total_paise, COALESCE((
           SELECT SUM(pa.allocated_paise)
           FROM payment_allocations pa
           JOIN payments p ON p.id = pa.payment_id
           WHERE pa.transaction_id = t.id AND p.cheque_status NOT IN ('bounced', 'reversed')
         ), 0))`);
        checks.push({
            id: 'txn_payment_cache',
            title: 'Transaction Paid Cache vs. Allocations',
            status: txnMismatch.length === 0 ? 'passed' : 'failed',
            summary: txnMismatch.length === 0 ? 'All transaction paid/due caches match allocations.' : `${txnMismatch.length} transaction cache mismatch(es).`,
            affected_ids: txnMismatch.map((r) => r.id),
        });
        // 11. Trial Balance & Balance Sheet reconcile
        const todayStr = (0, fiscalYear_1.formatLocalYmd)(new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate());
        const tb = this.getTrialBalance({ fromDate: '1970-01-01', toDate: todayStr });
        const bs = this.getBalanceSheet('2099-12-31');
        checks.push({
            id: 'tb_and_bs',
            title: 'Trial Balance & Balance Sheet Equation',
            status: tb.is_balanced && bs.is_balanced ? 'passed' : 'failed',
            summary: tb.is_balanced && bs.is_balanced
                ? 'Trial Balance and Balance Sheet are balanced.'
                : 'Trial Balance or Balance Sheet is out of balance.',
            affected_ids: [],
        });
        // 12. Batch & Warehouse reconciliation (for track_batch_expiry = 1 items, bidirectional)
        const batchWhMismatch = (0, sqlHelpers_1.queryAll)(db, `SELECT pairs.item_id, pairs.warehouse_id,
              COALESCE((SELECT SUM(sm.qty_delta_milli) FROM stock_movements sm WHERE sm.item_id = pairs.item_id AND sm.warehouse_id = pairs.warehouse_id), 0) AS wh_milli,
              COALESCE((SELECT SUM(ib.remaining_qty_milli) FROM item_batches ib WHERE ib.item_id = pairs.item_id AND ib.warehouse_id = pairs.warehouse_id), 0) AS batch_milli
       FROM (
         SELECT sm.item_id, sm.warehouse_id
         FROM stock_movements sm
         JOIN items i ON i.id = sm.item_id
         WHERE i.type = 'product' AND i.track_batch_expiry = 1 AND sm.warehouse_id IS NOT NULL
         UNION
         SELECT ib.item_id, ib.warehouse_id
         FROM item_batches ib
         JOIN items i ON i.id = ib.item_id
         WHERE i.type = 'product' AND i.track_batch_expiry = 1
       ) pairs`).filter((r) => r.wh_milli !== r.batch_milli);
        checks.push({
            id: 'batch_warehouse_reconciliation',
            title: 'Batch Stock vs. Warehouse Stock (Batch-Tracked Items)',
            status: batchWhMismatch.length === 0 ? 'passed' : 'warning',
            summary: batchWhMismatch.length === 0
                ? 'All batch-tracked items match warehouse stock across active warehouses.'
                : `${batchWhMismatch.length} item/warehouse batch stock mismatch(es) (create opening batch or reconcile).`,
            affected_ids: batchWhMismatch.map((r) => r.item_id),
        });
        // 13. Batch movement integrity & non-negative batch stock
        const batchMvMismatch = (0, sqlHelpers_1.queryAll)(db, `SELECT ib.id FROM item_batches ib
       WHERE ib.remaining_qty_milli < 0
          OR ib.remaining_qty_milli != COALESCE((
            SELECT SUM(bm.qty_delta_milli) FROM batch_movements bm WHERE bm.batch_id = ib.id
          ), 0)`);
        checks.push({
            id: 'batch_movement_integrity',
            title: 'Batch Movement History & Non-Negative Stock',
            status: batchMvMismatch.length === 0 ? 'passed' : 'failed',
            summary: batchMvMismatch.length === 0
                ? 'All item batches reconcile with batch movement history and are non-negative.'
                : `${batchMvMismatch.length} batch integrity failure(s).`,
            affected_ids: batchMvMismatch.map((r) => r.id),
        });
        const hasFailed = checks.some((c) => c.status === 'failed');
        const hasWarn = checks.some((c) => c.status === 'warning');
        return {
            overall_status: hasFailed ? 'failed' : hasWarn ? 'warning' : 'passed',
            checked_at: new Date().toISOString(),
            checks,
        };
    }
    getGstComplianceDiagnostics() {
        const db = this.getDb();
        const checks = [];
        const getBalPaise = (code) => {
            const r = (0, sqlHelpers_1.queryOne)(db, `SELECT a.normal_balance,
                COALESCE(SUM(le.debit_paise), 0) AS dr,
                COALESCE(SUM(le.credit_paise), 0) AS cr
         FROM accounts a
         LEFT JOIN ledger_entries le ON le.account_id = a.id
         WHERE a.code = ?
         GROUP BY a.id`, [code]);
            if (!r)
                return 0;
            return r.normal_balance === 'debit' ? r.dr - r.cr : r.cr - r.dr;
        };
        // 1. RCM liability vs settlements
        const rcmExpected = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(tax_paise + cess_paise - rcm_settled_paise), 0) AS s
         FROM transactions
         WHERE is_rcm = 1 AND status NOT IN ('draft', 'cancelled')`)?.s ?? 0;
        const rcmLedger = getBalPaise('2320');
        checks.push({
            id: 'rcm_liability_settlements',
            title: 'RCM GST Payable vs Unsettled RCM Liabilities',
            status: rcmLedger === rcmExpected ? 'passed' : 'failed',
            summary: `RCM GST Payable ledger (${rcmLedger / 100}) vs unsettled RCM bills (${rcmExpected / 100}).`,
            affected_ids: [],
        });
        // 2. RCM ITC Clearing balance
        const rcmClearingExpected = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(tax_paise + cess_paise - rcm_settled_paise), 0) AS s
         FROM transactions
         WHERE is_rcm = 1 AND rcm_itc_eligible = 1 AND status NOT IN ('draft', 'cancelled')`)?.s ?? 0;
        const rcmClearingLedger = getBalPaise('1320');
        checks.push({
            id: 'rcm_itc_clearing',
            title: 'RCM ITC Clearing vs Pending Eligible RCM ITC',
            status: rcmClearingLedger === rcmClearingExpected ? 'passed' : 'failed',
            summary: `RCM ITC Clearing ledger (${rcmClearingLedger / 100}) vs pending eligible RCM ITC (${rcmClearingExpected / 100}).`,
            affected_ids: [],
        });
        // 3. Output Cess Payable vs ledger
        const outCessLedger = getBalPaise('2310');
        checks.push({
            id: 'cess_payable_ledger',
            title: 'Output Cess Payable Ledger Integrity',
            status: outCessLedger >= 0 ? 'passed' : 'failed',
            summary: `Output Cess Payable balance: ${outCessLedger / 100}.`,
            affected_ids: [],
        });
        // 4. Input Cess Credit isolation (never offset against non-cess GST liabilities)
        const inCessLedger = getBalPaise('1310');
        const crossCessGst = (0, sqlHelpers_1.queryAll)(db, `SELECT le1.journal_id
       FROM ledger_entries le1
       JOIN accounts a1 ON a1.id = le1.account_id AND a1.code = '1310'
       JOIN ledger_entries le2 ON le2.journal_id = le1.journal_id
       JOIN accounts a2 ON a2.id = le2.account_id AND a2.code = '2300'
       WHERE le1.credit_paise > 0 AND le2.debit_paise > 0`);
        checks.push({
            id: 'input_cess_credit',
            title: 'Input Cess Credit Isolation',
            status: inCessLedger >= 0 && crossCessGst.length === 0 ? 'passed' : 'failed',
            summary: crossCessGst.length === 0
                ? `Input Cess Credit balance: ${inCessLedger / 100} (isolated from CGST/SGST/UTGST/IGST).`
                : `${crossCessGst.length} journal(s) offset Input Cess Credit against non-cess Output GST Payable.`,
            affected_ids: crossCessGst.map((r) => r.journal_id),
        });
        // 5. RCM settlement cache vs active rcm_settlements
        const cacheMismatch = (0, sqlHelpers_1.queryAll)(db, `SELECT t.id
       FROM transactions t
       WHERE t.is_rcm = 1
         AND t.rcm_settled_paise != COALESCE((
           SELECT SUM(rs.amount_paise) FROM rcm_settlements rs
           WHERE rs.transaction_id = t.id AND rs.is_reversed = 0
         ), 0)`);
        checks.push({
            id: 'rcm_settlement_cache',
            title: 'RCM Settlement Records vs Transaction Cache',
            status: cacheMismatch.length === 0 ? 'passed' : 'failed',
            summary: cacheMismatch.length === 0
                ? 'All RCM settlement records match transaction rcm_settled_paise.'
                : `${cacheMismatch.length} RCM transaction(s) have settlement cache mismatch.`,
            affected_ids: cacheMismatch.map((r) => r.id),
        });
        // 6. RCM settlement journal & reversal integrity
        const badSettlementJournals = (0, sqlHelpers_1.queryAll)(db, `SELECT rs.id
       FROM rcm_settlements rs
       LEFT JOIN journal_entries je ON je.id = rs.journal_id
       LEFT JOIN journal_entries rev ON rev.id = rs.reversal_journal_id
       WHERE (rs.is_reversed = 0 AND (rs.journal_id IS NULL OR je.id IS NULL))
          OR (rs.is_reversed = 1 AND (rs.reversal_journal_id IS NULL OR rev.id IS NULL))`);
        checks.push({
            id: 'rcm_settlement_journals',
            title: 'RCM Settlement & Reversal Journal Integrity',
            status: badSettlementJournals.length === 0 ? 'passed' : 'failed',
            summary: badSettlementJournals.length === 0
                ? 'All RCM settlements and reversals link to valid posted journals.'
                : `${badSettlementJournals.length} RCM settlement(s) missing valid journal or reversal link.`,
            affected_ids: badSettlementJournals.map((r) => r.id),
        });
        // 7. Linked credit notes <= original invoice (taxable, GST, cess, total)
        const overCredited = (0, sqlHelpers_1.queryAll)(db, `SELECT orig.id
       FROM transactions orig
       JOIN transactions cn ON cn.original_txn_id = orig.id
       WHERE cn.txn_type = 'credit_note' AND cn.status != 'cancelled'
       GROUP BY orig.id
       HAVING SUM(cn.total_paise) > orig.total_paise
           OR SUM(cn.subtotal_paise - cn.discount_paise) > (orig.subtotal_paise - orig.discount_paise)
           OR SUM(cn.tax_paise) > orig.tax_paise
           OR SUM(cn.cess_paise) > orig.cess_paise`);
        checks.push({
            id: 'linked_note_balances',
            title: 'Linked Credit Notes Within Original Document Limits',
            status: overCredited.length === 0 ? 'passed' : 'failed',
            summary: overCredited.length === 0
                ? 'All linked credit notes are within original taxable, GST, Cess, and total limits.'
                : `${overCredited.length} over-credited document(s) found.`,
            affected_ids: overCredited.map((r) => r.id),
        });
        // 8. LUT/Bond export zero tax
        const badLut = (0, sqlHelpers_1.queryAll)(db, `SELECT id FROM transactions
       WHERE export_type != '' AND export_gst_mode = 'lut_bond' AND status != 'cancelled'
         AND (tax_paise > 0 OR cess_paise > 0)`);
        checks.push({
            id: 'export_lut_tax',
            title: 'LUT/Bond Zero-Rated Exports Have Zero GST/Cess',
            status: badLut.length === 0 ? 'passed' : 'failed',
            summary: badLut.length === 0
                ? 'All LUT/Bond exports carry zero GST and Cess.'
                : `${badLut.length} LUT/Bond export(s) illegally charged tax.`,
            affected_ids: badLut.map((r) => r.id),
        });
        // 9. GST Electronic Cash Ledger vs deposits minus offsets
        const depSum = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(total_paise), 0) AS s FROM gst_cash_ledger_deposits WHERE is_reversed = 0')?.s ?? 0;
        const offSum = (0, sqlHelpers_1.queryOne)(db, "SELECT COALESCE(SUM(amount_paise), 0) AS s FROM rcm_settlements WHERE is_reversed = 0 AND offset_type = 'cash_ledger'")?.s ?? 0;
        const cashLedgerBal = getBalPaise('1330');
        checks.push({
            id: 'gst_cash_ledger_balance',
            title: 'GST Electronic Cash Ledger vs Deposits Minus Offsets',
            status: cashLedgerBal === depSum - offSum ? 'passed' : 'failed',
            summary: `Electronic Cash Ledger (${cashLedgerBal / 100}) vs net deposits (${(depSum - offSum) / 100}).`,
            affected_ids: [],
        });
        // 10. Tax-head-wise Electronic Cash Ledger non-negative check
        const heads = (0, sqlHelpers_1.queryOne)(db, `SELECT
         COALESCE((SELECT SUM(cgst_paise) FROM gst_cash_ledger_deposits WHERE is_reversed = 0), 0)
           - COALESCE((SELECT SUM(cgst_paise) FROM rcm_settlements WHERE is_reversed = 0), 0) AS cgst,
         COALESCE((SELECT SUM(sgst_paise) FROM gst_cash_ledger_deposits WHERE is_reversed = 0), 0)
           - COALESCE((SELECT SUM(sgst_paise) FROM rcm_settlements WHERE is_reversed = 0), 0) AS sgst,
         COALESCE((SELECT SUM(utgst_paise) FROM gst_cash_ledger_deposits WHERE is_reversed = 0), 0)
           - COALESCE((SELECT SUM(utgst_paise) FROM rcm_settlements WHERE is_reversed = 0), 0) AS utgst,
         COALESCE((SELECT SUM(igst_paise) FROM gst_cash_ledger_deposits WHERE is_reversed = 0), 0)
           - COALESCE((SELECT SUM(igst_paise) FROM rcm_settlements WHERE is_reversed = 0), 0) AS igst,
         COALESCE((SELECT SUM(cess_paise) FROM gst_cash_ledger_deposits WHERE is_reversed = 0), 0)
           - COALESCE((SELECT SUM(cess_paise) FROM rcm_settlements WHERE is_reversed = 0), 0) AS cess`) ?? { cgst: 0, sgst: 0, utgst: 0, igst: 0, cess: 0 };
        const headsOk = heads.cgst >= 0 && heads.sgst >= 0 && heads.utgst >= 0 && heads.igst >= 0 && heads.cess >= 0;
        checks.push({
            id: 'gst_cash_ledger_heads',
            title: 'GST Electronic Cash Ledger Tax-Head Balances',
            status: headsOk ? 'passed' : 'failed',
            summary: headsOk
                ? 'All tax-head balances (CGST/SGST/UTGST/IGST/Cess) in Electronic Cash Ledger are non-negative.'
                : `Negative tax-head balance detected: ${JSON.stringify(heads)}.`,
            affected_ids: [],
        });
        const hasFailed = checks.some((c) => c.status === 'failed');
        const hasWarn = checks.some((c) => c.status === 'warning');
        return {
            overall_status: hasFailed ? 'failed' : hasWarn ? 'warning' : 'passed',
            checked_at: new Date().toISOString(),
            checks,
        };
    }
    getControlAccountReconciliation() {
        const db = this.getDb();
        const arAccId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE code = '1100'")?.id ?? 0;
        const apAccId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE code = '2100'")?.id ?? 0;
        const arLedgerP = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ?', [arAccId])?.bal ?? 0;
        const apLedgerP = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(credit_paise - debit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ?', [apAccId])?.bal ?? 0;
        const unattrArP = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND party_id IS NULL', [arAccId])?.bal ?? 0;
        const unattrApP = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(credit_paise - debit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND party_id IS NULL', [apAccId])?.bal ?? 0;
        const parties = (0, sqlHelpers_1.queryAll)(db, 'SELECT id, name, opening_balance_paise, balance_type FROM parties ORDER BY id ASC');
        let arSubTotalP = 0;
        let apSubTotalP = 0;
        const party_mismatches = [];
        for (const p of parties) {
            const pArLedP = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND party_id = ?', [arAccId, p.id])?.bal ?? 0;
            const pApLedP = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(credit_paise - debit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND party_id = ?', [apAccId, p.id])?.bal ?? 0;
            const pArObP = p.balance_type === 'receivable' ? p.opening_balance_paise : 0;
            const pApObP = p.balance_type === 'payable' ? p.opening_balance_paise : 0;
            const pArTxnP = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(
             CASE
               WHEN txn_type = 'sale' THEN balance_due_paise
               WHEN txn_type = 'sale_return' OR (txn_type = 'credit_note' AND note_direction = 'sale') THEN -balance_due_paise
               WHEN txn_type = 'debit_note' AND note_direction = 'sale' THEN balance_due_paise
               ELSE 0
             END
           ), 0) AS s FROM transactions WHERE party_id = ? AND status NOT IN ('draft', 'cancelled')`, [p.id])?.s ?? 0;
            const pApTxnP = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(
             CASE
               WHEN txn_type = 'purchase' THEN (CASE WHEN is_rcm = 1 THEN MAX(0, balance_due_paise - tax_paise - cess_paise) ELSE balance_due_paise END)
               WHEN txn_type = 'purchase_return' OR (txn_type = 'credit_note' AND note_direction = 'purchase') THEN -balance_due_paise
               WHEN txn_type = 'debit_note' AND note_direction = 'purchase' THEN balance_due_paise
               ELSE 0
             END
           ), 0) AS s FROM transactions WHERE party_id = ? AND status NOT IN ('draft', 'cancelled')`, [p.id])?.s ?? 0;
            const pArSubP = pArObP + pArTxnP;
            const pApSubP = pApObP + pApTxnP;
            arSubTotalP += pArSubP;
            apSubTotalP += pApSubP;
            if (Math.abs(pArLedP - pArSubP) > 1 || Math.abs(pApLedP - pApSubP) > 1) {
                party_mismatches.push({
                    party_id: p.id,
                    party_name: p.name,
                    ar_ledger: (0, money_1.fromPaise)(pArLedP),
                    ar_subledger: (0, money_1.fromPaise)(pArSubP),
                    ap_ledger: (0, money_1.fromPaise)(pApLedP),
                    ap_subledger: (0, money_1.fromPaise)(pApSubP),
                });
            }
        }
        return {
            ar_ledger: (0, money_1.fromPaise)(arLedgerP),
            ar_subledger: (0, money_1.fromPaise)(arSubTotalP),
            ar_unexplained_difference: (0, money_1.fromPaise)(arLedgerP - arSubTotalP),
            ar_balanced: Math.abs(arLedgerP - arSubTotalP) <= 1,
            ap_ledger: (0, money_1.fromPaise)(apLedgerP),
            ap_subledger: (0, money_1.fromPaise)(apSubTotalP),
            ap_unexplained_difference: (0, money_1.fromPaise)(apLedgerP - apSubTotalP),
            ap_balanced: Math.abs(apLedgerP - apSubTotalP) <= 1,
            unattributed_ar_ledger: (0, money_1.fromPaise)(unattrArP),
            unattributed_ap_ledger: (0, money_1.fromPaise)(unattrApP),
            party_mismatches,
        };
    }
    getHistoricalCogsDiagnostics() {
        const db = this.getDb();
        const invAssetId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Inventory Asset'")?.id ?? 0;
        const cogsAccId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Cost of Goods Sold'")?.id ?? 0;
        const ledgerPaise = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ?', [invAssetId])?.bal ?? 0;
        const products = (0, sqlHelpers_1.queryAll)(db, "SELECT id, current_stock_milli, avg_cost_micros, purchase_price_paise FROM items WHERE type = 'product'");
        const wacValuationPaise = products.reduce((s, r) => s +
            (r.avg_cost_micros > 0
                ? (0, money_1.computeCogsPaise)(r.current_stock_milli, r.avg_cost_micros)
                : Math.round((r.current_stock_milli * r.purchase_price_paise) / 1000)), 0);
        const sales = (0, sqlHelpers_1.queryAll)(db, "SELECT id, txn_type, txn_number, txn_date, status FROM transactions WHERE txn_type IN ('sale', 'sale_return') ORDER BY txn_date ASC, id ASC");
        const recalculated_vs_posted_cogs = [];
        const missing_cogs_adjustments = [];
        const reversal_inconsistencies = [];
        for (const s of sales) {
            const posted = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND transaction_id = ?', [cogsAccId, s.id])?.bal ?? 0;
            if (s.status === 'cancelled') {
                if (posted !== 0)
                    reversal_inconsistencies.push(s.id);
                continue;
            }
            if (s.status === 'draft')
                continue;
            const lineSum = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(cogs_paise), 0) AS s FROM transaction_items WHERE transaction_id = ?', [s.id])?.s ?? 0;
            const recalc = s.txn_type === 'sale_return' ? -lineSum : lineSum;
            const diff = recalc - posted;
            recalculated_vs_posted_cogs.push({
                txn_id: s.id,
                txn_number: s.txn_number,
                txn_date: s.txn_date,
                posted_cogs_paise: posted,
                recalculated_cogs_paise: recalc,
                diff_paise: diff,
            });
            if (diff !== 0)
                missing_cogs_adjustments.push(s.id);
        }
        const dupAudit = (0, sqlHelpers_1.queryAll)(db, `SELECT entity_id FROM audit_logs
       WHERE entity_type = 'historical_cogs_adjustment'
       GROUP BY entity_id, reason
       HAVING COUNT(*) > 1`).map((r) => r.entity_id);
        const invDiff = ledgerPaise - wacValuationPaise;
        const passed = Math.abs(invDiff) <= 10 &&
            missing_cogs_adjustments.length === 0 &&
            dupAudit.length === 0 &&
            reversal_inconsistencies.length === 0;
        return {
            inventory_valuation_vs_ledger: {
                ledger_paise: ledgerPaise,
                wac_valuation_paise: wacValuationPaise,
                diff_paise: invDiff,
                passed: Math.abs(invDiff) <= 10,
            },
            recalculated_vs_posted_cogs,
            missing_cogs_adjustments,
            duplicate_cogs_adjustments: dupAudit,
            reversal_inconsistencies,
            passed,
        };
    }
    getPurchaseReturnDiagnostics() {
        const db = this.getDb();
        const invAssetId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Inventory Asset'")?.id ?? 0;
        const purAccId = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM accounts WHERE name = 'Purchase Account'")?.id ?? 0;
        const allReturns = (0, sqlHelpers_1.queryAll)(db, `SELECT id, txn_number, txn_date, subtotal_paise, discount_paise, original_txn_id, status
       FROM transactions
       WHERE txn_type = 'purchase_return'
       ORDER BY txn_date ASC, id ASC`);
        const returns = [];
        const missing_original_links = [];
        const duplicate_return_postings = [];
        const reversal_inconsistencies = [];
        let total_invoice_value_paise = 0;
        let total_carrying_removed_paise = 0;
        let total_ppv_paise = 0;
        for (const r of allReturns) {
            if (r.status === 'cancelled') {
                const netInv = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND transaction_id = ?', [invAssetId, r.id])?.bal ?? 0;
                if (netInv !== 0)
                    reversal_inconsistencies.push(r.id);
                continue;
            }
            if (r.status === 'draft')
                continue;
            const jCount = (0, sqlHelpers_1.queryOne)(db, "SELECT COUNT(*) AS cnt FROM journal_entries WHERE source_type = 'transaction' AND source_id = ? AND is_reversal = 0", [r.id])?.cnt ?? 0;
            if (jCount > 1)
                duplicate_return_postings.push(r.id);
            const linkCount = (0, sqlHelpers_1.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM document_links WHERE child_txn_id = ?', [r.id])?.cnt ?? 0;
            const hasOrig = Boolean(r.original_txn_id || linkCount > 0);
            if (!hasOrig)
                missing_original_links.push(r.id);
            const invNetP = Math.max(0, r.subtotal_paise - r.discount_paise);
            const carryingP = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(cogs_paise), 0) AS s FROM transaction_items WHERE transaction_id = ?', [r.id])?.s ?? 0;
            const ppvP = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(credit_paise - debit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND transaction_id = ?', [purAccId, r.id])?.bal ?? 0;
            total_invoice_value_paise += invNetP;
            total_carrying_removed_paise += carryingP;
            total_ppv_paise += ppvP;
            returns.push({
                txn_id: r.id,
                txn_number: r.txn_number,
                txn_date: r.txn_date,
                has_original_link: hasOrig,
                invoice_net_value_paise: invNetP,
                inventory_carrying_removed_paise: carryingP,
                purchase_price_variance_paise: ppvP,
            });
        }
        const invDiag = this.getHistoricalCogsDiagnostics().inventory_valuation_vs_ledger;
        const passed = invDiag.passed &&
            duplicate_return_postings.length === 0 &&
            reversal_inconsistencies.length === 0;
        return {
            returns,
            total_invoice_value_paise,
            total_carrying_removed_paise,
            total_ppv_paise,
            missing_original_links,
            duplicate_return_postings,
            reversal_inconsistencies,
            inventory_asset_reconciled: invDiag.passed,
            passed,
        };
    }
    getWarehouseStockSummary(warehouseId) {
        const db = this.getDb();
        const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT w.id AS warehouse_id, w.name AS warehouse_name, w.code AS warehouse_code,
              i.id AS item_id, i.name AS item_name, i.sku, i.unit,
              COALESCE(SUM(sm.qty_delta_milli), 0) AS qty_milli,
              i.min_stock_milli, i.avg_cost_micros, i.purchase_price_paise
       FROM warehouses w
       CROSS JOIN items i
       LEFT JOIN stock_movements sm ON sm.warehouse_id = w.id AND sm.item_id = i.id
       WHERE i.type = 'product' AND w.is_active = 1 ${warehouseId ? 'AND w.id = ?' : ''}
       GROUP BY w.id, i.id
       ORDER BY w.name COLLATE NOCASE ASC, i.name COLLATE NOCASE ASC`, warehouseId ? [warehouseId] : []);
        return rows.map((r) => {
            const qty = (0, money_1.fromMilli)(r.qty_milli);
            const valPaise = r.avg_cost_micros > 0
                ? (0, money_1.computeCogsPaise)(r.qty_milli, r.avg_cost_micros)
                : Math.round((r.qty_milli * r.purchase_price_paise) / 1000);
            const avgCost = r.avg_cost_micros > 0 ? r.avg_cost_micros / 1_000_000 : (0, money_1.fromPaise)(r.purchase_price_paise);
            return {
                warehouse_id: r.warehouse_id,
                warehouse_name: r.warehouse_name,
                warehouse_code: r.warehouse_code,
                item_id: r.item_id,
                item_name: r.item_name,
                sku: r.sku,
                unit: r.unit,
                qty,
                min_stock: (0, money_1.fromMilli)(r.min_stock_milli),
                avg_cost: round2(avgCost),
                stock_value: (0, money_1.fromPaise)(valPaise),
                is_low_stock: r.min_stock_milli > 0 && r.qty_milli > 0 && r.qty_milli <= r.min_stock_milli,
                is_out_of_stock: r.qty_milli === 0,
                is_negative_stock: r.qty_milli < 0,
            };
        });
    }
    getOrderRegisterReport(txnType, filter) {
        const db = this.getDb();
        const params = [txnType];
        const where = ['t.txn_type = ?'];
        if (filter.fromDate) {
            where.push('t.txn_date >= ?');
            params.push(filter.fromDate);
        }
        if (filter.toDate) {
            where.push('t.txn_date <= ?');
            params.push(filter.toDate);
        }
        if (filter.partyId) {
            where.push('t.party_id = ?');
            params.push(filter.partyId);
        }
        if (filter.warehouseId) {
            where.push('t.warehouse_id = ?');
            params.push(filter.warehouseId);
        }
        if (filter.status && filter.status !== 'all') {
            where.push('t.status = ?');
            params.push(filter.status);
        }
        const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT t.id, t.txn_type, t.txn_number, t.txn_date, t.due_date,
              t.party_id, COALESCE(p.name, '') AS party_name,
              t.warehouse_id, COALESCE(w.name, '') AS warehouse_name,
              t.total_paise, t.status,
              COALESCE((SELECT SUM(ti.qty_milli) FROM transaction_items ti WHERE ti.transaction_id = t.id), 0) AS ordered_milli,
              COALESCE((
                SELECT SUM(dl.converted_qty_milli)
                FROM document_links dl
                JOIN transactions ct ON ct.id = dl.child_txn_id
                WHERE dl.parent_txn_id = t.id AND ct.status != 'cancelled'
              ), 0) AS fulfilled_milli
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       LEFT JOIN warehouses w ON w.id = t.warehouse_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.txn_date DESC, t.id DESC`, params);
        return rows.map((r) => {
            const ordered = (0, money_1.fromMilli)(r.ordered_milli);
            const fulfilled = (0, money_1.fromMilli)(r.fulfilled_milli);
            const remaining = (0, money_1.fromMilli)(Math.max(0, r.ordered_milli - r.fulfilled_milli));
            return {
                id: r.id,
                txn_type: r.txn_type,
                txn_number: r.txn_number,
                txn_date: r.txn_date,
                due_date: r.due_date,
                party_id: r.party_id,
                party_name: r.party_name || 'Walk-in',
                warehouse_id: r.warehouse_id,
                warehouse_name: r.warehouse_name || '-',
                total_amount: (0, money_1.fromPaise)(r.total_paise),
                ordered_qty: ordered,
                fulfilled_qty: fulfilled,
                remaining_qty: remaining,
                status: r.status,
            };
        });
    }
    getPendingInvoicingReport(filter) {
        return this.getOrderRegisterReport('delivery_challan', filter)
            .filter((r) => r.status !== 'draft' && r.status !== 'cancelled' && r.remaining_qty > 0)
            .map((r) => ({
            challan_id: r.id,
            challan_number: r.txn_number,
            challan_date: r.txn_date,
            party_id: r.party_id,
            party_name: r.party_name,
            warehouse_id: r.warehouse_id,
            warehouse_name: r.warehouse_name,
            total_amount: r.total_amount,
            delivered_qty: r.ordered_qty,
            invoiced_qty: r.fulfilled_qty,
            remaining_qty: r.remaining_qty,
            status: r.status,
        }));
    }
    getWarehouseValuationReport(warehouseId) {
        const rows = this.getWarehouseStockSummary(warehouseId);
        const map = new Map();
        for (const r of rows) {
            let entry = map.get(r.warehouse_id);
            if (!entry) {
                entry = {
                    warehouse_id: r.warehouse_id,
                    warehouse_name: r.warehouse_name,
                    warehouse_code: r.warehouse_code,
                    item_count: 0,
                    total_qty: 0,
                    total_value: 0,
                };
                map.set(r.warehouse_id, entry);
            }
            if (r.qty !== 0)
                entry.item_count += 1;
            entry.total_qty = Math.round((entry.total_qty + r.qty) * 1000) / 1000;
            entry.total_value = Math.round((entry.total_value + r.stock_value) * 100) / 100;
        }
        return Array.from(map.values());
    }
}
exports.ReportsDal = ReportsDal;
