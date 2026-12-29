import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Landmark,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import type { Account, BankAccount, Payment } from '@shared/types';

interface CashBankViewProps {
  currency: string;
}

type CashBankTab = 'banks' | 'cheques' | 'history';

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function CashBankView({ currency }: CashBankViewProps) {
  const [tab, setTab] = useState<CashBankTab>('banks');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [chequeFilter, setChequeFilter] = useState<'all' | 'open' | 'cleared' | 'bounced'>('all');
  const [error, setError] = useState<string | null>(null);

  const [showBankModal, setShowBankModal] = useState(false);
  const [editingBank, setEditingBank] = useState<BankAccount | null>(null);
  const [accountName, setAccountName] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [upiId, setUpiId] = useState('');
  const [isDefault, setIsDefault] = useState(false);

  const [showTransfer, setShowTransfer] = useState(false);
  const [fromAccId, setFromAccId] = useState('');
  const [toAccId, setToAccId] = useState('');
  const [transferAmt, setTransferAmt] = useState('');
  const [transferDate, setTransferDate] = useState(new Date().toISOString().slice(0, 10));
  const [transferNotes, setTransferNotes] = useState('');

  const [reissueSource, setReissueSource] = useState<Payment | null>(null);
  const [reissueChequeNo, setReissueChequeNo] = useState('');
  const [reissueChequeDate, setReissueChequeDate] = useState(new Date().toISOString().slice(0, 10));

  const loadAll = useCallback(async () => {
    const [accList, bankList, payList] = await Promise.all([
      window.billingApi.listAccounts(),
      window.billingApi.listBankAccounts(),
      window.billingApi.listPayments(),
    ]);
    setAccounts(accList);
    setBanks(bankList);
    setPayments(payList);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const cashAcc = accounts.find((a) => a.name === 'Cash in Hand');
  const chequesInHandAcc = accounts.find((a) => a.name === 'Cheques in Hand');
  const chequesIssuedAcc = accounts.find((a) => a.name === 'Cheques Issued (PDC)');
  const totalBankBal = banks.reduce((sum, b) => sum + (b.current_balance ?? 0), 0);

  const openBankCreate = () => {
    setEditingBank(null);
    setAccountName('');
    setBankName('');
    setAccountNumber('');
    setIfsc('');
    setUpiId('');
    setIsDefault(banks.length === 0);
    setError(null);
    setShowBankModal(true);
  };

  const openBankEdit = (b: BankAccount) => {
    setEditingBank(b);
    setAccountName(b.account_name);
    setBankName(b.bank_name);
    setAccountNumber(b.account_number);
    setIfsc(b.ifsc);
    setUpiId(b.upi_id);
    setIsDefault(b.is_default);
    setError(null);
    setShowBankModal(true);
  };

  const handleSaveBank = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await window.billingApi.saveBankAccount({
        id: editingBank?.id,
        account_name: accountName,
        bank_name: bankName,
        account_number: accountNumber,
        ifsc,
        upi_id: upiId,
        is_default: isDefault,
      });
      setShowBankModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save bank account.');
    }
  };

  const openTransferModal = () => {
    const cashOrFirst = cashAcc?.id ? String(cashAcc.id) : '';
    const bankOrSecond = banks[0]?.account_id ? String(banks[0].account_id) : '';
    setFromAccId(cashOrFirst);
    setToAccId(bankOrSecond);
    setTransferAmt('');
    setTransferDate(new Date().toISOString().slice(0, 10));
    setTransferNotes('Cash / Bank Transfer');
    setError(null);
    setShowTransfer(true);
  };

  const handleTransfer = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await window.billingApi.recordPayment({
        payment_date: transferDate,
        direction: 'transfer',
        payment_mode: 'bank',
        account_id: Number(fromAccId),
        to_account_id: Number(toAccId),
        amount: Number(transferAmt),
        notes: transferNotes,
      });
      setShowTransfer(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record transfer.');
    }
  };

  const handleClearCheque = async (p: Payment) => {
    setError(null);
    try {
      await window.billingApi.clearCheque(
        p.id,
        new Date().toISOString().slice(0, 10),
        banks.find((b) => b.is_default)?.account_id ?? p.account_id
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear cheque.');
    }
  };

  const handleBounceCheque = async (p: Payment) => {
    setError(null);
    try {
      await window.billingApi.bounceCheque(p.id, new Date().toISOString().slice(0, 10));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to bounce cheque.');
    }
  };

  const handleReversePayment = async (p: Payment) => {
    setError(null);
    try {
      await window.billingApi.reversePayment(p.id, new Date().toISOString().slice(0, 10));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reverse payment.');
    }
  };

  const handleReissueSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!reissueSource) return;
    setError(null);
    try {
      await window.billingApi.recordPayment({
        payment_date: new Date().toISOString().slice(0, 10),
        direction: reissueSource.direction,
        party_id: reissueSource.party_id,
        payment_mode: 'cheque',
        account_id: reissueSource.account_id,
        bank_name: reissueSource.bank_name,
        cheque_no: reissueChequeNo,
        cheque_date: reissueChequeDate,
        replaces_payment_id: reissueSource.id,
        amount: reissueSource.amount,
        notes: `Reissue for ${reissueSource.payment_number}`,
      });
      setReissueSource(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reissue cheque.');
    }
  };

  const cheques = payments.filter((p) => {
    if (p.payment_mode !== 'cheque') return false;
    if (chequeFilter !== 'all' && p.cheque_status !== chequeFilter) return false;
    return true;
  });

  const cashAndBankAccounts = accounts.filter(
    (a) => a.name === 'Cash in Hand' || banks.some((b) => b.account_id === a.id) || a.name === 'Bank Account'
  );

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="kpi-grid" style={{ marginBottom: 0 }}>
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Wallet size={16} color="#16a34a" />
            <span className="kpi-label">Cash In Hand</span>
          </div>
          <div className="kpi-value" style={{ color: '#16a34a' }}>
            {formatMoney(cashAcc?.current_balance ?? 0, currency)}
          </div>
        </div>
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Landmark size={16} color="#2563eb" />
            <span className="kpi-label">Bank Accounts ({banks.length})</span>
          </div>
          <div className="kpi-value" style={{ color: '#2563eb' }}>
            {formatMoney(totalBankBal, currency)}
          </div>
        </div>
        <div className="card">
          <div className="kpi-label">Cheques In Hand</div>
          <div className="kpi-value">{formatMoney(chequesInHandAcc?.current_balance ?? 0, currency)}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Cheques Issued (PDC)</div>
          <div className="kpi-value">{formatMoney(chequesIssuedAcc?.current_balance ?? 0, currency)}</div>
        </div>
      </div>

      <div className="card">
        <div className="toolbar">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className={`btn ${tab === 'banks' ? 'btn-primary' : ''}`}
              onClick={() => setTab('banks')}
            >
              Bank Accounts
            </button>
            <button
              className={`btn ${tab === 'cheques' ? 'btn-primary' : ''}`}
              onClick={() => setTab('cheques')}
            >
              Cheque Register
            </button>
            <button
              className={`btn ${tab === 'history' ? 'btn-primary' : ''}`}
              onClick={() => setTab('history')}
            >
              Payment History
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={openTransferModal}>
              <ArrowLeftRight size={14} /> Cash / Bank Transfer
            </button>
            <button className="btn btn-primary" onClick={openBankCreate}>
              <Plus size={14} /> Add Bank Account
            </button>
          </div>
        </div>

        {error && !showBankModal && !showTransfer && !reissueSource && (
          <div className="error-banner">{error}</div>
        )}

        {tab === 'banks' && (
          <table className="data-table">
            <thead>
              <tr>
                <th>Account Name</th>
                <th>Bank</th>
                <th>Account No / IFSC</th>
                <th>UPI ID</th>
                <th className="num">Balance</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {banks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    No bank accounts added yet. Click &ldquo;Add Bank Account&rdquo; to set up
                    your bank &amp; UPI details.
                  </td>
                </tr>
              ) : (
                banks.map((b) => (
                  <tr key={b.id}>
                    <td style={{ fontWeight: 600 }}>
                      {b.account_name}{' '}
                      {b.is_default && <span className="badge badge-both">Default</span>}
                    </td>
                    <td>{b.bank_name || '—'}</td>
                    <td>
                      {b.account_number || '—'} {b.ifsc ? `(${b.ifsc})` : ''}
                    </td>
                    <td>{b.upi_id || '—'}</td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      {formatMoney(b.current_balance ?? 0, currency)}
                    </td>
                    <td className="num">
                      <button className="icon-btn" title="Edit" onClick={() => openBankEdit(b)}>
                        <Pencil size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'cheques' && (
          <>
            <div style={{ marginBottom: 12, display: 'flex', gap: 8 }}>
              <select
                className="select-input"
                value={chequeFilter}
                onChange={(e) =>
                  setChequeFilter(e.target.value as 'all' | 'open' | 'cleared' | 'bounced')
                }
              >
                <option value="all">All Cheques</option>
                <option value="open">Open</option>
                <option value="cleared">Cleared</option>
                <option value="bounced">Bounced</option>
              </select>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Payment No</th>
                  <th>Cheque No</th>
                  <th>Direction</th>
                  <th>Status</th>
                  <th className="num">Amount</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {cheques.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="empty-cell">
                      No cheques found.
                    </td>
                  </tr>
                ) : (
                  cheques.map((c) => (
                    <tr key={c.id}>
                      <td>{c.cheque_date || c.payment_date}</td>
                      <td style={{ fontWeight: 600 }}>{c.payment_number}</td>
                      <td>{c.cheque_no || '—'}</td>
                      <td>
                        <span className="badge">{c.direction}</span>
                      </td>
                      <td>
                        <span className="badge">{c.cheque_status}</span>
                      </td>
                      <td className="num" style={{ fontWeight: 600 }}>
                        {formatMoney(c.amount, currency)}
                      </td>
                      <td className="num">
                        <div className="row-actions">
                          {c.cheque_status === 'open' && (
                            <>
                              <button
                                className="icon-btn"
                                title="Clear Cheque"
                                onClick={() => void handleClearCheque(c)}
                              >
                                <CheckCircle2 size={14} color="#16a34a" />
                              </button>
                              <button
                                className="icon-btn danger"
                                title="Mark Bounced"
                                onClick={() => void handleBounceCheque(c)}
                              >
                                <XCircle size={14} />
                              </button>
                            </>
                          )}
                          {c.cheque_status === 'bounced' && (
                            <button
                              className="icon-btn"
                              title="Reissue Cheque"
                              onClick={() => {
                                setReissueSource(c);
                                setReissueChequeNo('');
                                setReissueChequeDate(new Date().toISOString().slice(0, 10));
                                setError(null);
                              }}
                            >
                              <RefreshCw size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </>
        )}

        {tab === 'history' && (
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Number</th>
                <th>Direction</th>
                <th>Mode</th>
                <th>Status</th>
                <th>Notes</th>
                <th className="num">Amount</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="empty-cell">
                    No payments recorded yet.
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id}>
                    <td>{p.payment_date}</td>
                    <td style={{ fontWeight: 600 }}>{p.payment_number}</td>
                    <td>
                      <span className="badge">{p.direction}</span>
                    </td>
                    <td>{p.payment_mode.toUpperCase()}</td>
                    <td>
                      <span className="badge">{p.cheque_status}</span>
                    </td>
                    <td>{p.notes || '—'}</td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      {formatMoney(p.amount, currency)}
                    </td>
                    <td className="num">
                      {p.cheque_status !== 'reversed' && p.cheque_status !== 'bounced' && (
                        <button
                          className="icon-btn danger"
                          title="Reverse Payment"
                          onClick={() => void handleReversePayment(p)}
                        >
                          <RotateCcw size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {showBankModal && (
        <div className="modal-backdrop" onClick={() => setShowBankModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>{editingBank ? 'Edit Bank Account' : 'Add Bank Account'}</strong>
              <button className="btn" onClick={() => setShowBankModal(false)}>
                <X size={16} />
              </button>
            </div>
            {error && <div className="error-banner">{error}</div>}
            <form onSubmit={(e) => void handleSaveBank(e)} className="form-grid">
              <label className="field full">
                <span>Account Display Name *</span>
                <input
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="e.g. HDFC Current A/c"
                  required
                />
              </label>
              <label className="field">
                <span>Bank Name</span>
                <input value={bankName} onChange={(e) => setBankName(e.target.value)} />
              </label>
              <label className="field">
                <span>Account Number</span>
                <input value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} />
              </label>
              <label className="field">
                <span>IFSC Code</span>
                <input value={ifsc} onChange={(e) => setIfsc(e.target.value.toUpperCase())} />
              </label>
              <label className="field">
                <span>UPI ID (for QR on Invoice)</span>
                <input value={upiId} onChange={(e) => setUpiId(e.target.value)} />
              </label>
              <label className="field full" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                />
                <span>Set as Default Bank Account</span>
              </label>
              <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowBankModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Bank
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showTransfer && (
        <div className="modal-backdrop" onClick={() => setShowTransfer(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Cash / Bank Transfer</strong>
              <button className="btn" onClick={() => setShowTransfer(false)}>
                <X size={16} />
              </button>
            </div>
            {error && <div className="error-banner">{error}</div>}
            <form onSubmit={(e) => void handleTransfer(e)} style={{ display: 'grid', gap: 12 }}>
              <label className="field">
                <span>From Account</span>
                <select
                  className="select-input"
                  value={fromAccId}
                  onChange={(e) => setFromAccId(e.target.value)}
                  required
                >
                  {cashAndBankAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>To Account</span>
                <select
                  className="select-input"
                  value={toAccId}
                  onChange={(e) => setToAccId(e.target.value)}
                  required
                >
                  {cashAndBankAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Amount *</span>
                <input
                  type="number"
                  step="0.01"
                  value={transferAmt}
                  onChange={(e) => setTransferAmt(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Date</span>
                <input
                  type="date"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Notes</span>
                <input value={transferNotes} onChange={(e) => setTransferNotes(e.target.value)} />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowTransfer(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Record Transfer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {reissueSource && (
        <div className="modal-backdrop" onClick={() => setReissueSource(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Reissue Cheque — {reissueSource.payment_number}</strong>
              <button className="btn" onClick={() => setReissueSource(null)}>
                <X size={16} />
              </button>
            </div>
            {error && <div className="error-banner">{error}</div>}
            <form onSubmit={(e) => void handleReissueSubmit(e)} style={{ display: 'grid', gap: 12 }}>
              <label className="field">
                <span>New Cheque Number *</span>
                <input
                  value={reissueChequeNo}
                  onChange={(e) => setReissueChequeNo(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Cheque Date</span>
                <input
                  type="date"
                  value={reissueChequeDate}
                  onChange={(e) => setReissueChequeDate(e.target.value)}
                  required
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setReissueSource(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Reissue
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
