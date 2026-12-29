import type { Company, NavSection } from '@shared/types';
import { Database, FileSpreadsheet, PackageCheck } from 'lucide-react';

interface UtilitiesViewProps {
  company: Company | null;
  onNavigate: (section: NavSection) => void;
}

export function UtilitiesView({ company, onNavigate }: UtilitiesViewProps) {
  return (
    <div className="kpi-grid">
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <FileSpreadsheet size={18} color="#2563eb" />
          <strong>Export Reports (CSV)</strong>
        </div>
        <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 12px' }}>
          Export Daybook, Stock Summary, and GSTR-1 outward supply tables to CSV.
        </p>
        <button className="btn" onClick={() => onNavigate('reports')}>
          Open Reports
        </button>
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

      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <Database size={18} color="#e11d48" />
          <strong>Company Database</strong>
        </div>
        <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
          Active DB: <code>{company?.db_file || 'company_default.sqlite'}</code>
        </p>
      </div>
    </div>
  );
}
