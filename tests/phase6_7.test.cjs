const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseManager } = require('../dist-electron/electron/db/database.js');
const { IPC_CHANNELS } = require('../dist-electron/shared/ipc-channels.js');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 6.7 regression: preload.js has no relative runtime requires and matches IPC_CHANNELS', () => {
  const compiledPreload = fs.readFileSync(
    path.resolve(__dirname, '../dist-electron/electron/preload.js'),
    'utf8'
  );
  // Sandboxed Electron preload fails if it requires relative local modules like ../shared/ipc-channels
  assert.equal(/require\(["']\.\.?\//.test(compiledPreload), false);
  assert.equal(/require\(["']electron["']\)/.test(compiledPreload), true);

  for (const [key, channel] of Object.entries(IPC_CHANNELS)) {
    assert.equal(
      compiledPreload.includes(`${key}: '${channel}'`) || compiledPreload.includes(`${key}: "${channel}"`),
      true,
      `Missing IPC channel ${key}: ${channel} in compiled preload.js`
    );
  }
});

test('Phase 6.7 regression: getNextTxnNumber advances after explicit UI-submitted txn_number', async () => {
  const tmpDir = makeTmpDir('vyaparflow-p67-');
  let dm;
  try {
    dm = await DatabaseManager.create(tmpDir);
    const cust = dm.masters.saveParty({
      name: 'Walk-in Customer',
      type: 'customer',
      gst_type: 'unregistered',
      state_code: '29',
    });
    const svc = dm.masters.saveItem({
      name: 'Test Service',
      type: 'service',
      sale_price: 100,
    });

    const firstNum = dm.transactions.getNextTxnNumber('sale');
    assert.equal(firstNum, 'INV-0001');

    await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: firstNum,
      txn_date: '2026-12-29',
      party_id: cust.id,
      items: [
        {
          item_id: svc.id,
          description: 'Test Service',
          qty: 1,
          unit_price: 100,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 100,
        },
      ],
      discount_amount: 0,
      paid_amount: 0,
    });

    // Previously getNextTxnNumber('sale') still returned INV-0001 and caused a UNIQUE constraint failure
    const secondNum = dm.transactions.getNextTxnNumber('sale');
    assert.equal(secondNum, 'INV-0002');

    await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: secondNum,
      txn_date: '2026-12-29',
      party_id: cust.id,
      items: [
        {
          item_id: svc.id,
          description: 'Test Service',
          qty: 1,
          unit_price: 100,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 100,
        },
      ],
      discount_amount: 0,
      paid_amount: 0,
    });

    // Also skips manually entered future numbers
    await dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'INV-0003',
      txn_date: '2026-12-29',
      party_id: cust.id,
      items: [
        {
          item_id: svc.id,
          description: 'Test Service',
          qty: 1,
          unit_price: 100,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 100,
        },
      ],
      discount_amount: 0,
      paid_amount: 0,
    });

    assert.equal(dm.transactions.getNextTxnNumber('sale'), 'INV-0004');
  } finally {
    dm?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
