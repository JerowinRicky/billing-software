import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Building2,
  ChevronDown,
  ChevronRight,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Home,
  Landmark,
  Menu,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  Users,
  Warehouse,
  Wrench,
} from 'lucide-react';
import type { Company, DashboardSummary, DesktopLicenseStatus, NavSection } from '@shared/types';
import { CompanyModal } from '@src/components/CompanyModal';
import { CashBankView } from '@src/features/accounting/CashBankView';
import { PaymentsExpensesView } from '@src/features/billing/PaymentsExpensesView';
import { TransactionsView } from '@src/features/billing/TransactionsView';
import { OrdersChallansView } from '@src/features/billing/OrdersChallansView';
import { DashboardView } from '@src/features/dashboard/DashboardView';
import { ItemsView } from '@src/features/items/ItemsView';
import { WarehousesView } from '@src/features/inventory/WarehousesView';
import { AdvancedInventoryView } from '@src/features/inventory/AdvancedInventoryView';
import { PartiesView } from '@src/features/parties/PartiesView';
import { GstReportsView } from '@src/features/gst/GstReportsView';
import { ReportsView } from '@src/features/reports/ReportsView';
import { SettingsView } from '@src/features/settings/SettingsView';
import { UtilitiesView } from '@src/features/utilities/UtilitiesView';

interface NavGroup {
  id: string;
  label: string;
  icon: typeof Home;
  target?: NavSection;
  children?: Array<{ label: string; target: NavSection }>;
}

const NAV_GROUPS: NavGroup[] = [
  { id: 'home', label: 'Home', icon: Home, target: 'dashboard' },
  {
    id: 'parties',
    label: 'Parties',
    icon: Users,
    target: 'parties',
    children: [{ label: 'Party Details & Ledger', target: 'parties' }],
  },
  { id: 'items', label: 'Items', icon: Package, target: 'items' },
  {
    id: 'warehouses',
    label: 'Warehouses',
    icon: Warehouse,
    target: 'warehouses',
    children: [
      { label: 'Warehouses & Transfers', target: 'warehouses' },
      { label: 'Stock Adjustments', target: 'stock_adjustments' },
      { label: 'Stock Count', target: 'stock_counts' },
      { label: 'Stock Write-offs', target: 'stock_writeoffs' },
      { label: 'Batch & Expiry', target: 'batch_expiry' },
      { label: 'Reorder Management', target: 'reorder_management' },
    ],
  },
  {
    id: 'sale',
    label: 'Sale',
    icon: Receipt,
    target: 'sales',
    children: [
      { label: 'Sale Invoices', target: 'sales' },
      { label: 'Sales Orders', target: 'sale_orders' },
      { label: 'Delivery Challans', target: 'delivery_challans' },
      { label: 'Estimate / Quotation', target: 'estimates' },
      { label: 'Payment In', target: 'payments' },
    ],
  },
  {
    id: 'purchase',
    label: 'Purchase & Expense',
    icon: ShoppingCart,
    target: 'purchases',
    children: [
      { label: 'Purchase Bills', target: 'purchases' },
      { label: 'Purchase Orders', target: 'purchase_orders' },
      { label: 'Payment Out', target: 'payments' },
      { label: 'Expenses', target: 'expenses' },
    ],
  },
  { id: 'cash_bank', label: 'Cash & Bank', icon: Landmark, target: 'cash_bank' },
  { id: 'reports', label: 'Reports', icon: BarChart3, target: 'reports' },
  { id: 'gst_reports', label: 'GST Returns', icon: BarChart3, target: 'gst_reports' },
  { id: 'utilities', label: 'Utilities', icon: Wrench, target: 'utilities' },
  { id: 'settings', label: 'Settings', icon: Settings, target: 'settings' },
];

const QUICK_JUMP: Array<{ label: string; target: NavSection }> = [
  { label: 'Home / Quick Sale', target: 'dashboard' },
  { label: 'Parties & Ledgers', target: 'parties' },
  { label: 'Items & Stock', target: 'items' },
  { label: 'Warehouses & Transfers', target: 'warehouses' },
  { label: 'Stock Adjustments', target: 'stock_adjustments' },
  { label: 'Stock Count', target: 'stock_counts' },
  { label: 'Stock Write-offs', target: 'stock_writeoffs' },
  { label: 'Batch & Expiry', target: 'batch_expiry' },
  { label: 'Reorder Management', target: 'reorder_management' },
  { label: 'Sales Invoices', target: 'sales' },
  { label: 'Sales Orders', target: 'sale_orders' },
  { label: 'Delivery Challans', target: 'delivery_challans' },
  { label: 'Purchase Orders', target: 'purchase_orders' },
  { label: 'Estimates / Quotations', target: 'estimates' },
  { label: 'Purchase Bills', target: 'purchases' },
  { label: 'Payments (In / Out)', target: 'payments' },
  { label: 'Expenses', target: 'expenses' },
  { label: 'Cash & Bank', target: 'cash_bank' },
  { label: 'Reports & GST (GSTR-1/3B)', target: 'reports' },
  { label: 'Utilities', target: 'utilities' },
  { label: 'Settings & Tax Slabs', target: 'settings' },
];

export function App() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ sale: true, purchase: true });
  const [collapsed, setCollapsed] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompany, setActiveCompany] = useState<Company | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [showCompanyModal, setShowCompanyModal] = useState(false);
  const [showQuickSearch, setShowQuickSearch] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [licenseStatus, setLicenseStatus] = useState<DesktopLicenseStatus | null>(null);
  const quickInputRef = useRef<HTMLInputElement>(null);

  const loadAll = useCallback(async () => {
    const [companyList, active, dash, lic] = await Promise.all([
      window.billingApi.listCompanies(),
      window.billingApi.getActiveCompany(),
      window.billingApi.getDashboardSummary(),
      window.billingApi.getLicenseStatus().catch(() => null),
    ]);
    setCompanies(companyList);
    setActiveCompany(active);
    setSummary(dash);
    setLicenseStatus(lic);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowQuickSearch(true);
        setQuickQuery('');
        setTimeout(() => quickInputRef.current?.focus(), 10);
      } else if (e.key === 'Escape') {
        setShowQuickSearch(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const filteredJumps = QUICK_JUMP.filter((q) =>
    q.label.toLowerCase().includes(quickQuery.trim().toLowerCase())
  );

  return (
    <div className={`app-wrapper ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <div className="win-menubar no-print">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span className="win-brand-dot">V</span>
          <button className="menu-link" onClick={() => setShowCompanyModal(true)}>
            Company
          </button>
          <button className="menu-link" onClick={() => setSection('reports')}>
            Reports
          </button>
          <button className="menu-link" onClick={() => setShowQuickSearch(true)}>
            Shortcuts (Ctrl+F)
          </button>
          <button className="menu-link" title="Refresh" onClick={() => void loadAll()}>
            <RefreshCw size={13} />
          </button>
        </div>
        <div style={{ fontSize: 12, color: '#64748b' }}>
          VyaparFlow Desktop · Local SQLite
        </div>
      </div>

      <div className="app-shell">
        <aside className="sidebar">
          {!collapsed && (
            <button
              className="open-anything-btn"
              onClick={() => {
                setShowQuickSearch(true);
                setTimeout(() => quickInputRef.current?.focus(), 10);
              }}
            >
              <Search size={14} />
              <span>Open Anything (Ctrl+F)</span>
            </button>
          )}

          <nav className="nav-list">
            {NAV_GROUPS.map((group) => {
              const Icon = group.icon;
              const isGroupActive =
                group.target === section ||
                group.children?.some((c) => c.target === section);
              const isOpen = Boolean(expanded[group.id]);

              return (
                <div key={group.id}>
                  <button
                    className={`nav-item ${isGroupActive && !group.children ? 'active' : ''}`}
                    onClick={() => {
                      if (group.children && !collapsed) {
                        setExpanded((prev) => ({ ...prev, [group.id]: !prev[group.id] }));
                      }
                      if (group.target) setSection(group.target);
                    }}
                  >
                    <Icon size={16} />
                    {!collapsed && (
                      <>
                        <span style={{ flex: 1 }}>{group.label}</span>
                        {group.id === 'items' && <Plus size={14} />}
                        {group.children &&
                          (isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
                      </>
                    )}
                  </button>
                  {!collapsed && group.children && isOpen && (
                    <div className="subnav">
                      {group.children.map((child) => (
                        <button
                          key={`${group.id}-${child.label}`}
                          className={`subnav-item ${section === child.target ? 'active' : ''}`}
                          onClick={() => setSection(child.target)}
                        >
                          {child.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {activeCompany && (
            <button className="sidebar-company-btn" onClick={() => setShowCompanyModal(true)}>
              <Plus size={14} />
              {!collapsed && (
                <>
                  <span style={{ flex: 1, textAlign: 'left' }}>{activeCompany.name}</span>
                  <ChevronRight size={14} />
                </>
              )}
            </button>
          )}
        </aside>

        <div className="main-area">
          <header className="topbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                className="icon-btn"
                onClick={() => setCollapsed((c) => !c)}
                title="Toggle Sidebar"
              >
                <Menu size={15} />
              </button>
              <button
                className="business-name-btn"
                onClick={() => setShowCompanyModal(true)}
                title="Click to edit or switch business"
              >
                <span className="red-dot" />
                <span>{activeCompany?.name || 'Enter Business Name'}</span>
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" onClick={() => setSection('sales')}>
                <FileText size={14} /> + Add Sale
              </button>
              <button className="btn" onClick={() => setSection('purchases')}>
                <FileSpreadsheet size={14} /> + Add Purchase
              </button>
              <button className="btn" onClick={() => setSection('payments')}>
                <CreditCard size={14} /> Payments
              </button>
              {activeCompany && (
                <button className="company-pill" onClick={() => setShowCompanyModal(true)}>
                  <Building2 size={14} />
                  <span>Switch Company</span>
                </button>
              )}
            </div>
          </header>

          <main className="content">
            {licenseStatus &&
              (licenseStatus.validationMode === 'offline_grace' ||
                licenseStatus.validationMode === 'expired' ||
                licenseStatus.validationMode === 'suspended' ||
                licenseStatus.validationMode === 'revoked' ||
                licenseStatus.validationMode === 'clock_rollback_detected') && (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 14px',
                    borderRadius: 8,
                    marginBottom: 12,
                    fontSize: 13,
                    background:
                      licenseStatus.validationMode === 'offline_grace' ? '#fef3c7' : '#fee2e2',
                    color:
                      licenseStatus.validationMode === 'offline_grace' ? '#92400e' : '#991b1b',
                  }}
                >
                  <span>
                    <strong>License ({licenseStatus.validationMode}):</strong>{' '}
                    {licenseStatus.warningMessage || 'Check subscription status in Settings.'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setSection('settings')}
                  >
                    Manage License
                  </button>
                </div>
              )}
            {section === 'dashboard' ? (
              <DashboardView
                summary={summary}
                company={activeCompany}
                onCreated={() => void loadAll()}
                onNavigate={setSection}
              />
            ) : section === 'parties' ? (
              <PartiesView
                currency={activeCompany?.currency || 'INR'}
                onDataChanged={() => void loadAll()}
              />
            ) : section === 'items' ? (
              <ItemsView
                currency={activeCompany?.currency || 'INR'}
                onDataChanged={() => void loadAll()}
              />
            ) : section === 'warehouses' ? (
              <WarehousesView
                currency={activeCompany?.currency || 'INR'}
                onDataChanged={() => void loadAll()}
              />
            ) : section === 'stock_adjustments' ||
              section === 'stock_counts' ||
              section === 'stock_writeoffs' ||
              section === 'batch_expiry' ||
              section === 'reorder_management' ? (
              <AdvancedInventoryView
                mode={section}
                currency={activeCompany?.currency || 'INR'}
                onDataChanged={() => void loadAll()}
              />
            ) : section === 'sales' || section === 'purchases' || section === 'estimates' ? (
              activeCompany && (
                <TransactionsView
                  mode={section}
                  company={activeCompany}
                  onDataChanged={() => void loadAll()}
                />
              )
            ) : section === 'purchase_orders' ||
              section === 'sale_orders' ||
              section === 'delivery_challans' ? (
              activeCompany && (
                <OrdersChallansView
                  mode={
                    section === 'purchase_orders'
                      ? 'purchase_order'
                      : section === 'sale_orders'
                        ? 'sale_order'
                        : 'delivery_challan'
                  }
                  company={activeCompany}
                  currency={activeCompany.currency || 'INR'}
                  onDataChanged={() => void loadAll()}
                />
              )
            ) : section === 'payments' || section === 'expenses' ? (
              <PaymentsExpensesView
                mode={section}
                currency={activeCompany?.currency || 'INR'}
                onDataChanged={() => void loadAll()}
              />
            ) : section === 'cash_bank' ? (
              <CashBankView currency={activeCompany?.currency || 'INR'} />
            ) : section === 'reports' ? (
              <ReportsView currency={activeCompany?.currency || 'INR'} />
            ) : section === 'gst_reports' ? (
              <GstReportsView currency={activeCompany?.currency || 'INR'} />
            ) : section === 'utilities' ? (
              <UtilitiesView
                company={activeCompany}
                onNavigate={setSection}
                onDataChanged={() => void loadAll()}
              />
            ) : (
              <SettingsView />
            )}
          </main>
        </div>
      </div>

      {showCompanyModal && activeCompany && (
        <CompanyModal
          companies={companies}
          activeCompany={activeCompany}
          onClose={() => setShowCompanyModal(false)}
          onSwitch={async (companyId) => {
            await window.billingApi.switchCompany(companyId);
            await loadAll();
            setShowCompanyModal(false);
          }}
          onCreate={async (input) => {
            await window.billingApi.createCompany(input);
            await loadAll();
          }}
          onUpdate={async (input) => {
            await window.billingApi.updateCompany(input);
            await loadAll();
          }}
        />
      )}

      {showQuickSearch && (
        <div className="modal-backdrop" onClick={() => setShowQuickSearch(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="search-box" style={{ width: '100%', marginBottom: 12 }}>
              <Search size={15} />
              <input
                ref={quickInputRef}
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="Jump to any module (Sales, Items, GST, Parties...)"
              />
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {filteredJumps.map((item) => (
                <button
                  key={item.target}
                  className="company-row"
                  style={{ cursor: 'pointer', background: '#fff', textAlign: 'left' }}
                  onClick={() => {
                    setSection(item.target);
                    setShowQuickSearch(false);
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{item.label}</span>
                  <ChevronRight size={14} color="#64748b" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
