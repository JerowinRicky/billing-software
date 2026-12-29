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
  isValidUpiId,
  numberToIndianWords,
} = require('../dist-electron/shared/invoicePrint.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 6.5: GST intra/inter-state breakdown, Indian amount in words, UPI QR, and print CSS', async () => {
  assert.equal(numberToIndianWords(1180.5), 'One Thousand One Hundred Eighty Rupees and Fifty Paise Only');
  assert.equal(numberToIndianWords(0), 'Zero Rupees Only');

  assert.equal(isValidUpiId('merchant@icici'), true);
  assert.equal(isValidUpiId('invalid-upi'), false);
  assert.equal(isValidUpiId(''), false);

  const uri = buildUpiPaymentUri({
    upiId: 'merchant@icici',
    payeeName: 'My Business',
    amount: 590,
    txnRef: 'INV-0001',
  });
  assert.ok(uri && uri.startsWith('upi://pay?pa=merchant@icici&'));
  const qr = await QRCode.toDataURL(uri);
  assert.ok(qr.startsWith('data:image/png;base64,'));

  assert.equal(
    buildUpiPaymentUri({ upiId: 'bad', payeeName: 'My Business', amount: 590, txnRef: 'INV-1' }),
    null
  );
  assert.equal(
    buildUpiPaymentUri({ upiId: 'merchant@icici', payeeName: 'My Business', amount: 0, txnRef: 'INV-1' }),
    null
  );

  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles.css'), 'utf8');
  assert.ok(css.includes('.invoice-paper.layout-80mm'));
  assert.ok(css.includes('.invoice-paper.layout-58mm'));
  assert.ok(css.includes('@media print'));

  const modalSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'InvoicePrintModal.tsx'), 'utf8');
  assert.ok(modalSrc.includes('size: 58mm auto'));
  assert.ok(modalSrc.includes('size: 80mm auto'));
  assert.ok(modalSrc.includes('size: A4'));
});

test('Phase 6.5: Historical invoice values remain stable after master edits & handle partial/paid/unpaid/return', async () => {
  const tmp = makeTmpDir('billing-p65-hist-');
  try {
    const dm = await DatabaseManager.create(tmp);
    const company = dm.getActiveCompany(); // state_code '29'
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);

    const localCust = dm.masters.saveParty({
      name: 'Local Buyer',
      type: 'customer',
      state_code: '29',
      address: 'Addr 1',
      shipping_address: 'Ship 1',
    });
    const interCust = dm.masters.saveParty({
      name: 'Interstate Buyer',
      type: 'customer',
      state_code: '27',
    });
    const item = dm.masters.saveItem({
      type: 'product',
      name: 'Scanner',
      hsn_sac: '8471',
      sale_price: 1000,
      tax_rate_id: tax18.id,
      opening_stock: 10,
    });

    const invLocal = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-29',
      party_id: localCust.id,
      paid_amount: 500,
      items: [
        {
          item_id: item.id,
          description: 'Scanner',
          qty: 1,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 180,
          line_total: 1180,
        },
      ],
    });
    const invInter = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-29',
      party_id: interCust.id,
      paid_amount: 0,
      items: [
        {
          item_id: item.id,
          description: 'Scanner',
          qty: 1,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 180,
          line_total: 1180,
        },
      ],
    });
    const ret = dm.transactions.createTransaction({
      txn_type: 'sale_return',
      txn_date: '2026-12-29',
      party_id: localCust.id,
      items: [
        {
          item_id: item.id,
          description: 'Scanner',
          qty: 1,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: tax18.id,
          tax_amount: 180,
          line_total: 1180,
        },
      ],
    });

    // Edit item price after invoice creation
    dm.masters.saveItem({
      id: item.id,
      type: 'product',
      name: 'Scanner v2',
      sale_price: 2500,
      opening_stock: 10,
    });

    const dLocal = dm.transactions.getTransactionDetail(invLocal.id);
    const dInter = dm.transactions.getTransactionDetail(invInter.id);
    const dRet = dm.transactions.getTransactionDetail(ret.id);

    assert.equal(dLocal.total_amount, 1180);
    assert.equal(dLocal.paid_amount, 500);
    assert.equal(dLocal.balance_due, 680);
    assert.equal(dLocal.status, 'partial');
    assert.equal(dLocal.party_shipping_address, 'Ship 1');

    const gstLocal = getInvoiceGstBreakdown(company, dLocal);
    assert.equal(gstLocal.isInterState, false);
    assert.equal(gstLocal.cgst, 90);
    assert.equal(gstLocal.sgst, 90);
    assert.equal(gstLocal.igst, 0);

    const gstInter = getInvoiceGstBreakdown(company, dInter);
    assert.equal(gstInter.isInterState, true);
    assert.equal(gstInter.cgst, 0);
    assert.equal(gstInter.sgst, 0);
    assert.equal(gstInter.igst, 180);
    assert.equal(dInter.status, 'open');

    assert.equal(dRet.txn_type, 'sale_return');
    dm.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
