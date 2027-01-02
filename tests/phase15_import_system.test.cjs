const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { DatabaseManager } = require('../dist-electron/electron/db/database');
const { parseImportFile } = require('../dist-electron/electron/db/importParser');
const { verifySqliteIntegrity } = require('../dist-electron/electron/db/persistence');
const { computeGstinCheckDigit } = require('../dist-electron/shared/gst');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeGstin(p14) {
  return `${p14}${computeGstinCheckDigit(p14)}`;
}

// Minimal pure-Node PKZIP builder for .xlsx test fixtures (no external deps)
function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const { name, data, fakeUncompressedSize } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const uncompLen = fakeUncompressedSize ?? rawBuf.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(8, 8); // deflate
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(uncompLen, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    localParts.push(lfh, nameBuf, compBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(uncompLen, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    cdParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function buildMinimalXlsx(rows) {
  const esc = (s) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colName = (idx) => {
    let n = idx + 1;
    let s = '';
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  };
  const sheetRows = rows
    .map((r, rIdx) => {
      const cells = r
        .map((val, cIdx) => `<c r="${colName(cIdx)}${rIdx + 1}" t="inlineStr"><is><t>${esc(val)}</t></is></c>`)
        .join('');
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join('');
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`;
  const wbXml = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Items" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  return buildZip([
    { name: 'xl/workbook.xml', data: wbXml },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ]);
}

test('Phase 15.0 & 15.1: CSV & Hardened XLSX Import, Malicious Files, Rollback, OB Accounting & Integrity', async () => {
  const tmpDir = makeTmpDir('billing-p15-');
  try {
    const dm = await DatabaseManager.create(tmpDir);

    // 1. Empty CSV & Malformed Excel
    const emptyCsv = path.join(tmpDir, 'empty.csv');
    fs.writeFileSync(emptyCsv, '\uFEFF', 'utf8');
    await assert.rejects(() => parseImportFile(emptyCsv), /empty/i);

    const badXlsx = path.join(tmpDir, 'bad.xlsx');
    fs.writeFileSync(badXlsx, 'not-an-excel-zip', 'utf8');
    await assert.rejects(() => parseImportFile(badXlsx), /invalid ZIP/i);

    // 2. Malicious XLSX protections: ZIP bomb, XXE/DOCTYPE, VBA macros, external links, external formula, path traversal, >200 cols
    const bombXlsx = path.join(tmpDir, 'bomb.xlsx');
    fs.writeFileSync(
      bombXlsx,
      buildZip([
        { name: 'xl/worksheets/sheet1.xml', data: Buffer.alloc(1024 * 1024, 0x41) }, // 1 MB of 'A' compresses > 100:1
      ])
    );
    await assert.rejects(() => parseImportFile(bombXlsx), /ZIP bomb|compression ratio/i);

    const xxeXlsx = path.join(tmpDir, 'xxe.xlsx');
    fs.writeFileSync(
      xxeXlsx,
      buildZip([
        { name: 'xl/worksheets/sheet1.xml', data: '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///c:/windows/win.ini">]><worksheet/>' },
      ])
    );
    await assert.rejects(() => parseImportFile(xxeXlsx), /DOCTYPE|ENTITY/i);

    const macroXlsx = path.join(tmpDir, 'macro.xlsx');
    fs.writeFileSync(
      macroXlsx,
      buildZip([
        { name: 'xl/vbaProject.bin', data: 'VBA' },
        { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData/></worksheet>' },
      ])
    );
    await assert.rejects(() => parseImportFile(macroXlsx), /Unsafe workbook content/i);

    const extFormulaXlsx = path.join(tmpDir, 'ext_formula.xlsx');
    fs.writeFileSync(
      extFormulaXlsx,
      buildZip([
        {
          name: 'xl/worksheets/sheet1.xml',
          data: '<worksheet><sheetData><row r="1"><c r="A1"><f>[evil.xlsx]Sheet1!A1</f><v>1</v></c></row></sheetData></worksheet>',
        },
      ])
    );
    await assert.rejects(() => parseImportFile(extFormulaXlsx), /External workbook/i);

    const traversalXlsx = path.join(tmpDir, 'traversal.xlsx');
    fs.writeFileSync(
      traversalXlsx,
      buildZip([{ name: '../../evil.xml', data: '<x/>' }])
    );
    await assert.rejects(() => parseImportFile(traversalXlsx), /Unsafe archive entry/i);

    const tooManyColsCsv = path.join(tmpDir, 'manycols.csv');
    fs.writeFileSync(tooManyColsCsv, Array.from({ length: 205 }, (_, i) => `C${i}`).join(','), 'utf8');
    await assert.rejects(() => parseImportFile(tooManyColsCsv), /maximum column limit/i);

    // 3. CSV with UTF-8 BOM, Unicode/Tamil text, duplicate headers, customer & supplier opening balances
    const g1 = makeGstin('33AAACT1111A1Z');
    const g2 = makeGstin('29AABCS2222B1Z');
    const partyCsv = path.join(tmpDir, 'parties.csv');
    fs.writeFileSync(
      partyCsv,
      [
        '\uFEFFName,Type,Phone,Phone,GSTIN,State,Opening Balance,Balance Type,Opening Date',
        `ஸ்ரீ முருகன் ஸ்டோர்ஸ்,customer,9876543210,9999999999,${g1},33,5000,receivable,2026-04-01`,
        `Kaveri Suppliers,supplier,9123456780,,${g2},29,3000,payable,2026-04-01`,
      ].join('\r\n'),
      'utf8'
    );
    const parsedParties = await parseImportFile(partyCsv);
    assert.equal(parsedParties.duplicateHeaders.length, 1);
    assert.equal(parsedParties.rows.length, 2);

    const partyMap = {
      name: 'Name',
      type: 'Type',
      phone: 'Phone',
      gstin: 'GSTIN',
      state: 'State',
      opening_balance: 'Opening Balance',
      balance_type: 'Balance Type',
      opening_date: 'Opening Date',
    };
    const pExec = dm.importer.executeImport({
      entityType: 'parties',
      rows: parsedParties.rows,
      mapping: partyMap,
      duplicateStrategy: 'skip',
    });
    assert.equal(pExec.importedRows, 2);

    // Verify exact opening balance journal directions:
    // Customer Receivable: Dr Accounts Receivable (1100), Cr Opening Balance Equity (3000)
    // Supplier Payable: Dr Opening Balance Equity (3000), Cr Accounts Payable (2100)
    const tbOb = dm.reports.getTrialBalance({ fromDate: '2026-04-01', toDate: '2026-04-01' });
    const arRow = tbOb.rows.find((r) => r.code === '1100');
    const apRow = tbOb.rows.find((r) => r.code === '2100');
    assert.equal(arRow.closing_debit - arRow.closing_credit, 5000);
    assert.equal(apRow.closing_credit - apRow.closing_debit, 3000);

    // Ambiguous duplicate check (matches 1 by name and 1 by GSTIN)
    const ambigCheck = dm.importer.validateImportRows({
      entityType: 'parties',
      rows: [{ Name: 'ஸ்ரீ முருகன் ஸ்டோர்ஸ்', Type: 'customer', GSTIN: g2 }],
      mapping: { name: 'Name', type: 'Type', gstin: 'GSTIN' },
      duplicateStrategy: 'update_safe',
    });
    assert.equal(ambigCheck.invalidRows, 1);
    assert.match(ambigCheck.rows[0].errors[0], /Ambiguous/i);

    // Duplicate skip & update_safe preserves opening_balance
    const murugan = dm.masters.listParties().find((p) => p.name === 'ஸ்ரீ முருகன் ஸ்டோர்ஸ்');
    const pDupSafe = dm.importer.executeImport({
      entityType: 'parties',
      rows: [{ Name: 'ஸ்ரீ முருகன் ஸ்டோர்ஸ்', Type: 'customer', Phone: '8888888888', 'Opening Balance': '99999' }],
      mapping: { name: 'Name', type: 'Type', phone: 'Phone', opening_balance: 'Opening Balance' },
      duplicateStrategy: 'update_safe',
    });
    assert.equal(pDupSafe.updatedRows, 1);
    assert.equal(dm.masters.listParties().find((p) => p.id === murugan.id).opening_balance, 5000);

    // 4. Persistence failure rollback test during import
    const beforeCount = dm.masters.listParties().length;
    const origPersist = dm.persistActiveCompany.bind(dm);
    dm.persistActiveCompany = () => {
      throw new Error('Simulated disk write failure');
    };
    assert.throws(
      () =>
        dm.importer.executeImport({
          entityType: 'parties',
          rows: [{ Name: 'Persist Fail Party', Type: 'customer' }],
          mapping: { name: 'Name', type: 'Type' },
          duplicateStrategy: 'skip',
        }),
      /Simulated disk write failure/
    );
    dm.persistActiveCompany = origPersist;
    // Reload DB via recovery and verify Persist Fail Party is NOT persisted on disk
    const dmCheck = await DatabaseManager.create(tmpDir);
    assert.equal(dmCheck.masters.listParties().length, beforeCount);
    dmCheck.close();

    // 5. Hardened XLSX Items Import (Product + Service + Opening Stock + Tamil)
    const itemsXlsx = path.join(tmpDir, 'items.xlsx');
    fs.writeFileSync(
      itemsXlsx,
      buildMinimalXlsx([
        ['Item Name', 'Type', 'SKU', 'HSN/SAC', 'Unit', 'Tax Rate', 'Purchase Price', 'Selling Price', 'Opening Stock', 'Opening Date'],
        ['தமிழ் ரவுட்டர்', 'product', 'SKU-TM-1', '85176290', 'PCS', '18', '1000', '1500', '10', '2026-04-01'],
        ['Setup Service', 'service', 'SVC-01', '998719', 'NOS', '18%', '0', '500', '0', ''],
      ])
    );

    const parsedItems = await parseImportFile(itemsXlsx);
    assert.equal(parsedItems.format, 'xlsx');
    assert.equal(parsedItems.rows.length, 2);

    const itemMap = {
      name: 'Item Name',
      type: 'Type',
      sku: 'SKU',
      hsn_sac: 'HSN/SAC',
      unit: 'Unit',
      tax_rate: 'Tax Rate',
      purchase_price: 'Purchase Price',
      sale_price: 'Selling Price',
      opening_stock: 'Opening Stock',
      opening_date: 'Opening Date',
    };
    const iExec = dm.importer.executeImport({
      entityType: 'items',
      rows: parsedItems.rows,
      mapping: itemMap,
      duplicateStrategy: 'skip',
    });
    assert.equal(iExec.importedRows, 2);
    const prod = dm.masters.listItems().find((x) => x.name === 'தமிழ் ரவுட்டர்');
    assert.equal(prod.current_stock, 10);
    assert.equal(prod.avg_cost, 1000);

    // 6. Opening Balances Import (Cash + Bank) & Duplicate Prevention
    const obExec = dm.importer.executeImport({
      entityType: 'opening_balances',
      rows: [
        { entry_type: 'cash', name: 'Cash', amount: '15000', as_of_date: '2026-04-01' },
        { entry_type: 'bank', name: 'ICICI Current', amount: '40000', as_of_date: '2026-04-01' },
      ],
      mapping: { entry_type: 'entry_type', name: 'name', amount: 'amount', as_of_date: 'as_of_date' },
      duplicateStrategy: 'skip',
    });
    assert.equal(obExec.importedRows, 2);

    const obDup = dm.importer.executeImport({
      entityType: 'opening_balances',
      rows: [{ entry_type: 'cash', name: 'Cash', amount: '15000', as_of_date: '2026-04-01' }],
      mapping: { entry_type: 'entry_type', name: 'name', amount: 'amount', as_of_date: 'as_of_date' },
      duplicateStrategy: 'skip',
    });
    assert.equal(obDup.duplicateRows, 1);
    assert.equal(obDup.skippedRows, 1);

    // 7. Locked Period Rejection
    dm.lockAccountingPeriod('2026-27', 'Audit lock');
    const lockedCheck = dm.importer.validateImportRows({
      entityType: 'opening_balances',
      rows: [{ entry_type: 'cash', name: 'Cash', amount: '5000', as_of_date: '2026-04-05' }],
      mapping: { entry_type: 'entry_type', name: 'name', amount: 'amount', as_of_date: 'as_of_date' },
      duplicateStrategy: 'skip',
    });
    assert.equal(lockedCheck.invalidRows, 1);
    assert.match(lockedCheck.rows[0].errors[0], /locked/i);

    // 8. Final Integrity, Foreign Keys, Trial Balance & Inventory Valuation
    const db = dm.getDb();
    assert.equal(verifySqliteIntegrity(db), true);
    assert.equal(db.exec('PRAGMA foreign_key_check;').length, 0);
    const tb = dm.reports.getTrialBalance({ fromDate: '2026-04-01', toDate: '2026-04-30' });
    assert.equal(tb.total_debit, tb.total_credit);
    const cogsDiag = dm.reports.getHistoricalCogsDiagnostics();
    assert.equal(cogsDiag.inventory_valuation_vs_ledger.passed, true);
    assert.equal(cogsDiag.inventory_valuation_vs_ledger.diff_paise, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
