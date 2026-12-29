const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 6.1: Party 3-tab fields persist across restart and validate GSTIN', async () => {
  const tmp = makeTmpDir('billing-p61-party-');
  try {
    const dm1 = await DatabaseManager.create(tmp);

    // Invalid GSTIN rejected
    assert.throws(() => {
      dm1.masters.saveParty({ name: 'Bad GST', type: 'customer', gstin: 'INVALID' });
    }, /GSTIN must be 15/);

    // Empty name rejected
    assert.throws(() => {
      dm1.masters.saveParty({ name: '   ', type: 'customer' });
    }, /Party name is required/);

    const customFields = JSON.stringify([
      { label: 'Vehicle No', value: 'KA01AB1234', enabled: true },
      { label: 'Additional Field 2', value: '', enabled: false },
      { label: 'Additional Field 3', value: '', enabled: false },
      { label: 'Additional Field 4', value: '', enabled: false },
    ]);

    const created = dm1.masters.saveParty({
      name: 'Apex Distributors',
      type: 'both',
      phone: '9876543210',
      email: 'apex@example.com',
      gstin: '29ABCDE1234F1Z5',
      gst_type: 'regular',
      state_code: '29',
      address: 'MG Road, Bengaluru',
      shipping_address: 'Warehouse 4, Peenya',
      opening_balance: 1500,
      balance_type: 'receivable',
      opening_date: '2026-04-01',
      credit_limit_enabled: true,
      credit_limit: 50000,
      custom_fields_json: customFields,
    });

    assert.equal(created.gst_type, 'regular');
    assert.equal(created.shipping_address, 'Warehouse 4, Peenya');
    assert.equal(created.credit_limit_enabled, true);
    assert.equal(created.credit_limit, 50000);

    // Update party
    const updated = dm1.masters.saveParty({
      id: created.id,
      name: 'Apex Distributors LLP',
      type: 'customer',
      gst_type: 'composition',
      credit_limit_enabled: false,
      opening_balance: 1500,
      balance_type: 'receivable',
    });
    assert.equal(updated.gst_type, 'composition');
    assert.equal(updated.credit_limit_enabled, false);
    assert.equal(updated.credit_limit, 0);
    dm1.close();

    // Reopen and verify persistence
    const dm2 = await DatabaseManager.create(tmp);
    const list = dm2.masters.listParties();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'Apex Distributors LLP');
    assert.equal(list[0].gst_type, 'composition');

    // Delete guard when transactions exist
    const sale = dm2.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-29',
      party_id: list[0].id,
      paid_amount: 400,
      items: [
        {
          item_id: null,
          description: 'Service',
          qty: 1,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 1000,
        },
      ],
    });
    assert.ok(sale.id > 0);
    assert.throws(() => dm2.masters.deleteParty(list[0].id), /existing transactions/);
    assert.equal(dm2.masters.getPartyLedger(list[0].id).length >= 2, true);
    dm2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
