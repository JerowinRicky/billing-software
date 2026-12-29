const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const {
  calculateGstInvoice,
  computeGstinCheckDigit,
  validateGstin,
  validateHsnSac,
} = require('../dist-electron/shared/gst');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.3.1: GSTIN validation, Tax Calculation Engine (CGST/SGST/UTGST/IGST), Classifications, Returns & Persistence', async () => {
  // 1-4. GSTIN Format, State Code & Checksum Validation
  const prefix14 = '29AABCU9603R1Z';
  const validGstin = prefix14 + computeGstinCheckDigit(prefix14);
  const resValid = validateGstin(validGstin);
  assert.equal(resValid.valid, true);
  assert.equal(resValid.stateCode, '29');
  assert.equal(resValid.stateName, 'Karnataka');
  assert.equal(resValid.formatOnly, true);

  assert.equal(validateGstin('INVALID').valid, false);
  assert.equal(validateGstin('99AABCU9603R1Z0').valid, false);
  const badCheck = prefix14 + (validGstin[14] === '0' ? '1' : '0');
  assert.equal(validateGstin(badCheck).valid, false);

  // HSN/SAC validation
  assert.equal(validateHsnSac('8471', 'product').valid, true);
  assert.equal(validateHsnSac('998314', 'service').valid, true);
  assert.equal(validateHsnSac('1234', 'service').valid, false);

  // 5-15 & 18. Tax Engine (CGST/SGST, IGST, UTGST, Inclusive, Exclusive, Multi-rate, Line & Invoice Discounts, Classifications, Paise Rounding)
  // Intra-state CGST + SGST (29 -> 29) with multi-rate + line discount + invoice discount
  const intra = calculateGstInvoice({
    supplierStateCode: '29',
    placeOfSupplyStateCode: '29',
    registrationType: 'regular',
    invoiceDiscountPaise: 1000, // Rs 10 proportional
    lines: [
      { qtyMilli: 1000, unitPricePaise: 10000, discountPercent: 10, taxRatePercent: 18, taxMode: 'without_tax', taxClassification: 'taxable' }, // 9000 net
      { qtyMilli: 1000, unitPricePaise: 10000, discountPercent: 0, taxRatePercent: 5, taxMode: 'without_tax', taxClassification: 'taxable' }, // 10000 net
      { qtyMilli: 1000, unitPricePaise: 5000, discountPercent: 0, taxRatePercent: 18, taxMode: 'without_tax', taxClassification: 'exempt' },
      { qtyMilli: 1000, unitPricePaise: 5000, discountPercent: 0, taxRatePercent: 18, taxMode: 'without_tax', taxClassification: 'nil_rated' },
      { qtyMilli: 1000, unitPricePaise: 5000, discountPercent: 0, taxRatePercent: 18, taxMode: 'without_tax', taxClassification: 'non_gst' },
      { qtyMilli: 1000, unitPricePaise: 5000, discountPercent: 0, taxRatePercent: 18, taxMode: 'without_tax', taxClassification: 'zero_rated' },
    ],
  });
  assert.equal(intra.supplyType, 'intra_state');
  assert.equal(intra.taxScheme, 'cgst_sgst');
  assert.equal(intra.lines[2].taxPaise, 0);
  assert.equal(intra.lines[3].taxPaise, 0);
  assert.equal(intra.lines[4].taxPaise, 0);
  assert.equal(intra.lines[5].taxPaise, 0);
  assert.equal(intra.lines.reduce((s, l) => s + l.invoiceDiscountPaise, 0), 1000);
  assert.equal(intra.cgstPaise + intra.sgstPaise, intra.taxTotalPaise);
  assert.equal(intra.igstPaise, 0);

  // Inter-state IGST (29 -> 27)
  const inter = calculateGstInvoice({
    supplierStateCode: '29',
    placeOfSupplyStateCode: '27',
    registrationType: 'regular',
    lines: [{ qtyMilli: 1000, unitPricePaise: 10000, discountPercent: 0, taxRatePercent: 18, taxMode: 'without_tax' }],
  });
  assert.equal(inter.supplyType, 'inter_state');
  assert.equal(inter.igstPaise, 1800);
  assert.equal(inter.cgstPaise, 0);
  assert.equal(inter.sgstPaise, 0);

  // UTGST (04 Chandigarh -> 04 Chandigarh)
  const ut = calculateGstInvoice({
    supplierStateCode: '04',
    placeOfSupplyStateCode: '04',
    registrationType: 'regular',
    lines: [{ qtyMilli: 1000, unitPricePaise: 10100, discountPercent: 0, taxRatePercent: 5, taxMode: 'without_tax' }], // tax = 505 paise -> 252 + 253
  });
  assert.equal(ut.taxScheme, 'cgst_utgst');
  assert.equal(ut.cgstPaise, 252);
  assert.equal(ut.utgstPaise, 253);
  assert.equal(ut.sgstPaise, 0);

  // Tax-inclusive calculation (11800 paise @ 18% -> 10000 taxable + 1800 tax)
  const incl = calculateGstInvoice({
    supplierStateCode: '29',
    placeOfSupplyStateCode: '29',
    registrationType: 'regular',
    lines: [{ qtyMilli: 1000, unitPricePaise: 11800, discountPercent: 0, taxRatePercent: 18, taxMode: 'with_tax' }],
  });
  assert.equal(incl.taxableTotalPaise, 10000);
  assert.equal(incl.taxTotalPaise, 1800);
  assert.equal(incl.grandTotalPaise, 11800);

  // 16-17 & 19-20. Database Integration: Company GST config, Sales, Purchase, Sales Return, Purchase Return, Tax Ledgers & Restart
  const tmp = makeTmpDir('billing-p831-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const active = dm.getActiveCompany();
    dm.updateCompany({
      id: active.id,
      gst_registration_type: 'regular',
      gstin: validGstin,
      state_code: '29',
      registered_name: 'VyaparFlow Test Legal Co',
    });

    const custInter = dm.masters.saveParty({ name: 'MH Customer', type: 'customer', state_code: '27' });
    const suppIntra = dm.masters.saveParty({ name: 'KA Supplier', type: 'supplier', state_code: '29' });
    const rates = dm.masters.listTaxRates();
    const gst18 = rates.find((r) => r.rate_percent === 18);

    const prod = dm.masters.saveItem({
      type: 'product',
      name: 'Laptop',
      hsn_sac: '8471',
      sale_price: 10000,
      purchase_price: 6000,
      tax_rate_id: gst18.id,
      tax_classification: 'taxable',
      opening_stock: 10,
    });
    const exemptItem = dm.masters.saveItem({
      type: 'product',
      name: 'Printed Book',
      hsn_sac: '4901',
      sale_price: 500,
      purchase_price: 300,
      tax_classification: 'exempt',
      opening_stock: 10,
    });

    // Purchase (intra-state 29 -> 29, 18% GST on 6000 = 1080 -> CGST 540 + SGST 540)
    const pur = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-01',
      party_id: suppIntra.id,
      place_of_supply_state_code: '29',
      items: [{ item_id: prod.id, description: 'Laptop', qty: 1, unit_price: 6000, discount_percent: 0, tax_rate_id: gst18.id, tax_amount: 1080, line_total: 7080 }],
    });
    assert.equal(pur.cgst_amount, 540);
    assert.equal(pur.sgst_amount, 540);
    assert.equal(pur.igst_amount, 0);

    // Purchase Return (540 + 540 reversed)
    const purRet = dm.transactions.createTransaction({
      txn_type: 'purchase_return',
      txn_date: '2026-12-02',
      party_id: suppIntra.id,
      place_of_supply_state_code: '29',
      items: [{ item_id: prod.id, description: 'Laptop', qty: 1, unit_price: 6000, discount_percent: 0, tax_rate_id: gst18.id, tax_amount: 1080, line_total: 7080 }],
    });
    assert.equal(purRet.cgst_amount, 540);

    // Inter-state Sale (29 -> 27, IGST 1800 + Exempt Book 0)
    const sale = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-03',
      party_id: custInter.id,
      place_of_supply_state_code: '27',
      items: [
        { item_id: prod.id, description: 'Laptop', qty: 1, unit_price: 10000, discount_percent: 0, tax_rate_id: gst18.id, tax_amount: 1800, line_total: 11800, tax_classification: 'taxable' },
        { item_id: exemptItem.id, description: 'Printed Book', qty: 1, unit_price: 500, discount_percent: 0, tax_rate_id: null, tax_amount: 0, line_total: 500, tax_classification: 'exempt' },
      ],
    });
    assert.equal(sale.supply_type, 'inter_state');
    assert.equal(sale.igst_amount, 1800);
    assert.equal(sale.items[1].tax_classification, 'exempt');

    // Linked Sales Return (half qty -> IGST 900)
    const saleRet = dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_date: '2026-12-04',
      party_id: custInter.id,
      place_of_supply_state_code: '27',
      items: [
        { item_id: prod.id, description: 'Laptop', qty: 0.5, unit_price: 10000, discount_percent: 0, tax_rate_id: gst18.id, tax_amount: 900, line_total: 5900 },
      ],
      source_links: [{ line_index: 0, parent_txn_id: sale.id, parent_item_id: sale.items[0].id, converted_qty: 0.5 }],
    });
    assert.equal(saleRet.igst_amount, 900);

    // Check Trial Balance & GST Report
    const tb = dm.reports.getTrialBalance({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(tb.is_balanced, true);
    const outGstRow = tb.rows.find((r) => r.name === 'Output GST Payable');
    assert.equal(outGstRow.closing_credit - outGstRow.closing_debit, 900); // 1800 - 900

    const gstRep = dm.reports.getGstReport({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    assert.equal(gstRep.outwardInvoices.length, 2);

    // Persistence across reopen
    dm.close();
    const dm2 = await DatabaseManager.create(tmp);
    const c2 = dm2.getActiveCompany();
    assert.equal(c2.gst_registration_type, 'regular');
    assert.equal(c2.gstin, validGstin);
    assert.equal(c2.state_name, 'Karnataka');
    const saleAfterReopen = dm2.transactions.getTransactionDetail(sale.id);
    assert.equal(saleAfterReopen.igst_amount, 1800);
    assert.equal(saleAfterReopen.items[1].tax_classification, 'exempt');
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
