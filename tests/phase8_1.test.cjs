const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../dist-electron/electron/db/database');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 8.1: Purchase Orders, Sales Orders, Delivery Challans, Partial Conversions, Stock, Accounting, Locks, Reports & Persistence', async () => {
  const tmp = makeTmpDir('billing-p81-');
  try {
    const dm = await DatabaseManager.create(tmp);

    // 1. Setup Supplier, Customer, Warehouses, Product & Service
    const supplier = dm.masters.saveParty({
      name: 'Apex Distributors',
      type: 'supplier',
      state_code: '27',
    });
    const customer = dm.masters.saveParty({
      name: 'Metro Retail',
      type: 'customer',
      state_code: '27',
    });
    const wh2 = dm.inventory.saveWarehouse({
      name: 'West Godown',
      code: 'WH-WEST',
    });

    const prod = dm.masters.saveItem({
      type: 'product',
      name: 'LED Panel',
      sku: 'LED-100',
      sale_price: 2000,
      purchase_price: 1000,
      opening_stock: 0,
    });
    const svc = dm.masters.saveItem({
      type: 'service',
      name: 'Installation',
      sku: 'SVC-INST',
      sale_price: 500,
      purchase_price: 0,
    });

    const journalsBefore = dm.journal.listJournals().length;

    // 2. Create Purchase Order for 10 LED Panels into West Godown -> 0 stock, 0 journals
    const po = dm.transactions.createTransaction({
      txn_type: 'purchase_order',
      txn_date: '2026-12-05',
      due_date: '2026-12-10',
      warehouse_id: wh2.id,
      party_id: supplier.id,
      terms: 'Net 15',
      items: [
        {
          item_id: prod.id,
          description: 'LED Panel',
          qty: 10,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 10000,
        },
      ],
    });
    assert.equal(po.status, 'open');
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 0);
    assert.equal(dm.journal.listJournals().length, journalsBefore);

    // 3. Partial Receipt 1 (4 units into WH-WEST)
    const pur1 = dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-06',
      warehouse_id: wh2.id,
      party_id: supplier.id,
      items: [
        {
          item_id: prod.id,
          description: 'LED Panel',
          qty: 4,
          unit_price: 1000,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 4000,
        },
      ],
      source_links: [
        {
          line_index: 0,
          parent_txn_id: po.id,
          parent_item_id: po.items[0].id,
          converted_qty: 4,
        },
      ],
    });
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 4);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, 1), 0);
    let poCtx = dm.transactions.getDocumentConversionContext(po.id);
    assert.equal(poCtx.parent.status, 'partial');
    assert.equal(poCtx.lines[0].converted_qty, 4);
    assert.equal(poCtx.lines[0].remaining_qty, 6);

    // 4. Excess receipt (7 > 6 remaining) rejected
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'purchase',
        txn_date: '2026-12-07',
        warehouse_id: wh2.id,
        party_id: supplier.id,
        items: [
          {
            item_id: prod.id,
            description: 'LED Panel',
            qty: 7,
            unit_price: 1000,
            discount_percent: 0,
            tax_rate_id: null,
            tax_amount: 0,
            line_total: 7000,
          },
        ],
        source_links: [
          {
            line_index: 0,
            parent_txn_id: po.id,
            parent_item_id: po.items[0].id,
            converted_qty: 7,
          },
        ],
      });
    }, /Over-conversion/i);

    // 5. Backdated Receipt 2 (6 units @ 1200 on 2026-12-04) -> completes PO & replays WAC!
    // Total 10 units: 4 @ 1000 + 6 @ 1200 = 11200 -> WAC = 1120
    dm.transactions.createTransaction({
      txn_type: 'purchase',
      txn_date: '2026-12-04',
      warehouse_id: wh2.id,
      party_id: supplier.id,
      items: [
        {
          item_id: prod.id,
          description: 'LED Panel',
          qty: 6,
          unit_price: 1200,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 7200,
        },
      ],
      source_links: [
        {
          line_index: 0,
          parent_txn_id: po.id,
          parent_item_id: po.items[0].id,
          converted_qty: 6,
        },
      ],
    });
    poCtx = dm.transactions.getDocumentConversionContext(po.id);
    assert.equal(poCtx.parent.status, 'completed');
    assert.equal(poCtx.linked_children.length, 2);
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 10);
    assert.equal(dm.inventory.getItemAvgCost(prod.id), 1120);

    // 6. Create Sales Order (8 LED Panels + 1 Installation service) -> 0 stock impact, 0 journals
    const journalsBeforeSo = dm.journal.listJournals().length;
    const so = dm.transactions.createTransaction({
      txn_type: 'sale_order',
      txn_date: '2026-12-08',
      warehouse_id: wh2.id,
      party_id: customer.id,
      items: [
        {
          item_id: prod.id,
          description: 'LED Panel',
          qty: 8,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 16000,
        },
        {
          item_id: svc.id,
          description: 'Installation',
          qty: 1,
          unit_price: 500,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 500,
        },
      ],
    });
    assert.equal(so.status, 'open');
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 10);
    assert.equal(dm.journal.listJournals().length, journalsBeforeSo);

    // 7. Partial Delivery Challan 1 (5 LED Panels from WH-WEST) -> reduces stock by 5, 0 journals, 0 AR
    const dc1 = dm.transactions.createTransaction({
      txn_type: 'delivery_challan',
      txn_date: '2026-12-09',
      warehouse_id: wh2.id,
      party_id: customer.id,
      items: [
        {
          item_id: prod.id,
          description: 'LED Panel',
          qty: 5,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 10000,
        },
      ],
      source_links: [
        {
          line_index: 0,
          parent_txn_id: so.id,
          parent_item_id: so.items[0].id,
          converted_qty: 5,
        },
      ],
    });
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 5);
    assert.equal(dm.journal.listJournals().length, journalsBeforeSo);
    let soCtx = dm.transactions.getDocumentConversionContext(so.id);
    assert.equal(soCtx.parent.status, 'partial');
    assert.equal(soCtx.lines[0].remaining_qty, 3);

    // 8. Excess Delivery (4 > 3 remaining) rejected
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'delivery_challan',
        txn_date: '2026-12-10',
        warehouse_id: wh2.id,
        party_id: customer.id,
        items: [
          {
            item_id: prod.id,
            description: 'LED Panel',
            qty: 4,
            unit_price: 2000,
            discount_percent: 0,
            tax_rate_id: null,
            tax_amount: 0,
            line_total: 8000,
          },
        ],
        source_links: [
          {
            line_index: 0,
            parent_txn_id: so.id,
            parent_item_id: so.items[0].id,
            converted_qty: 4,
          },
        ],
      });
    }, /Over-conversion/i);

    // 9. Delivery Challan 2 completes remaining 3 LED Panels + 1 Service (service creates 0 stock movements)
    const dc2 = dm.transactions.createTransaction({
      txn_type: 'delivery_challan',
      txn_date: '2026-12-10',
      warehouse_id: wh2.id,
      party_id: customer.id,
      items: [
        {
          item_id: prod.id,
          description: 'LED Panel',
          qty: 3,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 6000,
        },
        {
          item_id: svc.id,
          description: 'Installation',
          qty: 1,
          unit_price: 500,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 500,
        },
      ],
      source_links: [
        { line_index: 0, parent_txn_id: so.id, parent_item_id: so.items[0].id, converted_qty: 3 },
        { line_index: 1, parent_txn_id: so.id, parent_item_id: so.items[1].id, converted_qty: 1 },
      ],
    });
    soCtx = dm.transactions.getDocumentConversionContext(so.id);
    assert.equal(soCtx.parent.status, 'completed');
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 2);
    assert.equal(dm.masters.getStockMovements(svc.id).length, 0);

    // 10. Partial Invoicing of DC1 (3 of 5 units) -> must NOT deduct stock twice, MUST post Revenue + COGS!
    const stockBeforeInv = dm.inventory.getWarehouseStock(prod.id, wh2.id);
    const inv1 = dm.transactions.createTransaction({
      txn_type: 'sale',
      txn_date: '2026-12-11',
      warehouse_id: wh2.id,
      party_id: customer.id,
      items: [
        {
          item_id: prod.id,
          description: 'LED Panel',
          qty: 3,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 6000,
        },
      ],
      source_links: [
        {
          line_index: 0,
          parent_txn_id: dc1.id,
          parent_item_id: dc1.items[0].id,
          converted_qty: 3,
        },
      ],
    });
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), stockBeforeInv);
    let dc1Ctx = dm.transactions.getDocumentConversionContext(dc1.id);
    assert.equal(dc1Ctx.parent.status, 'partial');
    assert.equal(dc1Ctx.lines[0].remaining_qty, 2);
    // Verify COGS posted (3 * 1120 = 3360)
    const invJournal = dm.journal.listJournals().find((j) => j.source_type === 'transaction' && j.source_id === inv1.id);
    assert.ok(invJournal);
    const invPl = dm.reports.getProfitAndLoss({ fromDate: '2026-12-11', toDate: '2026-12-11' });
    assert.equal(invPl.cost_of_goods_sold, 3360);

    // 11. Excess Invoicing of DC1 (3 > 2 remaining) rejected
    assert.throws(() => {
      dm.transactions.createTransaction({
        txn_type: 'sale',
        txn_date: '2026-12-11',
        warehouse_id: wh2.id,
        party_id: customer.id,
        items: [
          {
            item_id: prod.id,
            description: 'LED Panel',
            qty: 3,
            unit_price: 2000,
            discount_percent: 0,
            tax_rate_id: null,
            tax_amount: 0,
            line_total: 6000,
          },
        ],
        source_links: [
          {
            line_index: 0,
            parent_txn_id: dc1.id,
            parent_item_id: dc1.items[0].id,
            converted_qty: 3,
          },
        ],
      });
    }, /Over-conversion/i);

    // 12. Draft Delivery Challan -> Edit -> Publish -> Cancel restores inventory!
    const draftDc = dm.transactions.createTransaction({
      txn_type: 'delivery_challan',
      txn_date: '2026-12-12',
      warehouse_id: wh2.id,
      party_id: customer.id,
      is_draft: true,
      items: [
        {
          item_id: prod.id,
          description: 'LED Panel',
          qty: 1,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 2000,
        },
      ],
    });
    assert.equal(draftDc.status, 'draft');
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 2);

    const publishedDc = dm.transactions.updateOrderOrChallan({
      id: draftDc.id,
      txn_type: 'delivery_challan',
      txn_date: '2026-12-12',
      warehouse_id: wh2.id,
      party_id: customer.id,
      publish: true,
      items: [
        {
          item_id: prod.id,
          description: 'LED Panel',
          qty: 2,
          unit_price: 2000,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: 4000,
        },
      ],
    });
    assert.equal(publishedDc.status, 'open');
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 0);

    const cancelledDc = dm.transactions.cancelTransaction(publishedDc.id, 'Customer cancelled');
    assert.equal(cancelledDc.status, 'cancelled');
    assert.equal(dm.inventory.getWarehouseStock(prod.id, wh2.id), 2);

    // 13. Locked period enforcement
    const fy = dm.listAccountingPeriods().find((p) => p.start_date <= '2026-12-12' && p.end_date >= '2026-12-12');
    if (fy) {
      dm.lockAccountingPeriod(fy.fy_key, 'Audit freeze');
      assert.throws(() => {
        dm.transactions.createTransaction({
          txn_type: 'purchase_order',
          txn_date: '2026-12-12',
          warehouse_id: wh2.id,
          party_id: supplier.id,
          items: [
            {
              item_id: prod.id,
              description: 'LED Panel',
              qty: 1,
              unit_price: 1000,
              discount_percent: 0,
              tax_rate_id: null,
              tax_amount: 0,
              line_total: 1000,
            },
          ],
        });
      }, /locked/i);
      dm.unlockAccountingPeriod(fy.fy_key, 'Reopen');
    }

    // 14. Operational Reports (Registers & Pending Invoicing) + Financial Statement exclusion
    const poReg = dm.reports.getOrderRegisterReport('purchase_order', {});
    assert.equal(poReg.length, 1);
    assert.equal(poReg[0].status, 'completed');

    const pendingInv = dm.reports.getPendingInvoicingReport({});
    assert.ok(pendingInv.some((r) => r.challan_id === dc1.id && r.remaining_qty === 2));
    assert.ok(pendingInv.some((r) => r.challan_id === dc2.id && r.remaining_qty === 4));

    const pl = dm.reports.getProfitAndLoss({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    // Only inv1 (6000) should appear in Revenue, NOT SO (16500) or DC2 (6500)!
    assert.equal(pl.net_revenue, 6000);

    // 15. Persistence after reopen
    dm.close();
    const dmReopened = await DatabaseManager.create(tmp);
    const poAfterReopen = dmReopened.transactions.getDocumentConversionContext(po.id);
    assert.equal(poAfterReopen.parent.status, 'completed');
    assert.equal(poAfterReopen.linked_children.length, 2);
    assert.equal(dmReopened.inventory.getWarehouseStock(prod.id, wh2.id), 2);
    assert.ok(pur1.id > 0);
    dmReopened.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
