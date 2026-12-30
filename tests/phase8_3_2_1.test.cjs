const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const {
  calculateCessPaise,
  computeGstinCheckDigit,
  validateExportSupply,
} = require('../dist-electron/shared/gst');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function getAccBal(dm, code) {
  const tb = dm.reports.getTrialBalance({ fromDate: '2026-04-01', toDate: '2027-03-31' });
  const row = tb.rows.find((r) => r.code === code);
  if (!row) return 0;
  return row.normal_balance === 'debit'
    ? Math.round((row.closing_debit - row.closing_credit) * 100) / 100
    : Math.round((row.closing_credit - row.closing_debit) * 100) / 100;
}

test('Phase 8.3.2.1: Audit Hardening — Sec 34 Notes, RCM Clearing Timing, Cess Isolation, Export Services & Diagnostics', async () => {
  const tmpDir = makeTmpDir('billing-p8321-');
  try {
    let dm = await DatabaseManager.create(tmpDir);
    const active = dm.getActiveCompany();
    const gstin = '29AABCU9603R1Z' + computeGstinCheckDigit('29AABCU9603R1Z');
    dm.updateCompany({
      id: active.id,
      gst_registration_type: 'regular',
      gstin,
      state_code: '29',
    });

    const cust = dm.masters.saveParty({ name: 'Audit Customer', type: 'customer', state_code: '29' });
    const supp = dm.masters.saveParty({ name: 'Audit Supplier', type: 'supplier', state_code: '29' });
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const item = dm.masters.saveItem({
      type: 'product',
      name: 'Cess Product',
      sale_price: 1000,
      purchase_price: 500,
      tax_rate_id: tax18.id,
      cess_mode: 'both',
      cess_rate_percent: 12,
      cess_per_unit: 5,
      opening_stock: 0,
    });

    // Purchase 10 units to establish WAC = 500
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: supp.id,
      items: [{
        item_id: item.id,
        description: 'Cess Product',
        qty: 10,
        unit_price: 500,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 900,
        cess_amount: 650,
        line_total: 6550,
      }],
    });

    // Sale 2 units = 2000 + 360 GST + 250 Cess = 2610
    const sale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-02',
      party_id: cust.id,
      items: [{
        item_id: item.id,
        description: 'Cess Product',
        qty: 2,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 360,
        cess_amount: 250,
        line_total: 2610,
      }],
    });

    // 1. Commercial Credit Note (no GST adjustment) rejects tax > 0
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'credit_note',
        txn_date: '2026-12-03',
        party_id: cust.id,
        note_direction: 'sale',
        note_reason: 'price_correction',
        credit_note_tax_mode: 'commercial_no_tax',
        original_txn_id: sale.id,
        items: [{ item_id: item.id, description: 'Commercial Discount', qty: 1, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 18, line_total: 118 }],
      });
    }, /Commercial credit notes/i);

    const commCn = dm.transactions.createTransaction({
      txn_type: 'credit_note',
      txn_date: '2026-12-03',
      party_id: cust.id,
      note_direction: 'sale',
      note_reason: 'price_correction',
      credit_note_tax_mode: 'commercial_no_tax',
      original_txn_id: sale.id,
      items: [{ item_id: item.id, description: 'Commercial Discount', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 500 }],
    });
    assert.equal(commCn.credit_note_tax_mode, 'commercial_no_tax');
    // Output GST & Output Cess unchanged
    assert.equal(getAccBal(dm, '2310'), 250);

    // 2. Multiple partial GST credit notes against same invoice + cumulative over-credit guard
    const partialCn = dm.transactions.createTransaction({
      txn_type: 'credit_note',
      txn_date: '2026-12-04',
      party_id: cust.id,
      note_direction: 'sale',
      note_reason: 'goods_return',
      credit_note_tax_mode: 'gst_tax_adjust',
      tax_incidence_not_passed: true,
      affect_inventory: true,
      original_txn_id: sale.id,
      items: [{ item_id: item.id, description: 'Return 1 unit', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, cess_amount: 125, line_total: 1305 }],
    });
    assert.equal(partialCn.original_txn_id, sale.id);
    // 500 + 1305 = 1805 credited so far out of 2610. Adding 900 (total 2705 > 2610) must fail!
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'credit_note',
        txn_date: '2026-12-04',
        party_id: cust.id,
        note_direction: 'sale',
        note_reason: 'price_correction',
        credit_note_tax_mode: 'commercial_no_tax',
        original_txn_id: sale.id,
        items: [{ item_id: null, description: 'Over-credit', qty: 1, unit_price: 900, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 900 }],
      });
    }, /exceeds original/i);

    // 3. Note against cancelled invoice is rejected
    const cancelledSale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-05',
      party_id: cust.id,
      items: [{ item_id: item.id, description: 'Cancelled Sale', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 1000 }],
    });
    dm.transactions.cancelTransaction(cancelledSale.id, 'Test cancel');
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'credit_note',
        txn_date: '2026-12-05',
        party_id: cust.id,
        note_direction: 'sale',
        original_txn_id: cancelledSale.id,
        items: [{ item_id: null, description: 'After cancel', qty: 1, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 100 }],
      });
    }, /cancelled document/i);

    // 4. RCM ITC Clearing stays pending until cash settlement, then releases proportionally
    const svc = dm.masters.saveItem({ type: 'service', name: 'Legal Advisory', sale_price: 0, purchase_price: 2000, tax_rate_id: tax18.id });
    const rcmBill = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-06',
      party_id: supp.id,
      is_rcm: true,
      rcm_rule_code: 'RCM-LEGAL-18',
      rcm_itc_eligible: true,
      items: [{ item_id: svc.id, description: 'Legal Advisory', qty: 1, unit_price: 2000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 360, line_total: 2360 }],
    });
    assert.equal(getAccBal(dm, '2320'), 360); // RCM GST Payable
    assert.equal(getAccBal(dm, '1320'), 360); // RCM ITC Clearing pending cash payment!
    const inputGstBefore = getAccBal(dm, '1300');

    const cashAccId = dm.journal.getAccountIdByName('Cash in Hand');
    // Partial RCM settlement (200 out of 360)
    dm.transactions.settleRcmLiability({
      transaction_id: rcmBill.id,
      payment_date: '2026-12-07',
      account_id: cashAccId,
      amount: 200,
      reference_no: 'CHALLAN-PART-1',
    });
    assert.equal(getAccBal(dm, '2320'), 160);
    assert.equal(getAccBal(dm, '1320'), 160);
    assert.equal(getAccBal(dm, '1300'), inputGstBefore + 200);

    // Remaining RCM settlement (160)
    dm.transactions.settleRcmLiability({
      transaction_id: rcmBill.id,
      payment_date: '2026-12-08',
      account_id: cashAccId,
      amount: 160,
      reference_no: 'CHALLAN-PART-2',
    });
    assert.equal(getAccBal(dm, '2320'), 0);
    assert.equal(getAccBal(dm, '1320'), 0);
    assert.equal(getAccBal(dm, '1300'), inputGstBefore + 360);

    // 5. Cess fractional quantity rounding
    assert.equal(calculateCessPaise({ qtyMilli: 1250, taxablePaise: 10000, cessMode: 'per_unit', cessPerUnitPaise: 333 }), 416);

    // 6. Export of Services statutory conditions (Sec. 2(6) IGST Act)
    assert.equal(
      validateExportSupply({
        exportType: 'export_services',
        exportGstMode: 'lut_bond',
        recipientCountry: 'United States',
        exchangeRate: 84,
        notDistinctPerson: false,
      }).valid,
      false
    );
    assert.equal(
      validateExportSupply({
        exportType: 'export_services',
        exportGstMode: 'lut_bond',
        recipientCountry: 'United States',
        exchangeRate: 0,
        notDistinctPerson: true,
      }).valid,
      false
    );

    // 7. GST Compliance Diagnostics + Core Diagnostics + DB integrity
    const gstDiag = dm.reports.getGstComplianceDiagnostics();
    assert.equal(gstDiag.overall_status, 'passed', JSON.stringify(gstDiag.checks));
    assert.equal(gstDiag.checks.length, 10);

    const coreDiag = dm.reports.getReconciliationDiagnostics();
    assert.equal(coreDiag.overall_status, 'passed', JSON.stringify(coreDiag.checks));

    // Persistence across restart
    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    const reloadedCn = dm.transactions.getTransactionDetail(commCn.id);
    assert.equal(reloadedCn.credit_note_tax_mode, 'commercial_no_tax');
    assert.equal(reloadedCn.original_txn_id, sale.id);
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
