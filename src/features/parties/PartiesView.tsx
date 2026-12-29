import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Eye, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type {
  BalanceType,
  LedgerEntry,
  Party,
  PartyGstType,
  PartyType,
  PaymentTerms,
} from '@shared/types';

interface PartiesViewProps {
  currency: string;
  onDataChanged: () => void;
}

type ModalTab = 'gst' | 'credit' | 'additional';

interface CustomFieldPair {
  label: string;
  value: string;
  enabled: boolean;
}

const DEFAULT_CUSTOM_FIELDS: CustomFieldPair[] = [
  { label: 'Additional Field 1', value: '', enabled: false },
  { label: 'Additional Field 2', value: '', enabled: false },
  { label: 'Additional Field 3', value: '', enabled: false },
  { label: 'Additional Field 4', value: '', enabled: false },
];

function parseCustomFields(jsonStr: string): CustomFieldPair[] {
  try {
    const parsed = JSON.parse(jsonStr);
    if (Array.isArray(parsed) && parsed.length === 4) {
      return parsed;
    }
  } catch {
    // Fallback to defaults
  }
  return DEFAULT_CUSTOM_FIELDS.map((f) => ({ ...f }));
}

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function PartiesView({ currency, onDataChanged }: PartiesViewProps) {
  const [parties, setParties] = useState<Party[]>([]);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'customer' | 'supplier'>('all');
  const [editing, setEditing] = useState<Party | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [activeTab, setActiveTab] = useState<ModalTab>('gst');
  const [detailParty, setDetailParty] = useState<Party | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [type, setType] = useState<PartyType>('customer');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [gstType, setGstType] = useState<PartyGstType>('unregistered');
  const [stateCode, setStateCode] = useState('29');
  const [address, setAddress] = useState('');
  const [showShipping, setShowShipping] = useState(false);
  const [shippingAddress, setShippingAddress] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [balanceType, setBalanceType] = useState<BalanceType>('receivable');
  const [openingDate, setOpeningDate] = useState(new Date().toISOString().slice(0, 10));
  const [creditLimitEnabled, setCreditLimitEnabled] = useState(false);
  const [creditLimit, setCreditLimit] = useState('0');
  const [defaultPaymentTerms, setDefaultPaymentTerms] = useState<PaymentTerms>('');
  const [customFields, setCustomFields] = useState<CustomFieldPair[]>(
    DEFAULT_CUSTOM_FIELDS.map((f) => ({ ...f }))
  );

  const loadParties = useCallback(async () => {
    const list = await window.billingApi.listParties();
    setParties(list);
  }, []);

  useEffect(() => {
    void loadParties();
  }, [loadParties]);

  const resetFormFields = () => {
    setEditing(null);
    setActiveTab('gst');
    setName('');
    setType('customer');
    setPhone('');
    setEmail('');
    setGstin('');
    setGstType('unregistered');
    setStateCode('29');
    setAddress('');
    setShowShipping(false);
    setShippingAddress('');
    setOpeningBalance('0');
    setBalanceType('receivable');
    setOpeningDate(new Date().toISOString().slice(0, 10));
    setCreditLimitEnabled(false);
    setCreditLimit('0');
    setDefaultPaymentTerms('');
    setCustomFields(DEFAULT_CUSTOM_FIELDS.map((f) => ({ ...f })));
    setError(null);
  };

  const openCreate = () => {
    resetFormFields();
    setShowForm(true);
  };

  const openEdit = (p: Party) => {
    setEditing(p);
    setActiveTab('gst');
    setName(p.name);
    setType(p.type);
    setPhone(p.phone);
    setEmail(p.email);
    setGstin(p.gstin);
    setGstType(p.gst_type || 'unregistered');
    setStateCode(p.state_code);
    setAddress(p.address);
    setShowShipping(Boolean(p.shipping_address));
    setShippingAddress(p.shipping_address || '');
    setOpeningBalance(String(p.opening_balance));
    setBalanceType(p.balance_type);
    setOpeningDate(p.opening_date || new Date().toISOString().slice(0, 10));
    setCreditLimitEnabled(Boolean(p.credit_limit_enabled));
    setCreditLimit(String(p.credit_limit));
    setDefaultPaymentTerms(p.default_payment_terms ?? '');
    setCustomFields(parseCustomFields(p.custom_fields_json));
    setError(null);
    setShowForm(true);
  };

  const openDetails = async (p: Party) => {
    setDetailParty(p);
    const rows = await window.billingApi.getPartyLedger(p.id);
    setLedgerEntries(rows);
  };

  const submitParty = async (keepOpen: boolean) => {
    setError(null);
    const trimmedGstin = gstin.trim().toUpperCase();
    if (trimmedGstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(trimmedGstin)) {
      setError('GSTIN must be 15 alphanumeric characters starting with a 2-digit state code.');
      return;
    }

    try {
      await window.billingApi.saveParty({
        id: editing?.id,
        name,
        type,
        phone,
        email,
        gstin: trimmedGstin,
        gst_type: gstType,
        state_code: stateCode,
        address,
        shipping_address: showShipping ? shippingAddress : '',
        opening_balance: Number(openingBalance) || 0,
        balance_type: balanceType,
        opening_date: openingDate,
        credit_limit_enabled: creditLimitEnabled,
        credit_limit: creditLimitEnabled ? Number(creditLimit) || 0 : 0,
        default_payment_terms: defaultPaymentTerms,
        custom_fields_json: JSON.stringify(customFields),
      });
      await loadParties();
      onDataChanged();
      if (keepOpen) {
        resetFormFields();
      } else {
        setShowForm(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save party.');
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    await submitParty(false);
  };

  const handleDelete = async (p: Party) => {
    setError(null);
    try {
      await window.billingApi.deleteParty(p.id);
      if (detailParty?.id === p.id) setDetailParty(null);
      await loadParties();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete party.');
    }
  };

  const filtered = parties.filter((p) => {
    if (filterType !== 'all' && p.type !== filterType && p.type !== 'both') return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.phone.toLowerCase().includes(q) ||
      p.gstin.toLowerCase().includes(q)
    );
  });

  return (
    <div className="card">
      <div className="toolbar">
        <div className="toolbar-left">
          <div className="search-box">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, GSTIN..."
            />
          </div>
          <select
            className="select-input"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | 'customer' | 'supplier')}
          >
            <option value="all">All Parties</option>
            <option value="customer">Customers</option>
            <option value="supplier">Suppliers</option>
          </select>
        </div>
        <button className="btn btn-primary" onClick={openCreate}>
          <Plus size={15} /> Add Party
        </button>
      </div>

      {error && !showForm && <div className="error-banner">{error}</div>}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Phone</th>
              <th>GST Type / GSTIN</th>
              <th className="num">Balance</th>
              <th className="num">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="empty-cell">
                  No parties found. Click &ldquo;Add Party&rdquo; to create your first customer or
                  supplier.
                </td>
              </tr>
            ) : (
              filtered.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontWeight: 600 }}>{p.name}</td>
                  <td>
                    <span className={`badge badge-${p.type}`}>{p.type}</span>
                  </td>
                  <td>{p.phone || '—'}</td>
                  <td>
                    <div style={{ fontSize: 12 }}>
                      {p.gstin ? `${p.gstin} (State ${p.state_code || '—'})` : 'Unregistered'}
                    </div>
                    <div style={{ fontSize: 11, color: '#64748b', textTransform: 'capitalize' }}>
                      {p.gst_type}
                    </div>
                  </td>
                  <td
                    className="num"
                    style={{
                      fontWeight: 600,
                      color: p.balance_type === 'receivable' ? '#16a34a' : '#e11d48',
                    }}
                  >
                    {formatMoney(p.current_balance, currency)}{' '}
                    <span style={{ fontSize: 11, fontWeight: 400 }}>
                      ({p.balance_type === 'receivable' ? 'Dr' : 'Cr'})
                    </span>
                  </td>
                  <td className="num">
                    <div className="row-actions">
                      <button
                        className="icon-btn"
                        title="Details & Ledger"
                        onClick={() => void openDetails(p)}
                      >
                        <Eye size={14} />
                      </button>
                      <button className="icon-btn" title="Edit" onClick={() => openEdit(p)}>
                        <Pencil size={14} />
                      </button>
                      <button
                        className="icon-btn danger"
                        title="Delete"
                        onClick={() => void handleDelete(p)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>{editing ? 'Edit Party' : 'Add Party'}</strong>
              <button className="btn" onClick={() => setShowForm(false)}>
                <X size={16} />
              </button>
            </div>

            {error && <div className="error-banner">{error}</div>}

            <form onSubmit={(e) => void handleSave(e)}>
              <div className="form-grid" style={{ gridTemplateColumns: '1.3fr 1fr 1fr 1fr' }}>
                <label className="field">
                  <span>Party Name *</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} required />
                </label>
                <label className="field">
                  <span>Party Type</span>
                  <select
                    className="select-input"
                    value={type}
                    onChange={(e) => setType(e.target.value as PartyType)}
                  >
                    <option value="customer">Customer</option>
                    <option value="supplier">Supplier</option>
                    <option value="both">Both</option>
                  </select>
                </label>
                <label className="field">
                  <span>GSTIN</span>
                  <input
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="15-char GSTIN"
                  />
                </label>
                <label className="field">
                  <span>Phone Number</span>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} />
                </label>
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
                  className={`btn ${activeTab === 'gst' ? 'btn-primary' : ''}`}
                  onClick={() => setActiveTab('gst')}
                >
                  GST &amp; Address
                </button>
                <button
                  type="button"
                  className={`btn ${activeTab === 'credit' ? 'btn-primary' : ''}`}
                  onClick={() => setActiveTab('credit')}
                >
                  Credit &amp; Balance
                </button>
                <button
                  type="button"
                  className={`btn ${activeTab === 'additional' ? 'btn-primary' : ''}`}
                  onClick={() => setActiveTab('additional')}
                >
                  Additional Fields
                </button>
              </div>

              {activeTab === 'gst' && (
                <div className="form-grid">
                  <label className="field">
                    <span>GST Type</span>
                    <select
                      className="select-input"
                      value={gstType}
                      onChange={(e) => setGstType(e.target.value as PartyGstType)}
                    >
                      <option value="unregistered">Unregistered/Consumer</option>
                      <option value="regular">Registered Business - Regular</option>
                      <option value="composition">Registered Business - Composition</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>State Code</span>
                    <input value={stateCode} onChange={(e) => setStateCode(e.target.value)} />
                  </label>
                  <label className="field full">
                    <span>Email ID</span>
                    <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </label>
                  <label className="field full">
                    <span>Billing Address</span>
                    <input value={address} onChange={(e) => setAddress(e.target.value)} />
                  </label>
                  <div className="field full">
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={showShipping}
                        onChange={(e) => setShowShipping(e.target.checked)}
                      />
                      <span>Enable Shipping Address</span>
                    </label>
                  </div>
                  {showShipping && (
                    <label className="field full">
                      <span>Shipping Address</span>
                      <input
                        value={shippingAddress}
                        onChange={(e) => setShippingAddress(e.target.value)}
                      />
                    </label>
                  )}
                </div>
              )}

              {activeTab === 'credit' && (
                <div className="form-grid">
                  <label className="field">
                    <span>Opening Balance</span>
                    <input
                      type="number"
                      step="0.01"
                      value={openingBalance}
                      onChange={(e) => setOpeningBalance(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Balance Type</span>
                    <select
                      className="select-input"
                      value={balanceType}
                      onChange={(e) => setBalanceType(e.target.value as BalanceType)}
                    >
                      <option value="receivable">To Receive (Dr)</option>
                      <option value="payable">To Pay (Cr)</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>As Of Date</span>
                    <input
                      type="date"
                      value={openingDate}
                      onChange={(e) => setOpeningDate(e.target.value)}
                    />
                  </label>
                  <div className="field">
                    <span>Credit Limit</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 6 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={creditLimitEnabled}
                          onChange={(e) => setCreditLimitEnabled(e.target.checked)}
                        />
                        <span>{creditLimitEnabled ? 'Custom Limit' : 'No Limit'}</span>
                      </label>
                      {creditLimitEnabled && (
                        <input
                          type="number"
                          step="0.01"
                          value={creditLimit}
                          onChange={(e) => setCreditLimit(e.target.value)}
                          placeholder="Limit amount"
                        />
                      )}
                    </div>
                  </div>
                  <label className="field">
                    <span>Default Payment Terms</span>
                    <select
                      className="select-input"
                      value={defaultPaymentTerms}
                      onChange={(e) => setDefaultPaymentTerms(e.target.value as PaymentTerms)}
                    >
                      <option value="">None (No Default)</option>
                      <option value="due_on_receipt">Due Immediately</option>
                      <option value="net_7">7 Days</option>
                      <option value="net_15">15 Days</option>
                      <option value="net_30">30 Days</option>
                      <option value="net_45">45 Days</option>
                    </select>
                  </label>
                </div>
              )}

              {activeTab === 'additional' && (
                <div style={{ display: 'grid', gap: 10 }}>
                  {customFields.map((cf, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'auto 1fr 1fr',
                        gap: 8,
                        alignItems: 'center',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={cf.enabled}
                        onChange={(e) =>
                          setCustomFields((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, enabled: e.target.checked } : item
                            )
                          )
                        }
                      />
                      <input
                        className="cell-input"
                        value={cf.label}
                        onChange={(e) =>
                          setCustomFields((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, label: e.target.value } : item
                            )
                          )
                        }
                        placeholder={`Additional Field ${idx + 1} Name`}
                      />
                      <input
                        className="cell-input"
                        value={cf.value}
                        disabled={!cf.enabled}
                        onChange={(e) =>
                          setCustomFields((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, value: e.target.value } : item
                            )
                          )
                        }
                        placeholder="Default value"
                      />
                    </div>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button type="button" className="btn" onClick={() => setShowForm(false)}>
                  Cancel
                </button>
                {!editing && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void submitParty(true)}
                  >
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

      {detailParty && (
        <div className="modal-backdrop" onClick={() => setDetailParty(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <BookOpen size={17} />
                <strong>Party Details &amp; Ledger — {detailParty.name}</strong>
              </div>
              <button className="btn" onClick={() => setDetailParty(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="two-col" style={{ marginBottom: 14 }}>
              <div className="meta-list">
                <div className="meta-row">
                  <span className="meta-key">GST Type / GSTIN</span>
                  <span className="meta-val">
                    {detailParty.gst_type} · {detailParty.gstin || 'None'}
                  </span>
                </div>
                <div className="meta-row">
                  <span className="meta-key">Phone / Email</span>
                  <span className="meta-val">
                    {detailParty.phone || '—'} · {detailParty.email || '—'}
                  </span>
                </div>
                <div className="meta-row">
                  <span className="meta-key">Billing Address</span>
                  <span className="meta-val">{detailParty.address || '—'}</span>
                </div>
                {detailParty.shipping_address && (
                  <div className="meta-row">
                    <span className="meta-key">Shipping Address</span>
                    <span className="meta-val">{detailParty.shipping_address}</span>
                  </div>
                )}
              </div>
              <div className="meta-list">
                <div className="meta-row">
                  <span className="meta-key">Opening Balance</span>
                  <span className="meta-val">
                    {formatMoney(detailParty.opening_balance, currency)} ({detailParty.balance_type}
                    )
                  </span>
                </div>
                <div className="meta-row">
                  <span className="meta-key">Current Balance</span>
                  <span className="meta-val">
                    {formatMoney(detailParty.current_balance, currency)}
                  </span>
                </div>
                <div className="meta-row">
                  <span className="meta-key">Credit Limit</span>
                  <span className="meta-val">
                    {detailParty.credit_limit_enabled
                      ? formatMoney(detailParty.credit_limit, currency)
                      : 'No Limit'}
                  </span>
                </div>
              </div>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Narration</th>
                  <th className="num">Debit</th>
                  <th className="num">Credit</th>
                </tr>
              </thead>
              <tbody>
                {ledgerEntries.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="empty-cell">
                      No transaction ledger entries yet.
                    </td>
                  </tr>
                ) : (
                  ledgerEntries.map((entry) => (
                    <tr key={entry.id}>
                      <td>{entry.entry_date}</td>
                      <td>{entry.narration}</td>
                      <td className="num">{formatMoney(entry.debit, currency)}</td>
                      <td className="num">{formatMoney(entry.credit, currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
