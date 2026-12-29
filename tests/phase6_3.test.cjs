const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 6.3: Bank CRUD, Cash-Bank transfer, Cheque clear/bounce/reissue, and Restart Persistence', async () => {
  const tmp = makeTmpDir('billing-p63-cashbank-');
  try {
    const dm1 = await DatabaseManager.create(tmp);
    const bank = dm1.payments.saveBankAccount({
      account_name: 'ICICI Main',
      bank_name: 'ICICI Bank',
      account_number: '1234567890',
      ifsc: 'ICIC0001234',
      upi_id: 'biz@icici',
      is_default: true,
    });
    assert.equal(bank.is_default, true);

    const cashId = dm1.journal.getAccountIdByName('Cash in Hand');
    // Transfer 5000 from Cash to ICICI Main
    dm1.payments.recordPayment({
      payment_date: '2026-12-29',
      direction: 'transfer',
      payment_mode: 'bank',
      account_id: cashId,
      to_account_id: bank.account_id,
      amount: 5000,
      notes: 'Deposit',
    });

    // Outgoing cheque 1200 to supplier -> bounce -> reissue -> clear
    const supp = dm1.masters.saveParty({ name: 'Supplier X', type: 'supplier' });
    const bill = dm1.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-29',
      party_id: supp.id,
      items: [
        {
          item_id: null,
          description: 'Supply',
          qty: 1,
          unit_price: 1200,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 1200,
        },
      ],
    });

    const outChq = dm1.payments.recordPayment({
      payment_date: '2026-12-29',
      direction: 'out',
      party_id: supp.id,
      payment_mode: 'cheque',
      account_id: bank.account_id,
      cheque_no: 'OUT-001',
      cheque_date: '2026-12-30',
      amount: 1200,
      allocations: [{ transaction_id: bill.id, allocated_amount: 1200 }],
    });
    assert.equal(dm1.transactions.getTransactionDetail(bill.id).balance_due, 0);

    dm1.payments.bounceCheque(outChq.id, '2026-12-30');
    assert.equal(dm1.transactions.getTransactionDetail(bill.id).balance_due, 1200);

    const outChq2 = dm1.payments.recordPayment({
      payment_date: '2026-12-30',
      direction: 'out',
      party_id: supp.id,
      payment_mode: 'cheque',
      account_id: bank.account_id,
      cheque_no: 'OUT-002',
      cheque_date: '2026-12-31',
      replaces_payment_id: outChq.id,
      amount: 1200,
      allocations: [{ transaction_id: bill.id, allocated_amount: 1200 }],
    });
    dm1.payments.clearCheque(outChq2.id, '2026-12-31', bank.account_id);
    dm1.close();

    const dm2 = await DatabaseManager.create(tmp);
    const banks = dm2.payments.listBankAccounts();
    assert.equal(banks.length, 1);
    assert.equal(banks[0].current_balance, 3800); // 5000 - 1200
    assert.equal(dm2.payments.listPayments().length, 3);
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
