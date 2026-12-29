const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 6.4: Payment allocations, over-allocation guards, customer/supplier advances, refunds, reversal, and persistence', async () => {
  const tmp = makeTmpDir('billing-p64-alloc-');
  try {
    const dm1 = await DatabaseManager.create(tmp);
    const cashId = dm1.journal.getAccountIdByName('Cash in Hand');
    const cust = dm1.masters.saveParty({ name: 'Cust One', type: 'customer' });
    const supp = dm1.masters.saveParty({ name: 'Supp One', type: 'supplier' });

    const inv1 = dm1.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-20',
      party_id: cust.id,
      items: [{ item_id: null, description: 'S1', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 }],
    });
    const inv2 = dm1.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-21',
      party_id: cust.id,
      items: [{ item_id: null, description: 'S2', qty: 1, unit_price: 600, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 600 }],
    });

    // 1. Reject allocation > invoice balance
    assert.throws(() => {
      dm1.payments.recordPayment({
        payment_date: '2026-12-22',
        direction: 'in',
        party_id: cust.id,
        payment_mode: 'cash',
        account_id: cashId,
        amount: 700,
        allocations: [{ transaction_id: inv2.id, allocated_amount: 700 }],
      });
    }, /Over-allocation/);

    // 2. Reject total allocated > payment amount
    assert.throws(() => {
      dm1.payments.recordPayment({
        payment_date: '2026-12-22',
        direction: 'in',
        party_id: cust.id,
        payment_mode: 'cash',
        account_id: cashId,
        amount: 500,
        allocations: [
          { transaction_id: inv1.id, allocated_amount: 400 },
          { transaction_id: inv2.id, allocated_amount: 200 },
        ],
      });
    }, /exceeds payment amount/);

    // 3. Multi-invoice partial payment (900 split: 600 on inv1, 300 on inv2)
    const pMulti = dm1.payments.recordPayment({
      payment_date: '2026-12-22',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 900,
      allocations: [
        { transaction_id: inv1.id, allocated_amount: 600 },
        { transaction_id: inv2.id, allocated_amount: 300 },
      ],
    });
    const detail = dm1.payments.getPaymentDetail(pMulti.id);
    assert.equal(detail.allocations.length, 2);
    assert.equal(dm1.transactions.getTransactionDetail(inv1.id).balance_due, 400);
    assert.equal(dm1.transactions.getTransactionDetail(inv2.id).balance_due, 300);

    // 4. Unallocated customer advance (500) -> never negative AR
    dm1.payments.recordPayment({
      payment_date: '2026-12-23',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 500,
      notes: 'Advance',
    });
    assert.equal(dm1.payments.getPartyAdvanceSummary(cust.id).customer_advance, 500);

    // 5. Allocate 400 of customer advance to inv1 (400 due -> 0 due), refund remaining 100
    dm1.payments.allocatePartyAdvance({
      party_id: cust.id,
      direction: 'in',
      entry_date: '2026-12-24',
      allocations: [{ transaction_id: inv1.id, allocated_amount: 400 }],
    });
    assert.equal(dm1.transactions.getTransactionDetail(inv1.id).balance_due, 0);
    assert.equal(dm1.payments.getPartyAdvanceSummary(cust.id).customer_advance, 100);

    dm1.payments.refundPartyAdvance({
      party_id: cust.id,
      direction: 'in',
      account_id: cashId,
      amount: 100,
      entry_date: '2026-12-24',
    });
    assert.equal(dm1.payments.getPartyAdvanceSummary(cust.id).customer_advance, 0);

    // 6. Supplier advance paid (800) & allocated to purchase bill (500)
    const bill1 = dm1.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-24',
      party_id: supp.id,
      items: [{ item_id: null, description: 'P1', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 500 }],
    });
    dm1.payments.recordPayment({
      payment_date: '2026-12-24',
      direction: 'out',
      party_id: supp.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 800,
    });
    assert.equal(dm1.payments.getPartyAdvanceSummary(supp.id).supplier_advance, 800);

    dm1.payments.allocatePartyAdvance({
      party_id: supp.id,
      direction: 'out',
      entry_date: '2026-12-25',
      allocations: [{ transaction_id: bill1.id, allocated_amount: 500 }],
    });
    assert.equal(dm1.transactions.getTransactionDetail(bill1.id).balance_due, 0);
    assert.equal(dm1.payments.getPartyAdvanceSummary(supp.id).supplier_advance, 300);

    // 7. Payment reversal restores inv2 balance_due from 300 -> 600 (inv1 was also paid 400 by advance)
    dm1.payments.reversePayment(pMulti.id, '2026-12-26');
    assert.equal(dm1.transactions.getTransactionDetail(inv2.id).balance_due, 600);
    dm1.close();

    // 8. Verify persistence across restart
    const dm2 = await DatabaseManager.create(tmp);
    assert.equal(dm2.transactions.getTransactionDetail(inv2.id).balance_due, 600);
    assert.equal(dm2.payments.getPartyAdvanceSummary(supp.id).supplier_advance, 300);
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
