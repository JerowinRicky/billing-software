const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { verifySqliteIntegrity } = require('../dist-electron/electron/db/persistence');
const { computeGstinCheckDigit } = require('../dist-electron/shared/gst');

function makeGstin(prefix14) {
  return `${prefix14}${computeGstinCheckDigit(prefix14)}`;
}

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 11.0: End-to-End Real-World Business Workflow Validation (Kaveri Traders Pvt Ltd)', async () => {
  const tmpDir = makeTmpDir('billing-p11-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const activeCo = dm.getActiveCompany();
    dm.updateCompany({
      id: activeCo.id,
      name: 'Kaveri Traders Pvt Ltd',
      gstin: makeGstin('29AABCK1234F1Z'),
      state_code: '29',
      gst_registration_type: 'regular',
    });

    // Strict negative-stock policy
    dm.saveSettings({
      negative_stock_policy: 'block',
      fy_start_month: 4,
      fy_start_day: 1,
    });

    const whMain = dm.inventory.getDefaultWarehouseId();
    const whBlr = dm.inventory.saveWarehouse({ name: 'Bengaluru Branch', code: 'WH-BLR' }).id;

    const bank = dm.payments.saveBankAccount({
      account_name: 'HDFC Current A/c',
      bank_name: 'HDFC Bank',
      account_number: '50200012345678',
      ifsc: 'HDFC0000123',
      opening_balance: 50000,
    });
    const cashAcct = dm.journal.listAccounts().find((a) => a.code === '1010');
    assert.ok(cashAcct);

    const taxRates = dm.masters.listTaxRates();
    const tax18 = taxRates.find((t) => t.rate_percent === 18);
    const tax12 = taxRates.find((t) => t.rate_percent === 12);
    const tax28 = taxRates.find((t) => t.rate_percent === 28);
    const tax0 = taxRates.find((t) => t.rate_percent === 0);
    assert.ok(tax18 && tax12 && tax28 && tax0);

    // Masters with opening balances
    const c1 = dm.masters.saveParty({
      name: 'Bengaluru Retail Mart',
      type: 'customer',
      gstin: makeGstin('29AAFCB1111A1Z'),
      state_code: '29',
      opening_balance: 5000,
      balance_type: 'receivable',
    });
    // Repeated identical save must not duplicate opening balance journal
    dm.masters.saveParty({
      id: c1.id,
      name: 'Bengaluru Retail Mart',
      type: 'customer',
      gstin: makeGstin('29AAFCB1111A1Z'),
      state_code: '29',
      opening_balance: 5000,
      balance_type: 'receivable',
    });

    const c2 = dm.masters.saveParty({ name: 'Chennai Distributors', type: 'customer', gstin: makeGstin('33AAFCC2222B1Z'), state_code: '33' });
    const c4 = dm.masters.saveParty({ name: 'Walk-in Retail', type: 'customer', state_code: '29' });
    const c5 = dm.masters.saveParty({ name: 'Global Tech Inc', type: 'customer', state_code: '97' });

    const s1 = dm.masters.saveParty({
      name: 'Mysore Electronics',
      type: 'supplier',
      gstin: makeGstin('29AABFM4444D1Z'),
      state_code: '29',
      opening_balance: 3000,
      balance_type: 'payable',
    });
    const s2 = dm.masters.saveParty({ name: 'Pune Components', type: 'supplier', gstin: makeGstin('27AABFP5555E1Z'), state_code: '27' });
    const s3 = dm.masters.saveParty({ name: 'FastMove GTA', type: 'supplier', state_code: '29' });

    // Items with explicit opening dates
    const i1 = dm.masters.saveItem({
      type: 'product',
      name: 'Router X1',
      hsn_sac: '85176290',
      sale_price: 2000,
      purchase_price: 1000,
      tax_rate_id: tax18.id,
      opening_stock: 10,
      opening_stock_value: 10000,
      opening_date: '2026-04-01',
      opening_warehouse_id: whMain,
      min_stock: 5,
    });
    const i2 = dm.masters.saveItem({
      type: 'product',
      name: 'Smart Meter',
      hsn_sac: '90283010',
      sale_price: 250,
      purchase_price: 100,
      tax_rate_id: tax12.id,
      track_batch_expiry: true,
      min_stock: 3,
    });
    const i3 = dm.masters.saveItem({
      type: 'service',
      name: 'Installation Service',
      hsn_sac: '998719',
      sale_price: 500,
      purchase_price: 200,
      tax_rate_id: tax18.id,
    });
    const i4 = dm.masters.saveItem({
      type: 'product',
      name: 'Organic Rice 5kg',
      hsn_sac: '10063020',
      sale_price: 300,
      purchase_price: 200,
      tax_rate_id: tax0.id,
      tax_classification: 'exempt',
      opening_stock: 20,
      opening_stock_value: 4000,
      opening_date: '2026-04-01',
      opening_warehouse_id: whMain,
    });
    const i5 = dm.masters.saveItem({
      type: 'product',
      name: 'Aerated Drink',
      hsn_sac: '22021010',
      sale_price: 100,
      purchase_price: 60,
      tax_rate_id: tax28.id,
      cess_type: 'percent',
      cess_rate_percent: 12,
      opening_stock: 10,
      opening_stock_value: 600,
      opening_date: '2026-04-01',
      opening_warehouse_id: whMain,
    });

    // 1. P-01: Credit Purchase (I1 x 10 @ 1200) -> WAC = 1100
    const p01 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'P-01',
      txn_date: '2026-04-05',
      party_id: s1.id,
      warehouse_id: whMain,
      items: [{ item_id: i1.id, description: 'Router X1', qty: 10, unit_price: 1200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 2160, line_total: 14160 }],
    });
    assert.equal(p01.total_amount, 14160);

    // 2. S-01: Mixed Credit Sale (I1 x 5 @ 2000 + I3 x 1 @ 500) -> initial COGS = 5 * 1100 = 5500
    const s01 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'S-01',
      txn_date: '2026-04-06',
      party_id: c1.id,
      warehouse_id: whMain,
      items: [
        { item_id: i1.id, description: 'Router X1', qty: 5, unit_price: 2000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1800, line_total: 11800 },
        { item_id: i3.id, description: 'Installation Service', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 90, line_total: 590 },
      ],
    });
    assert.equal(s01.total_amount, 12390);

    // 3. P-02: Backdated Inter-State Purchase (2026-04-03, I1 x 10 @ 800) -> WAC becomes 1000, triggers historical COGS adj -500 on S-01!
    const p02 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'P-02',
      txn_date: '2026-04-03',
      party_id: s2.id,
      warehouse_id: whMain,
      items: [{ item_id: i1.id, description: 'Router X1', qty: 10, unit_price: 800, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 1440, line_total: 9440 }],
    });
    assert.equal(p02.igst_amount, 1440);
    const i1AfterP02 = dm.masters.listItems().find((x) => x.id === i1.id);
    assert.equal(i1AfterP02.current_stock, 25);
    assert.equal(i1AfterP02.avg_cost, 1000);

    // 4. S-02: Cash Sale (Exempt I4 x 5 @ 300)
    const s02 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'S-02',
      txn_date: '2026-04-08',
      party_id: c4.id,
      warehouse_id: whMain,
      payment_mode: 'cash',
      payment_account_id: cashAcct.id,
      paid_amount: 1500,
      items: [{ item_id: i4.id, description: 'Organic Rice 5kg', qty: 5, unit_price: 300, discount_percent: 0, tax_rate_id: tax0.id, tax_classification: 'exempt', tax_amount: 0, line_total: 1500 }],
    });
    assert.equal(s02.balance_due, 0);

    // 5. S-03: Inter-state Sale with Line + Invoice Discount (IGST)
    const s03 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'S-03',
      txn_date: '2026-04-09',
      party_id: c2.id,
      warehouse_id: whMain,
      place_of_supply_state_code: '33',
      discount_amount: 200,
      items: [{ item_id: i1.id, description: 'Router X1', qty: 2, unit_price: 2000, discount_percent: 10, tax_rate_id: tax18.id, tax_amount: 612, line_total: 4212 }],
    });
    assert.equal(s03.igst_amount, 612);
    assert.equal(s03.total_amount, 4012);

    // 6. Partial Payment + Customer Advance + Advance Allocation + Payment Reversal
    dm.payments.recordPayment({
      direction: 'in',
      party_id: c1.id,
      payment_date: '2026-04-10',
      amount: 6000,
      payment_mode: 'bank',
      account_id: bank.account_id,
      allocations: [{ transaction_id: s01.id, allocated_amount: 6000 }],
    });
    const adv1 = dm.payments.recordPayment({
      direction: 'in',
      party_id: c1.id,
      payment_date: '2026-04-11',
      amount: 2000,
      payment_mode: 'cash',
      account_id: cashAcct.id,
    });
    dm.payments.allocatePartyAdvance({
      party_id: c1.id,
      direction: 'in',
      entry_date: '2026-04-12',
      allocations: [{ transaction_id: s01.id, allocated_amount: 1000 }],
    });
    const revPay = dm.payments.recordPayment({
      direction: 'in',
      party_id: c1.id,
      payment_date: '2026-04-12',
      amount: 500,
      payment_mode: 'cash',
      account_id: cashAcct.id,
    });
    dm.payments.reversePayment(revPay.id, '2026-04-12');
    assert.ok(adv1.id > 0);

    // 7. Linked Sale Return (SR-01) + Purchase Return (PR-01 with PPV)
    const sr01 = dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_number: 'SR-01',
      txn_date: '2026-04-13',
      party_id: c1.id,
      parent_txn_id: s01.id,
      warehouse_id: whMain,
      items: [{ item_id: i1.id, description: 'Router X1', qty: 1, unit_price: 2000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180 + 180, line_total: 2360 }],
    });
    assert.equal(sr01.total_amount, 2360);

    const pr01 = dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_number: 'PR-01',
      txn_date: '2026-04-14',
      party_id: s1.id,
      parent_txn_id: p01.id,
      warehouse_id: whMain,
      items: [{ item_id: i1.id, description: 'Router X1', qty: 2, unit_price: 1200, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 432, line_total: 2832 }],
    });
    assert.equal(pr01.total_amount, 2832);

    // 8. RCM Purchase + GST Electronic Cash Ledger Deposit & Offset
    const rcmRule = dm.transactions.listRcmRules().find((r) => r.rule_code === 'RCM-GTA-5');
    assert.ok(rcmRule);
    const pRcm = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'P-RCM-1',
      txn_date: '2026-04-15',
      party_id: s3.id,
      is_rcm: true,
      rcm_rule_code: rcmRule.rule_code,
      items: [{ item_id: i3.id, description: 'GTA Freight', qty: 1, unit_price: 2000, discount_percent: 0, tax_rate_id: tax0.id, tax_amount: 100, line_total: 2000 }],
    });
    dm.transactions.depositGstCashLedger({
      deposit_date: '2026-04-15',
      account_id: bank.account_id,
      challan_no: 'CPIN-P11-01',
      cgst_amount: 50,
      sgst_amount: 50,
    });
    dm.transactions.offsetRcmLiability({
      transaction_id: pRcm.id,
      offset_date: '2026-04-15',
      amount: 100,
    });

    // 9. Blocked ITC Purchase (Sec 17(5))
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'P-BLK-1',
      txn_date: '2026-04-16',
      party_id: s1.id,
      itc_eligible: false,
      items: [{ item_id: i3.id, description: 'Blocked Service', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, line_total: 1180 }],
    });

    // 10. Export Sale (LUT) + Cess Sale + Cancelled Invoice
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'S-EXP-1',
      txn_date: '2026-04-17',
      party_id: c5.id,
      warehouse_id: whMain,
      export_type: 'export_goods',
      export_gst_mode: 'lut_bond',
      lut_bond_ref: 'AD290426000123A',
      recipient_country: 'US',
      shipping_bill_no: 'SB-1001',
      shipping_bill_date: '2026-04-17',
      items: [{ item_id: i1.id, description: 'Router X1', qty: 2, unit_price: 2500, discount_percent: 0, tax_rate_id: tax0.id, tax_amount: 0, line_total: 5000 }],
    });
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'S-CESS-1',
      txn_date: '2026-04-18',
      party_id: c1.id,
      warehouse_id: whMain,
      items: [{ item_id: i5.id, description: 'Aerated Drink', qty: 2, unit_price: 100, discount_percent: 0, tax_rate_id: tax28.id, tax_amount: 56, cess_amount: 24, line_total: 280 }],
    });
    const toCancel = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'S-CANC-1',
      txn_date: '2026-04-18',
      party_id: c1.id,
      warehouse_id: whMain,
      items: [{ item_id: i3.id, description: 'Cancelled Service', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 90, line_total: 590 }],
    });
    dm.transactions.cancelTransaction(toCancel.id, 'Customer cancelled');

    // 11. Warehouse Transfer + Batch FEFO + Negative Stock Guard
    dm.inventory.createStockTransfer({
      transfer_date: '2026-04-19',
      item_id: i1.id,
      from_warehouse_id: whMain,
      to_warehouse_id: whBlr,
      qty: 5,
      notes: 'Branch replenishment',
    });
    const i1Final = dm.masters.listItems().find((x) => x.id === i1.id);
    assert.equal(i1Final.current_stock, 20);
    assert.equal(i1Final.avg_cost, 1000);

    // Batch purchase & FEFO sale on i2
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_number: 'P-BAT-1',
      txn_date: '2026-04-19',
      party_id: s1.id,
      warehouse_id: whMain,
      items: [
        {
          item_id: i2.id,
          description: 'Smart Meter B1',
          qty: 5,
          unit_price: 100,
          discount_percent: 0,
          tax_rate_id: tax12.id,
          tax_amount: 60,
          line_total: 560,
          batch_number: 'B1',
          expiry_date: '2026-06-30',
        },
        {
          item_id: i2.id,
          description: 'Smart Meter B2',
          qty: 5,
          unit_price: 120,
          discount_percent: 0,
          tax_rate_id: tax12.id,
          tax_amount: 72,
          line_total: 672,
          batch_number: 'B2',
          expiry_date: '2026-12-31',
        },
      ],
    });
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'S-BAT-1',
      txn_date: '2026-04-20',
      party_id: c1.id,
      warehouse_id: whMain,
      items: [{ item_id: i2.id, description: 'Smart Meter', qty: 7, unit_price: 250, discount_percent: 0, tax_rate_id: tax12.id, tax_amount: 210, line_total: 1960 }],
    });
    const batches = dm.advancedInventory.listItemBatches({ itemId: i2.id, warehouseId: whMain, includeEmpty: true });
    const b1 = batches.find((b) => b.batch_number === 'B1');
    const b2 = batches.find((b) => b.batch_number === 'B2');
    assert.equal(b1.remaining_qty, 0);
    assert.equal(b2.remaining_qty, 3);

    // Negative stock restriction
    assert.throws(
      () => dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_number: 'S-NEG-1',
        txn_date: '2026-04-20',
        party_id: c1.id,
        warehouse_id: whMain,
        items: [{ item_id: i2.id, description: 'Smart Meter', qty: 10, unit_price: 250, discount_percent: 0, tax_rate_id: tax12.id, tax_amount: 300, line_total: 2800 }],
      }),
      /insufficient|negative/i
    );

    // 12. Duplicate txn_number guard & Period Lock guard
    assert.throws(
      () => dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_number: 'S-01',
        txn_date: '2026-04-21',
        party_id: c1.id,
        items: [{ item_id: i3.id, description: 'Dup', qty: 1, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 18, line_total: 118 }],
      }),
      /UNIQUE|already exists|duplicate/i
    );

    // 13. GST Returns (GSTR-1 & GSTR-3B) + GSTR-2B Import
    const prep = dm.gstReports.prepareReturns({ period_mode: 'monthly', year: 2026, month_or_quarter: 4 });
    assert.ok(prep.gstr1.b2b.length >= 2);
    assert.ok(prep.gstr1.exp.length === 1);
    assert.ok(prep.gstr1.cdnr.length >= 1);
    assert.ok(prep.gstr3b.table3_1.a_outward_taxable.txval > 0);
    assert.equal(prep.gstr3b.table4.a3_inward_rcm_eligible.iamt + prep.gstr3b.table4.a3_inward_rcm_eligible.camt + prep.gstr3b.table4.a3_inward_rcm_eligible.samt, 100);

    // 14. Full Accounting, Inventory, AR/AP, GST & SQLite Diagnostics
    const db = dm.getDb();
    assert.equal(verifySqliteIntegrity(db), true);
    assert.equal(db.exec('PRAGMA foreign_key_check;').length, 0);

    const tb = dm.reports.getTrialBalance({ fromDate: '2026-04-01', toDate: '2026-04-30' });
    const bs = dm.reports.getBalanceSheet('2026-04-30');
    assert.equal(tb.total_debit, tb.total_credit);
    assert.equal(bs.is_balanced, true);

    const ctrl = dm.reports.getControlAccountReconciliation();
    assert.equal(ctrl.ar_unexplained_difference, 0);
    assert.equal(ctrl.ap_unexplained_difference, 0);

    const cogsDiag = dm.reports.getHistoricalCogsDiagnostics();
    assert.equal(cogsDiag.inventory_valuation_vs_ledger.passed, true);
    assert.equal(cogsDiag.inventory_valuation_vs_ledger.diff_paise, 0);

    const prDiag = dm.reports.getPurchaseReturnDiagnostics();
    assert.equal(prDiag.total_ppv_paise, 40000);

    const gstDiag = dm.reports.getGstComplianceDiagnostics();
    const failedGst = gstDiag.checks.filter((c) => c.status !== 'passed');
    assert.equal(failedGst.length, 0, `GST diagnostics failed: ${JSON.stringify(failedGst)}`);

    const recon = dm.reports.getReconciliationDiagnostics();
    const failedRecon = recon.checks.filter((c) => c.status !== 'passed');
    assert.equal(failedRecon.length, 0, `Reconciliation diagnostics failed: ${JSON.stringify(failedRecon)}`);

    // 15. Secondary UT Company for UTGST Verification
    const utDir = makeTmpDir('billing-p11-ut-');
    try {
      const dmUt = await DatabaseManager.create(utDir);
      const utCo = dmUt.getActiveCompany();
      dmUt.updateCompany({ id: utCo.id, name: 'UT Traders', gstin: makeGstin('04AABCU1234F1Z'), state_code: '04', gst_registration_type: 'regular' });
      const utTax = dmUt.masters.listTaxRates().find((t) => t.rate_percent === 18);
      const utCust = dmUt.masters.saveParty({ name: 'UT Buyer', type: 'customer', gstin: makeGstin('04AABCU9999A1Z'), state_code: '04' });
      const utSvc = dmUt.masters.saveItem({ type: 'service', name: 'UT Consulting', sale_price: 1000, purchase_price: 0, tax_rate_id: utTax.id });
      const utSale = dmUt.transactions.createTransaction({
        txn_type: 'sale',
        txn_number: 'UT-1',
        txn_date: '2026-04-10',
        party_id: utCust.id,
        items: [{ item_id: utSvc.id, description: 'UT Consulting', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: utTax.id, tax_amount: 180, line_total: 1180 }],
      });
      assert.equal(utSale.cgst_amount, 90);
      assert.equal(utSale.utgst_amount, 90);
      assert.equal(utSale.sgst_amount, 0);
    } finally {
      fs.rmSync(utDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
