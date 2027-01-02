import { useState } from 'react';
import type { Company, NavSection } from '@shared/types';
import { AlertTriangle, CheckCircle2, Database, Download, FileSpreadsheet, PackageCheck, Upload, X } from 'lucide-react';
import { ImportWizardModal } from './ImportWizardModal';

interface UtilitiesViewProps {
  company: Company | null;
  onNavigate: (section: NavSection) => void;
  onDataChanged?: () => void;
}

interface PendingRestore {
  filePath: string;
  info: {
    sizeBytes: number;
    backupCompanyId: string | null;
    backupCompanyName: string | null;
    partiesCount: number;
    itemsCount: number;
    txnsCount: number;
    matchesActiveCompany: boolean;
  };
}

export function UtilitiesView({ company, onNavigate, onDataChanged }: UtilitiesViewProps) {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  const [confirmCrossCompany, setConfirmCrossCompany] = useState(false);
  const [showImportWizard, setShowImportWizard] = useState(false);

  const handleBackup = async () => {
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await window.billingApi.exportBackup();
      if (res.saved && res.filePath) {
        const kb = res.sizeBytes ? `${(res.sizeBytes / 1024).toFixed(1)} KB` : '';
        setStatusMsg(`Backup saved & integrity verified: ${res.filePath}${kb ? ` (${kb})` : ''}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create backup.');
    } finally {
      setBusy(false);
    }
  };

  const handlePickRestore = async () => {
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    setConfirmCrossCompany(false);
    try {
      const res = await window.billingApi.pickAndInspectBackup();
      if (!res.canceled && res.filePath && res.info) {
        setPendingRestore({ filePath: res.filePath, info: res.info });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid or corrupted backup file.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    if (!pendingRestore.info.matchesActiveCompany && !confirmCrossCompany) {
      setErrorMsg('Please confirm cross-company restore before proceeding.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await window.billingApi.restoreBackup(pendingRestore.filePath, {
        allowDifferentCompany: confirmCrossCompany,
      });
      setPendingRestore(null);
      setStatusMsg(
        `Restored "${res.companyName}" (${res.txnsCount} transactions). Safety backup saved at: ${res.safetyBackupPath}`
      );
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {statusMsg && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 14px',
            borderRadius: 8,
            background: '#ecfdf5',
            border: '1px solid #a7f3d0',
            color: '#065f46',
            fontSize: 13,
          }}
        >
          <CheckCircle2 size={16} />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      <div className="kpi-grid">
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <Database size={18} color="#e11d48" />
            <strong>Backup &amp; Restore Database</strong>
          </div>
          <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 10px' }}>
            Active DB: <code>{company?.db_file || 'company_default.sqlite'}</code>
          </p>
          <p style={{ fontSize: 12, color: '#64748b', margin: '0 0 12px' }}>
            Backups are integrity-checked. Restoring automatically creates a pre-restore safety backup first.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handleBackup()}>
              <Download size={15} /> Create Backup
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void handlePickRestore()}>
              <Upload size={15} /> Restore Backup
            </button>
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <FileSpreadsheet size={18} color="#2563eb" />
            <strong>Import Data (CSV / Excel)</strong>
          </div>
          <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 12px' }}>
            Import Parties, Items, and Opening Balances from .csv or .xlsx with validation and rollback safety.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={() => setShowImportWizard(true)}>
              <Upload size={15} /> Open Import Wizard
            </button>
            <button className="btn" onClick={() => onNavigate('reports')}>
              Open Reports
            </button>
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <PackageCheck size={18} color="#16a34a" />
            <strong>Bulk Stock &amp; Price Check</strong>
          </div>
          <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 12px' }}>
            Review low-stock alerts and adjust product inventory quantities.
          </p>
          <button className="btn" onClick={() => onNavigate('items')}>
            Open Items &amp; Stock
          </button>
        </div>
      </div>

      {pendingRestore && (
        <div className="modal-backdrop" onClick={() => !busy && setPendingRestore(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
            <div className="modal-header">
              <strong>Confirm Database Restore</strong>
              <button className="btn" disabled={busy} onClick={() => setPendingRestore(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              <div>
                <strong>Backup File:</strong> <code>{pendingRestore.filePath}</code>
              </div>
              <div>
                <strong>File Size:</strong> {(pendingRestore.info.sizeBytes / 1024).toFixed(1)} KB |{' '}
                <strong>Integrity:</strong> Verified (`PRAGMA integrity_check` &amp; `foreign_key_check`)
              </div>
              <div>
                <strong>Contents:</strong> {pendingRestore.info.partiesCount} parties,{' '}
                {pendingRestore.info.itemsCount} items, {pendingRestore.info.txnsCount} transactions
              </div>
              <div>
                <strong>Backup Company:</strong>{' '}
                {pendingRestore.info.backupCompanyName || 'Legacy / Unstamped'} (ID:{' '}
                {pendingRestore.info.backupCompanyId || 'N/A'})
              </div>
              {!pendingRestore.info.matchesActiveCompany && (
                <div
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    background: '#fffbeb',
                    border: '1px solid #fcd34d',
                    color: '#92400e',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, marginBottom: 6 }}>
                    <AlertTriangle size={16} /> Company Mismatch Warning
                  </div>
                  <div>
                    This backup belongs to <strong>{pendingRestore.info.backupCompanyName}</strong>, not the active
                    company <strong>{company?.name}</strong>.
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={confirmCrossCompany}
                      onChange={(e) => setConfirmCrossCompany(e.target.checked)}
                    />
                    I understand and want to overwrite the active company database.
                  </label>
                </div>
              )}
              <div style={{ color: '#475569' }}>
                A pre-restore safety backup of <strong>{company?.name}</strong> will be created automatically before
                replacing the active database.
              </div>
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" disabled={busy} onClick={() => setPendingRestore(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || (!pendingRestore.info.matchesActiveCompany && !confirmCrossCompany)}
                onClick={() => void handleConfirmRestore()}
              >
                Confirm Restore
              </button>
            </div>
          </div>
        </div>
      )}
      {showImportWizard && (
        <ImportWizardModal
          onClose={() => setShowImportWizard(false)}
          onImported={() => onDataChanged?.()}
        />
      )}
    </div>
  );
}
