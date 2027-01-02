import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, ShieldCheck, ShieldAlert, PowerOff } from 'lucide-react';
import type { DesktopLicenseStatus } from '@shared/types';

export function LicensePanel() {
  const [status, setStatus] = useState<DesktopLicenseStatus | null>(null);
  const [platformBaseUrl, setPlatformBaseUrl] = useState('http://127.0.0.1:4000');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const s = await window.billingApi.getLicenseStatus();
      setStatus(s);
      if (s.platformBaseUrl) {
        setPlatformBaseUrl(s.platformBaseUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load license status.');
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleActivate = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await window.billingApi.activateLicense({
        platformBaseUrl,
        email,
        password,
      });
      setStatus(next);
      setPassword('');
      setNotice('Device activated and signed license verified.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Device activation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await window.billingApi.refreshLicense();
      setStatus(next);
      setNotice('License status refreshed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'License refresh failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeactivate = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await window.billingApi.deactivateLicense('Deactivated by desktop user');
      setStatus(next);
      setNotice('Device deactivated. Local accounting data remains intact.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Device deactivation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h3 className="section-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          {status?.activationStatus === 'active' ? <ShieldCheck size={18} /> : <ShieldAlert size={18} />}
          Subscription & Device License
        </h3>
        {status?.deviceId && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void handleRefresh()}>
              <RefreshCw size={14} /> Refresh
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void handleDeactivate()}>
              <PowerOff size={14} /> Deactivate
            </button>
          </div>
        )}
      </div>

      {error && (
        <div style={{ background: '#fee2e2', color: '#991b1b', padding: '8px 12px', borderRadius: 8, fontSize: 13, marginBottom: 12 }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ background: '#dcfce7', color: '#166534', padding: '8px 12px', borderRadius: 8, fontSize: 13, marginBottom: 12 }}>
          {notice}
        </div>
      )}
      {status?.warningMessage && (
        <div style={{ background: '#fef3c7', color: '#92400e', padding: '8px 12px', borderRadius: 8, fontSize: 13, marginBottom: 12 }}>
          {status.warningMessage}
        </div>
      )}

      {status && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, marginBottom: 14, fontSize: 13 }}>
          <div><strong>Installation ID:</strong> {status.installationId.slice(0, 8)}...</div>
          <div><strong>Activation:</strong> {status.activationStatus}</div>
          <div><strong>Mode:</strong> {status.validationMode}</div>
          <div><strong>Plan:</strong> {status.planCode ?? 'Unlicensed (Local Mode)'}</div>
          <div><strong>Subscription:</strong> {status.subscriptionStatus ?? 'N/A'}</div>
          <div><strong>Offline Grace Until:</strong> {status.offlineGraceUntil ? new Date(status.offlineGraceUntil).toLocaleString() : 'N/A'}</div>
          <div><strong>Device Limit:</strong> {status.limits.deviceLimit || 'N/A'}</div>
          <div><strong>Member Limit:</strong> {status.limits.userLimit || 'N/A'}</div>
        </div>
      )}

      {(!status || status.activationStatus !== 'active') && (
        <form onSubmit={(e) => void handleActivate(e)} className="form-grid">
          <label className="field">
            <span>Platform Server URL</span>
            <input
              value={platformBaseUrl}
              onChange={(e) => setPlatformBaseUrl(e.target.value)}
              placeholder="https://api.vyaparflow.in"
              required
            />
          </label>
          <label className="field">
            <span>Account Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="owner@company.in"
              required
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Activate This Device
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
