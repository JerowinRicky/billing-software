import { useState, type FormEvent } from 'react';
import { Building2, Check, Plus, X } from 'lucide-react';
import { INDIAN_STATES, validateGstin, type GstRegistrationType } from '@shared/gst';
import type { Company } from '@shared/types';

interface CompanyModalProps {
  companies: Company[];
  activeCompany: Company;
  onClose: () => void;
  onSwitch: (companyId: number) => Promise<void>;
  onCreate: (input: {
    name: string;
    gstin: string;
    gst_registration_type?: GstRegistrationType;
    registered_name?: string;
    registration_address?: string;
    phone: string;
    state_code: string;
    address: string;
  }) => Promise<void>;
  onUpdate: (input: {
    id: number;
    name: string;
    gstin: string;
    gst_registration_type?: GstRegistrationType;
    registered_name?: string;
    registration_address?: string;
    phone: string;
    state_code: string;
    address: string;
  }) => Promise<void>;
}

export function CompanyModal({
  companies,
  activeCompany,
  onClose,
  onSwitch,
  onCreate,
  onUpdate,
}: CompanyModalProps) {
  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [name, setName] = useState(activeCompany.name);
  const [gstin, setGstin] = useState(activeCompany.gstin);
  const [regType, setRegType] = useState<GstRegistrationType>(activeCompany.gst_registration_type ?? 'regular');
  const [registeredName, setRegisteredName] = useState(activeCompany.registered_name ?? activeCompany.name);
  const [regAddress, setRegAddress] = useState(activeCompany.registration_address ?? activeCompany.address);
  const [phone, setPhone] = useState(activeCompany.phone);
  const [stateCode, setStateCode] = useState(activeCompany.state_code);
  const [address, setAddress] = useState(activeCompany.address);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setName('');
    setGstin('');
    setRegType('regular');
    setRegisteredName('');
    setRegAddress('');
    setPhone('');
    setStateCode('29');
    setAddress('');
    setFormError(null);
    setMode('create');
  };

  const openEdit = () => {
    setName(activeCompany.name);
    setGstin(activeCompany.gstin);
    setRegType(activeCompany.gst_registration_type ?? (activeCompany.gstin ? 'regular' : 'unregistered'));
    setRegisteredName(activeCompany.registered_name ?? activeCompany.name);
    setRegAddress(activeCompany.registration_address ?? activeCompany.address);
    setPhone(activeCompany.phone);
    setStateCode(activeCompany.state_code);
    setAddress(activeCompany.address);
    setFormError(null);
    setMode('edit');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setFormError(null);
    if (regType !== 'unregistered' && gstin.trim()) {
      const check = validateGstin(gstin);
      if (!check.valid) {
        setFormError(check.error || 'Invalid GSTIN.');
        return;
      }
    }
    setSaving(true);
    try {
      const payload = {
        name,
        gstin: regType === 'unregistered' ? '' : gstin.trim().toUpperCase(),
        gst_registration_type: regType,
        registered_name: registeredName.trim() || name.trim(),
        registration_address: regAddress.trim() || address.trim(),
        phone,
        state_code: stateCode,
        address,
      };
      if (mode === 'create') {
        await onCreate(payload);
      } else if (mode === 'edit') {
        await onUpdate({ id: activeCompany.id, ...payload });
      }
      setMode('list');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save company.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
            <Building2 size={18} />
            <span>
              {mode === 'list'
                ? 'Companies'
                : mode === 'create'
                  ? 'Create New Company'
                  : 'Edit Active Company'}
            </span>
          </div>
          <button className="btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {mode === 'list' ? (
          <>
            <div className="company-list">
              {companies.map((c) => (
                <div key={c.id} className={`company-row ${c.is_active ? 'active' : ''}`}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{c.name}</div>
                    <div style={{ fontSize: 12, color: '#64748b' }}>
                      {c.gstin ? `GSTIN: ${c.gstin}` : 'No GSTIN'} · State: {c.state_code} ·{' '}
                      {c.currency}
                    </div>
                  </div>
                  {c.is_active ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 12,
                        fontWeight: 700,
                        color: '#e11d48',
                      }}
                    >
                      <Check size={14} /> Active
                    </span>
                  ) : (
                    <button className="btn" onClick={() => void onSwitch(c.id)}>
                      Switch
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="btn" onClick={openEdit}>
                Edit Current
              </button>
              <button className="btn btn-primary" onClick={openCreate}>
                <Plus size={15} /> New Company
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)}>
            {formError && <div className="error-banner" style={{ marginBottom: 10 }}>{formError}</div>}
            <div className="form-grid">
              <label className="field">
                <span>Business Name *</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Acme Traders Pvt Ltd"
                  required
                />
              </label>
              <label className="field">
                <span>GST Registration Type</span>
                <select
                  className="select-input"
                  value={regType}
                  onChange={(e) => setRegType(e.target.value as GstRegistrationType)}
                >
                  <option value="regular">Regular</option>
                  <option value="composition">Composition</option>
                  <option value="unregistered">Unregistered</option>
                </select>
              </label>
              {regType !== 'unregistered' && (
                <>
                  <label className="field">
                    <span>GSTIN (15-char format + checksum)</span>
                    <input
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value.toUpperCase())}
                      placeholder="29AABCU9603R1ZM"
                    />
                  </label>
                  <label className="field">
                    <span>Registered Legal Name</span>
                    <input
                      value={registeredName}
                      onChange={(e) => setRegisteredName(e.target.value)}
                      placeholder="Legal name as per GST"
                    />
                  </label>
                </>
              )}
              <label className="field">
                <span>State</span>
                <select
                  className="select-input"
                  value={stateCode}
                  onChange={(e) => setStateCode(e.target.value)}
                >
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Phone</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                />
              </label>
              <label className="field full">
                <span>Address</span>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Street, City, PIN"
                />
              </label>
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button type="button" className="btn" onClick={() => setMode('list')}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save Company'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
