const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { sanitizeExportFilename } = require('../dist-electron/electron/ipc/registerHandlers');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 13.0: Backup Export, Inspect, Cross-Company Guard, Corrupted Reject, Safety Backup & Unicode Export Sanitization', async () => {
  const tmpDir = makeTmpDir('billing-p13-');
  try {
    const dm = await DatabaseManager.create(tmpDir);
    const co1 = dm.getActiveCompany();
    const tax18 = dm.masters.listTaxRates().find((t) => t.rate_percent === 18);
    const cust = dm.masters.saveParty({ name: 'Backup Cust', type: 'customer', state_code: '29' });
    const item = dm.masters.saveItem({
      type: 'product',
      name: 'Backup Item',
      sale_price: 100,
      purchase_price: 60,
      tax_rate_id: tax18.id,
      opening_stock: 10,
      opening_date: '2026-04-01',
    });
    dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_number: 'BAK-INV-1',
      txn_date: '2026-04-10',
      party_id: cust.id,
      items: [{ item_id: item.id, description: 'Backup Item', qty: 2, unit_price: 100, discount_percent: 0, tax_rate_id: tax18.id, tax_amount: 36, line_total: 236 }],
    });

    // 1. Export backup & verify integrity + metadata
    const bakPath = path.join(tmpDir, 'co1_backup.sqlite');
    const exp = dm.exportBackupToFile(bakPath);
    assert.equal(exp.companyName, co1.name);
    assert.ok(exp.sizeBytes > 0);
    const info = dm.inspectBackupFile(bakPath);
    assert.equal(info.matchesActiveCompany, true);
    assert.equal(info.txnsCount, 1);
    assert.equal(info.backupCompanyId, String(co1.id));

    // 2. Reject corrupted & empty backups
    const badPath = path.join(tmpDir, 'bad.sqlite');
    fs.writeFileSync(badPath, 'corrupt-bytes', 'utf8');
    assert.throws(() => dm.inspectBackupFile(badPath), /integrity|file is not a database/i);
    const emptyPath = path.join(tmpDir, 'empty.sqlite');
    fs.writeFileSync(emptyPath, '', 'utf8');
    assert.throws(() => dm.inspectBackupFile(emptyPath), /empty/i);

    // 3. Switch to Company 2 and verify cross-company restore is blocked without explicit confirmation
    const co2 = dm.createCompany({ name: 'Second Company' });
    const infoOnCo2 = dm.inspectBackupFile(bakPath);
    assert.equal(infoOnCo2.matchesActiveCompany, false);
    assert.throws(() => dm.restoreBackupFromFile(bakPath), /Company mismatch/i);

    // 4. Explicit cross-company restore creates safety backup and restores data
    const restored = dm.restoreBackupFromFile(bakPath, { allowDifferentCompany: true });
    assert.ok(fs.existsSync(restored.safetyBackupPath));
    assert.equal(restored.txnsCount, 1);
    assert.equal(dm.transactions.listTransactions(['sale'], { search: 'BAK-INV-1' }).length, 1);

    // 5. Company 1 remains intact
    dm.switchCompany(co1.id);
    assert.equal(dm.transactions.listTransactions(['sale'], { search: 'BAK-INV-1' }).length, 1);

    // 6. Unicode business name sanitization for PDF/CSV export
    const unicodeName = sanitizeExportFilename('कावेरी ट्रेडर्स / Kaveri & Co (2026)');
    assert.ok(unicodeName.length > 0);
    assert.ok(!/[\\/:*?"<>|]/.test(unicodeName));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
