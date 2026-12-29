const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 7.1.2: Linked sales return selection, partial/full returns, refund accounting, and return history', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p712-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    const cashId = dm.journal.getAccountIdByName('Cash in Hand');
    const bank = dm.payments.saveBankAccount({
      account_name: 'Axis Bank',
      bank_name: 'Axis',
      account_number: '99887766',
      ifsc: 'UTIB0000123',
      is_default: true,
    });

    const cust = dm.masters.saveParty({
      name: 'Linked Return Cust',
      type: 'customer',
      gst_type: 'regular',
      state_code: '29',
    });
    const supp = dm.masters.saveParty({
      name: 'Linked Supp',
      type: 'supplier',
      gst_type: 'regular',
      state_code: '29',
    });

    const prod = dm.masters.saveItem({
      name: 'POS Terminal',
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
          description: 'POS Terminal',
          qty: 10,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1800,
          line_total: 11800,
        },
      ],
    });

    // Sale 3 @ 2000 + 18% GST = 7080 (paid in full in Cash so customer owes 0)
    const sale = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0001',
      txn_date: '2026-12-02',
      party_id: cust.id,
      paid_amount: 7080,
      items: [
        {
          item_id: prod.id,
          description: 'POS Terminal',
          qty: 3,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1080,
          line_total: 7080,
        },
      ],
    });

    // Edit item master sale_price & purchase new stock @ 2000 to verify original price/COGS preservation!
    dm.masters.saveItem({
      id: prod.id,
      name: 'POS Terminal',
      type: 'product',
      hsn_sac: '8471',
      sale_price: 3500,
      purchase_price: 2000,
      tax_rate_id: tax18.id,
    });
    await dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-0002',
      txn_date: '2026-12-03',
      party_id: supp.id,
      items: [
        {
          item_id: prod.id,
          description: 'POS Terminal',
          qty: 7,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 2520,
          line_total: 16520,
        },
      ],
    });

    // 1. Eligible invoices list
    const eligible1 = dm.transactions.listEligibleSalesForReturn();
    assert.equal(eligible1.length, 1);
    assert.equal(eligible1[0].id, sale.id);
    assert.equal(eligible1[0].remaining_returnable_qty, 3);

    // 2. Return context loads original item details
    const ctx1 = dm.transactions.getSaleReturnContext(sale.id);
    assert.equal(ctx1.lines.length, 1);
    assert.equal(ctx1.lines[0].unit_price, 2000);
    assert.equal(ctx1.lines[0].tax_rate_percent, 18);
    assert.equal(ctx1.lines[0].remaining_qty, 3);

    // 3. Partial return #1 (1 unit) with Cash Refund (2360)
    await dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'CN-0001',
      txn_date: '2026-12-04',
      party_id: cust.id,
      paid_amount: 2360,
      payment_mode: 'cash',
      payment_account_id: cashId,
      source_links: [
        { line_index: 0, parent_txn_id: sale.id, parent_item_id: ctx1.lines[0].parent_item_id, converted_qty: 1 },
      ],
      items: [
        {
          item_id: prod.id,
          description: 'POS Terminal',
          qty: 1,
          unit_price: ctx1.lines[0].unit_price,
          discount_percent: ctx1.lines[0].discount_percent,
          tax_rate_id: ctx1.lines[0].tax_rate_id,
          tax_amount: 360,
          line_total: 2360,
        },
      ],
    });

    // Cash = 7080 received - 2360 refunded = 4720; COGS = 3000 - 1000 = 2000; AR = 0
    assert.equal(dm.journal.listAccounts().find((a) => a.id === cashId).current_balance, 4720);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Cost of Goods Sold').current_balance, 2000);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Accounts Receivable').current_balance, 0);

    // 4. Partial return #2 (2 remaining units) with Bank Refund (4720) -> fully returned!
    await dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'CN-0002',
      txn_date: '2026-12-05',
      party_id: cust.id,
      paid_amount: 4720,
      payment_mode: 'bank',
      payment_account_id: bank.account_id,
      source_links: [
        { line_index: 0, parent_txn_id: sale.id, parent_item_id: ctx1.lines[0].parent_item_id, converted_qty: 2 },
      ],
      items: [
        {
          item_id: prod.id,
          description: 'POS Terminal',
          qty: 2,
          unit_price: ctx1.lines[0].unit_price,
          discount_percent: ctx1.lines[0].discount_percent,
          tax_rate_id: ctx1.lines[0].tax_rate_id,
          tax_amount: 720,
          line_total: 4720,
        },
      ],
    });

    // 5. Fully returned invoice is no longer in eligible list
    assert.equal(dm.transactions.listEligibleSalesForReturn().length, 0);
    assert.equal(dm.journal.listAccounts().find((a) => a.id === bank.account_id).current_balance, -4720);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Cost of Goods Sold').current_balance, 0);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Accounts Receivable').current_balance, 0);
    assert.equal(dm.reports.getBalanceSheet('2026-12-31').is_balanced, true);

    // 6. Excess return rejected
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale_return',
        txn_number: 'CN-OVER',
        txn_date: '2026-12-06',
        party_id: cust.id,
        source_links: [
          { line_index: 0, parent_txn_id: sale.id, parent_item_id: ctx1.lines[0].parent_item_id, converted_qty: 1 },
        ],
        items: [
          {
            item_id: prod.id,
            description: 'POS Terminal',
            qty: 1,
            unit_price: 2000,
            discount_percent: 0,
            tax_rate_id: tax18.id,
            tax_amount: 360,
            line_total: 2360,
          },
        ],
      });
    }, /Over-conversion/);

    // 7. Return history persistence across restart
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    const ctxAfter = dm.transactions.getSaleReturnContext(sale.id);
    assert.equal(ctxAfter.lines[0].returned_qty, 3);
    assert.equal(ctxAfter.lines[0].remaining_qty, 0);
    assert.equal(ctxAfter.linked_returns.length, 2);
    assert.equal(dm.reports.getBalanceSheet('2026-12-31').is_balanced, true);
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
