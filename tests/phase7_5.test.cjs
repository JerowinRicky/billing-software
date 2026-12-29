const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');
const { sanitizeExportFilename } = require('../dist-electron/electron/ipc/registerHandlers.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 7.5: Temporal historical aging, locked periods, immutable audit trail, diagnostics & security', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p75-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    const bank = dm.payments.saveBankAccount({
      account_name: 'HDFC Main',
      bank_name: 'HDFC',
      account_number: '123456',
      ifsc: 'HDFC0000123',
      is_default: true,
    });

    const cust = dm.masters.saveParty({
      name: 'Temporal Buyer',
      type: 'customer',
      gst_type: 'regular',
      state_code: '29',
    });
    const supp = dm.masters.saveParty({
      name: 'Temporal Seller',
      type: 'supplier',
      gst_type: 'regular',
      state_code: '29',
    });
    const prod = dm.masters.saveItem({
      name: 'Router X',
      type: 'product',
      sale_price: 2000,
      purchase_price: 1000,
      opening_stock: 0,
    });

    // Purchase 5 @ 1000
    await dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-0001',
      txn_date: '2026-12-01',
      party_id: supp.id,
      items: [{ item_id: prod.id, description: 'Router X', qty: 5, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 5000 }],
    });

    // INV-1 = 5000 (dated 2026-12-01, due 2026-12-10)
    const inv1 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0001',
      txn_date: '2026-12-01',
      due_date: '2026-12-10',
      party_id: cust.id,
      items: [{ item_id: prod.id, description: 'Router X', qty: 2, unit_price: 2500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 5000 }],
    });

    // Payment 1 = 5000 on 2026-12-15 (INV-1 paid in full as of 2026-12-15)
    const pay1 = dm.payments.recordPayment({
      payment_date: '2026-12-15',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 5000,
      allocations: [{ transaction_id: inv1.id, allocated_amount: 5000 }],
    });

    // Unallocated advance 3000 on 2026-12-05
    dm.payments.recordPayment({
      payment_date: '2026-12-05',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 3000,
      allocations: [],
    });

    // INV-2 = 4000 (dated 2026-12-02, due 2026-12-12)
    const inv2 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0002',
      txn_date: '2026-12-02',
      due_date: '2026-12-12',
      party_id: cust.id,
      items: [{ item_id: prod.id, description: 'Router X', qty: 2, unit_price: 2000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 4000 }],
    });

    // On 2026-12-22, allocate 3000 advance to INV-2
    dm.payments.allocatePartyAdvance({
      party_id: cust.id,
      direction: 'in',
      entry_date: '2026-12-22',
      allocations: [{ transaction_id: inv2.id, allocated_amount: 3000 }],
    });

    // On 2026-12-25, reverse pay1 (5000)!
    dm.payments.reversePayment(pay1.id, '2026-12-25');

    // 1. Historical Aging as of 2026-12-20 (BEFORE 12-22 advance alloc AND BEFORE 12-25 reversal):
    // INV-1 was PAID (0 due), INV-2 was UNPAID (4000 due, 8d overdue -> days_1_30)!
    const agingDec20 = dm.reports.getAgingReport('customer', '2026-12-20');
    assert.equal(agingDec20.totals.days_1_30, 4000);
    assert.equal(agingDec20.totals.total_outstanding, 4000);

    // 2. Aging as of 2026-12-26 (AFTER 12-22 advance alloc AND AFTER 12-25 reversal):
    // INV-1 is UNPAID (5000 due), INV-2 has 1000 due -> total 6000!
    const agingDec26 = dm.reports.getAgingReport('customer', '2026-12-26');
    assert.equal(agingDec26.totals.total_outstanding, 6000);

    // 3. Negative cash legitimacy & cross-screen agreement
    // Cash = +3000 advance (pay1 5000 reversed), pay supplier 4000 cash -> -1000 cash!
    dm.payments.recordPayment({
      payment_date: '2026-12-26',
      direction: 'out',
      party_id: supp.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 4000,
      allocations: [],
    });
    dm.payments.recordPayment({
      payment_date: '2026-12-26',
      direction: 'transfer',
      payment_mode: 'bank',
      account_id: cashId,
      to_account_id: bank.account_id,
      amount: 1000,
      allocations: [],
    });
    const dash = dm.reports.getDashboardAnalytics({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    const glCash = dm.reports.getGeneralLedger({ fromDate: '2026-12-01', toDate: '2026-12-31', accountId: cashId });
    const tbCash = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' }).rows.find((r) => r.code === '1010');
    assert.equal(dash.current_balances.cash_in_hand, -2000);
    assert.equal(glCash.closing_balance, -2000);
    assert.equal(tbCash.closing_credit, 2000);

    // 4. Reconciliation Diagnostics: all 11 checks pass!
    const diag = dm.reports.getReconciliationDiagnostics();
    assert.equal(diag.overall_status, 'passed');
    assert.equal(diag.checks.length, 13);
    assert.equal(diag.checks.every((c) => c.status === 'passed'), true);

    // 5. Immutable audit trail
    const logs = dm.journal.listAuditLogs(50);
    assert.equal(logs.length > 0, true);
    assert.throws(() => dm.getDb().run("UPDATE audit_logs SET action = 'tamper'"), /immutable/);
    assert.throws(() => dm.getDb().run('DELETE FROM audit_logs'), /immutable/);

    // 6. Locked period enforcement across transaction, payment, and inventory paths
    const activeFy = dm.getSettings().active_fy_key;
    dm.lockAccountingPeriod(activeFy, 'Close FY');
    assert.throws(() => dm.transactions.deleteTransaction(inv2.id), /locked/);
    assert.throws(
      () =>
        dm.payments.recordPayment({
          payment_date: '2026-12-27',
          direction: 'in',
          party_id: cust.id,
          payment_mode: 'cash',
          account_id: cashId,
          amount: 100,
          allocations: [],
        }),
      /locked/
    );
    assert.throws(
      () =>
        dm.inventory.recordMovement({
          item_id: prod.id,
          movement_kind: 'adjustment',
          source_event_key: 'adj:locked:1',
          qty_delta_milli: 1000,
          movement_date: '2026-12-27',
          reason: 'Locked test',
        }),
      /locked/
    );
    dm.unlockAccountingPeriod(activeFy, 'Reopen for testing');

    // 7. IPC Security & Filename Sanitization
    assert.equal(sanitizeExportFilename('../../Windows/System32/evil'), 'evil');
    assert.equal(sanitizeExportFilename('daybook_2026-12'), 'daybook_2026-12');
    const mainSrc = fs.readFileSync(path.resolve(__dirname, '../electron/main.ts'), 'utf8');
    assert.equal(mainSrc.includes('contextIsolation: true'), true);
    assert.equal(mainSrc.includes('nodeIntegration: false'), true);

    // 8. Backup recovery from corrupted primary DB
    const activeDbPath = dm.getDashboardSummary().dbPath;
    dm.close();
    fs.writeFileSync(activeDbPath, 'CORRUPTED_BYTES', 'utf8');
    dm = await DatabaseManager.create(tmpDir);
    assert.equal(dm.reports.getReconciliationDiagnostics().overall_status, 'passed');
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
