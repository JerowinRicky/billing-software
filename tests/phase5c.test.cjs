const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function assertAllJournalsBalanced(dm) {
  const db = dm.getDb();
  const rows = db.exec(`
    SELECT j.id, COALESCE(SUM(l.debit_paise), 0) AS dr, COALESCE(SUM(l.credit_paise), 0) AS cr
    FROM journal_entries j
    JOIN ledger_entries l ON l.journal_id = j.id
    GROUP BY j.id
  `);
  if (rows.length === 0) return;
  for (const [id, dr, cr] of rows[0].values) {
    assert.equal(dr, cr, `Journal #${id} unbalanced: dr=${dr}, cr=${cr}`);
  }
}

test('Sales, Purchases, Returns, Expenses, and COGS post balanced perpetual-inventory journals', async () => {
  const tmp = makeTmpDir('billing-p5c-txn-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    const cust = dm.masters.saveParty({ name: 'Buyer One', type: 'customer' });
    const supp = dm.masters.saveParty({ name: 'Vendor One', type: 'supplier' });
    const item = dm.masters.saveItem({
      type: 'product',
      name: 'Router',
      tax_rate_id: tax18.id,
      sale_price: 1500,
      purchase_price: 1000,
      opening_stock: 0,
    });

    // Purchase 10 @ 1000 + 18% GST = 11800
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: supp.id,
      paid_amount: 0,
      items: [
        {
          item_id: item.id,
          description: 'Router',
          qty: 10,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1800,
          line_total: 11800,
        },
      ],
    });

    // Sale 4 @ 1500 + 18% GST = 7080 (COGS = 4 * 1000 = 4000), immediate paid 2080
    const sale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-05',
      party_id: cust.id,
      paid_amount: 2080,
      items: [
        {
          item_id: item.id,
          description: 'Router',
          qty: 4,
          unit_price: 1500,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1080,
          line_total: 7080,
        },
      ],
    });

    assert.equal(sale.paid_amount, 2080);
    assert.equal(sale.balance_due, 5000);
    assert.equal(sale.status, 'partial');

    // Expense 300
    dm.transactions.createTransaction({
      txn_type: 'expense',
      txn_date: '2026-12-06',
      party_id: null,
      notes: 'Courier',
      items: [
        {
          item_id: null,
          description: 'Courier',
          qty: 1,
          unit_price: 300,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 300,
        },
      ],
    });

    // Sale Return 1 + Purchase Return 1
    dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_date: '2026-12-07',
      party_id: cust.id,
      items: [
        {
          item_id: item.id,
          description: 'Router',
          qty: 1,
          unit_price: 1500,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 270,
          line_total: 1770,
        },
      ],
    });
    dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_date: '2026-12-08',
      party_id: supp.id,
      items: [
        {
          item_id: item.id,
          description: 'Router',
          qty: 1,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 180,
          line_total: 1180,
        },
      ],
    });

    assertAllJournalsBalanced(dm);

    const accounts = dm.journal.listAccounts();
    const cogsAcc = accounts.find((a) => a.name === 'Cost of Goods Sold');
    const invAcc = accounts.find((a) => a.name === 'Inventory Asset');
    // 4000 sale COGS - 1000 sale return COGS reversal = 3000
    assert.equal(cogsAcc.current_balance, 3000);
    // 10000 purchase - 4000 sale COGS + 1000 sale return - 1000 purchase return = 6000
    assert.equal(invAcc.current_balance, 6000);
    // Stock: 10 - 4 + 1 - 1 = 6
    assert.equal(dm.masters.listItems()[0].current_stock, 6);
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Multi-invoice & partial payment allocations, over-allocation guard, and Bank/Cheque lifecycle', async () => {
  const tmp = makeTmpDir('billing-p5c-pay-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const bank = dm.payments.saveBankAccount({
      account_name: 'HDFC Current',
      bank_name: 'HDFC',
      is_default: true,
    });
    const cust = dm.masters.saveParty({ name: 'Client Z', type: 'customer' });

    const inv1 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-10',
      party_id: cust.id,
      items: [{ item_id: null, description: 'Consulting 1', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 }],
    });
    const inv2 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-11',
      party_id: cust.id,
      items: [{ item_id: null, description: 'Consulting 2', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 500 }],
    });

    // Over-allocation must throw
    assert.throws(() => {
      dm.payments.recordPayment({
        payment_date: '2026-12-12',
        direction: 'in',
        party_id: cust.id,
        payment_mode: 'upi',
        account_id: bank.account_id,
        amount: 400,
        allocations: [{ transaction_id: inv2.id, allocated_amount: 600 }],
      });
    }, /Over-allocation/);

    // 1 payment across 2 invoices + 200 unallocated advance
    dm.payments.recordPayment({
      payment_date: '2026-12-12',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'upi',
      account_id: bank.account_id,
      amount: 1000,
      allocations: [
        { transaction_id: inv1.id, allocated_amount: 500 },
        { transaction_id: inv2.id, allocated_amount: 300 },
      ],
    });

    assert.equal(dm.transactions.getTransactionDetail(inv1.id).balance_due, 500);
    assert.equal(dm.transactions.getTransactionDetail(inv2.id).balance_due, 200);
    const custAdv = dm.journal.listAccounts().find((a) => a.name === 'Customer Advances');
    assert.equal(custAdv.current_balance, 200);

    // Cheque bounce + reissue + clear
    const chq = dm.payments.recordPayment({
      payment_date: '2026-12-13',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cheque',
      account_id: bank.account_id,
      cheque_no: 'CHQ-101',
      cheque_date: '2026-12-15',
      amount: 500,
      allocations: [{ transaction_id: inv1.id, allocated_amount: 500 }],
    });
    assert.equal(dm.transactions.getTransactionDetail(inv1.id).balance_due, 0);

    dm.payments.bounceCheque(chq.id, '2026-12-16');
    assert.equal(dm.transactions.getTransactionDetail(inv1.id).balance_due, 500);

    const chq2 = dm.payments.recordPayment({
      payment_date: '2026-12-17',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cheque',
      account_id: bank.account_id,
      cheque_no: 'CHQ-102',
      cheque_date: '2026-12-18',
      replaces_payment_id: chq.id,
      amount: 500,
      allocations: [{ transaction_id: inv1.id, allocated_amount: 500 }],
    });
    dm.payments.clearCheque(chq2.id, '2026-12-18', bank.account_id);
    assert.equal(dm.transactions.getTransactionDetail(inv1.id).status, 'paid');

    const bankAcc = dm.journal.listAccounts().find((a) => a.id === bank.account_id);
    assert.equal(bankAcc.current_balance, 1500);
    assertAllJournalsBalanced(dm);
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Inventory idempotency, partial delivery conversion, multi-warehouse, negative-stock, and backdated WAC replay', async () => {
  const tmp = makeTmpDir('billing-p5c-inv-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const item = dm.masters.saveItem({
      type: 'product',
      name: 'SSD 1TB',
      sale_price: 5000,
      purchase_price: 3000,
      opening_stock: 0,
    });

    // Purchase 10 into Warehouse 1 @ 3000
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-10',
      party_id: null,
      warehouse_id: 1,
      items: [{ item_id: item.id, description: 'SSD 1TB', qty: 10, unit_price: 3000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 30000 }],
    });

    const wh2 = dm.inventory.saveWarehouse({ code: 'WH-2', name: 'Warehouse 2' });

    // Backdated Purchase 10 into Warehouse 2 @ 2000 on 2026-12-01 -> WAC replays to 2500
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: null,
      warehouse_id: wh2.id,
      items: [{ item_id: item.id, description: 'SSD 1TB', qty: 10, unit_price: 2000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 20000 }],
    });
    assert.equal(dm.inventory.getWarehouseStock(item.id, 1), 10);
    assert.equal(dm.inventory.getWarehouseStock(item.id, 2), 10);
    assert.equal(dm.inventory.getItemAvgCost(item.id), 2500);

    // Duplicate source_event_key rejected
    assert.throws(() => {
      dm.inventory.recordMovement({
        item_id: item.id,
        movement_kind: 'adjustment',
        source_event_key: 'dup-key-1',
        qty_delta_milli: 1000,
        movement_date: '2026-12-12',
        reason: 'First',
      });
      dm.inventory.recordMovement({
        item_id: item.id,
        movement_kind: 'adjustment',
        source_event_key: 'dup-key-1',
        qty_delta_milli: 1000,
        movement_date: '2026-12-12',
        reason: 'Duplicate',
      });
    }, /Duplicate stock event/);

    // Partial Delivery Challan (6 units) -> Sale Invoice (10 units, 6 linked to DC) deducts only 4 more
    const dc = dm.transactions.createTransaction({
      txn_type: 'delivery_challan',
      txn_date: '2026-12-13',
      party_id: null,
      warehouse_id: 1,
      items: [{ item_id: item.id, description: 'SSD 1TB', qty: 6, unit_price: 5000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 30000 }],
    });
    const inv = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-14',
      party_id: null,
      warehouse_id: 1,
      source_links: [
        { parent_txn_id: dc.id, parent_item_id: dc.items[0].id, line_index: 0, converted_qty: 6 },
      ],
      items: [{ item_id: item.id, description: 'SSD 1TB', qty: 10, unit_price: 5000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 50000 }],
    });
    // Stock was 21 (10 + 10 + 1), -6 DC -4 extra on INV = 11
    assert.equal(dm.masters.listItems()[0].current_stock, 11);

    // Negative stock policy blocks overselling
    dm.saveSettings({ stop_negative_stock: true });
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_date: '2026-12-15',
        party_id: null,
        items: [{ item_id: item.id, description: 'SSD 1TB', qty: 20, unit_price: 5000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 100000 }],
      });
    }, /Insufficient stock/);

    // Deleting child invoice reverses its 4 units back to 15
    dm.transactions.deleteTransaction(inv.id);
    assert.equal(dm.masters.listItems()[0].current_stock, 15);
    assertAllJournalsBalanced(dm);
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
