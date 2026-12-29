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
  const unbalanced = dm.getDb().exec(`
    SELECT j.id, SUM(l.debit_paise) AS dr, SUM(l.credit_paise) AS cr
    FROM journal_entries j
    JOIN ledger_entries l ON l.journal_id = j.id
    GROUP BY j.id
    HAVING dr != cr
  `);
  assert.equal(unbalanced.length, 0);
}

test('Phase 7.1.1: Full, partial, multiple, mixed sales returns, cost basis, over-return guard, reversal & persistence', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p711-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    const cust = dm.masters.saveParty({
      name: 'Return Customer',
      type: 'customer',
      gst_type: 'regular',
      state_code: '29',
    });
    const supp = dm.masters.saveParty({
      name: 'Supplier Co',
      type: 'supplier',
      gst_type: 'regular',
      state_code: '29',
    });

    const prod = dm.masters.saveItem({
      name: 'Scanner',
      type: 'product',
      hsn_sac: '8471',
      sale_price: 2000,
      purchase_price: 1000,
      tax_rate_id: tax18.id,
      opening_stock: 0,
    });
    const svc = dm.masters.saveItem({
      name: 'Install Service',
      type: 'service',
      hsn_sac: '9983',
      sale_price: 500,
      tax_rate_id: tax18.id,
    });

    // Purchase 10 @ 1000 -> Stock 10, WAC 1000, InvAsset 10000
    await dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-0001',
      txn_date: '2026-12-01',
      party_id: supp.id,
      items: [
        {
          item_id: prod.id,
          description: 'Scanner',
          qty: 10,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1800,
          line_total: 11800,
        },
      ],
    });

    // Mixed Sale: 4 Scanners @ 2000 (COGS 4000) + 2 Services @ 500 (COGS 0) -> Total = 10620
    const sale1 = await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0001',
      txn_date: '2026-12-02',
      party_id: cust.id,
      items: [
        {
          item_id: prod.id,
          description: 'Scanner',
          qty: 4,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 1440,
          line_total: 9440,
        },
        {
          item_id: svc.id,
          description: 'Install Service',
          qty: 2,
          unit_price: 500,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 180,
          line_total: 1180,
        },
      ],
    });

    const saleProdLine = sale1.items.find((i) => i.item_id === prod.id);
    const saleSvcLine = sale1.items.find((i) => i.item_id === svc.id);

    // Purchase 6 more @ 2000 -> WAC changes from 1000 to (6*1000 + 6*2000)/12 = 1500!
    // Linked sales return MUST still use INV-0001's original cost basis (1000), NOT 1500!
    await dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'PUR-0002',
      txn_date: '2026-12-03',
      party_id: supp.id,
      items: [
        {
          item_id: prod.id,
          description: 'Scanner',
          qty: 6,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 2160,
          line_total: 14160,
        },
      ],
    });

    // 1. Partial mixed return: 1 Scanner + 1 Service
    const ret1 = await dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'CN-0001',
      txn_date: '2026-12-04',
      party_id: cust.id,
      source_links: [
        { line_index: 0, parent_txn_id: sale1.id, parent_item_id: saleProdLine.id, converted_qty: 1 },
        { line_index: 1, parent_txn_id: sale1.id, parent_item_id: saleSvcLine.id, converted_qty: 1 },
      ],
      items: [
        {
          item_id: prod.id,
          description: 'Scanner',
          qty: 1,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 360,
          line_total: 2360,
        },
        {
          item_id: svc.id,
          description: 'Install Service',
          qty: 1,
          unit_price: 500,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 90,
          line_total: 590,
        },
      ],
    });

    // Stock: 12 + 1 = 13; InvAsset: 6000 + 12000 + 1000 = 19000; COGS: 4000 - 1000 = 3000
    assert.equal(dm.masters.listItems().find((i) => i.id === prod.id).current_stock, 13);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Inventory Asset').current_balance, 19000);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Cost of Goods Sold').current_balance, 3000);

    // 2. Second partial return: 2 more Scanners (total returned = 3 of 4)
    await dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'CN-0002',
      txn_date: '2026-12-05',
      party_id: cust.id,
      source_links: [
        { line_index: 0, parent_txn_id: sale1.id, parent_item_id: saleProdLine.id, converted_qty: 2 },
      ],
      items: [
        {
          item_id: prod.id,
          description: 'Scanner',
          qty: 2,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 720,
          line_total: 4720,
        },
      ],
    });

    assert.equal(dm.masters.listItems().find((i) => i.id === prod.id).current_stock, 15);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Inventory Asset').current_balance, 21000);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Cost of Goods Sold').current_balance, 1000);
    assert.equal(dm.reports.getStockSummary()[0].stock_value, 21000);
    assert.equal(dm.reports.getProfitAndLoss({ fromDate: '2026-12-01', toDate: '2026-12-31' }).cost_of_goods_sold, 1000);

    // 3. Over-return guard: trying to return 2 more when only 1 of 4 remains must throw!
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale_return',
        txn_number: 'CN-OVER',
        txn_date: '2026-12-06',
        party_id: cust.id,
        source_links: [
          { line_index: 0, parent_txn_id: sale1.id, parent_item_id: saleProdLine.id, converted_qty: 2 },
        ],
        items: [
          {
            item_id: prod.id,
            description: 'Scanner',
            qty: 2,
            unit_price: 2000,
            discount_percent: 0,
            tax_rate_id: tax18.id,
            tax_amount: 720,
            line_total: 4720,
          },
        ],
      });
    }, /Over-conversion/);

    // 4. Service-only return: no stock movement, no COGS/Inventory Asset change
    await dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'CN-SVC',
      txn_date: '2026-12-06',
      party_id: cust.id,
      source_links: [
        { line_index: 0, parent_txn_id: sale1.id, parent_item_id: saleSvcLine.id, converted_qty: 1 },
      ],
      items: [
        {
          item_id: svc.id,
          description: 'Install Service',
          qty: 1,
          unit_price: 500,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 90,
          line_total: 590,
        },
      ],
    });
    assert.equal(dm.masters.listItems().find((i) => i.id === prod.id).current_stock, 15);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Cost of Goods Sold').current_balance, 1000);

    // 5. Reverse CN-0001: stock drops 15 -> 14, InvAsset 21000 -> 20000, COGS 1000 -> 2000
    dm.transactions.deleteTransaction(ret1.id);
    assert.equal(dm.masters.listItems().find((i) => i.id === prod.id).current_stock, 14);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Inventory Asset').current_balance, 20000);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Cost of Goods Sold').current_balance, 2000);
    assert.equal(dm.reports.getBalanceSheet('2026-12-31').is_balanced, true);
    assertAllJournalsBalanced(dm);

    // 6. Restart persistence
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    assert.equal(dm.masters.listItems().find((i) => i.id === prod.id).current_stock, 14);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Inventory Asset').current_balance, 20000);
    assert.equal(dm.journal.listAccounts().find((a) => a.name === 'Cost of Goods Sold').current_balance, 2000);
    assert.equal(dm.reports.getBalanceSheet('2026-12-31').is_balanced, true);
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
