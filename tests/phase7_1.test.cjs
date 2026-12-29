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

test('Phase 7.1: Trial Balance, P&L, Balance Sheet, Cash Flow, Stock, Party Outstanding & Date Ranges', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p71-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    const bank = dm.payments.saveBankAccount({
      account_name: 'SBI Current',
      bank_name: 'SBI',
      account_number: '11223344',
      ifsc: 'SBIN0000123',
      is_default: true,
    });

    const cust = dm.masters.saveParty({
      name: 'Reliance Mart',
      type: 'customer',
      gst_type: 'regular',
      gstin: '29ABCDE1234F1Z5',
      state_code: '29',
    });
    const supp = dm.masters.saveParty({
      name: 'Metro Supply',
      type: 'supplier',
      gst_type: 'regular',
      gstin: '29XYZAB5678C1Z2',
      state_code: '29',
    });

    const prod = dm.masters.saveItem({
      name: 'Thermal Printer',
      type: 'product',
      hsn_sac: '8443',
      sale_price: 5000,
      purchase_price: 3000,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });

    // --- MONTH 1 (2026-11) ---
    // Purchase 10 units @ 3000 + 18% GST = 35400
    const pur = await dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-0001',
      txn_date: '2026-11-10',
      party_id: supp.id,
      items: [
        {
          item_id: prod.id,
          description: 'Thermal Printer',
          qty: 10,
          unit_price: 3000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 5400,
          line_total: 35400,
        },
      ],
      discount_amount: 0,
      paid_amount: 0,
    });

    // Supplier advance + partial payment: pay 20000 (15400 against PUR-0001, 4600 supplier advance)
    dm.payments.recordPayment({
      payment_date: '2026-11-15',
      direction: 'out',
      party_id: supp.id,
      payment_mode: 'bank',
      account_id: bank.account_id,
      amount: 20000,
      allocations: [{ transaction_id: pur.id, allocated_amount: 15400 }],
    });

    // --- MONTH 2 (2026-12) ---
    // Sale 4 units @ 5000 + 18% GST = 23600 (Net revenue 20000, COGS 12000)
    const inv1 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0001',
      txn_date: '2026-12-05',
      party_id: cust.id,
      items: [
        {
          item_id: prod.id,
          description: 'Thermal Printer',
          qty: 4,
          unit_price: 5000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 3600,
          line_total: 23600,
        },
      ],
      discount_amount: 0,
      paid_amount: 0,
    });

    // Sale Return 1 unit @ 5000 + 18% GST = 5900 (Net return 5000, COGS restored 3000)
    await dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'SR-0001',
      txn_date: '2026-12-10',
      party_id: cust.id,
      items: [
        {
          item_id: prod.id,
          description: 'Thermal Printer',
          qty: 1,
          unit_price: 5000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 900,
          line_total: 5900,
        },
      ],
      discount_amount: 0,
      paid_amount: 0,
    });

    // Operating Expense = 1500 cash
    await dm.transactions.createTransaction({
      txn_type: 'expense',
      txn_number: 'EXP-0001',
      txn_date: '2026-12-12',
      party_id: null,
      items: [
        {
          item_id: null,
          description: 'Office Rent',
          qty: 1,
          unit_price: 1500,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 1500,
        },
      ],
      discount_amount: 0,
      paid_amount: 1500,
    });

    // Customer receipt: 15000 cash (10000 allocated to INV-0001, 5000 customer advance)
    const payIn = dm.payments.recordPayment({
      payment_date: '2026-12-15',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 15000,
      allocations: [{ transaction_id: inv1.id, allocated_amount: 10000 }],
    });

    // Internal Cash -> Bank transfer 5000 (must net to 0 in Cash Flow!)
    dm.payments.recordPayment({
      payment_date: '2026-12-18',
      direction: 'transfer',
      payment_mode: 'bank',
      account_id: cashId,
      to_account_id: bank.account_id,
      amount: 5000,
      allocations: [],
    });

    // Insert a cancelled sale and a converted estimate to verify exclusion from financial/sales reports
    const db = dm.getDb();
    db.run(
      `INSERT INTO transactions (txn_type, fy_key, txn_number, txn_date, party_id, subtotal_paise, discount_paise, tax_paise, round_off_paise, total_paise, paid_paise, balance_due_paise, status, notes)
       VALUES ('sale', 'default', 'INV-CANCEL', '2026-12-20', ?, 88800, 0, 0, 0, 88800, 0, 88800, 'cancelled', '')`,
      [cust.id]
    );
    await dm.transactions.createTransaction({
      txn_type: 'estimate',
      txn_number: 'EST-0001',
      txn_date: '2026-12-20',
      party_id: cust.id,
      items: [{ item_id: prod.id, description: 'Thermal Printer', qty: 2, unit_price: 5000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 10000 }],
      discount_amount: 0,
      paid_amount: 0,
    });

    // 1. Trial Balance (Month 2: opening from Nov, period in Dec)
    const tbDec = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(tbDec.is_balanced, true);
    assert.equal(tbDec.total_opening_debit, tbDec.total_opening_credit);
    assert.equal(tbDec.total_period_debit, tbDec.total_period_credit);
    assert.equal(tbDec.total_closing_debit, tbDec.total_closing_credit);
    assert.equal(tbDec.total_opening_debit > 0, true);

    // 2. Profit & Loss (Month 2)
    // Revenue 20000, Sales Returns 5000, Net Revenue 15000, COGS 12000 - 3000 = 9000, Gross Profit 6000, OpEx 1500, Net Profit 4500
    const pnlDec = dm.reports.getProfitAndLoss({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(pnlDec.revenue, 20000);
    assert.equal(pnlDec.sales_returns, 5000);
    assert.equal(pnlDec.net_revenue, 15000);
    assert.equal(pnlDec.cost_of_goods_sold, 9000);
    assert.equal(pnlDec.gross_profit, 6000);
    assert.equal(pnlDec.operating_expenses, 1500);
    assert.equal(pnlDec.net_profit, 4500);

    // 3. Balance Sheet as of 2026-12-31
    const bs = dm.reports.getBalanceSheet('2026-12-31');
    assert.equal(bs.is_balanced, true);
    assert.equal(bs.total_assets, bs.total_liabilities + bs.total_equity);
    assert.equal(bs.current_period_profit, 4500);

    // 4. Cash Flow Statement (Month 2)
    // Nov ending cash+bank = -20000. Dec: +15000 inflow - 1500 expense = +13500 net; closing = -6500 (transfer excluded!)
    const cfDec = dm.reports.getCashFlowStatement({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(cfDec.opening_cash_and_bank, -20000);
    assert.equal(cfDec.inflows_from_customers, 15000);
    assert.equal(cfDec.outflows_to_suppliers_and_expenses, 1500);
    assert.equal(cfDec.net_cash_flow, 13500);
    assert.equal(cfDec.closing_cash_and_bank, -6500);

    // 5. Inventory valuation vs Inventory Asset ledger (7 units * 3000 = 21000)
    const stockRows = dm.reports.getStockSummary();
    assert.equal(stockRows.length, 1);
    assert.equal(stockRows[0].current_stock, 7);
    assert.equal(stockRows[0].stock_value, 21000);
    const invAssetBs = bs.assets.find((a) => a.code === '1200');
    assert.equal(invAssetBs.amount, 21000);
    const smReport = dm.reports.getStockMovementsReport({ fromDate: '2026-11-01', toDate: '2026-12-31' });
    assert.equal(smReport.length, 3); // purchase +10, sale -4, sale_return +1

    // 6. General Ledger running balance for Cash in Hand
    const glCash = dm.reports.getGeneralLedger({
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      accountId: cashId,
    });
    assert.equal(glCash.opening_balance, 0);
    assert.equal(glCash.closing_balance, 8500); // +15000 - 1500 - 5000 transfer

    // 7. Cancelled & estimate excluded from Sales Register & Daybook (cancelled)
    const daybook = dm.reports.getDaybook({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(daybook.some((t) => t.txn_number === 'INV-CANCEL'), false);
    const salesReg = dm.reports.getSalesRegister({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(salesReg.length, 2); // INV-0001 + SR-0001 (excludes INV-CANCEL & EST-0001)

    // 8. Party Outstanding
    const partyOut = dm.reports.getPartyOutstanding();
    const relOut = partyOut.find((p) => p.party_id === cust.id);
    const metOut = partyOut.find((p) => p.party_id === supp.id);
    assert.equal(relOut.customer_advance, 5000);
    assert.equal(metOut.payable_due, 20000);
    assert.equal(metOut.supplier_advance, 4600);

    // 9. Payment Reversal effect on Reports
    dm.payments.reversePayment(payIn.id, '2026-12-22');
    const bsAfterRev = dm.reports.getBalanceSheet('2026-12-31');
    assert.equal(bsAfterRev.is_balanced, true);
    const relOutAfterRev = dm.reports.getPartyOutstanding({ partyId: cust.id })[0];
    assert.equal(relOutAfterRev.customer_advance, 0);
    assert.equal(relOutAfterRev.receivable_due, 23600);

    // 10. Persistence across database reopen
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    const tbReopen = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(tbReopen.is_balanced, true);
    assert.equal(dm.reports.getBalanceSheet('2026-12-31').is_balanced, true);

    // 11. CSV export helper escaping
    const csv = buildCsvReport(['Code', 'Account'], [['1010', 'Cash, "In Hand"']]);
    assert.equal(csv, 'Code,Account\r\n1010,"Cash, ""In Hand"""');
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
