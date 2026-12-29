const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');
const { buildCsvReport } = require('../dist-electron/shared/csv.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 7.2: All 13 operational & financial reports, filters, and CSV export', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p72-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    const bank = dm.payments.saveBankAccount({
      account_name: 'Kotak Current',
      bank_name: 'Kotak',
      account_number: '111222333',
      ifsc: 'KKBK0000123',
      is_default: true,
    });

    const cust = dm.masters.saveParty({
      name: 'Alpha Buyer',
      type: 'customer',
      gst_type: 'regular',
      state_code: '29',
    });
    const supp = dm.masters.saveParty({
      name: 'Omega Seller',
      type: 'supplier',
      gst_type: 'regular',
      state_code: '29',
    });
    const prod = dm.masters.saveItem({
      name: 'Barcode Reader',
      type: 'product',
      hsn_sac: '8471',
      sale_price: 2000,
      purchase_price: 1000,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });

    // Purchase 10 @ 1000
    await dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-0001',
      txn_date: '2026-12-01',
      party_id: supp.id,
      items: [
        {
          item_id: prod.id,
          description: 'Barcode Reader',
          qty: 10,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1800,
          line_total: 11800,
        },
      ],
    });

    // Sale 4 @ 2000 + 18% GST = 9440
    const sale = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0001',
      txn_date: '2026-12-02',
      party_id: cust.id,
      items: [
        {
          item_id: prod.id,
          description: 'Barcode Reader',
          qty: 4,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1440,
          line_total: 9440,
        },
      ],
    });

    // Linked Sale Return 1 @ 2000 + 18% GST = 2360
    const saleLine = sale.items[0];
    await dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'CN-0001',
      txn_date: '2026-12-03',
      party_id: cust.id,
      source_links: [
        { line_index: 0, parent_txn_id: sale.id, parent_item_id: saleLine.id, converted_qty: 1 },
      ],
      items: [
        {
          item_id: prod.id,
          description: 'Barcode Reader',
          qty: 1,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 360,
          line_total: 2360,
        },
      ],
    });

    // Payment In 5000 cash + Internal Transfer 2000
    dm.payments.recordPayment({
      payment_date: '2026-12-04',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 5000,
      allocations: [{ transaction_id: sale.id, allocated_amount: 5000 }],
    });
    dm.payments.recordPayment({
      payment_date: '2026-12-05',
      direction: 'transfer',
      payment_mode: 'bank',
      account_id: cashId,
      to_account_id: bank.account_id,
      amount: 2000,
      allocations: [],
    });

    // Expense 500
    await dm.transactions.createTransaction({
      txn_type: 'expense',
      txn_number: 'EXP-0001',
      txn_date: '2026-12-06',
      party_id: null,
      notes: 'Courier Charges',
      items: [
        {
          item_id: null,
          description: 'Courier Charges',
          qty: 1,
          unit_price: 500,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 500,
        },
      ],
    });

    // Cancelled sale (must be excluded by default, included when status='all')
    dm.getDb().run(
      `INSERT INTO transactions (txn_type, fy_key, txn_number, txn_date, party_id, subtotal_paise, discount_paise, tax_paise, round_off_paise, total_paise, paid_paise, balance_due_paise, status, notes)
       VALUES ('sale', 'default', 'INV-CANC', '2026-12-07', ?, 50000, 0, 0, 0, 50000, 0, 50000, 'cancelled', '')`,
      [cust.id]
    );

    const range = { fromDate: '2026-12-01', toDate: '2026-12-31' };

    // 1. Daybook filters
    assert.equal(dm.reports.getDaybook(range).some((t) => t.txn_number === 'INV-CANC'), false);
    assert.equal(dm.reports.getDaybook({ ...range, status: 'all' }).some((t) => t.txn_number === 'INV-CANC'), true);
    assert.equal(dm.reports.getDaybook({ ...range, txnType: 'sale_return' }).length, 1);

    // 2. General Ledger
    const gl = dm.reports.getGeneralLedger({ ...range, accountId: cashId });
    assert.equal(gl.closing_balance, 2500); // +5000 - 2000 transfer - 500 expense

    // 3. Trial Balance
    const tb = dm.reports.getTrialBalance(range);
    assert.equal(tb.is_balanced, true);

    // 4. P&L (Gross 8000 - Return 2000 = 6000 net rev, COGS 4000 - 1000 = 3000, Gross 3000, Exp 500, Net 2500)
    const pnl = dm.reports.getProfitAndLoss(range);
    assert.equal(pnl.revenue, 8000);
    assert.equal(pnl.sales_returns, 2000);
    assert.equal(pnl.net_revenue, 6000);
    assert.equal(pnl.cost_of_goods_sold, 3000);
    assert.equal(pnl.net_profit, 2500);

    // 5. Balance Sheet
    const bs = dm.reports.getBalanceSheet('2026-12-31');
    assert.equal(bs.is_balanced, true);
    assert.equal(bs.total_assets, bs.total_liabilities + bs.total_equity);

    // 6. Cash Flow (excludes 2000 internal transfer)
    const cf = dm.reports.getCashFlowStatement(range);
    assert.equal(cf.inflows_from_customers, 5000);
    assert.equal(cf.outflows_to_suppliers_and_expenses, 500);
    assert.equal(cf.net_cash_flow, 4500);

    // 7-13. Operational Reports + filters
    assert.equal(dm.reports.getPartyOutstanding({ ...range, partyId: cust.id }).length, 1);
    assert.equal(dm.reports.getPaymentRegister({ ...range, paymentMode: 'cash' }).length, 1);
    assert.equal(dm.reports.getPaymentRegister({ ...range, paymentMode: 'bank' }).length, 1);
    assert.equal(dm.reports.getSalesRegister(range).length, 2);
    assert.equal(dm.reports.getPurchaseRegister(range).length, 1);
    assert.equal(dm.reports.getExpenseSummary(range).length, 1);
    assert.equal(dm.reports.getStockSummary()[0].current_stock, 7);
    assert.equal(dm.reports.getStockMovementsReport(range).length, 3);

    // CSV escaping
    const csv = buildCsvReport(['Col1', 'Col2'], [['Alpha, "Beta"', 'Line1\nLine2']]);
    assert.equal(csv, 'Col1,Col2\r\n"Alpha, ""Beta""","Line1\nLine2"');

    // Verify ReportsView.tsx has no renderer-side accounting calculations
    const uiSrc = fs.readFileSync(path.resolve(__dirname, '../src/features/reports/ReportsView.tsx'), 'utf8');
    assert.equal(uiSrc.includes('toPaise'), false);
    assert.equal(uiSrc.includes('postJournalBatch'), false);
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
