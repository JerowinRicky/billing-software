"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.JournalDal = void 0;
const money_1 = require("../../shared/money");
const sqlHelpers_1 = require("./sqlHelpers");
class JournalDal {
    getDb;
    constructor(getDb) {
        this.getDb = getDb;
    }
    listAccounts() {
        const rows = (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM accounts ORDER BY code ASC, id ASC');
        return rows.map((r) => ({
            id: r.id,
            code: r.code,
            name: r.name,
            group_type: r.group_type,
            normal_balance: r.normal_balance,
            opening_balance: (0, money_1.fromPaise)(r.opening_balance_paise),
            current_balance: (0, money_1.fromPaise)(r.current_balance_paise),
            is_system: r.is_system === 1,
        }));
    }
    getAccountIdByName(name) {
        const row = (0, sqlHelpers_1.queryOne)(this.getDb(), 'SELECT id FROM accounts WHERE name = ? LIMIT 1', [name]);
        if (!row)
            throw new Error(`System account "${name}" not found.`);
        return row.id;
    }
    listJournals() {
        const rows = (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM journal_entries ORDER BY entry_date DESC, id DESC');
        return rows.map((r) => ({ ...r, is_reversal: r.is_reversal === 1 }));
    }
    listMigrationDiscrepancies() {
        return (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM migration_discrepancies ORDER BY id DESC');
    }
    recordAuditLog(entry) {
        const db = this.getDb();
        const tableExists = (0, sqlHelpers_1.queryOne)(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'audit_logs'");
        if (!tableExists)
            return;
        db.run(`INSERT INTO audit_logs (
        entity_type, entity_id, action, reason, before_json, after_json, ref_type, ref_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
            entry.entity_type,
            entry.entity_id ?? null,
            entry.action,
            entry.reason ?? '',
            entry.before !== undefined ? JSON.stringify(entry.before) : '',
            entry.after !== undefined ? JSON.stringify(entry.after) : '',
            entry.ref_type ?? '',
            entry.ref_id ?? null,
        ]);
    }
    listAuditLogs(limit = 200) {
        return (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?', [limit]);
    }
    recomputeAccountBalances(accountIds) {
        const db = this.getDb();
        const uniqueIds = [...new Set(accountIds)];
        for (const accId of uniqueIds) {
            const acc = (0, sqlHelpers_1.queryOne)(db, 'SELECT normal_balance FROM accounts WHERE id = ?', [accId]);
            if (!acc)
                continue;
            const sums = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise), 0) AS dr, COALESCE(SUM(credit_paise), 0) AS cr FROM ledger_entries WHERE account_id = ?', [accId]);
            const dr = sums?.dr ?? 0;
            const cr = sums?.cr ?? 0;
            const bal = acc.normal_balance === 'debit' ? dr - cr : cr - dr;
            db.run('UPDATE accounts SET current_balance_paise = ? WHERE id = ?', [bal, accId]);
        }
    }
    assertDateNotLocked(dateStr) {
        const db = this.getDb();
        const tableExists = (0, sqlHelpers_1.queryOne)(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'accounting_periods'");
        if (!tableExists)
            return 'default';
        const locked = (0, sqlHelpers_1.queryOne)(db, 'SELECT fy_key, start_date, end_date FROM accounting_periods WHERE is_locked = 1 AND start_date <= ? AND end_date >= ? LIMIT 1', [dateStr, dateStr]);
        if (locked) {
            throw new Error(`Accounting period ${locked.fy_key} (${locked.start_date} to ${locked.end_date}) is locked. Posting on ${dateStr} is not allowed.`);
        }
        const matching = (0, sqlHelpers_1.queryOne)(db, 'SELECT fy_key FROM accounting_periods WHERE start_date <= ? AND end_date >= ? ORDER BY start_date DESC LIMIT 1', [dateStr, dateStr]);
        return matching?.fy_key ?? 'default';
    }
    postJournalBatch(input) {
        const db = this.getDb();
        if (!input.lines || input.lines.length < 2) {
            throw new Error('Journal batch must contain at least 2 lines.');
        }
        const resolvedFyKey = input.fy_key ?? this.assertDateNotLocked(input.entry_date);
        if (input.fy_key) {
            this.assertDateNotLocked(input.entry_date);
        }
        let totalDr = 0;
        let totalCr = 0;
        const touchedAccountIds = [];
        for (const line of input.lines) {
            if (!Number.isInteger(line.debit_paise) || !Number.isInteger(line.credit_paise)) {
                throw new Error('Journal amounts must be integer paise.');
            }
            if (line.debit_paise < 0 || line.credit_paise < 0) {
                throw new Error('Journal debit/credit cannot be negative.');
            }
            if ((line.debit_paise > 0 && line.credit_paise > 0) || (line.debit_paise === 0 && line.credit_paise === 0)) {
                throw new Error('Each journal line must have either a positive debit or a positive credit, not both.');
            }
            const acc = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM accounts WHERE id = ?', [line.account_id]);
            if (!acc) {
                throw new Error(`Invalid account_id ${line.account_id} in journal line.`);
            }
            totalDr += line.debit_paise;
            totalCr += line.credit_paise;
            touchedAccountIds.push(line.account_id);
        }
        if (totalDr <= 0 || totalDr !== totalCr) {
            throw new Error(`Unbalanced journal batch: debit (${totalDr}) != credit (${totalCr}).`);
        }
        db.run(`INSERT INTO journal_entries (entry_date, fy_key, source_type, source_id, narration, is_reversal, reversed_journal_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`, [
            input.entry_date,
            resolvedFyKey,
            input.source_type,
            input.source_id,
            input.narration,
            input.is_reversal ? 1 : 0,
            input.reversed_journal_id ?? null,
        ]);
        const journalId = (0, sqlHelpers_1.lastInsertId)(db);
        for (const line of input.lines) {
            db.run(`INSERT INTO ledger_entries (journal_id, account_id, party_id, transaction_id, entry_date, debit_paise, credit_paise, narration)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
                journalId,
                line.account_id,
                line.party_id ?? null,
                line.transaction_id ?? null,
                input.entry_date,
                line.debit_paise,
                line.credit_paise,
                line.narration ?? input.narration,
            ]);
        }
        this.recomputeAccountBalances(touchedAccountIds);
        return journalId;
    }
    reverseJournal(journalId, entryDate, narration) {
        const db = this.getDb();
        this.assertDateNotLocked(entryDate);
        const orig = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, fy_key, narration FROM journal_entries WHERE id = ?', [journalId]);
        if (!orig)
            throw new Error(`Journal ${journalId} not found.`);
        const existingRev = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM journal_entries WHERE reversed_journal_id = ?', [journalId]);
        if (existingRev) {
            throw new Error(`Journal ${journalId} has already been reversed by journal ${existingRev.id}.`);
        }
        const origLines = (0, sqlHelpers_1.queryAll)(db, 'SELECT account_id, party_id, transaction_id, debit_paise, credit_paise, narration FROM ledger_entries WHERE journal_id = ?', [journalId]);
        return this.postJournalBatch({
            entry_date: entryDate,
            fy_key: orig.fy_key,
            source_type: 'reversal',
            source_id: journalId,
            narration: narration || `Reversal of Journal #${journalId}: ${orig.narration}`,
            is_reversal: true,
            reversed_journal_id: journalId,
            lines: origLines.map((l) => ({
                account_id: l.account_id,
                party_id: l.party_id,
                transaction_id: l.transaction_id,
                debit_paise: l.credit_paise,
                credit_paise: l.debit_paise,
                narration: `Reversal: ${l.narration}`,
            })),
        });
    }
    postCustomerAdvanceReceived(params) {
        const custAdvAcc = this.getAccountIdByName('Customer Advances');
        return this.postJournalBatch({
            entry_date: params.entry_date,
            source_type: 'advance',
            source_id: params.source_id,
            narration: params.narration,
            lines: [
                { account_id: params.cash_or_bank_account_id, debit_paise: params.amount_paise, credit_paise: 0 },
                { account_id: custAdvAcc, party_id: params.party_id, debit_paise: 0, credit_paise: params.amount_paise },
            ],
        });
    }
    allocateCustomerAdvance(params) {
        const custAdvAcc = this.getAccountIdByName('Customer Advances');
        const arAcc = this.getAccountIdByName('Accounts Receivable');
        return this.postJournalBatch({
            entry_date: params.entry_date,
            source_type: params.source_type ?? 'advance',
            source_id: params.source_id ?? params.transaction_id,
            narration: params.narration,
            lines: [
                { account_id: custAdvAcc, party_id: params.party_id, transaction_id: params.transaction_id, debit_paise: params.amount_paise, credit_paise: 0 },
                { account_id: arAcc, party_id: params.party_id, transaction_id: params.transaction_id, debit_paise: 0, credit_paise: params.amount_paise },
            ],
        });
    }
    postSupplierAdvancePaid(params) {
        const suppAdvAcc = this.getAccountIdByName('Supplier Advances');
        return this.postJournalBatch({
            entry_date: params.entry_date,
            source_type: 'advance',
            source_id: params.source_id,
            narration: params.narration,
            lines: [
                { account_id: suppAdvAcc, party_id: params.party_id, debit_paise: params.amount_paise, credit_paise: 0 },
                { account_id: params.cash_or_bank_account_id, debit_paise: 0, credit_paise: params.amount_paise },
            ],
        });
    }
    allocateSupplierAdvance(params) {
        const suppAdvAcc = this.getAccountIdByName('Supplier Advances');
        const apAcc = this.getAccountIdByName('Accounts Payable');
        return this.postJournalBatch({
            entry_date: params.entry_date,
            source_type: params.source_type ?? 'advance',
            source_id: params.source_id ?? params.transaction_id,
            narration: params.narration,
            lines: [
                { account_id: apAcc, party_id: params.party_id, transaction_id: params.transaction_id, debit_paise: params.amount_paise, credit_paise: 0 },
                { account_id: suppAdvAcc, party_id: params.party_id, transaction_id: params.transaction_id, debit_paise: 0, credit_paise: params.amount_paise },
            ],
        });
    }
    refundCustomerAdvance(params) {
        const custAdvAcc = this.getAccountIdByName('Customer Advances');
        return this.postJournalBatch({
            entry_date: params.entry_date,
            source_type: 'advance',
            source_id: params.source_id,
            narration: params.narration,
            lines: [
                { account_id: custAdvAcc, party_id: params.party_id, debit_paise: params.amount_paise, credit_paise: 0 },
                { account_id: params.cash_or_bank_account_id, debit_paise: 0, credit_paise: params.amount_paise },
            ],
        });
    }
}
exports.JournalDal = JournalDal;
