const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { computeGstinCheckDigit } = require('../dist-electron/shared/gst');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function approxEq(actual, expected, eps = 0.01) {
  assert.ok(Math.abs(actual - expected) <= eps, `Expected ${actual} ≈ ${expected}`);
}

test('Phase 9: Full End-to-End Independent Accounting Integrity & Reconciliation Audit', async () => {
  const tmpDir = makeTmpDir('billing-p9-audit-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const active = dm.getActiveCompany();
    const compGstin = '29AABCU9603R1Z' + computeGstinCheckDigit('29AABCU9603R1Z');
    dm.updateCompany({ id: active.id, gst_registration_type: 'regular', gstin: compGstin, state_code: '29' });

    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    // 1. Opening balances: Customer A = 5000 Dr, Supplier B = 2000 Cr
    const custA = dm.masters.saveParty({
      name: 'Cust A',
      type: 'customer',
      state_code: '29',
      opening_balance: 5000,
      balance_type: 'receivable',
      opening_date: '2026-12-30',
    });
    const suppB = dm.masters.saveParty({
      name: 'Supp B',
      type: 'supplier',
      state_code: '29',
      opening_balance: 2000,
      balance_type: 'payable',
      opening_date: '2026-12-30',
    });

    // 2. Product (10 opening @ 100 = 1000) & Service
    const prod = dm.masters.saveItem({
      type: 'product',
      name: 'Widget P',
      sale_price: 200,
      purchase_price: 100,
      tax_rate_id: tax18.id,
      opening_stock: 10,
      opening_date: '2026-12-01',
    });
    const svc = dm.masters.saveItem({
      type: 'service',
      name: 'Consult S',
      sale_price: 1000,
      purchase_price: 500,
      tax_rate_id: tax18.id,
    });

    const bank = dm.payments.saveBankAccount({
      account_name: 'HDFC Main',
      bank_name: 'HDFC',
      account_number: '9988776655',
      is_default: true,
    });
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');

    // 3. Credit Purchase 1: 20 units @ 130 = 2600 + 468 GST = 3068 -> WAC = (1000 + 2600)/30 = 120
    const pur1 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-901',
      txn_date: '2026-12-30',
      party_id: suppB.id,
      items: [{ item_id: prod.id, description: 'Widget P', qty: 20, unit_price: 130, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 468, line_total: 3068 }],
    });

    // 4. Service Purchase 2 with invoice-level discount (Defect A regression check): 1000 - 100 disc = 900 + 162 GST = 1062
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-902',
      txn_date: '2026-12-30',
      party_id: suppB.id,
      discount_amount: 100,
      items: [{ item_id: svc.id, description: 'Consult S', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 162, line_total: 1162 }],
    });

    // 5. Supplier Payment: 3000 Cash (2000 allocated to PUR-901, 1000 Supplier Advance)
    dm.payments.recordPayment({
      payment_date: '2026-12-30',
      direction: 'out',
      party_id: suppB.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 3000,
      allocations: [{ transaction_id: pur1.id, allocated_amount: 2000 }],
    });

    // 6. Cash Sale: 5 units @ 200 = 1000 + 180 GST = 1180 (COGS = 5 * 120 = 600)
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-901',
      txn_date: '2026-12-30',
      party_id: custA.id,
      paid_amount: 1180,
      payment_mode: 'cash',
      items: [{ item_id: prod.id, description: 'Widget P', qty: 5, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
    });

    // 7. Credit Sale (Product + Service): 10*200 + 1000 = 3000 + 540 GST = 3540 (COGS = 10 * 120 = 1200)
    const sale2 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-902',
      txn_date: '2026-12-30',
      party_id: custA.id,
      items: [
        { item_id: prod.id, description: 'Widget P', qty: 10, unit_price: 200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 360, line_total: 2360 },
        { item_id: svc.id, description: 'Consult S', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 },
      ],
    });
    const sale2ProdLine = sale2.items.find((i) => i.item_id === prod.id);

    // 8. Customer Receipt: 2000 Cash allocated to INV-902
    const custPay = dm.payments.recordPayment({
      payment_date: '2026-12-30',
      direction: 'in',
      party_id: custA.id,
      payment_mode: 'cash',
      account_id: cashId,
      amount: 2000,
      allocations: [{ transaction_id: sale2.id, allocated_amount: 2000 }],
    });

    // 9. Operating Expense: 500 Cash
    dm.transactions.createTransaction({
      txn_type: 'expense',
      txn_number: 'EXP-901',
      txn_date: '2026-12-30',
      notes: 'Office supplies',
      items: [{ description: 'Stationery', qty: 1, unit_price: 500, discount_percent: 0, tax_amount: 0, line_total: 500 }],
    });

    // 10. Linked Sales Return: 2 units Widget P from INV-902 (400 + 72 GST = 472; COGS restored = 2*120 = 240)
    dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'SR-901',
      txn_date: '2026-12-30',
      party_id: custA.id,
      parent_txn_id: sale2.id,
      items: [{
        item_id: prod.id,
        parent_item_id: sale2ProdLine.id,
        description: 'Widget P',
        qty: 2,
        unit_price: 200,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 72,
        line_total: 472,
      }],
    });

    // 11. Purchase Return: 2 units Widget P @ 120 (240 + 43.20 GST = 283.20)
    dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_number: 'PR-901',
      txn_date: '2026-12-30',
      party_id: suppB.id,
      items: [{
        item_id: prod.id,
        description: 'Widget P',
        qty: 2,
        unit_price: 120,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 43.2,
        line_total: 283.2,
      }],
    });

    // 12. Cash-to-Bank Transfer (1000) & Warehouse Transfer (5 units to Branch WH)
    dm.payments.recordPayment({
      payment_date: '2026-12-30',
      direction: 'transfer',
      payment_mode: 'bank',
      account_id: cashId,
      to_account_id: bank.account_id,
      amount: 1000,
    });
    const branchWh = dm.inventory.saveWarehouse({ name: 'Branch WH', code: 'BR01' });
    const defWhId = dm.inventory.getDefaultWarehouseId();
    dm.inventory.createStockTransfer({
      transfer_date: '2026-12-30',
      from_warehouse_id: defWhId,
      to_warehouse_id: branchWh.id,
      item_id: prod.id,
      qty: 5,
    });

    // === INDEPENDENT HAND-CALCULATED VERIFICATION ===
    const tb = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(tb.is_balanced, true, 'Trial Balance must balance');
    approxEq(tb.total_closing_debit, tb.total_closing_credit);

    const pnl = dm.reports.getProfitAndLoss({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    approxEq(pnl.net_revenue, 3600); // 1000 + 3000 - 400
    approxEq(pnl.cost_of_goods_sold, 1560); // 600 + 1200 - 240
    approxEq(pnl.direct_costs, 900); // Service purchase net of 100 discount
    approxEq(pnl.gross_profit, 1140); // 3600 - 1560 - 900
    approxEq(pnl.operating_expenses, 500);
    approxEq(pnl.net_profit, 640); // 1140 - 500

    const bs = dm.reports.getBalanceSheet('2026-12-31');
    assert.equal(bs.is_balanced, true, 'Balance Sheet must balance (Assets = Liabilities + Equity)');
    const findBal = (lines, code) => lines.find((l) => l.code === code)?.amount ?? 0;
    approxEq(findBal(bs.assets, '1200'), 1800); // 15 units * 120 WAC
    approxEq(findBal(bs.assets, '1100'), 6068); // 5000 OB + 3540 INV-902 - 2000 Pay - 472 SR
    approxEq(findBal(bs.liabilities, '2100'), 3846.8); // 2000 OB + 3068 + 1062 - 2000 Pay - 283.20 PR
    approxEq(findBal(bs.assets, '1150'), 1000); // Supplier Advance
    approxEq(findBal(bs.liabilities, '2300'), 648); // Output GST: 180 + 540 - 72
    approxEq(findBal(bs.assets, '1300'), 586.8); // Input GST: 468 + 162 - 43.20

    // Party Outstanding & Control Account Reconciliation (AR 1100 & AP 2100)
    const ctrl = dm.reports.getControlAccountReconciliation();
    assert.equal(ctrl.ar_balanced, true, JSON.stringify(ctrl));
    assert.equal(ctrl.ap_balanced, true, JSON.stringify(ctrl));
    approxEq(ctrl.ar_ledger, 6068);
    approxEq(ctrl.ap_ledger, 3846.8);
    const pOut = dm.reports.getPartyOutstanding();
    const custOut = pOut.find((p) => p.party_id === custA.id);
    const suppOut = pOut.find((p) => p.party_id === suppB.id);
    approxEq(custOut.receivable_due, 6540); // 5000 OB + 1540 unpaid INV-902 (before 472 unlinked SR-901 credit)
    approxEq(suppOut.payable_due, 4130); // 2000 OB + 1068 PUR-901 + 1062 PUR-902 (before 283.20 PR-901)
    approxEq(suppOut.supplier_advance, 1000);

    // Warehouse stock reconciliation
    assert.equal(dm.inventory.getWarehouseStock(prod.id, defWhId), 10);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, branchWh.id), 5);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, null), 15);

    // System diagnostics must all pass
    const diag = dm.reports.getReconciliationDiagnostics();
    assert.equal(diag.overall_status, 'passed', JSON.stringify(diag.checks.filter((c) => c.status !== 'passed')));
    const gstDiag = dm.reports.getGstComplianceDiagnostics();
    assert.equal(gstDiag.checks.filter((c) => c.status === 'failed').length, 0);

    // 13. Reverse Customer Payment (2000) -> AR must return to 8068, Cash increases/decreases accordingly
    dm.payments.reversePayment(custPay.id, '2026-12-31', 'Cheque/payment reversal test');
    const bsAfterRev = dm.reports.getBalanceSheet('2026-12-31');
    assert.equal(bsAfterRev.is_balanced, true);
    approxEq(findBal(bsAfterRev.assets, '1100'), 8068);
    const diagAfterRev = dm.reports.getReconciliationDiagnostics();
    assert.equal(diagAfterRev.overall_status, 'passed');

    // SQLite integrity & FK checks
    const db = dm.getDb();
    assert.equal(db.exec('PRAGMA foreign_key_check;').length, 0);
    assert.equal(db.exec('PRAGMA integrity_check;')[0].values[0][0], 'ok');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
