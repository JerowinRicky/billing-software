import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowUpDown, Barcode, Download, Pencil, Plus, Search, Trash2, Wand2, X } from 'lucide-react';
import { COMMON_HSN_SAC, type CessMode, type TaxClassification } from '@shared/gst';
import type {
  Item,
  ItemCategory,
  ItemType,
  PriceTaxMode,
  StockMovement,
  TaxRate,
  Warehouse,
} from '@shared/types';
import { BulkEditItemsModal } from './BulkEditItemsModal';

interface ItemsViewProps {
  currency: string;
  onDataChanged: () => void;
}

const DEFAULT_UNITS = ['PCS', 'KG', 'GRM', 'LTR', 'ML', 'BOX', 'PKT', 'MTR', 'NOS', 'HRS'];

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function ItemsView({ currency, onDataChanged }: ItemsViewProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [categories, setCategories] = useState<ItemCategory[]>([]);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [stopNegativeStock, setStopNegativeStock] = useState(false);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'product' | 'service' | 'low'>('all');
  const [filterCategoryId, setFilterCategoryId] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [page, setPage] = useState(0);
  const [totalItems, setTotalItems] = useState(0);
  const PAGE_SIZE = 100;
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [activeTab, setActiveTab] = useState<'pricing' | 'stock'>('pricing');
  const [editing, setEditing] = useState<Item | null>(null);
  const [adjustItem, setAdjustItem] = useState<Item | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [type, setType] = useState<ItemType>('product');
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [hsnSac, setHsnSac] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [newCategory, setNewCategory] = useState('');
  const [unit, setUnit] = useState('PCS');
  const [salePrice, setSalePrice] = useState('0');
  const [priceTaxMode, setPriceTaxMode] = useState<PriceTaxMode>('without_tax');
  const [saleDiscountPercent, setSaleDiscountPercent] = useState('0');
  const [purchasePrice, setPurchasePrice] = useState('0');
  const [taxRateId, setTaxRateId] = useState<string>('');
  const [openingStock, setOpeningStock] = useState('0');
  const [openingDate, setOpeningDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [minStock, setMinStock] = useState('0');
  const [location, setLocation] = useState('Main Godown');
  const [warehouseId, setWarehouseId] = useState<number>(1);

  const [adjQty, setAdjQty] = useState('1');
  const [adjMode, setAdjMode] = useState<'add' | 'reduce'>('add');
  const [adjReason, setAdjReason] = useState('Stock Count Adjustment');
  const [trackBatchExpiry, setTrackBatchExpiry] = useState(false);
  const [taxClassification, setTaxClassification] = useState<TaxClassification>('taxable');
  const [cessMode, setCessMode] = useState<CessMode>('none');
  const [cessRatePercent, setCessRatePercent] = useState('0');
  const [cessPerUnit, setCessPerUnit] = useState('0');

  const currentFilter = {
    search: search.trim() || undefined,
    type: filterType,
    categoryId: filterCategoryId ? Number(filterCategoryId) : null,
    status: filterStatus,
  };

  const loadData = useCallback(async () => {
    const [itemPage, catList, taxList, settings, whList] = await Promise.all([
      window.billingApi.listItemsPage({
        ...currentFilter,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
      window.billingApi.listCategories(),
      window.billingApi.listTaxRates(),
      window.billingApi.getSettings(),
      window.billingApi.listWarehouses(false),
    ]);
    setItems(itemPage.rows);
    setTotalItems(itemPage.total);
    setCategories(catList);
    setTaxRates(taxList);
    setWarehouses(whList);
    setStopNegativeStock(settings.stop_negative_stock);
  }, [page, search, filterType, filterCategoryId, filterStatus]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const resetFormFields = () => {
    setEditing(null);
    setActiveTab('pricing');
    setType('product');
    setName('');
    setSku('');
    setBarcode('');
    setDescription('');
    setIsActive(true);
    setHsnSac('');
    setCategoryId('');
    setUnit('PCS');
    setSalePrice('0');
    setPriceTaxMode('without_tax');
    setSaleDiscountPercent('0');
    setPurchasePrice('0');
    setTaxRateId(taxRates[0] ? String(taxRates[0].id) : '');
    setOpeningStock('0');
    const now = new Date();
    setOpeningDate(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`);
    setMinStock('0');
    setLocation('Main Godown');
    setWarehouseId(1);
    setTrackBatchExpiry(false);
    setTaxClassification('taxable');
    setCessMode('none');
    setCessRatePercent('0');
    setCessPerUnit('0');
    setError(null);
  };

  const openCreate = () => {
    resetFormFields();
    setShowForm(true);
  };

  const openEdit = (item: Item) => {
    setEditing(item);
    setActiveTab('pricing');
    setType(item.type);
    setName(item.name);
    setSku(item.sku);
    setBarcode(item.barcode || '');
    setDescription(item.description || '');
    setIsActive(item.is_active !== false);
    setHsnSac(item.hsn_sac);
    setCategoryId(item.category_id ? String(item.category_id) : '');
    setUnit(item.unit);
    setSalePrice(String(item.sale_price));
    setPriceTaxMode(item.price_tax_mode || 'without_tax');
    setSaleDiscountPercent(String(item.sale_discount_percent ?? 0));
    setPurchasePrice(String(item.purchase_price));
    setTaxRateId(item.tax_rate_id ? String(item.tax_rate_id) : '');
    setOpeningStock(String(item.opening_stock));
    const now = new Date();
    setOpeningDate(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`);
    if (item.type === 'product') {
      void window.billingApi.getStockMovements(item.id).then((mvs) => {
        const obMv = mvs.find((m) => m.reason === 'Opening Stock');
        if (obMv?.movement_date) setOpeningDate(obMv.movement_date);
      });
    }
    setMinStock(String(item.min_stock));
    setLocation(item.location || 'Main Godown');
    setTrackBatchExpiry(Boolean(item.track_batch_expiry));
    setTaxClassification(item.tax_classification ?? 'taxable');
    setCessMode(item.cess_mode ?? 'none');
    setCessRatePercent(String(item.cess_rate_percent ?? 0));
    setCessPerUnit(String(item.cess_per_unit ?? 0));
    setError(null);
    setShowForm(true);
  };

  const openAdjust = async (item: Item) => {
    setAdjustItem(item);
    setAdjQty('1');
    setAdjMode('add');
    setAdjReason('Stock Count Adjustment');
    setError(null);
    const hist = await window.billingApi.getStockMovements(item.id);
    setMovements(hist);
  };

  const handleAssignCode = async () => {
    const code = await window.billingApi.assignItemCode();
    setSku(code);
  };

  const handleGenerateBarcode = async () => {
    const bc = await window.billingApi.generateItemBarcode();
    setBarcode(bc);
  };

  const handleAddCategory = async () => {
    if (!newCategory.trim()) return;
    const cat = await window.billingApi.createCategory(newCategory.trim());
    setNewCategory('');
    await loadData();
    setCategoryId(String(cat.id));
  };

  const submitItem = async (keepOpen: boolean) => {
    setError(null);
    try {
      await window.billingApi.saveItem({
        id: editing?.id,
        type,
        name,
        sku,
        barcode,
        description,
        is_active: isActive,
        hsn_sac: hsnSac,
        category_id: categoryId ? Number(categoryId) : null,
        unit,
        sale_price: Number(salePrice) || 0,
        purchase_price: Number(purchasePrice) || 0,
        price_tax_mode: priceTaxMode,
        sale_discount_percent: Number(saleDiscountPercent) || 0,
        tax_rate_id: taxRateId ? Number(taxRateId) : null,
        opening_stock: type === 'product' ? Number(openingStock) || 0 : 0,
        opening_date: type === 'product' && (Number(openingStock) || 0) !== 0 ? openingDate : undefined,
        opening_warehouse_id: type === 'product' ? warehouseId : null,
        min_stock: type === 'product' ? Number(minStock) || 0 : 0,
        location: type === 'product' ? location : '',
        track_batch_expiry: type === 'product' ? trackBatchExpiry : false,
        tax_classification: taxClassification,
        cess_mode: cessMode,
        cess_rate_percent: cessMode === 'percent' || cessMode === 'both' ? Number(cessRatePercent) || 0 : 0,
        cess_per_unit: cessMode === 'per_unit' || cessMode === 'both' ? Number(cessPerUnit) || 0 : 0,
      });
      await loadData();
      onDataChanged();
      if (keepOpen) {
        resetFormFields();
      } else {
        setShowForm(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save item.');
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    await submitItem(false);
  };

  const handleAdjustSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustItem) return;
    const absQty = Math.abs(Number(adjQty) || 0);
    if (!absQty) return;
    const delta = adjMode === 'add' ? absQty : -absQty;
    setError(null);
    try {
      const updated = await window.billingApi.adjustStock({
        item_id: adjustItem.id,
        qty_delta: delta,
        reason: adjReason,
      });
      setAdjustItem(updated);
      const hist = await window.billingApi.getStockMovements(adjustItem.id);
      setMovements(hist);
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to adjust stock.');
    }
  };

  const handleDelete = async (item: Item) => {
    setError(null);
    try {
      await window.billingApi.deleteItem(item.id);
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete item.');
    }
  };

  const filtered = items;
  const visibleIds = filtered.map((it) => it.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleRow = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleSelectAllFiltered = async () => {
    const ids = await window.billingApi.listFilteredItemIds(currentFilter);
    setSelectedIds(ids);
  };

  const handleQuickStatus = async (active: boolean) => {
    if (selectedIds.length === 0) return;
    setError(null);
    try {
      await window.billingApi.executeBulkItemUpdate(selectedIds, { is_active: active });
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleQuickGenerateBarcodes = async () => {
    if (selectedIds.length === 0) return;
    setError(null);
    try {
      await window.billingApi.executeBulkItemUpdate(selectedIds, { generate_missing_barcodes: true });
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate barcodes.');
    }
  };

  const exportItemsCsv = async (mode: 'selected' | 'filtered' | 'all' | 'template') => {
    const header = ['Name', 'Type', 'SKU', 'Barcode', 'HSN/SAC', 'Unit', 'Tax Rate', 'Purchase Price', 'Selling Price', 'Opening Stock', 'Description'];
    if (mode === 'template') {
      const sample = ['Sample Router', 'product', 'SKU-001', '890000000001', '85176290', 'PCS', '18', '1000', '1500', '0', 'Sample item'];
      await window.billingApi.exportCsvFile('items-import-template', [header.join(','), sample.join(',')].join('\r\n'));
      return;
    }
    const allList = await window.billingApi.listItems();
    let targetRows = allList;
    if (mode === 'selected') {
      const set = new Set(selectedIds);
      targetRows = allList.filter((it) => set.has(it.id));
    } else if (mode === 'filtered') {
      const fIds = new Set(await window.billingApi.listFilteredItemIds(currentFilter));
      targetRows = allList.filter((it) => fIds.has(it.id));
    }
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      header.join(','),
      ...targetRows.map((it) =>
        [
          it.name,
          it.type,
          it.sku,
          it.barcode,
          it.hsn_sac,
          it.unit,
          it.tax_rate_percent ?? 0,
          it.purchase_price,
          it.sale_price,
          0, // Never overwrite stock quantities on re-import
          it.description,
        ]
          .map(esc)
          .join(',')
      ),
    ];
    await window.billingApi.exportCsvFile(`items-${mode}`, lines.join('\r\n'));
  };

  const openingStockValue =
    (Number(openingStock) || 0) * (Number(purchasePrice) || 0);

  return (
    <div className="card">
      <div className="toolbar">
        <div className="toolbar-left" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="search-box">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search item, code, barcode, HSN/SAC..."
            />
          </div>
          <select
            className="select-input"
            value={filterType}
            onChange={(e) => {
              setFilterType(e.target.value as 'all' | 'product' | 'service' | 'low');
              setPage(0);
            }}
          >
            <option value="all">All Types</option>
            <option value="product">Products</option>
            <option value="service">Services</option>
            <option value="low">Low Stock</option>
          </select>
          <select
            className="select-input"
            value={filterCategoryId}
            onChange={(e) => {
              setFilterCategoryId(e.target.value);
              setPage(0);
            }}
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <select
            className="select-input"
            value={filterStatus}
            onChange={(e) => {
              setFilterStatus(e.target.value as 'all' | 'active' | 'inactive');
              setPage(0);
            }}
          >
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <span className="badge" title="Configured in Settings">
            {stopNegativeStock ? 'Negative Stock Blocked' : 'Negative Stock Allowed'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={() => void exportItemsCsv('filtered')}>
            <Download size={14} /> Export Filtered
          </button>
          <button type="button" className="btn" onClick={() => void exportItemsCsv('template')}>
            Template
          </button>
          <button className="btn btn-primary" onClick={openCreate}>
            <Plus size={15} /> Add Item
          </button>
        </div>
      </div>

      {selectedIds.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            padding: '8px 14px',
            background: '#eff6ff',
            borderBottom: '1px solid #bfdbfe',
            fontSize: 13,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong>{selectedIds.length} selected</strong>
            {selectedIds.length < totalItems && (
              <button type="button" className="btn" onClick={() => void handleSelectAllFiltered()}>
                Select all {totalItems} filtered
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={() => setShowBulkModal(true)}>
              Bulk Edit
            </button>
            <button type="button" className="btn" onClick={() => void handleQuickStatus(true)}>
              Activate
            </button>
            <button type="button" className="btn" onClick={() => void handleQuickStatus(false)}>
              Deactivate
            </button>
            <button type="button" className="btn" onClick={() => void handleQuickGenerateBarcodes()}>
              <Barcode size={14} /> Gen Barcodes
            </button>
            <button type="button" className="btn" onClick={() => void exportItemsCsv('selected')}>
              <Download size={14} /> Export Selected
            </button>
            <button type="button" className="btn" onClick={() => setSelectedIds([])}>
              Clear
            </button>
          </div>
        </div>
      )}

      {error && !showForm && !adjustItem && <div className="error-banner">{error}</div>}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: 32 }}>
                <input
                  type="checkbox"
                  aria-label="Select visible items"
                  checked={allVisibleSelected}
                  onChange={toggleVisible}
                />
              </th>
              <th>Item Name</th>
              <th>Type</th>
              <th>HSN/SAC</th>
              <th>Tax</th>
              <th className="num">Sale Price</th>
              <th className="num">Avg Cost</th>
              <th className="num">Stock</th>
              <th className="num">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="empty-cell">
                  No items found. Click &ldquo;Add Item&rdquo; to create products or services.
                </td>
              </tr>
            ) : (
              filtered.map((it) => {
                const isLow =
                  it.type === 'product' && it.min_stock > 0 && it.current_stock <= it.min_stock;
                const isChecked = selectedIds.includes(it.id);
                return (
                  <tr key={it.id} style={{ opacity: it.is_active ? 1 : 0.6 }}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${it.name}`}
                        checked={isChecked}
                        onChange={() => toggleRow(it.id)}
                      />
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {it.name} {!it.is_active && <span className="badge">Inactive</span>}
                      </div>
                      {(it.sku || it.barcode) && (
                        <div style={{ fontSize: 11, color: '#64748b' }}>
                          {it.sku ? `Code: ${it.sku}` : ''} {it.barcode ? `| Barcode: ${it.barcode}` : ''}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`badge badge-${it.type}`}>{it.type}</span>
                    </td>
                    <td>{it.hsn_sac || '—'}</td>
                    <td>{it.tax_rate_name || '—'}</td>
                    <td className="num">
                      {formatMoney(it.sale_price, currency)}{' '}
                      <span style={{ fontSize: 11, color: '#64748b' }}>
                        ({it.price_tax_mode === 'with_tax' ? 'Incl' : 'Excl'})
                      </span>
                    </td>
                    <td className="num">
                      {it.type === 'product' ? formatMoney(it.avg_cost, currency) : '—'}
                    </td>
                    <td
                      className="num"
                      style={{ color: isLow ? '#d97706' : undefined, fontWeight: 600 }}
                    >
                      {it.type === 'product' ? `${it.current_stock} ${it.unit}` : '—'}
                    </td>
                    <td className="num">
                      <div className="row-actions">
                        {it.type === 'product' && (
                          <button
                            className="icon-btn"
                            title="Adjust Stock"
                            onClick={() => void openAdjust(it)}
                          >
                            <ArrowUpDown size={14} />
                          </button>
                        )}
                        <button className="icon-btn" title="Edit" onClick={() => openEdit(it)}>
                          <Pencil size={14} />
                        </button>
                        <button
                          className="icon-btn danger"
                          title="Delete"
                          onClick={() => void handleDelete(it)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderTop: '1px solid #e2e8f0', fontSize: 13 }}>
          <span>
            Showing {filtered.length === 0 ? 0 : page * PAGE_SIZE + 1}–{page * PAGE_SIZE + filtered.length} of {totalItems}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              Prev
            </button>
            <button
              type="button"
              className="btn"
              disabled={(page + 1) * PAGE_SIZE >= totalItems}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <strong>{editing ? 'Edit Item' : 'Add Item'}</strong>
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`btn ${type === 'product' ? 'btn-primary' : ''}`}
                    onClick={() => setType('product')}
                  >
                    Product
                  </button>
                  <button
                    type="button"
                    className={`btn ${type === 'service' ? 'btn-primary' : ''}`}
                    onClick={() => {
                      setType('service');
                      setActiveTab('pricing');
                    }}
                  >
                    Service
                  </button>
                </div>
              </div>
              <button className="btn" onClick={() => setShowForm(false)}>
                <X size={16} />
              </button>
            </div>

            {error && <div className="error-banner">{error}</div>}

            <form onSubmit={(e) => void handleSave(e)}>
              <div className="form-grid" style={{ gridTemplateColumns: '1.4fr 1fr 1fr' }}>
                <label className="field">
                  <span>Item Name *</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} required />
                </label>
                <label className="field">
                  <span>{type === 'product' ? 'Item HSN' : 'Item SAC'}</span>
                  <input value={hsnSac} onChange={(e) => setHsnSac(e.target.value)} />
                </label>
                <label className="field">
                  <span>Unit</span>
                  <select
                    className="select-input"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                  >
                    {DEFAULT_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="field">
                  <span>Item Code</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      style={{ flex: 1 }}
                      value={sku}
                      onChange={(e) => setSku(e.target.value)}
                      placeholder="SKU"
                    />
                    <button type="button" className="btn" onClick={() => void handleAssignCode()}>
                      <Wand2 size={14} /> Assign
                    </button>
                  </div>
                </div>
                <div className="field">
                  <span>Barcode</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      style={{ flex: 1 }}
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                      placeholder="EAN / Barcode"
                    />
                    <button type="button" className="btn" onClick={() => void handleGenerateBarcode()}>
                      <Barcode size={14} /> Gen
                    </button>
                  </div>
                </div>
                <div className="field">
                  <span>Description &amp; Status</span>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input
                      style={{ flex: 1 }}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Optional description..."
                    />
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                      <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                      Active
                    </label>
                  </div>
                </div>
                <label className="field">
                  <span>Category</span>
                  <select
                    className="select-input"
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                  >
                    <option value="">Uncategorized</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="field">
                  <span>Quick Add Category</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      style={{ flex: 1 }}
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value)}
                      placeholder="New category..."
                    />
                    <button type="button" className="btn" onClick={() => void handleAddCategory()}>
                      Add
                    </button>
                  </div>
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  borderBottom: '1px solid #e2e8f0',
                  margin: '16px 0 12px',
                  paddingBottom: 8,
                }}
              >
                <button
                  type="button"
                  className={`btn ${activeTab === 'pricing' ? 'btn-primary' : ''}`}
                  onClick={() => setActiveTab('pricing')}
                >
                  Pricing
                </button>
                {type === 'product' && (
                  <button
                    type="button"
                    className={`btn ${activeTab === 'stock' ? 'btn-primary' : ''}`}
                    onClick={() => setActiveTab('stock')}
                  >
                    Stock
                  </button>
                )}
              </div>

              {activeTab === 'pricing' && (
                <div className="form-grid">
                  <div className="field">
                    <span>Sale Price</span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        style={{ flex: 1 }}
                        type="number"
                        step="0.01"
                        value={salePrice}
                        onChange={(e) => setSalePrice(e.target.value)}
                      />
                      <select
                        className="select-input"
                        value={priceTaxMode}
                        onChange={(e) => setPriceTaxMode(e.target.value as PriceTaxMode)}
                      >
                        <option value="without_tax">Without Tax</option>
                        <option value="with_tax">With Tax</option>
                      </select>
                    </div>
                  </div>
                  <label className="field">
                    <span>Disc. On Sale Price (%)</span>
                    <input
                      type="number"
                      step="0.01"
                      value={saleDiscountPercent}
                      onChange={(e) => setSaleDiscountPercent(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Purchase Price</span>
                    <input
                      type="number"
                      step="0.01"
                      value={purchasePrice}
                      onChange={(e) => setPurchasePrice(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Tax Classification</span>
                    <select
                      className="select-input"
                      value={taxClassification}
                      onChange={(e) => setTaxClassification(e.target.value as TaxClassification)}
                    >
                      <option value="taxable">Taxable</option>
                      <option value="exempt">Exempt</option>
                      <option value="nil_rated">Nil-Rated (0%)</option>
                      <option value="non_gst">Non-GST</option>
                      <option value="zero_rated">Zero-Rated (Export/SEZ)</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Compensation Cess</span>
                    <select
                      className="select-input"
                      value={cessMode}
                      onChange={(e) => setCessMode(e.target.value as CessMode)}
                    >
                      <option value="none">None</option>
                      <option value="percent">Ad-Valorem (%)</option>
                      <option value="per_unit">Specific (Per Unit)</option>
                      <option value="both">% + Per Unit</option>
                    </select>
                  </label>
                  {(cessMode === 'percent' || cessMode === 'both') && (
                    <label className="field">
                      <span>Cess Rate (%)</span>
                      <input
                        className="text-input"
                        type="number"
                        step="0.01"
                        min="0"
                        value={cessRatePercent}
                        onChange={(e) => setCessRatePercent(e.target.value)}
                      />
                    </label>
                  )}
                  {(cessMode === 'per_unit' || cessMode === 'both') && (
                    <label className="field">
                      <span>Cess Per Unit</span>
                      <input
                        className="text-input"
                        type="number"
                        step="0.01"
                        min="0"
                        value={cessPerUnit}
                        onChange={(e) => setCessPerUnit(e.target.value)}
                      />
                    </label>
                  )}
                  <label className="field">
                    <span>Common HSN / SAC Lookup</span>
                    <select
                      className="select-input"
                      value=""
                      onChange={(e) => {
                        const chosen = COMMON_HSN_SAC.find((c) => c.code === e.target.value);
                        if (chosen) {
                          setHsnSac(chosen.code);
                          const matchedRate = taxRates.find((tr) => tr.rate_percent === chosen.default_gst_percent);
                          if (matchedRate) setTaxRateId(String(matchedRate.id));
                        }
                      }}
                    >
                      <option value="">Select standard {type === 'service' ? 'SAC' : 'HSN'}...</option>
                      {COMMON_HSN_SAC.filter((c) => c.item_type === type).map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code} — {c.description} ({c.default_gst_percent}%)
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>GST / Tax Rate</span>
                    <select
                      className="select-input"
                      value={taxRateId}
                      onChange={(e) => setTaxRateId(e.target.value)}
                    >
                      <option value="">None (0%)</option>
                      {taxRates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {activeTab === 'stock' && type === 'product' && (
                <div className="form-grid">
                  <label className="field">
                    <span>Opening Quantity ({unit})</span>
                    <input
                      type="number"
                      step="0.001"
                      value={openingStock}
                      onChange={(e) => setOpeningStock(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Opening Stock Date</span>
                    <input
                      type="date"
                      value={openingDate}
                      onChange={(e) => setOpeningDate(e.target.value)}
                      required={Number(openingStock) > 0}
                    />
                  </label>
                  <div className="field">
                    <span>Opening Stock Value</span>
                    <input
                      value={formatMoney(openingStockValue, currency)}
                      readOnly
                      style={{ background: '#f8fafc' }}
                    />
                  </div>
                  <label className="field">
                    <span>Min Stock Alert</span>
                    <input
                      type="number"
                      step="0.001"
                      value={minStock}
                      onChange={(e) => setMinStock(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Warehouse / Godown</span>
                    <select
                      className="select-input"
                      value={warehouseId}
                      onChange={(e) => {
                        const id = Number(e.target.value);
                        setWarehouseId(id);
                        const wh = warehouses.find((w) => w.id === id);
                        if (wh) setLocation(wh.name);
                      }}
                    >
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.code})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field" style={{ gridColumn: '1 / -1', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={trackBatchExpiry}
                      onChange={(e) => setTrackBatchExpiry(e.target.checked)}
                    />
                    <span>Track Batch &amp; Expiry (FEFO)</span>
                  </label>
                  {editing && (
                    <>
                      <div className="field">
                        <span>Current Stock</span>
                        <input
                          value={`${editing.current_stock} ${editing.unit}`}
                          readOnly
                          style={{ background: '#f8fafc' }}
                        />
                      </div>
                      <div className="field">
                        <span>Average Purchase Cost</span>
                        <input
                          value={formatMoney(editing.avg_cost, currency)}
                          readOnly
                          style={{ background: '#f8fafc' }}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button type="button" className="btn" onClick={() => setShowForm(false)}>
                  Cancel
                </button>
                {!editing && (
                  <button type="button" className="btn" onClick={() => void submitItem(true)}>
                    Save &amp; New
                  </button>
                )}
                <button type="submit" className="btn btn-primary">
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {adjustItem && (
        <div className="modal-backdrop" onClick={() => setAdjustItem(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Adjust Stock — {adjustItem.name}</strong>
              <button className="btn" onClick={() => setAdjustItem(null)}>
                <X size={16} />
              </button>
            </div>
            {error && <div className="error-banner">{error}</div>}
            <form onSubmit={(e) => void handleAdjustSubmit(e)} style={{ marginBottom: 16 }}>
              <div className="form-grid">
                <label className="field">
                  <span>Action</span>
                  <select
                    className="select-input"
                    value={adjMode}
                    onChange={(e) => setAdjMode(e.target.value as 'add' | 'reduce')}
                  >
                    <option value="add">Add Stock (+)</option>
                    <option value="reduce">Reduce Stock (-)</option>
                  </select>
                </label>
                <label className="field">
                  <span>Quantity ({adjustItem.unit})</span>
                  <input
                    type="number"
                    step="0.001"
                    value={adjQty}
                    onChange={(e) => setAdjQty(e.target.value)}
                    required
                  />
                </label>
                <label className="field full">
                  <span>Reason</span>
                  <input value={adjReason} onChange={(e) => setAdjReason(e.target.value)} />
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                <button type="submit" className="btn btn-primary">
                  Apply Adjustment
                </button>
              </div>
            </form>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Reason</th>
                  <th className="num">Delta</th>
                </tr>
              </thead>
              <tbody>
                {movements.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="empty-cell">
                      No stock movements recorded.
                    </td>
                  </tr>
                ) : (
                  movements.map((m) => (
                    <tr key={m.id}>
                      <td>{m.movement_date}</td>
                      <td>{m.reason}</td>
                      <td
                        className="num"
                        style={{
                          fontWeight: 600,
                          color: m.qty_delta >= 0 ? '#16a34a' : '#e11d48',
                        }}
                      >
                        {m.qty_delta >= 0 ? `+${m.qty_delta}` : m.qty_delta}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showBulkModal && (
        <BulkEditItemsModal
          selectedIds={selectedIds}
          categories={categories}
          taxRates={taxRates}
          onClose={() => setShowBulkModal(false)}
          onApplied={() => {
            void loadData();
            onDataChanged();
          }}
        />
      )}
    </div>
  );
}
