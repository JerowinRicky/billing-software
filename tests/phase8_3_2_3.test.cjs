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

function getAccBal(dm, code) {
  const tb = dm.reports.getTrialBalance({ fromDate: '2026-04-01', toDate: '2027-03-31' });
  const row = tb.rows.find((r) => r.code === code);
  if (!row) return 0;
  return row.normal_balance === 'debit'
    ? Math.round((row.closing_debit - row.closing_credit) * 100) / 100
    : Math.round((row.closing_credit - row.closing_debit) * 100) / 100;
}

test('Phase 8.3.2.3: GST Electronic Cash Ledger Deposits, Offsets, Reversals & RCM ITC Recognition', async () => {
  const tmpDir = makeTmpDir('billing-p8323-');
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

    const kaSupp = dm.masters.saveParty({ name: 'KA GTA Vendor', type: 'supplier', state_code: '29' });
    const mhSupp = dm.masters.saveParty({ name: 'MH Legal Vendor', type: 'supplier', state_code: '27' });
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    assert.ok(tax18);

    const svc = dm.masters.saveItem({
      type: 'service',
      name: 'GTA / Legal Service',
      sale_price: 0,
      purchase_price: 2000,
      tax_rate_id: tax18.id,
    });

    // Intra-state eligible RCM bill: 2000 taxable + 360 GST (180 CGST + 180 SGST) + 100 Cess
    const intraRcm = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: kaSupp.id,
      is_rcm: true,
      rcm_rule_code: 'RCM-GTA-5',
      rcm_itc_eligible: true,
      items: [{
        item_id: svc.id,
        description: 'GTA Service',
        qty: 1,
        unit_price: 2000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 360,
        cess_amount: 100,
        line_total: 2460,
      }],
    });

    // Inter-state INELIGIBLE RCM bill: 1000 taxable + 180 IGST
    const ineligRcm = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: mhSupp.id,
      place_of_supply_state_code: '29',
      pos_override_reason: 'Service consumed in KA',
      is_rcm: true,
      rcm_rule_code: 'RCM-INELIG-18',
      rcm_itc_eligible: false,
      items: [{
        item_id: svc.id,
        description: 'Blocked RCM Service',
        qty: 1,
        unit_price: 1000,
        discount_percent: 0,
        tax_rate_id: tax18.id,
        tax_amount: 180,
        igst_amount: 180,
        line_total: 1180,
      }],
    });

    const cashAccId = dm.journal.getAccountIdByName('Cash in Hand');

    // 3. Supplier payment does NOT affect GST Electronic Cash Ledger or RCM ITC
    const gstItc0 = getAccBal(dm, '1300');
    const cessItc0 = getAccBal(dm, '1310');
    dm.payments.recordPayment({
      direction: 'out',
      party_id: kaSupp.id,
      payment_date: '2026-12-02',
      payment_mode: 'cash',
      account_id: cashAccId,
      amount: 2000,
      allocations: [{ transaction_id: intraRcm.id, allocated_amount: 2000 }],
    });
    assert.equal(getAccBal(dm, '1330'), 0);
    assert.equal(getAccBal(dm, '1300'), gstItc0);

    // 1, 2, 5. Bank/Cash deposit increases GST Electronic Cash Ledger, does NOT reduce RCM GST Payable or release ITC
    const dep1 = dm.transactions.depositGstCashLedger({
      deposit_date: '2026-12-03',
      account_id: cashAccId,
      challan_no: 'PMT06-2026-001',
      cin: 'CIN-99887766',
      tax_period: '2026-12',
      cgst_amount: 180,
      sgst_amount: 180,
      cess_amount: 100,
    });
    assert.equal(dep1.total_amount, 460);
    assert.equal(getAccBal(dm, '1330'), 460); // GST Electronic Cash Ledger funded
    assert.equal(getAccBal(dm, '2320'), 640); // RCM GST Payable unchanged (460 + 180)
    assert.equal(getAccBal(dm, '1320'), 460); // RCM ITC Clearing still pending
    assert.equal(getAccBal(dm, '1300'), gstItc0); // No ITC released on deposit alone!

    // 10. Duplicate challan / CIN rejected
    assert.throws(() => {
      dm.transactions.depositGstCashLedger({
        deposit_date: '2026-12-03',
        account_id: cashAccId,
        challan_no: 'PMT06-2026-001',
        cgst_amount: 50,
      });
    }, /Duplicate challan/i);

    // 11. Deposit reversal BEFORE utilization works cleanly
    const depUnused = dm.transactions.depositGstCashLedger({
      deposit_date: '2026-12-03',
      account_id: cashAccId,
      challan_no: 'PMT06-UNUSED',
      igst_amount: 50,
    });
    assert.equal(getAccBal(dm, '1330'), 510);
    dm.transactions.reverseGstCashDeposit(depUnused.id, 'Deposited by mistake');
    assert.equal(getAccBal(dm, '1330'), 460);

    // 9. Offset cannot exceed available cash-ledger balance for required tax head (IGST = 0)
    assert.throws(() => {
      dm.transactions.offsetRcmLiability({
        transaction_id: ineligRcm.id,
        offset_date: '2026-12-04',
        tax_period: '2026-12',
        amount: 180,
        reference_no: 'GSTR3B-DEC-INELIG',
      });
    }, /Insufficient GST Electronic Cash Ledger balance for IGST/i);

    // 4, 6, 8. Partial offset (230 of 460) reduces cash ledger & RCM payable and releases proportional ITC (Sec 16(2)(c))
    dm.transactions.offsetRcmLiability({
      transaction_id: intraRcm.id,
      offset_date: '2026-12-05',
      tax_period: '2026-12',
      amount: 230,
      reference_no: 'GSTR3B-DEC-P1',
    });
    assert.equal(getAccBal(dm, '1330'), 230);
    assert.equal(getAccBal(dm, '2320'), 410);
    assert.equal(getAccBal(dm, '1320'), 230);
    assert.equal(getAccBal(dm, '1300'), gstItc0 + 180);
    assert.equal(getAccBal(dm, '1310'), cessItc0 + 50);

    // 10. Duplicate offset reference rejected
    assert.throws(() => {
      dm.transactions.offsetRcmLiability({
        transaction_id: intraRcm.id,
        offset_date: '2026-12-05',
        amount: 100,
        reference_no: 'GSTR3B-DEC-P1',
      });
    }, /Duplicate RCM offset reference/i);

    // 12. Deposit reversal BLOCKED after utilization
    assert.throws(() => {
      dm.transactions.reverseGstCashDeposit(dep1.id, 'Attempted after offset');
    }, /already been utilized/i);

    // 13. Offset reversal restores cash ledger, restores RCM payable, and reverses related ITC
    const offsets = dm.transactions.listRcmSettlements(intraRcm.id);
    assert.equal(offsets.length, 1);
    dm.transactions.reverseRcmSettlement(offsets[0].id, 'Corrected GSTR-3B');
    assert.equal(getAccBal(dm, '1330'), 460);
    assert.equal(getAccBal(dm, '2320'), 640);
    assert.equal(getAccBal(dm, '1320'), 460);
    assert.equal(getAccBal(dm, '1300'), gstItc0);
    assert.equal(getAccBal(dm, '1310'), cessItc0);

    // Full offset on intraRcm + deposit & offset on ineligible RCM (7: ineligible ITC remains unavailable!)
    dm.transactions.offsetRcmLiability({
      transaction_id: intraRcm.id,
      offset_date: '2026-12-06',
      tax_period: '2026-12',
      amount: 460,
      reference_no: 'GSTR3B-DEC-FULL',
    });
    dm.transactions.depositGstCashLedger({
      deposit_date: '2026-12-06',
      account_id: cashAccId,
      challan_no: 'PMT06-2026-002',
      tax_period: '2026-12',
      igst_amount: 180,
    });
    dm.transactions.offsetRcmLiability({
      transaction_id: ineligRcm.id,
      offset_date: '2026-12-06',
      tax_period: '2026-12',
      amount: 180,
      reference_no: 'GSTR3B-DEC-INELIG-OK',
    });
    assert.equal(getAccBal(dm, '1330'), 0);
    assert.equal(getAccBal(dm, '2320'), 0);
    assert.equal(getAccBal(dm, '1320'), 0);
    // Input GST Credit increased ONLY by eligible 360, NOT ineligible 180
    assert.equal(getAccBal(dm, '1300'), gstItc0 + 360);
    assert.equal(getAccBal(dm, '1310'), cessItc0 + 100);

    // 14 & 15. Diagnostics & restart persistence
    const gstDiag = dm.reports.getGstComplianceDiagnostics();
    assert.equal(gstDiag.overall_status, 'passed', JSON.stringify(gstDiag.checks));
    assert.equal(gstDiag.checks.length, 10);
    const coreDiag = dm.reports.getReconciliationDiagnostics();
    assert.equal(coreDiag.overall_status, 'passed', JSON.stringify(coreDiag.checks));

    dm.close();
    dm = await DatabaseManager.create(tmpDir);
    const bal = dm.transactions.getGstCashLedgerBalance();
    assert.equal(bal.total, 0);
    const deps = dm.transactions.listGstCashDeposits();
    assert.equal(deps.length, 3);
    dm.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
