"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PaymentsDal = void 0;
const money_1 = require("../../shared/money");
const sqlHelpers_1 = require("./sqlHelpers");
function mapBankRow(r) {
    return {
        id: r.id,
        account_id: r.account_id,
        account_name: r.account_name,
        bank_name: r.bank_name,
        account_number: r.account_number,
        ifsc: r.ifsc,
        upi_id: r.upi_id,
        is_default: r.is_default === 1,
        current_balance: r.current_balance_paise !== undefined ? (0, money_1.fromPaise)(r.current_balance_paise) : undefined,
    };
}
function mapPaymentRow(r) {
    return {
        ...r,
        amount: (0, money_1.fromPaise)(r.amount_paise),
    };
}
class PaymentsDal {
    getDb;
    persist;
    journal;
    constructor(getDb, persist, journal) {
        this.getDb = getDb;
        this.persist = persist;
        this.journal = journal;
    }
    listBankAccounts() {
        return (0, sqlHelpers_1.queryAll)(this.getDb(), `SELECT b.*, a.current_balance_paise
       FROM bank_accounts b
       JOIN accounts a ON a.id = b.account_id
       ORDER BY b.is_default DESC, b.id ASC`).map(mapBankRow);
    }
    saveBankAccount(input) {
        const name = input.account_name.trim();
        if (!name)
            throw new Error('Bank account name is required.');
        const db = this.getDb();
        let bankId = input.id;
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            if (input.is_default) {
                db.run('UPDATE bank_accounts SET is_default = 0');
            }
            if (bankId) {
                const existing = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM bank_accounts WHERE id = ?', [bankId]);
                if (!existing)
                    throw new Error(`Bank account ${bankId} not found.`);
                db.run(`UPDATE bank_accounts
           SET account_name = ?, bank_name = ?, account_number = ?, ifsc = ?, upi_id = ?, is_default = ?
           WHERE id = ?`, [
                    name,
                    input.bank_name?.trim() ?? '',
                    input.account_number?.trim() ?? '',
                    input.ifsc?.trim().toUpperCase() ?? '',
                    input.upi_id?.trim() ?? '',
                    input.is_default ? 1 : 0,
                    bankId,
                ]);
                db.run('UPDATE accounts SET name = ? WHERE id = ?', [name, existing.account_id]);
            }
            else {
                const existingAcc = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM accounts WHERE name = ? LIMIT 1', [name]);
                let accountId = existingAcc?.id;
                if (!accountId) {
                    const code = `102${Date.now().toString().slice(-3)}`;
                    db.run(`INSERT INTO accounts (code, name, group_type, normal_balance, is_system)
             VALUES (?, ?, 'asset', 'debit', 0)`, [code, name]);
                    accountId = (0, sqlHelpers_1.lastInsertId)(db);
                }
                db.run(`INSERT INTO bank_accounts (account_id, account_name, bank_name, account_number, ifsc, upi_id, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?)`, [
                    accountId,
                    name,
                    input.bank_name?.trim() ?? '',
                    input.account_number?.trim() ?? '',
                    input.ifsc?.trim().toUpperCase() ?? '',
                    input.upi_id?.trim() ?? '',
                    input.is_default ? 1 : 0,
                ]);
                bankId = (0, sqlHelpers_1.lastInsertId)(db);
            }
        });
        this.persist();
        return mapBankRow((0, sqlHelpers_1.queryOne)(db, `SELECT b.*, a.current_balance_paise FROM bank_accounts b JOIN accounts a ON a.id = b.account_id WHERE b.id = ?`, [bankId]));
    }
    listPayments() {
        return (0, sqlHelpers_1.queryAll)(this.getDb(), 'SELECT * FROM payments ORDER BY payment_date DESC, id DESC').map(mapPaymentRow);
    }
    getPaymentDetail(paymentId) {
        const db = this.getDb();
        const row = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]);
        if (!row)
            throw new Error(`Payment ${paymentId} not found.`);
        const allocs = (0, sqlHelpers_1.queryAll)(db, `SELECT pa.id, pa.payment_id, pa.transaction_id, t.txn_number, t.txn_date, t.total_paise, pa.allocated_paise
       FROM payment_allocations pa
       JOIN transactions t ON t.id = pa.transaction_id
       WHERE pa.payment_id = ?
       ORDER BY pa.id ASC`, [paymentId]);
        return {
            ...mapPaymentRow(row),
            allocations: allocs.map((a) => ({
                id: a.id,
                payment_id: a.payment_id,
                transaction_id: a.transaction_id,
                txn_number: a.txn_number,
                txn_date: a.txn_date,
                txn_total: (0, money_1.fromPaise)(a.total_paise),
                allocated_amount: (0, money_1.fromPaise)(a.allocated_paise),
            })),
        };
    }
    getPartyAdvancePaise(partyId) {
        const db = this.getDb();
        const custAdvId = this.journal.getAccountIdByName('Customer Advances');
        const suppAdvId = this.journal.getAccountIdByName('Supplier Advances');
        const custRow = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(credit_paise - debit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND party_id = ?', [custAdvId, partyId]);
        const suppRow = (0, sqlHelpers_1.queryOne)(db, 'SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS bal FROM ledger_entries WHERE account_id = ? AND party_id = ?', [suppAdvId, partyId]);
        return {
            custPaise: Math.max(0, custRow?.bal ?? 0),
            suppPaise: Math.max(0, suppRow?.bal ?? 0),
        };
    }
    getPartyAdvanceSummary(partyId) {
        const { custPaise, suppPaise } = this.getPartyAdvancePaise(partyId);
        return {
            customer_advance: (0, money_1.fromPaise)(custPaise),
            supplier_advance: (0, money_1.fromPaise)(suppPaise),
        };
    }
    allocatePartyAdvance(input) {
        const db = this.getDb();
        if (!input.allocations || input.allocations.length === 0) {
            throw new Error('Select at least one invoice to allocate.');
        }
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            const { custPaise, suppPaise } = this.getPartyAdvancePaise(input.party_id);
            const availablePaise = input.direction === 'in' ? custPaise : suppPaise;
            let totalAllocPaise = 0;
            for (const a of input.allocations) {
                const allocP = (0, money_1.toPaise)(a.allocated_amount);
                if (allocP <= 0)
                    throw new Error('Allocation amount must be positive.');
                const inv = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, balance_due_paise FROM transactions WHERE id = ?', [a.transaction_id]);
                if (!inv)
                    throw new Error(`Transaction ${a.transaction_id} not found.`);
                if (allocP > inv.balance_due_paise) {
                    throw new Error(`Over-allocation on transaction #${a.transaction_id}.`);
                }
                totalAllocPaise += allocP;
            }
            if (totalAllocPaise > availablePaise) {
                throw new Error(`Allocated amount (${totalAllocPaise} paise) exceeds available advance (${availablePaise} paise).`);
            }
            // Attach allocations to existing unallocated payments (FIFO)
            const unallocPayments = (0, sqlHelpers_1.queryAll)(db, `SELECT p.id, p.amount_paise, COALESCE(SUM(pa.allocated_paise), 0) AS allocated
         FROM payments p
         LEFT JOIN payment_allocations pa ON pa.payment_id = p.id
         WHERE p.party_id = ? AND p.direction = ? AND p.cheque_status NOT IN ('bounced', 'reversed')
         GROUP BY p.id
         HAVING p.amount_paise > allocated
         ORDER BY p.payment_date ASC, p.id ASC`, [input.party_id, input.direction]);
            for (const a of input.allocations) {
                let remaining = (0, money_1.toPaise)(a.allocated_amount);
                for (const p of unallocPayments) {
                    if (remaining <= 0)
                        break;
                    const free = p.amount_paise - p.allocated;
                    if (free <= 0)
                        continue;
                    const take = Math.min(remaining, free);
                    const existingAlloc = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, allocated_paise FROM payment_allocations WHERE payment_id = ? AND transaction_id = ?', [p.id, a.transaction_id]);
                    if (existingAlloc) {
                        db.run('UPDATE payment_allocations SET allocated_paise = ?, allocation_date = ? WHERE id = ?', [existingAlloc.allocated_paise + take, input.entry_date, existingAlloc.id]);
                    }
                    else {
                        db.run('INSERT INTO payment_allocations (payment_id, transaction_id, allocated_paise, allocation_date) VALUES (?, ?, ?, ?)', [p.id, a.transaction_id, take, input.entry_date]);
                    }
                    p.allocated += take;
                    remaining -= take;
                    if (input.direction === 'in') {
                        this.journal.allocateCustomerAdvance({
                            party_id: input.party_id,
                            amount_paise: take,
                            entry_date: input.entry_date,
                            transaction_id: a.transaction_id,
                            narration: input.notes || `Advance allocated to txn #${a.transaction_id}`,
                            source_type: 'payment',
                            source_id: p.id,
                        });
                    }
                    else {
                        this.journal.allocateSupplierAdvance({
                            party_id: input.party_id,
                            amount_paise: take,
                            entry_date: input.entry_date,
                            transaction_id: a.transaction_id,
                            narration: input.notes || `Supplier advance allocated to txn #${a.transaction_id}`,
                            source_type: 'payment',
                            source_id: p.id,
                        });
                    }
                }
                if (remaining > 0) {
                    throw new Error(`Unable to match ${remaining} paise of advance to unallocated payments.`);
                }
                this.reconcileTransactionCache(a.transaction_id);
            }
            this.reconcilePartyBalanceFromLedger(input.party_id);
            this.journal.recordAuditLog({
                entity_type: 'advance',
                entity_id: input.party_id,
                action: 'allocate',
                reason: input.notes ?? '',
                after: { direction: input.direction, allocations: input.allocations, entry_date: input.entry_date },
            });
        });
        this.persist();
        return this.getPartyAdvanceSummary(input.party_id);
    }
    refundPartyAdvance(input) {
        const db = this.getDb();
        const amountPaise = (0, money_1.toPaise)(input.amount);
        if (amountPaise <= 0)
            throw new Error('Refund amount must be positive.');
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            const { custPaise, suppPaise } = this.getPartyAdvancePaise(input.party_id);
            const availablePaise = input.direction === 'in' ? custPaise : suppPaise;
            if (amountPaise > availablePaise) {
                throw new Error(`Refund (${amountPaise} paise) exceeds available advance (${availablePaise} paise).`);
            }
            if (input.direction === 'in') {
                this.journal.refundCustomerAdvance({
                    party_id: input.party_id,
                    cash_or_bank_account_id: input.account_id,
                    amount_paise: amountPaise,
                    entry_date: input.entry_date,
                    source_id: input.party_id,
                    narration: input.notes?.trim() || 'Customer Advance Refund',
                });
            }
            else {
                const suppAdvAcc = this.journal.getAccountIdByName('Supplier Advances');
                this.journal.postJournalBatch({
                    entry_date: input.entry_date,
                    source_type: 'advance',
                    source_id: input.party_id,
                    narration: input.notes?.trim() || 'Supplier Advance Refund',
                    lines: [
                        { account_id: input.account_id, debit_paise: amountPaise, credit_paise: 0 },
                        { account_id: suppAdvAcc, party_id: input.party_id, debit_paise: 0, credit_paise: amountPaise },
                    ],
                });
            }
            this.reconcilePartyBalanceFromLedger(input.party_id);
            this.journal.recordAuditLog({
                entity_type: 'advance',
                entity_id: input.party_id,
                action: 'refund',
                reason: input.notes ?? '',
                after: { direction: input.direction, amount: input.amount, entry_date: input.entry_date },
            });
        });
        this.persist();
        return this.getPartyAdvanceSummary(input.party_id);
    }
    reconcileTransactionCache(transactionId) {
        const db = this.getDb();
        const txn = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, total_paise, tax_paise, cess_paise, is_rcm, txn_type FROM transactions WHERE id = ?', [transactionId]);
        if (!txn)
            return;
        const alloc = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(pa.allocated_paise), 0) AS paid
       FROM payment_allocations pa
       JOIN payments p ON p.id = pa.payment_id
       WHERE pa.transaction_id = ? AND p.cheque_status NOT IN ('bounced', 'reversed')`, [transactionId]);
        const payableCap = txn.is_rcm === 1 ? Math.max(0, txn.total_paise - txn.tax_paise - txn.cess_paise) : txn.total_paise;
        const paidPaise = Math.min(payableCap, alloc?.paid ?? 0);
        const balanceDuePaise = Math.max(0, payableCap - paidPaise);
        const status = txn.txn_type === 'estimate'
            ? 'open'
            : balanceDuePaise === 0
                ? 'paid'
                : paidPaise > 0
                    ? 'partial'
                    : 'open';
        db.run('UPDATE transactions SET paid_paise = ?, balance_due_paise = ?, status = ? WHERE id = ?', [paidPaise, balanceDuePaise, status, transactionId]);
    }
    reconcilePartyBalanceFromLedger(partyId) {
        const db = this.getDb();
        const arId = this.journal.getAccountIdByName('Accounts Receivable');
        const apId = this.journal.getAccountIdByName('Accounts Payable');
        const sums = (0, sqlHelpers_1.queryOne)(db, `SELECT
         COALESCE(SUM(CASE WHEN account_id = ? THEN debit_paise - credit_paise ELSE 0 END), 0) AS ar_net,
         COALESCE(SUM(CASE WHEN account_id = ? THEN credit_paise - debit_paise ELSE 0 END), 0) AS ap_net
       FROM ledger_entries
       WHERE party_id = ?`, [arId, apId, partyId]);
        const netSigned = (sums?.ar_net ?? 0) - (sums?.ap_net ?? 0);
        const balanceType = netSigned >= 0 ? 'receivable' : 'payable';
        db.run('UPDATE parties SET current_balance_paise = ?, balance_type = ? WHERE id = ?', [
            Math.abs(netSigned),
            balanceType,
            partyId,
        ]);
    }
    nextPaymentNumber(direction) {
        const db = this.getDb();
        const prefix = direction === 'in' ? 'PAYIN' : direction === 'out' ? 'PAYOUT' : 'XFER';
        const row = (0, sqlHelpers_1.queryOne)(db, 'SELECT COUNT(*) AS cnt FROM payments');
        let n = (row?.cnt ?? 0) + 1;
        let candidate = `${prefix}-${String(n).padStart(4, '0')}`;
        while ((0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM payments WHERE payment_number = ?', [candidate])) {
            n += 1;
            candidate = `${prefix}-${String(n).padStart(4, '0')}`;
        }
        return candidate;
    }
    recordPaymentInCurrentTx(input) {
        const db = this.getDb();
        const amountPaise = (0, money_1.toPaise)(input.amount);
        if (amountPaise <= 0)
            throw new Error('Payment amount must be positive.');
        const allocations = input.allocations ?? [];
        let totalAllocatedPaise = 0;
        for (const a of allocations) {
            const allocP = (0, money_1.toPaise)(a.allocated_amount);
            if (allocP <= 0)
                throw new Error('Allocation amount must be positive.');
            const inv = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, balance_due_paise FROM transactions WHERE id = ?', [a.transaction_id]);
            if (!inv)
                throw new Error(`Allocated transaction ${a.transaction_id} not found.`);
            if (allocP > inv.balance_due_paise) {
                throw new Error(`Over-allocation on transaction #${a.transaction_id}: requested ${allocP} paise > balance ${inv.balance_due_paise} paise.`);
            }
            totalAllocatedPaise += allocP;
        }
        if (totalAllocatedPaise > amountPaise) {
            throw new Error(`Total allocated (${totalAllocatedPaise} paise) exceeds payment amount (${amountPaise} paise).`);
        }
        if (input.replaces_payment_id) {
            const orig = (0, sqlHelpers_1.queryOne)(db, 'SELECT cheque_status FROM payments WHERE id = ?', [input.replaces_payment_id]);
            if (!orig || orig.cheque_status !== 'bounced') {
                throw new Error('Can only reissue a bounced cheque.');
            }
        }
        const paymentNumber = this.nextPaymentNumber(input.direction);
        const isCheque = input.payment_mode === 'cheque';
        const chequeStatus = isCheque ? 'open' : 'cleared';
        db.run(`INSERT INTO payments (
        payment_number, payment_date, direction, party_id, payment_mode, account_id, to_account_id,
        amount_paise, reference_no, bank_name, cheque_no, cheque_date, cheque_status, replaces_payment_id, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
            paymentNumber,
            input.payment_date,
            input.direction,
            input.party_id ?? null,
            input.payment_mode,
            input.account_id,
            input.to_account_id ?? null,
            amountPaise,
            input.reference_no?.trim() ?? '',
            input.bank_name?.trim() ?? '',
            input.cheque_no?.trim() ?? '',
            input.cheque_date?.trim() ?? '',
            chequeStatus,
            input.replaces_payment_id ?? null,
            input.notes?.trim() ?? '',
        ]);
        const paymentId = (0, sqlHelpers_1.lastInsertId)(db);
        for (const a of allocations) {
            db.run(`INSERT INTO payment_allocations (payment_id, transaction_id, allocated_paise, allocation_date)
         VALUES (?, ?, ?, ?)`, [paymentId, a.transaction_id, (0, money_1.toPaise)(a.allocated_amount), input.payment_date]);
            this.reconcileTransactionCache(a.transaction_id);
        }
        const unallocatedPaise = amountPaise - totalAllocatedPaise;
        const journalLines = [];
        if (input.direction === 'transfer') {
            if (!input.to_account_id)
                throw new Error('to_account_id is required for bank transfers.');
            journalLines.push({ account_id: input.to_account_id, debit_paise: amountPaise, credit_paise: 0 }, { account_id: input.account_id, debit_paise: 0, credit_paise: amountPaise });
        }
        else if (input.direction === 'in') {
            const drAccId = isCheque
                ? this.journal.getAccountIdByName('Cheques in Hand')
                : input.account_id;
            const arId = this.journal.getAccountIdByName('Accounts Receivable');
            const custAdvId = this.journal.getAccountIdByName('Customer Advances');
            journalLines.push({ account_id: drAccId, debit_paise: amountPaise, credit_paise: 0 });
            if (totalAllocatedPaise > 0) {
                journalLines.push({
                    account_id: arId,
                    party_id: input.party_id ?? null,
                    debit_paise: 0,
                    credit_paise: totalAllocatedPaise,
                });
            }
            if (unallocatedPaise > 0) {
                journalLines.push({
                    account_id: custAdvId,
                    party_id: input.party_id ?? null,
                    debit_paise: 0,
                    credit_paise: unallocatedPaise,
                });
            }
        }
        else {
            const crAccId = isCheque
                ? this.journal.getAccountIdByName('Cheques Issued (PDC)')
                : input.account_id;
            const apId = this.journal.getAccountIdByName('Accounts Payable');
            const arId = this.journal.getAccountIdByName('Accounts Receivable');
            const suppAdvId = this.journal.getAccountIdByName('Supplier Advances');
            if (totalAllocatedPaise > 0) {
                let arRefundPaise = 0;
                let apPayPaise = 0;
                for (const a of allocations) {
                    const allocP = (0, money_1.toPaise)(a.allocated_amount);
                    const txnRow = (0, sqlHelpers_1.queryOne)(db, 'SELECT txn_type FROM transactions WHERE id = ?', [a.transaction_id]);
                    if (txnRow?.txn_type === 'sale_return') {
                        arRefundPaise += allocP;
                    }
                    else {
                        apPayPaise += allocP;
                    }
                }
                if (apPayPaise > 0) {
                    journalLines.push({
                        account_id: apId,
                        party_id: input.party_id ?? null,
                        debit_paise: apPayPaise,
                        credit_paise: 0,
                    });
                }
                if (arRefundPaise > 0) {
                    journalLines.push({
                        account_id: arId,
                        party_id: input.party_id ?? null,
                        debit_paise: arRefundPaise,
                        credit_paise: 0,
                    });
                }
            }
            if (unallocatedPaise > 0) {
                journalLines.push({
                    account_id: suppAdvId,
                    party_id: input.party_id ?? null,
                    debit_paise: unallocatedPaise,
                    credit_paise: 0,
                });
            }
            journalLines.push({ account_id: crAccId, debit_paise: 0, credit_paise: amountPaise });
        }
        this.journal.postJournalBatch({
            entry_date: input.payment_date,
            source_type: 'payment',
            source_id: paymentId,
            narration: `${paymentNumber} (${input.direction} / ${input.payment_mode})`,
            lines: journalLines,
        });
        if (input.party_id) {
            this.reconcilePartyBalanceFromLedger(input.party_id);
        }
        this.journal.recordAuditLog({
            entity_type: 'payment',
            entity_id: paymentId,
            action: 'create',
            after: { payment_number: paymentNumber, direction: input.direction, amount: input.amount, payment_date: input.payment_date },
            ref_type: 'payment',
            ref_id: paymentId,
        });
        return mapPaymentRow((0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]));
    }
    recordPayment(input) {
        const db = this.getDb();
        let result;
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            result = this.recordPaymentInCurrentTx(input);
        });
        this.persist();
        return result;
    }
    clearCheque(paymentId, clearDate, bankAccountId) {
        const db = this.getDb();
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            const p = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]);
            if (!p)
                throw new Error(`Payment ${paymentId} not found.`);
            if (p.payment_mode !== 'cheque' || p.cheque_status !== 'open') {
                throw new Error('Only open cheques can be cleared.');
            }
            const targetBankAccId = bankAccountId ?? p.account_id;
            const lines = p.direction === 'in'
                ? [
                    { account_id: targetBankAccId, debit_paise: p.amount_paise, credit_paise: 0 },
                    {
                        account_id: this.journal.getAccountIdByName('Cheques in Hand'),
                        debit_paise: 0,
                        credit_paise: p.amount_paise,
                    },
                ]
                : [
                    {
                        account_id: this.journal.getAccountIdByName('Cheques Issued (PDC)'),
                        debit_paise: p.amount_paise,
                        credit_paise: 0,
                    },
                    { account_id: targetBankAccId, debit_paise: 0, credit_paise: p.amount_paise },
                ];
            this.journal.postJournalBatch({
                entry_date: clearDate,
                source_type: 'payment',
                source_id: p.id,
                narration: `Cheque Cleared: ${p.payment_number} (${p.cheque_no})`,
                lines,
            });
            db.run("UPDATE payments SET cheque_status = 'cleared' WHERE id = ?", [paymentId]);
        });
        this.persist();
        return mapPaymentRow((0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]));
    }
    bounceCheque(paymentId, bounceDate) {
        const db = this.getDb();
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            const p = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]);
            if (!p)
                throw new Error(`Payment ${paymentId} not found.`);
            if (p.payment_mode !== 'cheque' || p.cheque_status !== 'open') {
                throw new Error('Only open cheques can be marked bounced.');
            }
            const journals = (0, sqlHelpers_1.queryAll)(db, "SELECT id FROM journal_entries WHERE source_type = 'payment' AND source_id = ? AND is_reversal = 0", [paymentId]);
            for (const j of journals) {
                const already = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM journal_entries WHERE reversed_journal_id = ?', [j.id]);
                if (!already) {
                    this.journal.reverseJournal(j.id, bounceDate, `Cheque Bounced: ${p.payment_number} (${p.cheque_no})`);
                }
            }
            db.run("UPDATE payments SET cheque_status = 'bounced', reversed_at_date = ? WHERE id = ?", [
                bounceDate,
                paymentId,
            ]);
            const allocTxns = (0, sqlHelpers_1.queryAll)(db, 'SELECT transaction_id FROM payment_allocations WHERE payment_id = ?', [paymentId]);
            for (const row of allocTxns) {
                this.reconcileTransactionCache(row.transaction_id);
            }
            if (p.party_id) {
                this.reconcilePartyBalanceFromLedger(p.party_id);
            }
            this.journal.recordAuditLog({
                entity_type: 'payment',
                entity_id: paymentId,
                action: 'bounce_cheque',
                before: { cheque_status: p.cheque_status },
                after: { cheque_status: 'bounced', reversed_at_date: bounceDate },
                ref_type: 'payment',
                ref_id: paymentId,
            });
        });
        this.persist();
        return mapPaymentRow((0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]));
    }
    reversePayment(paymentId, reverseDate) {
        const db = this.getDb();
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            const p = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]);
            if (!p)
                throw new Error(`Payment ${paymentId} not found.`);
            if (p.cheque_status === 'reversed') {
                throw new Error(`Payment ${paymentId} is already reversed.`);
            }
            const journals = (0, sqlHelpers_1.queryAll)(db, "SELECT id FROM journal_entries WHERE source_type = 'payment' AND source_id = ? AND is_reversal = 0", [paymentId]);
            for (const j of journals) {
                const already = (0, sqlHelpers_1.queryOne)(db, 'SELECT id FROM journal_entries WHERE reversed_journal_id = ?', [j.id]);
                if (!already) {
                    this.journal.reverseJournal(j.id, reverseDate, `Reverse Payment ${p.payment_number}`);
                }
            }
            db.run("UPDATE payments SET cheque_status = 'reversed', reversed_at_date = ? WHERE id = ?", [
                reverseDate,
                paymentId,
            ]);
            const allocTxns = (0, sqlHelpers_1.queryAll)(db, 'SELECT transaction_id FROM payment_allocations WHERE payment_id = ?', [paymentId]);
            for (const row of allocTxns) {
                this.reconcileTransactionCache(row.transaction_id);
            }
            if (p.party_id) {
                this.reconcilePartyBalanceFromLedger(p.party_id);
            }
            this.journal.recordAuditLog({
                entity_type: 'payment',
                entity_id: paymentId,
                action: 'reverse',
                before: { cheque_status: p.cheque_status, amount_paise: p.amount_paise },
                after: { cheque_status: 'reversed', reversed_at_date: reverseDate },
                ref_type: 'payment',
                ref_id: paymentId,
            });
        });
        this.persist();
        return mapPaymentRow((0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]));
    }
}
exports.PaymentsDal = PaymentsDal;
