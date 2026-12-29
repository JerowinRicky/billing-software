const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const QRCode = require('qrcode');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');
const {
  buildUpiPaymentUri,
  getInvoiceGstBreakdown,
  numberToIndianWords,
} = require('../dist-electron/shared/invoicePrint.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function verifyDbAndAccountingIntegrity(dm) {
  const db = dm.getDb();

  // 1. PRAGMA integrity_check & foreign_key_check
  const integrity = db.exec('PRAGMA integrity_check;')[0].values[0][0];
  assert.equal(integrity, 'ok');
  const fk = db.exec('PRAGMA foreign_key_check;');
  assert.equal(fk.length, 0);

  // 2. Every journal balances: SUM(debit_paise) == SUM(credit_paise)
  const jRows = db.exec(`
    SELECT j.id, COALESCE(SUM(l.debit_paise), 0) AS dr, COALESCE(SUM(l.credit_paise), 0) AS cr
    FROM journal_entries j
    JOIN ledger_entries l ON l.journal_id = j.id
    GROUP BY j.id
  `);
  if (jRows.length > 0) {
    for (const [id, dr, cr] of jRows[0].values) {
      assert.equal(dr, cr, `Journal #${id} unbalanced: dr=${dr}, cr=${cr}`);
    }
  }

  // 3. No duplicate source_event_key in stock_movements
  const dupSm = db.exec(`
    SELECT source_event_key, COUNT(*) AS cnt
    FROM stock_movements
    GROUP BY source_event_key
    HAVING cnt > 1
  `);
  assert.equal(dupSm.length, 0);

  // 4. Stock quantity reconciliation: items.current_stock_milli == SUM(stock_movements.qty_delta_milli)
  const stockCheck = db.exec(`
    SELECT i.id, i.current_stock_milli, COALESCE(SUM(sm.qty_delta_milli), 0) AS mv_sum
    FROM items i
    LEFT JOIN stock_movements sm ON sm.item_id = i.id
    WHERE i.type = 'product'
    GROUP BY i.id
  `);
  if (stockCheck.length > 0) {
    for (const [id, cur, sum] of stockCheck[0].values) {
      assert.equal(cur, sum, `Item #${id} stock mismatch: current=${cur}, movements=${sum}`);
    }
  }

  // 5. No payment over-allocation
  const overAlloc = db.exec(`
    SELECT p.id, p.amount_paise, COALESCE(SUM(pa.allocated_paise), 0) AS alloc
    FROM payments p
    LEFT JOIN payment_allocations pa ON pa.payment_id = p.id
    GROUP BY p.id
    HAVING alloc > p.amount_paise
  `);
  assert.equal(overAlloc.length, 0);
}

test('Phase 6.6: Complete 18-step End-to-End Billing, Inventory, Payments, Advances, Print, Reversal & Restart Validation', async () => {
  const tmp = makeTmpDir('billing-p66-e2e-');
  try {
    const dm1 = await DatabaseManager.create(tmp);
    const company = dm1.getActiveCompany();
    const tax18 = dm1.masters.listTaxRates().find((t) => t.rate_percent === 18);
    const cashAccId = dm1.journal.getAccountIdByName('Cash in Hand');
    const bank = dm1.payments.saveBankAccount({
      account_name: 'HDFC Business',
      bank_name: 'HDFC Bank',
      account_number: '502000123456',
      ifsc: 'HDFC0001234',
      upi_id: 'vyaparflow@hdfcbank',
      is_default: true,
    });

    // 1. Create Customer & Supplier
    const cust = dm1.masters.saveParty({
      name: 'Metro Traders',
      type: 'customer',
      gst_type: 'regular',
      gstin: '29ABCDE1234F1Z5',
      state_code: '29',
      address: 'Indiranagar, Bengaluru',
      shipping_address: 'Dock 2, Bengaluru',
    });
    const supp = dm1.masters.saveParty({
      name: 'National Distributors',
      type: 'supplier',
      gst_type: 'regular',
      gstin: '29XYZAB5678C1Z2',
      state_code: '29',
    });

    // 2. Create Inventory Product & Service Item
    const prod = dm1.masters.saveItem({
      type: 'product',
      name: 'Barcode Scanner',
      sku: dm1.masters.assignItemCode(),
      hsn_sac: '8471',
      sale_price: 2000,
      purchase_price: 1000,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });
    const svc = dm1.masters.saveItem({
      type: 'service',
      name: 'Setup Fee',
      sku: dm1.masters.assignItemCode(),
      hsn_sac: '9987',
      sale_price: 500,
      tax_rate_id: tax18.id,
    });

    // 3. Purchase Invoice: 10 units @ 1000 + 18% GST = 11800
    const pur = dm1.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: supp.id,
      items: [
        {
          item_id: prod.id,
          description: 'Barcode Scanner',
          qty: 10,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1800,
          line_total: 11800,
        },
      ],
    });

    // 4-5. Partial Supplier Payment (5000) -> Supplier balance = 6800
    dm1.payments.recordPayment({
      payment_date: '2026-12-02',
      direction: 'out',
      party_id: supp.id,
      payment_mode: 'cash',
      account_id: cashAccId,
      amount: 5000,
      allocations: [{ transaction_id: pur.id, allocated_amount: 5000 }],
    });
    assert.equal(dm1.transactions.getTransactionDetail(pur.id).balance_due, 6800);
    assert.equal(dm1.masters.listParties().find((p) => p.id === supp.id).current_balance, 6800);

    // 6. Verify inventory qty (10) & avg cost (1000)
    assert.equal(dm1.masters.listItems().find((i) => i.id === prod.id).current_stock, 10);
    assert.equal(dm1.inventory.getItemAvgCost(prod.id), 1000);

    // 7-8. Sales Invoice #1 (4 products @ 2000 + 1 service @ 500, 18% GST -> 9440 + 590 = 10030; COGS = 4000)
    const inv1 = dm1.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-05',
      party_id: cust.id,
      items: [
        {
          item_id: prod.id,
          description: 'Barcode Scanner',
          qty: 4,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1440,
          line_total: 9440,
        },
        {
          item_id: svc.id,
          description: 'Setup Fee',
          qty: 1,
          unit_price: 500,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 90,
          line_total: 590,
        },
      ],
    });
    // Sales Invoice #2 (2 products @ 2000 + 18% GST = 4720; COGS = 2000)
    const inv2 = dm1.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-06',
      party_id: cust.id,
      items: [
        {
          item_id: prod.id,
          description: 'Barcode Scanner',
          qty: 2,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 720,
          line_total: 4720,
        },
      ],
    });

    const cogsAcc = dm1.journal.listAccounts().find((a) => a.name === 'Cost of Goods Sold');
    const invAcc = dm1.journal.listAccounts().find((a) => a.name === 'Inventory Asset');
    assert.equal(cogsAcc.current_balance, 6000); // 4000 + 2000
    assert.equal(invAcc.current_balance, 4000); // 10000 - 6000

    // 9-10. Partial Customer Payment (8000) allocated across inv1 (6000) and inv2 (2000)
    const payMulti = dm1.payments.recordPayment({
      payment_date: '2026-12-07',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'cash',
      account_id: cashAccId,
      amount: 8000,
      allocations: [
        { transaction_id: inv1.id, allocated_amount: 6000 },
        { transaction_id: inv2.id, allocated_amount: 2000 },
      ],
    });

    // 11-13. Receive Customer Advance (3000) -> Allocate 2720 to inv2 -> Advance left = 280, inv2 = 0 due, inv1 = 4030 due
    dm1.payments.recordPayment({
      payment_date: '2026-12-08',
      direction: 'in',
      party_id: cust.id,
      payment_mode: 'upi',
      account_id: bank.account_id,
      amount: 3000,
    });
    dm1.payments.allocatePartyAdvance({
      party_id: cust.id,
      direction: 'in',
      entry_date: '2026-12-08',
      allocations: [{ transaction_id: inv2.id, allocated_amount: 2720 }],
    });
    assert.equal(dm1.transactions.getTransactionDetail(inv1.id).balance_due, 4030);
    assert.equal(dm1.transactions.getTransactionDetail(inv2.id).balance_due, 0);
    assert.equal(dm1.payments.getPartyAdvanceSummary(cust.id).customer_advance, 280);

    // 14-15. Cash-to-Bank Transfer (2000) -> Cash = 8000 - 5000 - 2000 = 1000; Bank = 3000 + 2000 = 5000
    dm1.payments.recordPayment({
      payment_date: '2026-12-09',
      direction: 'transfer',
      payment_mode: 'bank',
      account_id: cashAccId,
      to_account_id: bank.account_id,
      amount: 2000,
    });
    const cashAfterXfer = dm1.journal.listAccounts().find((a) => a.id === cashAccId);
    const bankAfterXfer = dm1.journal.listAccounts().find((a) => a.id === bank.account_id);
    assert.equal(cashAfterXfer.current_balance, 1000);
    assert.equal(bankAfterXfer.current_balance, 5000);

    // 16. Print data & UPI QR check (A4, 80mm, 58mm)
    const inv1Detail = dm1.transactions.getTransactionDetail(inv1.id);
    const gstInfo = getInvoiceGstBreakdown(company, inv1Detail);
    assert.equal(gstInfo.isInterState, false);
    assert.equal(gstInfo.cgst + gstInfo.sgst, 1530);
    assert.ok(numberToIndianWords(inv1Detail.total_amount).includes('Ten Thousand Thirty'));
    const upiUri = buildUpiPaymentUri({
      upiId: bank.upi_id,
      payeeName: company.name,
      amount: inv1Detail.balance_due,
      txnRef: inv1Detail.txn_number,
    });
    assert.ok(upiUri);
    const qrUrl = await QRCode.toDataURL(upiUri);
    assert.ok(qrUrl.startsWith('data:image/png;base64,'));

    // 17-18. Reverse multi-invoice payment -> restores inv1 (10030 due) & inv2 (2000 due)
    dm1.payments.reversePayment(payMulti.id, '2026-12-10');
    assert.equal(dm1.transactions.getTransactionDetail(inv1.id).balance_due, 10030);
    assert.equal(dm1.transactions.getTransactionDetail(inv2.id).balance_due, 2000);

    verifyDbAndAccountingIntegrity(dm1);
    dm1.close();

    // Restart persistence check
    const dm2 = await DatabaseManager.create(tmp);
    verifyDbAndAccountingIntegrity(dm2);
    assert.equal(dm2.transactions.getTransactionDetail(inv1.id).balance_due, 10030);
    assert.equal(dm2.payments.getPartyAdvanceSummary(cust.id).customer_advance, 280);
    assert.equal(dm2.masters.listItems().find((i) => i.id === prod.id).current_stock, 4);
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
