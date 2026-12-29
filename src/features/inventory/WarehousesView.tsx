import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRightLeft, Eye, Pencil, Plus, RotateCcw, Search, Trash2, Warehouse as WarehouseIcon, X } from 'lucide-react';
import type { Item, StockTransfer, Warehouse, WarehouseStockRow } from '@shared/types';

interface WarehousesViewProps {
  currency: string;
  onDataChanged: () => void;
}

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function WarehousesView({ currency, onDataChanged }: WarehousesViewProps) {
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [stockRows, setStockRows] = useState<WarehouseStockRow[]>([]);
  const [selectedWh, setSelectedWh] = useState<Warehouse | null>(null);
  const [tab, setTab] = useState<'warehouses' | 'transfers'>('warehouses');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('active');
  const [error, setError] = useState<string | null>(null);

  // Add/Edit Warehouse modal
  const [showWhModal, setShowWhModal] = useState(false);
  const [editWhId, setEditWhId] = useState<number | undefined>(undefined);
  const [whName, setWhName] = useState('');
  const [whCode, setWhCode] = useState('');
  const [whAddress, setWhAddress] = useState('');
  const [whContact, setWhContact] = useState('');
  const [whPhone, setWhPhone] = useState('');
  const [whDesc, setWhDesc] = useState('');
  const [whDefault, setWhDefault] = useState(false);
  const [whActive, setWhActive] = useState(true);

  // Stock Transfer modal
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [trfDate, setTrfDate] = useState(new Date().toISOString().slice(0, 10));
  const [fromWhId, setFromWhId] = useState('');
  const [toWhId, setToWhId] = useState('');
  const [trfItemId, setTrfItemId] = useState('');
  const [trfQty, setTrfQty] = useState('1');
  const [trfNotes, setTrfNotes] = useState('');
  const [sourceAvailQty, setSourceAvailQty] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    const [whs, trfs, itemList, whStock] = await Promise.all([
      window.billingApi.listWarehouses(true),
      window.billingApi.listStockTransfers(),
      window.billingApi.listItems(),
      window.billingApi.getWarehouseStockSummary(),
    ]);
    setWarehouses(whs);
    setTransfers(trfs);
    setItems(itemList.filter((i) => i.type === 'product'));
    setStockRows(whStock);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (fromWhId && trfItemId) {
      void window.billingApi
        .getWarehouseStock(Number(trfItemId), Number(fromWhId))
        .then(setSourceAvailQty);
    } else {
      setSourceAvailQty(null);
    }
  }, [fromWhId, trfItemId]);

  const openAddWh = () => {
    setEditWhId(undefined);
    setWhName('');
    setWhCode('');
    setWhAddress('');
    setWhContact('');
    setWhPhone('');
    setWhDesc('');
    setWhDefault(false);
    setWhActive(true);
    setError(null);
    setShowWhModal(true);
  };

  const openEditWh = (w: Warehouse) => {
    setEditWhId(w.id);
    setWhName(w.name);
    setWhCode(w.code);
    setWhAddress(w.address);
    setWhContact(w.contact_person);
    setWhPhone(w.phone);
    setWhDesc(w.description);
    setWhDefault(w.is_default);
    setWhActive(w.is_active);
    setError(null);
    setShowWhModal(true);
  };

  const handleSaveWh = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await window.billingApi.saveWarehouse({
        id: editWhId,
        name: whName,
        code: whCode,
        address: whAddress,
        contact_person: whContact,
        phone: whPhone,
        description: whDesc,
        is_default: whDefault,
        is_active: whActive,
      });
      setShowWhModal(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save warehouse.');
    }
  };

  const handleDeactivateWh = async (id: number) => {
    setError(null);
    try {
      await window.billingApi.deactivateWarehouse(id);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to deactivate warehouse.');
    }
  };

  const handleDeleteWh = async (id: number) => {
    setError(null);
    try {
      await window.billingApi.deleteWarehouse(id);
      if (selectedWh?.id === id) setSelectedWh(null);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete warehouse.');
    }
  };

  const openTransferModal = () => {
    const activeWhs = warehouses.filter((w) => w.is_active);
    setFromWhId(activeWhs[0] ? String(activeWhs[0].id) : '');
    setToWhId(activeWhs[1] ? String(activeWhs[1].id) : '');
    setTrfItemId(items[0] ? String(items[0].id) : '');
    setTrfQty('1');
    setTrfNotes('');
    setTrfDate(new Date().toISOString().slice(0, 10));
    setError(null);
    setShowTransferModal(true);
  };

  const handleCreateTransfer = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await window.billingApi.createStockTransfer({
        transfer_date: trfDate,
        from_warehouse_id: Number(fromWhId),
        to_warehouse_id: Number(toWhId),
        item_id: Number(trfItemId),
        qty: Number(trfQty),
        notes: trfNotes,
      });
      setShowTransferModal(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record stock transfer.');
    }
  };

  const handleReverseTransfer = async (id: number) => {
    setError(null);
    try {
      await window.billingApi.reverseStockTransfer(id, new Date().toISOString().slice(0, 10));
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reverse transfer.');
    }
  };

  const q = search.trim().toLowerCase();
  const filteredWh = warehouses.filter((w) => {
    if (statusFilter === 'active' && !w.is_active) return false;
    if (statusFilter === 'inactive' && w.is_active) return false;
    if (!q) return true;
    return w.name.toLowerCase().includes(q) || w.code.toLowerCase().includes(q);
  });

  const whTotals = (whId: number) => {
    const rows = stockRows.filter((r) => r.warehouse_id === whId);
    const totalQty = rows.reduce((s, r) => s + r.qty, 0);
    const totalVal = rows.reduce((s, r) => s + r.stock_value, 0);
    return { totalQty, totalVal };
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card">
        <div className="toolbar">
          <div className="toolbar-left">
            <button className={`btn ${tab === 'warehouses' ? 'btn-primary' : ''}`} onClick={() => setTab('warehouses')}>
              <WarehouseIcon size={15} /> Warehouses ({warehouses.length})
            </button>
            <button className={`btn ${tab === 'transfers' ? 'btn-primary' : ''}`} onClick={() => setTab('transfers')}>
              <ArrowRightLeft size={15} /> Stock Transfers ({transfers.length})
            </button>
            <div className="search-box">
              <Search size={14} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search warehouse..." />
            </div>
            {tab === 'warehouses' && (
              <select
                className="select-input"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              >
                <option value="active">Active Only</option>
                <option value="all">All Statuses</option>
                <option value="inactive">Inactive Only</option>
              </select>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={openTransferModal}>
              <ArrowRightLeft size={15} /> Stock Transfer
            </button>
            <button className="btn btn-primary" onClick={openAddWh}>
              <Plus size={15} /> Add Warehouse
            </button>
          </div>
        </div>

        {error && <div className="error-banner">{error}</div>}

        {tab === 'warehouses' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Warehouse Name</th>
                  <th>Contact</th>
                  <th>Status</th>
                  <th className="num">Total Qty</th>
                  <th className="num">Stock Value</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredWh.map((w) => {
                  const tot = whTotals(w.id);
                  return (
                    <tr key={w.id}>
                      <td style={{ fontWeight: 600 }}>{w.code}</td>
                      <td>
                        {w.name}{' '}
                        {w.is_default && <span className="badge badge-paid">Default</span>}
                      </td>
                      <td>{w.contact_person || w.phone || '—'}</td>
                      <td>
                        <span className={`badge ${w.is_active ? 'badge-paid' : 'badge-cancelled'}`}>
                          {w.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="num">{tot.totalQty}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatMoney(tot.totalVal, currency)}</td>
                      <td className="num">
                        <div className="row-actions">
                          <button className="icon-btn" title="View Stock" onClick={() => setSelectedWh(w)}>
                            <Eye size={14} />
                          </button>
                          <button className="icon-btn" title="Edit" onClick={() => openEditWh(w)}>
                            <Pencil size={14} />
                          </button>
                          {!w.is_default && w.is_active && (
                            <button className="icon-btn" title="Deactivate" onClick={() => void handleDeactivateWh(w.id)}>
                              <X size={14} />
                            </button>
                          )}
                          {!w.is_default && (
                            <button className="icon-btn danger" title="Delete" onClick={() => void handleDeleteWh(w.id)}>
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'transfers' && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Transfer #</th>
                  <th>Item</th>
                  <th>From Warehouse</th>
                  <th>To Warehouse</th>
                  <th className="num">Qty</th>
                  <th>Status</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {transfers.length === 0 ? (
                  <tr><td colSpan={8} className="empty-cell">No stock transfers recorded yet.</td></tr>
                ) : (
                  transfers.map((t) => (
                    <tr key={t.id}>
                      <td>{t.transfer_date}</td>
                      <td style={{ fontWeight: 600 }}>{t.transfer_number}</td>
                      <td>{t.item_name}</td>
                      <td>{t.from_warehouse_name}</td>
                      <td>{t.to_warehouse_name}</td>
                      <td className="num">{t.qty}</td>
                      <td>
                        <span className={`badge ${t.status === 'completed' ? 'badge-paid' : 'badge-cancelled'}`}>
                          {t.status}
                        </span>
                      </td>
                      <td className="num">
                        {t.status === 'completed' && (
                          <button className="icon-btn" title="Reverse Transfer" onClick={() => void handleReverseTransfer(t.id)}>
                            <RotateCcw size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedWh && (
        <div className="card">
          <div className="modal-header" style={{ marginBottom: 10 }}>
            <strong>Stock in {selectedWh.name} ({selectedWh.code})</strong>
            <button className="btn" onClick={() => setSelectedWh(null)}><X size={15} /></button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>SKU</th>
                  <th>Unit</th>
                  <th className="num">Qty</th>
                  <th className="num">Avg Cost</th>
                  <th className="num">Stock Value</th>
                  <th>Alert</th>
                </tr>
              </thead>
              <tbody>
                {stockRows
                  .filter((r) => r.warehouse_id === selectedWh.id)
                  .map((r) => (
                    <tr key={r.item_id}>
                      <td style={{ fontWeight: 600 }}>{r.item_name}</td>
                      <td>{r.sku || '—'}</td>
                      <td>{r.unit}</td>
                      <td className="num">{r.qty}</td>
                      <td className="num">{formatMoney(r.avg_cost, currency)}</td>
                      <td className="num">{formatMoney(r.stock_value, currency)}</td>
                      <td>
                        {r.is_negative_stock ? (
                          <span className="badge badge-cancelled">Negative</span>
                        ) : r.is_out_of_stock ? (
                          <span className="badge badge-cancelled">Out of Stock</span>
                        ) : r.is_low_stock ? (
                          <span className="badge">Low Stock</span>
                        ) : (
                          <span className="badge badge-paid">OK</span>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showWhModal && (
        <div className="modal-backdrop" onClick={() => setShowWhModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>{editWhId ? 'Edit Warehouse' : 'Add Warehouse'}</strong>
              <button className="btn" onClick={() => setShowWhModal(false)}><X size={16} /></button>
            </div>
            <form onSubmit={(e) => void handleSaveWh(e)} style={{ display: 'grid', gap: 10 }}>
              <div className="form-grid">
                <label className="field">
                  <span>Warehouse Name *</span>
                  <input value={whName} onChange={(e) => setWhName(e.target.value)} required />
                </label>
                <label className="field">
                  <span>Unique Code *</span>
                  <input value={whCode} onChange={(e) => setWhCode(e.target.value.toUpperCase())} required placeholder="e.g. BLR-02" />
                </label>
              </div>
              <label className="field">
                <span>Address</span>
                <input value={whAddress} onChange={(e) => setWhAddress(e.target.value)} />
              </label>
              <div className="form-grid">
                <label className="field">
                  <span>Contact Person</span>
                  <input value={whContact} onChange={(e) => setWhContact(e.target.value)} />
                </label>
                <label className="field">
                  <span>Phone Number</span>
                  <input value={whPhone} onChange={(e) => setWhPhone(e.target.value)} />
                </label>
              </div>
              <label className="field">
                <span>Description</span>
                <input value={whDesc} onChange={(e) => setWhDesc(e.target.value)} />
              </label>
              <div style={{ display: 'flex', gap: 16 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={whDefault} onChange={(e) => setWhDefault(e.target.checked)} />
                  <span>Default Warehouse</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={whActive} onChange={(e) => setWhActive(e.target.checked)} />
                  <span>Active</span>
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn" onClick={() => setShowWhModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Warehouse</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showTransferModal && (
        <div className="modal-backdrop" onClick={() => setShowTransferModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>New Stock Transfer</strong>
              <button className="btn" onClick={() => setShowTransferModal(false)}><X size={16} /></button>
            </div>
            <form onSubmit={(e) => void handleCreateTransfer(e)} style={{ display: 'grid', gap: 10 }}>
              <div className="form-grid">
                <label className="field">
                  <span>Source Warehouse *</span>
                  <select className="select-input" value={fromWhId} onChange={(e) => setFromWhId(e.target.value)} required>
                    {warehouses.filter((w) => w.is_active).map((w) => (
                      <option key={w.id} value={w.id}>{w.name} ({w.code})</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Destination Warehouse *</span>
                  <select className="select-input" value={toWhId} onChange={(e) => setToWhId(e.target.value)} required>
                    <option value="">Select destination...</option>
                    {warehouses.filter((w) => w.is_active && String(w.id) !== fromWhId).map((w) => (
                      <option key={w.id} value={w.id}>{w.name} ({w.code})</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="field">
                <span>Product Item *</span>
                <select className="select-input" value={trfItemId} onChange={(e) => setTrfItemId(e.target.value)} required>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>{i.name} (Total: {i.current_stock} {i.unit})</option>
                  ))}
                </select>
              </label>
              {sourceAvailQty !== null && (
                <div style={{ fontSize: 12, color: '#475569' }}>
                  Available in source warehouse: <strong>{sourceAvailQty}</strong>
                </div>
              )}
              <div className="form-grid">
                <label className="field">
                  <span>Transfer Qty *</span>
                  <input type="number" step="0.01" min="0.01" value={trfQty} onChange={(e) => setTrfQty(e.target.value)} required />
                </label>
                <label className="field">
                  <span>Transfer Date *</span>
                  <input type="date" value={trfDate} onChange={(e) => setTrfDate(e.target.value)} required />
                </label>
              </div>
              <label className="field">
                <span>Notes</span>
                <input value={trfNotes} onChange={(e) => setTrfNotes(e.target.value)} />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn" onClick={() => setShowTransferModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Transfer Stock</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
