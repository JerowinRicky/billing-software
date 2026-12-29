const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function assertAccountingAndLedgerReconciled(dm, partyId) {
  const db = dm.getDb();

  // 1. Every journal entry balances
  const unbalanced = db.exec(`
    SELECT j.id, SUM(l.debit_paise) AS dr, SUM(l.credit_paise) AS cr
    FROM journal_entries j
    JOIN ledger_entries l ON l.journal_id = j.id
    GROUP BY j.id
    HAVING dr != cr
  `);
  assert.equal(unbalanced.length, 0, 'Found unbalanced journal entries');

  // 2. No duplicate reversal journals for the same original journal
  const dupReversals = db.exec(`
    SELECT reversed_journal_id, COUNT(*) AS cnt
    FROM journal_entries
    WHERE reversed_journal_id IS NOT NULL
    GROUP BY reversed_journal_id
    HAVING cnt > 1
  `);
  assert.equal(dupReversals.length, 0, 'Found duplicate reversal journals');

  // 3. No duplicate payment_allocations for the same (payment_id, transaction_id)
  const dupAllocs = db.exec(`
    SELECT payment_id, transaction_id, COUNT(*) AS cnt
    FROM payment_allocations
    GROUP BY payment_id, transaction_id
    HAVING cnt > 1
  `);
  assert.equal(dupAllocs.length, 0, 'Found duplicate payment_allocations');

  // 4. Party AR ledger net == SUM(sales balance_due) and matches parties.current_balance_paise
  const arAccId = dm.journal.getAccountIdByName('Accounts Receivable');
  const custAdvAccId = dm.journal.getAccountIdByName('Customer Advances');

  const arLedgerPaise =
    db.exec(
      `SELECT COALESCE(SUM(debit_paise - credit_paise), 0) FROM ledger_entries WHERE account_id = ${arAccId} AND party_id = ${partyId}`
    )[0].values[0][0];

  const invBalanceDuePaise =
    db.exec(
      `SELECT COALESCE(SUM(balance_due_paise), 0) FROM transactions WHERE party_id = ${partyId} AND txn_type = 'sale' AND status != 'cancelled'`
    )[0].values[0][0];

  assert.equal(
    arLedgerPaise,
    invBalanceDuePaise,
    `AR ledger (${arLedgerPaise}) must equal SUM(sale balance_due_paise) (${invBalanceDuePaise})`
  );

  const partyRow = db.exec(`SELECT current_balance_paise FROM parties WHERE id = ${partyId}`)[0].values[0][0];
  assert.equal(partyRow, arLedgerPaise, 'parties.current_balance_paise must match AR ledger');

  // 5. Customer Advances ledger net == SUM(unreversed in-payments - allocations) == getPartyAdvanceSummary
  const advLedgerPaise =
    db.exec(
      `SELECT COALESCE(SUM(credit_paise - debit_paise), 0) FROM ledger_entries WHERE account_id = ${custAdvAccId} AND party_id = ${partyId}`
    )[0].values[0][0];

  const advFromPaymentsPaise =
    db.exec(`
      SELECT COALESCE(SUM(p.amount_paise - COALESCE(a.alloc, 0)), 0)
      FROM payments p
      LEFT JOIN (
        SELECT payment_id, SUM(allocated_paise) AS alloc
        FROM payment_allocations
        GROUP BY payment_id
      ) a ON a.payment_id = p.id
      WHERE p.party_id = ${partyId} AND p.direction = 'in' AND p.cheque_status NOT IN ('bounced', 'reversed')
    `)[0].values[0][0];

  assert.equal(
    advLedgerPaise,
    advFromPaymentsPaise,
    `Customer Advances ledger (${advLedgerPaise}) must equal unallocated payments (${advFromPaymentsPaise})`
  );
  assert.equal(Math.round(dm.payments.getPartyAdvanceSummary(partyId).customer_advance * 100), advLedgerPaise);
}

test('Phase 6.8: Reversal of payment with advance allocation keeps AR, Customer Advances, and invoices reconciled', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p68-adv-rev-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    const cust = dm.masters.saveParty({ name: 'Alpha Retail', type: 'customer', gst_type: 'unregistered', state_code: '29' });
    const svc = dm.masters.saveItem({ name: 'Service', type: 'service', sale_price: 1000 });

    // INV-1 = 10030, INV-2 = 4720
    const inv1 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0001',
      txn_date: '2026-12-29',
      party_id: cust.id,
      items: [{ item_id: svc.id, description: 'Service', qty: 1, unit_price: 10030, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 10030 }],
      discount_amount: 0,
      paid_amount: 0,
    });

    // Payment 1 = 8000 (6000 to INV-1, 2000 unallocated advance)
    const pay1 = dm.payments.recordPayment({
      payment_date: '2026-12-29',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 8000,
      allocations: [{ transaction_id: inv1.id, allocated_amount: 6000 }],
    });

    // Payment 2 = 3000 (100% unallocated advance)
    const pay2 = dm.payments.recordPayment({
      payment_date: '2026-12-29',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 3000,
      allocations: [],
    });

    // INV-2 = 4720
    const inv2 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0002',
      txn_date: '2026-12-29',
      party_id: cust.id,
      items: [{ item_id: svc.id, description: 'Service', qty: 1, unit_price: 4720, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 4720 }],
      discount_amount: 0,
      paid_amount: 0,
    });

    // Allocate 2720 from Customer Advance (takes 2000 from pay1 + 720 from pay2)
    dm.payments.allocatePartyAdvance({
      party_id: cust.id,
      direction: 'in',
      entry_date: '2026-12-29',
      allocations: [{ transaction_id: inv2.id, allocated_amount: 2720 }],
    });

    assert.equal(dm.transactions.getTransactionDetail(inv2.id).balance_due, 2000);
    assert.equal(dm.payments.getPartyAdvanceSummary(cust.id).customer_advance, 2280);
    assertAccountingAndLedgerReconciled(dm, cust.id);

    // Reverse pay1 (8000 = 6000 direct on INV-1 + 2000 advance used on INV-2)
    dm.payments.reversePayment(pay1.id, '2026-12-29');

    assert.equal(dm.transactions.getTransactionDetail(inv1.id).balance_due, 10030);
    assert.equal(dm.transactions.getTransactionDetail(inv2.id).balance_due, 4000);
    // pay2 (3000 - 720 = 2280) must remain intact in both ledger and payment allocations
    assert.equal(dm.payments.getPartyAdvanceSummary(cust.id).customer_advance, 2280);
    assertAccountingAndLedgerReconciled(dm, cust.id);

    // History preserved: pay1 is reversed with its allocations intact; pay2 is cleared
    assert.equal(dm.payments.getPaymentDetail(pay1.id).cheque_status, 'reversed');
    assert.equal(dm.payments.getPaymentDetail(pay1.id).allocations.length, 2);
    assert.equal(dm.payments.getPaymentDetail(pay2.id).cheque_status, 'cleared');

    // Persistence across restart
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    assert.equal(dm.transactions.getTransactionDetail(inv1.id).balance_due, 10030);
    assert.equal(dm.transactions.getTransactionDetail(inv2.id).balance_due, 4000);
    assert.equal(dm.payments.getPartyAdvanceSummary(cust.id).customer_advance, 2280);
    assertAccountingAndLedgerReconciled(dm, cust.id);
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 6.8: Multi-invoice payment, multi-payment single invoice, and independent reversal', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p68-multi-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    const cust = dm.masters.saveParty({ name: 'Multi Co', type: 'customer', gst_type: 'unregistered', state_code: '29' });
    const svc = dm.masters.saveItem({ name: 'Service', type: 'service', sale_price: 1000 });

    const inv1 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0001',
      txn_date: '2026-12-29',
      party_id: cust.id,
      items: [{ item_id: svc.id, description: 'Service', qty: 1, unit_price: 5000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 5000 }],
      discount_amount: 0,
      paid_amount: 0,
    });
    const inv2 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0002',
      txn_date: '2026-12-29',
      party_id: cust.id,
      items: [{ item_id: svc.id, description: 'Service', qty: 1, unit_price: 4720, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 4720 }],
      discount_amount: 0,
      paid_amount: 0,
    });

    // P1 pays 3000 on INV-1 and 2000 on INV-2
    const p1 = dm.payments.recordPayment({
      payment_date: '2026-12-29',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 5000,
      allocations: [
        { transaction_id: inv1.id, allocated_amount: 3000 },
        { transaction_id: inv2.id, allocated_amount: 2000 },
      ],
    });

    // P2 pays remaining 2720 on INV-2 (now INV-2 is fully paid = 0 due)
    const p2 = dm.payments.recordPayment({
      payment_date: '2026-12-29',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 2720,
      allocations: [{ transaction_id: inv2.id, allocated_amount: 2720 }],
    });

    assert.equal(dm.transactions.getTransactionDetail(inv1.id).balance_due, 2000);
    assert.equal(dm.transactions.getTransactionDetail(inv2.id).balance_due, 0);
    assertAccountingAndLedgerReconciled(dm, cust.id);

    // Reverse P1 only: INV-1 returns to 5000 due, INV-2 returns to 2000 due (P2's 2720 remains!)
    dm.payments.reversePayment(p1.id, '2026-12-29');

    assert.equal(dm.transactions.getTransactionDetail(inv1.id).balance_due, 5000);
    assert.equal(dm.transactions.getTransactionDetail(inv2.id).balance_due, 2000);
    assert.equal(dm.payments.getPaymentDetail(p2.id).cheque_status, 'cleared');
    assertAccountingAndLedgerReconciled(dm, cust.id);
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
