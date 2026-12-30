const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const {
  computeGstinCheckDigit,
  evaluateSection34Eligibility,
} = require('../dist-electron/shared/gst');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function getAccBal(dm, code) {
  const tb = dm.reports.getTrialBalance({ fromDate: '2025-04-01', toDate: '2027-03-31' });
  const row = tb.rows.find((r) => r.code === code);
  if (!row) return 0;
  return row.normal_balance === 'debit'
    ? Math.round((row.closing_debit - row.closing_credit) * 100) / 100
    : Math.round((row.closing_credit - row.closing_debit) * 100) / 100;
}

test('Phase 8.3.2.2: RCM Supplier vs Govt Payment, Settlement Reversal, Sec 34 (2025 & 2026), Note Limits & Diagnostics', async () => {
  const tmpDir = makeTmpDir('billing-p8322-');
  try {
    let dm = await DatabaseManager.create(tmpDir);
    const active = dm.getActiveCompany();
    const compGstin = '29AABCU9603R1Z' + computeGstinCheckDigit('29AABCU9603R1Z');
    dm.updateCompany({
      id: active.id,
      gst_registration_type: 'regular',
      gstin: compGstin,
      state_code: '29',
    });

    const regCustGstin = '29AAACR5055K1Z' + computeGstinCheckDigit('29AAACR5055K1Z');
    const regCust = dm.masters.saveParty({
      name: 'Registered Buyer',
      type: 'customer',
      state_code: '29',
      gstin: regCustGstin,
    });
    const unregCust = dm.masters.saveParty({
      name: 'Unregistered Buyer',
      type: 'customer',
      state_code: '29',
    });
    const supp = dm.masters.saveParty({
      name: 'GTA Vendor',
      type: 'supplier',
      state_code: '29',
    });
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const svc = dm.masters.saveItem({
      type: 'service',
      name: 'GTA Transport',
      sale_price: 0,
      purchase_price: 2000,
      tax_rate_id: tax18.id,
    });
    const cessProd = dm.masters.saveItem({
      type: 'product',
      name: 'Luxury Beverage',
      sale_price: 1000,
      purchase_price: 500,
      tax_rate_id: tax18.id,
      cess_mode: 'percent',
      cess_rate_percent: 10,
      opening_stock: 0,
    });

    // Purchase 10 units to establish stock
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-11-01',
      party_id: supp.id,
      items: [{
        item_id: cessProd.id,
        description: 'Luxury Beverage',
        qty: 10,
        unit_price: 500,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 900,
        cess_amount: 500,
        line_total: 6400,
      }],
    });

    // 1. RCM bill: 2000 taxable + 360 GST + 200 Cess
    const rcmBill = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-11-05',
      party_id: supp.id,
      is_rcm: true,
      rcm_rule_code: 'RCM-GTA-5',
      rcm_itc_eligible: true,
      items: [{
        item_id: svc.id,
        description: 'GTA Transport',
        qty: 1,
        unit_price: 2000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 360,
        cess_amount: 200,
        line_total: 2560,
      }],
    });
    assert.equal(rcmBill.balance_due, 2000);
    assert.equal(getAccBal(dm, '2320'), 560);
    assert.equal(getAccBal(dm, '1320'), 560);

    // Supplier invoice payment (2000) does NOT release RCM ITC or reduce RCM GST Payable
    const cashAccId = dm.journal.getAccountIdByName('Cash in Hand');
    const inputGstId = dm.journal.getAccountIdByName('Input GST Credit');
    const gstBeforeSuppPay = getAccBal(dm, '1300');
    const cessBeforeSuppPay = getAccBal(dm, '1310');

    dm.payments.recordPayment({
      direction: 'out',
      party_id: supp.id,
      payment_date: '2026-11-06',
      payment_mode: 'cash',
      account_id: cashAccId,
      amount: 2000,
      allocations: [{ transaction_id: rcmBill.id, allocated_amount: 2000 }],
    });
    assert.equal(dm.transactions.getTransactionDetail(rcmBill.id).balance_due, 0);
    assert.equal(getAccBal(dm, '2320'), 560);
    assert.equal(getAccBal(dm, '1320'), 560);
    assert.equal(getAccBal(dm, '1300'), gstBeforeSuppPay);
    assert.equal(getAccBal(dm, '1310'), cessBeforeSuppPay);

    // 4. RCM government payment CANNOT use Input GST Credit (Sec. 49(4))
    assert.throws(() => {
      dm.transactions.settleRcmLiability({
        transaction_id: rcmBill.id,
        payment_date: '2026-11-07',
        account_id: inputGstId,
        amount: 280,
        reference_no: 'BAD-ITC',
      });
    }, /Cash or an active Bank account/i);

    // 2 & 3. Partial RCM government payment (280 of 560) releases proportional ITC (180 GST, 100 Cess)
    dm.transactions.settleRcmLiability({
      transaction_id: rcmBill.id,
      payment_date: '2026-11-07',
      account_id: cashAccId,
      amount: 280,
      reference_no: 'PMT03-001',
    });
    assert.equal(getAccBal(dm, '2320'), 280);
    assert.equal(getAccBal(dm, '1320'), 280);
    assert.equal(getAccBal(dm, '1300'), gstBeforeSuppPay + 180);
    assert.equal(getAccBal(dm, '1310'), cessBeforeSuppPay + 100);

    // 6. Duplicate government payment reference rejected
    assert.throws(() => {
      dm.transactions.settleRcmLiability({
        transaction_id: rcmBill.id,
        payment_date: '2026-11-08',
        account_id: cashAccId,
        amount: 100,
        reference_no: 'PMT03-001',
      });
    }, /Duplicate RCM government payment reference/i);

    // 5. Reversing RCM government payment reverses both RCM GST Payable reduction and ITC release
    const settlements = dm.transactions.listRcmSettlements(rcmBill.id);
    assert.equal(settlements.length, 1);
    dm.transactions.reverseRcmSettlement(settlements[0].id, 'Challan bounced');
    assert.equal(getAccBal(dm, '2320'), 560);
    assert.equal(getAccBal(dm, '1320'), 560);
    assert.equal(getAccBal(dm, '1300'), gstBeforeSuppPay);
    assert.equal(getAccBal(dm, '1310'), cessBeforeSuppPay);

    // Re-settle cleanly after reversal
    dm.transactions.settleRcmLiability({
      transaction_id: rcmBill.id,
      payment_date: '2026-11-09',
      account_id: cashAccId,
      amount: 560,
      reference_no: 'PMT03-002',
    });
    assert.equal(getAccBal(dm, '2320'), 0);
    assert.equal(getAccBal(dm, '1320'), 0);

    // 7, 8, 9, 10. Section 34 (2025 & 2026 rules)
    // Date-aware unit check: post_sale_discount ineligible before 2026-11-01, eligible on/after 2026-11-01
    assert.equal(
      evaluateSection34Eligibility({
        noteDate: '2026-10-15',
        noteReason: 'post_sale_discount',
        creditNoteTaxMode: 'gst_tax_adjust',
        recipientRegistered: true,
        recipientItcReversed: true,
      }).eligible,
      false
    );
    assert.equal(
      evaluateSection34Eligibility({
        noteDate: '2026-11-15',
        noteReason: 'post_sale_discount',
        creditNoteTaxMode: 'gst_tax_adjust',
        recipientRegistered: true,
        recipientItcReversed: true,
      }).eligible,
      true
    );

    const regSale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-11-10',
      party_id: regCust.id,
      items: [{
        item_id: cessProd.id,
        description: 'Luxury Beverage',
        qty: 4,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 720,
        cess_amount: 400,
        line_total: 5120,
      }],
    });

    // Registered recipient with unconfirmed ITC reversal CANNOT reduce output tax
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'credit_note',
        txn_date: '2026-11-12',
        party_id: regCust.id,
        note_direction: 'sale',
        note_reason: 'post_sale_discount',
        credit_note_tax_mode: 'gst_tax_adjust',
        original_txn_id: regSale.id,
        recipient_itc_reversed: false,
        items: [{ item_id: cessProd.id, description: 'Discount', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 90, cess_amount: 50, line_total: 640 }],
      });
    }, /reverse attributable ITC/i);

    // Eligible post-sale discount CN after 2026-11-01 with documented ITC reversal
    const eligCn = dm.transactions.createTransaction({
      txn_type: 'credit_note',
      txn_date: '2026-11-12',
      party_id: regCust.id,
      note_direction: 'sale',
      note_reason: 'post_sale_discount',
      credit_note_tax_mode: 'gst_tax_adjust',
      original_txn_id: regSale.id,
      recipient_itc_reversed: true,
      itc_reversal_ref: 'IMS-2026-991',
      items: [{ item_id: cessProd.id, description: 'Year-end Discount', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, cess_amount: 100, line_total: 1280 }],
    });
    assert.equal(eligCn.sec34_rule_version, 'FA2026_2026_11_01');
    assert.equal(eligCn.output_tax_adj_eligible, true);
    assert.equal(eligCn.itc_reversal_ref, 'IMS-2026-991');

    // Unregistered recipient requires tax_incidence_not_passed
    const unregSale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-11-10',
      party_id: unregCust.id,
      items: [{ item_id: cessProd.id, description: 'Unreg Sale', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, cess_amount: 100, line_total: 1280 }],
    });
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'credit_note',
        txn_date: '2026-11-12',
        party_id: unregCust.id,
        note_direction: 'sale',
        note_reason: 'goods_return',
        credit_note_tax_mode: 'gst_tax_adjust',
        original_txn_id: unregSale.id,
        tax_incidence_not_passed: false,
        items: [{ item_id: cessProd.id, description: 'Return', qty: 1, unit_price: 1000, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 180, cess_amount: 100, line_total: 1280 }],
      });
    }, /tax incidence/i);

    // 11. Cumulative partial-note limits by GST and Cess independently
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'credit_note',
        txn_date: '2026-11-15',
        party_id: regCust.id,
        note_direction: 'sale',
        note_reason: 'tax_adjustment',
        credit_note_tax_mode: 'gst_tax_adjust',
        original_txn_id: regSale.id,
        recipient_itc_reversed: true,
        items: [{ item_id: null, description: 'Excess Cess', qty: 1, unit_price: 100, discount_percent: 0, tax_rate_id: null, tax_amount: 0, cess_amount: 350, line_total: 450 }],
      });
    }, /exceeds original Cess/i);

    // 12 & 13. Commercial CN & Purchase-side / Sales-side note reversals
    const commCn = dm.transactions.createTransaction({
      txn_type: 'credit_note',
      txn_date: '2026-11-16',
      party_id: regCust.id,
      note_direction: 'sale',
      note_reason: 'price_correction',
      credit_note_tax_mode: 'commercial_no_tax',
      original_txn_id: regSale.id,
      items: [{ item_id: null, description: 'Commercial Rebate', qty: 1, unit_price: 200, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 200 }],
    });
    assert.equal(commCn.output_tax_adj_eligible, false);

    const purDn = dm.transactions.createTransaction({
      txn_type: 'debit_note',
      txn_date: '2026-11-16',
      party_id: supp.id,
      note_direction: 'purchase',
      note_reason: 'price_correction',
      items: [{ item_id: null, description: 'Extra freight', qty: 1, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 18, line_total: 118 }],
    });
    dm.transactions.cancelTransaction(purDn.id, 'Entered in error');
    dm.transactions.cancelTransaction(commCn.id, 'Withdrawn');

    // 14. Restart persistence & full diagnostics
    const gstDiag = dm.reports.getGstComplianceDiagnostics();
    assert.equal(gstDiag.overall_status, 'passed', JSON.stringify(gstDiag.checks));
    assert.equal(gstDiag.checks.length, 10);
    const coreDiag = dm.reports.getReconciliationDiagnostics();
    assert.equal(coreDiag.overall_status, 'passed', JSON.stringify(coreDiag.checks));

    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    const reloaded = dm.transactions.getTransactionDetail(eligCn.id);
    assert.equal(reloaded.sec34_rule_version, 'FA2026_2026_11_01');
    assert.equal(reloaded.recipient_itc_reversed, true);
    assert.equal(reloaded.itc_reversal_ref, 'IMS-2026-991');
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
