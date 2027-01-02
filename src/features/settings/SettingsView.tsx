import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Lock, Plus, Save, Unlock } from 'lucide-react';
import type { AccountingPeriod, AppSettings, PeriodAuditLog, TaxRate } from '@shared/types';
import { LicensePanel } from './LicensePanel';

export function SettingsView() {
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [name, setName] = useState('');
  const [rate, setRate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [periods, setPeriods] = useState<AccountingPeriod[]>([]);
  const [auditLogs, setAuditLogs] = useState<PeriodAuditLog[]>([]);
  const [periodReason, setPeriodReason] = useState('');
  const [newFyKey, setNewFyKey] = useState('');
  const [newFyStart, setNewFyStart] = useState('');
  const [newFyEnd, setNewFyEnd] = useState('');

  const loadAll = useCallback(async () => {
    const [list, cfg, perList, logs] = await Promise.all([
      window.billingApi.listTaxRates(),
      window.billingApi.getSettings(),
      window.billingApi.listAccountingPeriods(),
      window.billingApi.listPeriodAuditLogs(),
    ]);
    setTaxRates(list);
    setSettings(cfg);
    setPeriods(perList);
    setAuditLogs(logs);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleAddTax = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await window.billingApi.createTaxRate({
        name,
        rate_percent: Number(rate),
      });
      setName('');
      setRate('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tax rate.');
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavedNotice(null);
    const updated = await window.billingApi.saveSettings(settings);
    setSettings(updated);
    setSavedNotice('Application settings saved.');
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <LicensePanel />
      {settings && (
        <div className="card">
          <h3 className="section-title">General Application Settings</h3>
          {savedNotice && (
            <div
              style={{
                background: '#dcfce7',
                color: '#166534',
                padding: '8px 12px',
                borderRadius: 8,
                fontSize: 13,
                marginBottom: 12,
              }}
            >
              {savedNotice}
            </div>
          )}
          <form onSubmit={(e) => void handleSaveSettings(e)} className="form-grid">
            <label className="field">
              <span>Invoice Number Prefix</span>
              <input
                value={settings.invoice_prefix}
                onChange={(e) =>
                  setSettings({ ...settings, invoice_prefix: e.target.value })
                }
              />
            </label>
            <label className="field">
              <span>Amount Decimal Places</span>
              <select
                className="select-input"
                value={settings.decimal_places}
                onChange={(e) =>
                  setSettings({ ...settings, decimal_places: Number(e.target.value) })
                }
              >
                <option value={0}>0 (e.g. 100)</option>
                <option value={2}>2 (e.g. 100.00)</option>
              </select>
            </label>
            <label className="field">
              <span>Default Item Tax Mode</span>
              <select
                className="select-input"
                value={settings.default_tax_mode}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    default_tax_mode: e.target.value as 'without_tax' | 'with_tax',
                  })
                }
              >
                <option value="without_tax">Without Tax</option>
                <option value="with_tax">With Tax</option>
              </select>
            </label>
            <label className="field" style={{ justifyContent: 'center' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={settings.stop_negative_stock}
                  onChange={(e) =>
                    setSettings({ ...settings, stop_negative_stock: e.target.checked })
                  }
                />
                Stop Sale on Negative Stock
              </span>
            </label>
            <label className="field">
              <span>Active Financial Year</span>
              <select
                className="select-input"
                value={settings.active_fy_key}
                onChange={(e) => setSettings({ ...settings, active_fy_key: e.target.value })}
              >
                {periods.map((p) => (
                  <option key={p.fy_key} value={p.fy_key}>
                    {p.label} ({p.start_date} to {p.end_date})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>FY Start Month</span>
              <select
                className="select-input"
                value={settings.fy_start_month}
                onChange={(e) =>
                  setSettings({ ...settings, fy_start_month: Number(e.target.value) })
                }
              >
                <option value={4}>April (Indian FY: Apr 1 – Mar 31)</option>
                <option value={1}>January (Calendar Year: Jan 1 – Dec 31)</option>
              </select>
            </label>
            <label className="field" style={{ justifyContent: 'center' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={settings.fy_aware_numbering}
                  onChange={(e) =>
                    setSettings({ ...settings, fy_aware_numbering: e.target.checked })
                  }
                />
                FY-Aware Transaction Numbering
              </span>
            </label>
            <div className="field full" style={{ alignItems: 'flex-end' }}>
              <button type="submit" className="btn btn-primary">
                <Save size={15} /> Save Settings
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="two-col">
        <div className="card">
          <h3 className="section-title">GST / Tax Slabs</h3>
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th className="num">Total %</th>
                <th className="num">CGST %</th>
                <th className="num">SGST %</th>
                <th className="num">IGST %</th>
              </tr>
            </thead>
            <tbody>
              {taxRates.map((t) => (
                <tr key={t.id}>
                  <td style={{ fontWeight: 600 }}>{t.name}</td>
                  <td className="num">{t.rate_percent}%</td>
                  <td className="num">{t.cgst_percent}%</td>
                  <td className="num">{t.sgst_percent}%</td>
                  <td className="num">{t.igst_percent}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3 className="section-title">Add Custom Tax Slab</h3>
          {error && <div className="error-banner">{error}</div>}
          <form onSubmit={(e) => void handleAddTax(e)} style={{ display: 'grid', gap: 12 }}>
            <label className="field">
              <span>Label *</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. GST 3%"
                required
              />
            </label>
            <label className="field">
              <span>Rate (%) *</span>
              <input
                type="number"
                step="0.01"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                placeholder="3"
                required
              />
            </label>
            <button type="submit" className="btn btn-primary" style={{ justifySelf: 'start' }}>
              <Plus size={15} /> Add Tax Slab
            </button>
          </form>
        </div>
      </div>

      <div className="card">
        <h3 className="section-title">Accounting Period Controls &amp; Financial Years</h3>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            className="select-input"
            value={periodReason}
            onChange={(e) => setPeriodReason(e.target.value)}
            placeholder="Reason for lock / unlock (required to unlock)..."
            style={{ minWidth: 280 }}
          />
          <input
            className="select-input"
            value={newFyKey}
            onChange={(e) => setNewFyKey(e.target.value)}
            placeholder="New FY Key (e.g. 2027-28)"
          />
          <input type="date" className="select-input" value={newFyStart} onChange={(e) => setNewFyStart(e.target.value)} />
          <input type="date" className="select-input" value={newFyEnd} onChange={(e) => setNewFyEnd(e.target.value)} />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              setError(null);
              try {
                await window.billingApi.createAccountingPeriod({
                  fy_key: newFyKey,
                  label: `FY ${newFyKey}`,
                  start_date: newFyStart,
                  end_date: newFyEnd,
                });
                setNewFyKey('');
                setNewFyStart('');
                setNewFyEnd('');
                await loadAll();
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to create period.');
              }
            }}
          >
            <Plus size={14} /> Add FY
          </button>
        </div>

        <table className="data-table">
          <thead>
            <tr>
              <th>FY Key</th>
              <th>Label</th>
              <th>Start Date</th>
              <th>End Date</th>
              <th>Status</th>
              <th className="num">Action</th>
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p.id}>
                <td style={{ fontWeight: 600 }}>{p.fy_key}</td>
                <td>{p.label}</td>
                <td>{p.start_date}</td>
                <td>{p.end_date}</td>
                <td>
                  <span className={`badge ${p.is_locked ? 'badge-cancelled' : 'badge-paid'}`}>
                    {p.is_locked ? 'Locked' : 'Open'}
                  </span>
                </td>
                <td className="num">
                  {p.is_locked ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        setError(null);
                        try {
                          await window.billingApi.unlockAccountingPeriod(p.fy_key, periodReason);
                          setPeriodReason('');
                          await loadAll();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Failed to unlock period.');
                        }
                      }}
                    >
                      <Unlock size={13} /> Unlock
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        setError(null);
                        try {
                          await window.billingApi.lockAccountingPeriod(p.fy_key, periodReason || 'Period closed');
                          setPeriodReason('');
                          await loadAll();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Failed to lock period.');
                        }
                      }}
                    >
                      <Lock size={13} /> Lock
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {auditLogs.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <strong style={{ fontSize: 13 }}>Period Audit Trail</strong>
            <table className="data-table" style={{ marginTop: 6 }}>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>FY</th>
                  <th>Action</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.slice(0, 10).map((log) => (
                  <tr key={log.id}>
                    <td>{log.created_at}</td>
                    <td>{log.fy_key}</td>
                    <td>{log.action}</td>
                    <td>{log.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
