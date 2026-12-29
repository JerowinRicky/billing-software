const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');
const {
  computeDueDate,
  diffDaysLocal,
  getFiscalYearForDate,
} = require('../dist-electron/shared/fiscalYear.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 7.4: Fiscal year boundaries, leap years, due dates, aging, period locks & audit trail', async () => {
  // 1. FY boundaries & leap-year helpers
  const fyLeap = getFiscalYearForDate('2024-02-29', 4, 1);
  assert.equal(fyLeap.fyKey, '2023-24');
  assert.equal(fyLeap.startDate, '2023-04-01');
  assert.equal(fyLeap.endDate, '2024-03-31');

  const fyApr = getFiscalYearForDate('2026-04-01', 4, 1);
  assert.equal(fyApr.fyKey, '2026-27');
  assert.equal(diffDaysLocal('2024-03-01', '2024-02-28'), 2); // 2024 is leap year!

  // 2. Payment terms & explicit due_date precedence
  assert.equal(computeDueDate('2026-12-01', 'due_on_receipt'), '2026-12-01');
  assert.equal(computeDueDate('2026-12-01', 'net_15'), '2026-12-16');
  assert.equal(computeDueDate('2026-12-01', 'net_30', '2026-12-10'), '2026-12-10'); // explicit wins!

  const tmpDir = makeTmpDir('vyaparflow-p74-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');

    const cust = dm.masters.saveParty({
      name: 'Credit Buyer',
      type: 'customer',
      gst_type: 'regular',
      state_code: '29',
      default_payment_terms: 'net_15',
    });
    const supp = dm.masters.saveParty({
      name: 'Credit Seller',
      type: 'supplier',
      gst_type: 'regular',
      state_code: '29',
      default_payment_terms: 'net_30',
    });
    const svc = dm.masters.saveItem({ name: 'Consulting', type: 'service', sale_price: 1000 });

    // Historical invoice without due date (custom / empty terms)
    const invHist = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-HIST',
      txn_date: '2026-08-01',
      payment_terms: 'custom',
      due_date: null,
      party_id: cust.id,
      items: [{ item_id: svc.id, description: 'Consulting', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 }],
    });
    assert.equal(invHist.due_date, null); // never invented!

    // Invoice using party default_payment_terms (net_15 -> 2026-08-16), overdue >90d as of 2026-12-20
    const inv90 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-90',
      txn_date: '2026-08-01',
      party_id: cust.id,
      items: [{ item_id: svc.id, description: 'Consulting', qty: 1, unit_price: 5000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 5000 }],
    });
    assert.equal(inv90.due_date, '2026-08-16');

    // Invoice with explicit due_date (overdue 20d as of 2026-12-20)
    const inv20 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-20',
      txn_date: '2026-11-20',
      payment_terms: 'net_30',
      due_date: '2026-11-30',
      party_id: cust.id,
      items: [{ item_id: svc.id, description: 'Consulting', qty: 1, unit_price: 4000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 4000 }],
    });
    assert.equal(inv20.due_date, '2026-11-30');

    // Partial payment 1500 on 2026-12-05 against INV-20 + 2000 unallocated Customer Advance
    dm.payments.recordPayment({
      payment_date: '2026-12-05',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 3500,
      allocations: [{ transaction_id: inv20.id, allocated_amount: 1500 }],
    });

    // Later payment 1000 on 2026-12-25 (must NOT affect historical aging as of 2026-12-20!)
    dm.payments.recordPayment({
      payment_date: '2026-12-25',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 1000,
      allocations: [{ transaction_id: inv90.id, allocated_amount: 1000 }],
    });

    // Cancelled sale (must be excluded from aging!)
    dm.getDb().run(
      `INSERT INTO transactions (txn_type, fy_key, txn_number, txn_date, due_date, party_id, subtotal_paise, discount_paise, tax_paise, round_off_paise, total_paise, paid_paise, balance_due_paise, status, notes)
       VALUES ('sale', 'default', 'INV-CANC', '2026-08-01', '2026-08-15', ?, 99900, 0, 0, 0, 99900, 0, 99900, 'cancelled', '')`,
      [cust.id]
    );

    // Supplier purchase with net_30 (2026-11-01 -> due 2026-12-01, 19d overdue as of 2026-12-20)
    await dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-0001',
      txn_date: '2026-11-01',
      party_id: supp.id,
      items: [{ item_id: svc.id, description: 'Service', qty: 1, unit_price: 3000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 3000 }],
    });

    // Historical Receivables Aging as of 2026-12-20:
    // - INV-HIST: 1000 (not_due)
    // - INV-20: 4000 - 1500 = 2500 (days_1_30)
    // - INV-90: 5000 (above_90, ignoring 2026-12-25 payment!)
    // - Customer Advance (2000) is excluded!
    const custAging = dm.reports.getAgingReport('customer', '2026-12-20');
    assert.equal(custAging.totals.not_due, 1000);
    assert.equal(custAging.totals.days_1_30, 2500);
    assert.equal(custAging.totals.above_90, 5000);
    assert.equal(custAging.totals.total_outstanding, 8500);

    // Supplier Aging as of 2026-12-20: PUR-0001 3000 (days_1_30)
    const suppAging = dm.reports.getAgingReport('supplier', '2026-12-20');
    assert.equal(suppAging.totals.days_1_30, 3000);

    // Due Date Register & FY Summary
    const dueReg = dm.reports.getDueDateRegister({ fromDate: '2026-04-01', toDate: '2026-12-20' });
    assert.equal(dueReg.length, 4);
    const fySum = dm.reports.getFinancialYearSummary(dm.getSettings().active_fy_key);
    assert.equal(fySum.profit_and_loss.net_revenue, 10000);

    // Period Lock & Unlock + Audit Trail
    const activeFy = dm.getSettings().active_fy_key;
    dm.lockAccountingPeriod(activeFy, 'Year-end audit close');
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_number: 'INV-LOCKED',
        txn_date: '2026-12-21',
        party_id: cust.id,
        items: [{ item_id: svc.id, description: 'Consulting', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 500 }],
      });
    }, /locked/);

    assert.throws(() => dm.unlockAccountingPeriod(activeFy, '   '), /reason is required/i);
    dm.unlockAccountingPeriod(activeFy, 'Post-audit adjustment');

    // Persistence after restart
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    const logs = dm.listPeriodAuditLogs(activeFy);
    assert.equal(logs.some((l) => l.action === 'lock' && l.reason === 'Year-end audit close'), true);
    assert.equal(logs.some((l) => l.action === 'unlock' && l.reason === 'Post-audit adjustment'), true);
    assert.equal(dm.reports.getAgingReport('customer', '2026-12-20').totals.total_outstanding, 8500);
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
