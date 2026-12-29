const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 7.3: Dashboard KPIs, date ranges, sales returns, alerts, empty DB, reconciliation & reload', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p73-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);

    // 1. Empty company database check
    const emptyRes = dm.reports.getDashboardAnalytics({
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      granularity: 'monthly',
    });
    assert.equal(emptyRes.period_kpis.total_sales, 0);
    assert.equal(emptyRes.current_balances.cash_in_hand, 0);
    assert.equal(emptyRes.alerts.accounting_balanced, true);
    assert.deepEqual(emptyRes.trends, []);

    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    const bank = dm.payments.saveBankAccount({
      account_name: 'ICICI Main',
      bank_name: 'ICICI',
      account_number: '44556677',
      ifsc: 'ICIC0000123',
      is_default: true,
    });

    const cust = dm.masters.saveParty({ name: 'Dashboard Buyer', type: 'customer', gst_type: 'regular', state_code: '29' });
    const supp = dm.masters.saveParty({ name: 'Dashboard Seller', type: 'supplier', gst_type: 'regular', state_code: '29' });

    const prodA = dm.masters.saveItem({
      name: 'Printer A',
      type: 'product',
      sale_price: 2000,
      purchase_price: 1000,
      min_stock: 5,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });
    const prodB = dm.masters.saveItem({
      name: 'Scanner B (Out)',
      type: 'product',
      sale_price: 1500,
      purchase_price: 800,
      min_stock: 2,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });

    // Month 1 (Nov): Purchase 8 Printer A @ 1000 + 18% GST = 9440; Pay supplier 4000
    const pur = await dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-0001',
      txn_date: '2026-11-10',
      party_id: supp.id,
      items: [{ item_id: prodA.id, description: 'Printer A', qty: 8, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1440, line_total: 9440 }],
    });
    dm.payments.recordPayment({
      payment_date: '2026-11-15',
      direction: 'out',
      party_id: supp.id,
      payment_mode: 'bank',
      account_id: bank.account_id,
      amount: 4000,
      allocations: [{ transaction_id: pur.id, allocated_amount: 4000 }],
    });

    // Month 2 (Dec): Sale 4 Printer A @ 2000 + 18% = 9440; Return 1 @ 2000 + 18% = 2360; Expense 500; Payment In 3000 cash + Pending Cheque 1500
    const sale = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0001',
      txn_date: '2026-12-05',
      party_id: cust.id,
      items: [{ item_id: prodA.id, description: 'Printer A', qty: 4, unit_price: 2000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1440, line_total: 9440 }],
    });
    await dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'CN-0001',
      txn_date: '2026-12-06',
      party_id: cust.id,
      source_links: [{ line_index: 0, parent_txn_id: sale.id, parent_item_id: sale.items[0].id, converted_qty: 1 }],
      items: [{ item_id: prodA.id, description: 'Printer A', qty: 1, unit_price: 2000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 360, line_total: 2360 }],
    });
    await dm.transactions.createTransaction({
      txn_type: 'expense',
      txn_number: 'EXP-0001',
      txn_date: '2026-12-07',
      party_id: null,
      notes: 'Utilities',
      items: [{ item_id: null, description: 'Utilities', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 500 }],
    });
    dm.payments.recordPayment({
      payment_date: '2026-12-08',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 3000,
      allocations: [{ transaction_id: sale.id, allocated_amount: 3000 }],
    });
    dm.payments.recordPayment({
      payment_date: '2026-12-09',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cheque',
      account_id: cashId,
      amount: 1500,
      cheque_no: 'CHQ-101',
      cheque_date: '2026-12-20',
      allocations: [{ transaction_id: sale.id, allocated_amount: 1500 }],
    });

    // Query Dec only
    const dec = dm.reports.getDashboardAnalytics({
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      granularity: 'daily',
    });

    // Period KPIs (Dec only)
    assert.equal(dec.period_kpis.total_sales, 8000);
    assert.equal(dec.period_kpis.sales_returns, 2000);
    assert.equal(dec.period_kpis.net_sales, 6000);
    assert.equal(dec.period_kpis.total_purchases, 0); // Nov purchase excluded from Dec KPI!
    assert.equal(dec.period_kpis.total_expenses, 500);
    assert.equal(dec.period_kpis.amount_received, 4500); // 3000 cash + 1500 cheque
    assert.equal(dec.period_kpis.amount_paid, 0);

    // Current Balances (as of now, includes Nov & Dec)
    assert.equal(dec.current_balances.cash_in_hand, 2500); // +3000 - 500
    assert.equal(dec.current_balances.bank_balance, -4000);
    assert.equal(dec.current_balances.supplier_outstanding, 5440); // 9440 - 4000
    assert.equal(dec.current_balances.current_stock_value, 5000); // 5 Printer A @ 1000

    // Alerts: Printer A has 5 <= min_stock 5 (low), Scanner B has 0 (out), 1 pending cheque
    assert.equal(dec.alerts.low_stock_count, 1);
    assert.equal(dec.alerts.out_of_stock_count, 1);
    assert.equal(dec.alerts.pending_cheques_count, 1);
    assert.equal(dec.alerts.pending_cheques_amount, 1500);
    assert.equal(dec.alerts.accounting_balanced, true);
    assert.equal(dec.top_customers.length, 1);
    assert.equal(dec.top_customers[0].sales_amount, 7080); // 9440 sale - 2360 return

    // Persistence after reopen
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    const reloaded = dm.reports.getDashboardAnalytics({ fromDate: '2026-12-01', toDate: '2026-12-31', granularity: 'monthly' });
    assert.equal(reloaded.period_kpis.net_sales, 6000);
    assert.equal(reloaded.current_balances.current_stock_value, 5000);

    // Verify reconciliation warning when unbalanced journal exists
    dm.getDb().run(`INSERT INTO journal_entries (entry_date, source_type, source_id, narration) VALUES ('2026-12-10', 'transaction', 999, 'Bad')`);
    const badJid = dm.getDb().exec('SELECT last_insert_rowid()')[0].values[0][0];
    dm.getDb().run(`INSERT INTO ledger_entries (journal_id, account_id, entry_date, debit_paise, credit_paise, narration) VALUES (?, ?, '2026-12-10', 100, 0, 'Unbalanced')`, [badJid, cashId]);
    assert.equal(
      dm.reports.getDashboardAnalytics({ fromDate: '2026-12-01', toDate: '2026-12-31' }).alerts.accounting_balanced,
      false
    );

    // Verify DashboardView.tsx has no renderer-side accounting calculations
    const uiSrc = fs.readFileSync(path.resolve(__dirname, '../src/features/dashboard/DashboardView.tsx'), 'utf8');
    assert.equal(uiSrc.includes('toPaise'), false);
    assert.equal(uiSrc.includes('postJournalBatch'), false);
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
