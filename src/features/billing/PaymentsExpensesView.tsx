import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Eye, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type {
  Account,
  BankAccount,
  Party,
  PartyAdvanceSummary,
  Payment,
  PaymentDetail,
  PaymentMode,
  Transaction,
} from '@shared/types';

interface PaymentsExpensesViewProps {
  mode: 'payments' | 'expenses';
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

export function PaymentsExpensesView({
  mode,
  currency,
  onDataChanged,
}: PaymentsExpensesViewProps) {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [expenses, setExpenses] = useState<Transaction[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [openInvoices, setOpenInvoices] = useState<Transaction[]>([]);
  const [advanceSummary, setAdvanceSummary] = useState<PartyAdvanceSummary | null>(null);
  const [detailModal, setDetailModal] = useState<PaymentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [txnDate, setTxnDate] = useState(new Date().toISOString().slice(0, 10));
  const [partyId, setPartyId] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [chequeNo, setChequeNo] = useState('');
  const [chequeDate, setChequeDate] = useState(new Date().toISOString().slice(0, 10));
  const [bankName, setBankName] = useState('');
  const [allocMap, setAllocMap] = useState<Record<number, string>>({});

  const loadAll = useCallback(async () => {
    if (mode === 'payments') {
      const [payList, partyList, accList, bankList] = await Promise.all([
        window.billingApi.listPayments(),
        window.billingApi.listParties(),
        window.billingApi.listAccounts(),
        window.billingApi.listBankAccounts(),
      ]);
      setPayments(payList);
      setParties(partyList);
      setAccounts(accList);
      setBanks(bankList);
    } else {
      const expList = await window.billingApi.listTransactions(['expense'], { limit: 200, offset: 0 });
      setExpenses(expList);
    }
  }, [mode]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadPartyOpenInvoices = async (pid: number, dir: 'in' | 'out') => {
    const targetType = dir === 'in' ? 'sale' : 'purchase';
    const [txns, adv] = await Promise.all([
      window.billingApi.listTransactions([targetType], { limit: 500, offset: 0 }),
      window.billingApi.getPartyAdvanceSummary(pid),
    ]);
    setOpenInvoices(txns.filter((t) => t.party_id === pid && t.balance_due > 0));
    setAdvanceSummary(adv);
    setAllocMap({});
  };

  const openNewPayment = (dir: 'in' | 'out') => {
    setDirection(dir);
    setTxnDate(new Date().toISOString().slice(0, 10));
    setPartyId('');
    setPaymentMode('cash');
    const cashAcc = accounts.find((a) => a.name === 'Cash in Hand');
    setAccountId(cashAcc ? String(cashAcc.id) : '');
    setAmount('');
    setNotes('');
    setChequeNo('');
    setChequeDate(new Date().toISOString().slice(0, 10));
    setBankName('');
    setOpenInvoices([]);
    setAdvanceSummary(null);
    setAllocMap({});
    setError(null);
    setShowForm(true);
  };

  const openNewExpense = () => {
    setTxnDate(new Date().toISOString().slice(0, 10));
    setAmount('');
    setNotes('');
    setError(null);
    setShowForm(true);
  };

  const handlePartyChange = (pidStr: string) => {
    setPartyId(pidStr);
    if (pidStr) {
      void loadPartyOpenInvoices(Number(pidStr), direction);
    } else {
      setOpenInvoices([]);
      setAdvanceSummary(null);
      setAllocMap({});
    }
  };

  const handleModeChange = (nextMode: PaymentMode) => {
    setPaymentMode(nextMode);
    if (nextMode === 'cash') {
      const cashAcc = accounts.find((a) => a.name === 'Cash in Hand');
      if (cashAcc) setAccountId(String(cashAcc.id));
    } else {
      const defaultBank = banks.find((b) => b.is_default) ?? banks[0];
      const bankAcc = accounts.find((a) => a.name === 'Bank Account');
      if (defaultBank) setAccountId(String(defaultBank.account_id));
      else if (bankAcc) setAccountId(String(bankAcc.id));
    }
  };

  const totalPayment = Math.max(0, Number(amount) || 0);
  const allocations = openInvoices
    .map((inv) => ({
      inv,
      allocated: Math.max(0, Number(allocMap[inv.id]) || 0),
    }))
    .filter((a) => a.allocated > 0);
  const totalAllocated = allocations.reduce((s, a) => s + a.allocated, 0);
  const remainingUnallocated = Math.max(0, totalPayment - totalAllocated);
  const hasOverInvoice = allocations.some((a) => a.allocated > a.inv.balance_due);
  const hasOverPayment = totalAllocated > totalPayment;

  const autoFillAllocations = () => {
    let rem = totalPayment;
    const next: Record<number, string> = {};
    for (const inv of openInvoices) {
      if (rem <= 0) break;
      const take = Math.min(rem, inv.balance_due);
      next[inv.id] = String(take);
      rem = Math.round((rem - take) * 100) / 100;
    }
    setAllocMap(next);
  };

  const handleSavePayment = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (hasOverInvoice) {
      setError('Allocated amount cannot exceed invoice balance due.');
      return;
    }
    if (hasOverPayment) {
      setError('Total allocated amount cannot exceed total payment amount.');
      return;
    }
    try {
      await window.billingApi.recordPayment({
        payment_date: txnDate,
        direction,
        party_id: partyId ? Number(partyId) : null,
        payment_mode: paymentMode,
        account_id: Number(accountId),
        amount: totalPayment,
        bank_name: bankName,
        cheque_no: chequeNo,
        cheque_date: chequeDate,
        notes,
        allocations: allocations.map((a) => ({
          transaction_id: a.inv.id,
          allocated_amount: a.allocated,
        })),
      });
      setShowForm(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment.');
    }
  };

  const handleAllocateAdvance = async () => {
    if (!partyId || allocations.length === 0) return;
    setError(null);
    try {
      await window.billingApi.allocatePartyAdvance({
        party_id: Number(partyId),
        direction,
        entry_date: txnDate,
        allocations: allocations.map((a) => ({
          transaction_id: a.inv.id,
          allocated_amount: a.allocated,
        })),
        notes: 'Advance allocated',
      });
      await loadPartyOpenInvoices(Number(partyId), direction);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to allocate advance.');
    }
  };

  const handleRefundAdvance = async () => {
    if (!partyId || totalPayment <= 0) return;
    setError(null);
    try {
      await window.billingApi.refundPartyAdvance({
        party_id: Number(partyId),
        direction,
        account_id: Number(accountId),
        amount: totalPayment,
        entry_date: txnDate,
        notes: notes || 'Advance Refund',
      });
      await loadPartyOpenInvoices(Number(partyId), direction);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refund advance.');
    }
  };

  const handleSaveExpense = async (e: FormEvent) => {
    e.preventDefault();
    const amt = Number(amount) || 0;
    if (amt <= 0) return;
    await window.billingApi.createTransaction({
      txn_type: 'expense',
      txn_date: txnDate,
      party_id: null,
      paid_amount: amt,
      notes,
      items: [
        {
          item_id: null,
          description: notes.trim() || 'Business Expense',
          qty: 1,
          unit_price: amt,
          discount_percent: 0,
          tax_rate_id: null,
          tax_amount: 0,
          line_total: amt,
        },
      ],
    });
    setShowForm(false);
    await loadAll();
    onDataChanged();
  };

  const handleReversePayment = async (p: Payment) => {
    setError(null);
    try {
      await window.billingApi.reversePayment(p.id, new Date().toISOString().slice(0, 10));
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reverse payment.');
    }
  };

  const handleViewPayment = async (p: Payment) => {
    const detail = await window.billingApi.getPaymentDetail(p.id);
    setDetailModal(detail);
  };

  const handleDeleteExpense = async (id: number) => {
    await window.billingApi.deleteTransaction(id);
    await loadAll();
    onDataChanged();
  };

  const cashAndBankAccounts = accounts.filter(
    (a) =>
      a.name === 'Cash in Hand' ||
      a.name === 'Bank Account' ||
      banks.some((b) => b.account_id === a.id)
  );
  const availableAdvance =
    direction === 'in'
      ? advanceSummary?.customer_advance ?? 0
      : advanceSummary?.supplier_advance ?? 0;

  return (
    <div className="card">
      <div className="toolbar">
        <h3 className="section-title" style={{ margin: 0 }}>
          {mode === 'payments' ? 'Payments & Allocations' : 'Business Expenses'}
        </h3>
        <div style={{ display: 'flex', gap: 8 }}>
          {mode === 'payments' ? (
            <>
              <button className="btn" onClick={() => openNewPayment('out')}>
                <Plus size={15} /> Payment Out
              </button>
              <button className="btn btn-primary" onClick={() => openNewPayment('in')}>
                <Plus size={15} /> Payment In
              </button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={openNewExpense}>
              <Plus size={15} /> Add Expense
            </button>
          )}
        </div>
      </div>

      {error && !showForm && <div className="error-banner">{error}</div>}

      {mode === 'payments' ? (
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Number</th>
              <th>Direction</th>
              <th>Mode</th>
              <th>Party</th>
              <th>Status</th>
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
              payments.map((p) => {
                const partyName = parties.find((pt) => pt.id === p.party_id)?.name;
                return (
                  <tr key={p.id}>
                    <td>{p.payment_date}</td>
                    <td style={{ fontWeight: 600 }}>{p.payment_number}</td>
                    <td>
                      <span className="badge">{p.direction}</span>
                    </td>
                    <td>{p.payment_mode.toUpperCase()}</td>
                    <td>{partyName || 'Walk-in / Transfer'}</td>
                    <td>
                      <span className="badge">{p.cheque_status}</span>
                    </td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      {formatMoney(p.amount, currency)}
                    </td>
                    <td className="num">
                      <div className="row-actions">
                        <button
                          className="icon-btn"
                          title="View Allocations"
                          onClick={() => void handleViewPayment(p)}
                        >
                          <Eye size={14} />
                        </button>
                        {p.cheque_status !== 'reversed' && p.cheque_status !== 'bounced' && (
                          <button
                            className="icon-btn danger"
                            title="Reverse Payment"
                            onClick={() => void handleReversePayment(p)}
                          >
                            <RotateCcw size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Number</th>
              <th>Description</th>
              <th className="num">Amount</th>
              <th className="num">Actions</th>
            </tr>
          </thead>
          <tbody>
            {expenses.length === 0 ? (
              <tr>
                <td colSpan={5} className="empty-cell">
                  No expenses recorded.
                </td>
              </tr>
            ) : (
              expenses.map((t) => (
                <tr key={t.id}>
                  <td>{t.txn_date}</td>
                  <td style={{ fontWeight: 600 }}>{t.txn_number}</td>
                  <td>{t.notes || 'Expense'}</td>
                  <td className="num" style={{ fontWeight: 600 }}>
                    {formatMoney(t.total_amount, currency)}
                  </td>
                  <td className="num">
                    <button
                      className="icon-btn danger"
                      title="Delete"
                      onClick={() => void handleDeleteExpense(t.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      )}

      {showForm && mode === 'payments' && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>{direction === 'in' ? 'Payment In (Customer)' : 'Payment Out (Supplier)'}</strong>
              <button className="btn" onClick={() => setShowForm(false)}>
                <X size={16} />
              </button>
            </div>
            {error && <div className="error-banner">{error}</div>}
            <form onSubmit={(e) => void handleSavePayment(e)}>
              <div className="form-grid" style={{ gridTemplateColumns: '1.3fr 1fr 1fr' }}>
                <label className="field">
                  <span>{direction === 'in' ? 'Customer *' : 'Supplier *'}</span>
                  <select
                    className="select-input"
                    value={partyId}
                    onChange={(e) => handlePartyChange(e.target.value)}
                    required
                  >
                    <option value="">Select party...</option>
                    {parties
                      .filter(
                        (p) =>
                          p.type === 'both' ||
                          (direction === 'in' ? p.type === 'customer' : p.type === 'supplier')
                      )
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field">
                  <span>Payment Mode</span>
                  <select
                    className="select-input"
                    value={paymentMode}
                    onChange={(e) => handleModeChange(e.target.value as PaymentMode)}
                  >
                    <option value="cash">Cash</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </label>
                <label className="field">
                  <span>Account</span>
                  <select
                    className="select-input"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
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
                  <span>Payment Amount *</span>
                  <input
                    type="number"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span>Date</span>
                  <input
                    type="date"
                    value={txnDate}
                    onChange={(e) => setTxnDate(e.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span>Notes / Reference</span>
                  <input value={notes} onChange={(e) => setNotes(e.target.value)} />
                </label>
              </div>

              {paymentMode === 'cheque' && (
                <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr', marginTop: 10 }}>
                  <label className="field">
                    <span>Cheque No *</span>
                    <input value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} required />
                  </label>
                  <label className="field">
                    <span>Cheque Date</span>
                    <input
                      type="date"
                      value={chequeDate}
                      onChange={(e) => setChequeDate(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Bank Name</span>
                    <input value={bankName} onChange={(e) => setBankName(e.target.value)} />
                  </label>
                </div>
              )}

              {partyId && (
                <div
                  style={{
                    marginTop: 12,
                    padding: '10px 12px',
                    background: '#f8fafc',
                    borderRadius: 8,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 13,
                  }}
                >
                  <span>
                    Available {direction === 'in' ? 'Customer' : 'Supplier'} Advance:{' '}
                    <strong>{formatMoney(availableAdvance, currency)}</strong>
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {availableAdvance > 0 && allocations.length > 0 && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void handleAllocateAdvance()}
                      >
                        Allocate from Advance
                      </button>
                    )}
                    {availableAdvance > 0 && totalPayment > 0 && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void handleRefundAdvance()}
                      >
                        Refund Advance
                      </button>
                    )}
                  </div>
                </div>
              )}

              {openInvoices.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 8,
                    }}
                  >
                    <strong style={{ fontSize: 13 }}>Outstanding Invoices / Bills</strong>
                    <button type="button" className="btn" onClick={autoFillAllocations}>
                      Auto-Fill
                    </button>
                  </div>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Number</th>
                        <th>Date</th>
                        <th className="num">Total</th>
                        <th className="num">Paid</th>
                        <th className="num">Balance Due</th>
                        <th className="num" style={{ width: 130 }}>
                          Allocate
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {openInvoices.map((inv) => (
                        <tr key={inv.id}>
                          <td style={{ fontWeight: 600 }}>{inv.txn_number}</td>
                          <td>{inv.txn_date}</td>
                          <td className="num">{formatMoney(inv.total_amount, currency)}</td>
                          <td className="num">{formatMoney(inv.paid_amount, currency)}</td>
                          <td className="num" style={{ fontWeight: 600 }}>
                            {formatMoney(inv.balance_due, currency)}
                          </td>
                          <td className="num">
                            <input
                              type="number"
                              step="0.01"
                              className="cell-input"
                              value={allocMap[inv.id] ?? ''}
                              onChange={(e) =>
                                setAllocMap((prev) => ({ ...prev, [inv.id]: e.target.value }))
                              }
                              placeholder="0.00"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div
                className="balance-bar"
                style={{
                  marginTop: 14,
                  background: hasOverInvoice || hasOverPayment ? '#fee2e2' : '#dcfce7',
                  color: hasOverInvoice || hasOverPayment ? '#b91c1c' : '#166534',
                }}
              >
                <span>
                  Payment: <strong>{formatMoney(totalPayment, currency)}</strong> · Allocated:{' '}
                  <strong>{formatMoney(totalAllocated, currency)}</strong>
                </span>
                <span>
                  Unallocated (Advance): <strong>{formatMoney(remainingUnallocated, currency)}</strong>
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button type="button" className="btn" onClick={() => setShowForm(false)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={hasOverInvoice || hasOverPayment}
                >
                  Save Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showForm && mode === 'expenses' && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>New Expense</strong>
              <button className="btn" onClick={() => setShowForm(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveExpense(e)} style={{ display: 'grid', gap: 12 }}>
              <label className="field">
                <span>Date</span>
                <input
                  type="date"
                  value={txnDate}
                  onChange={(e) => setTxnDate(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Amount *</span>
                <input
                  type="number"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Expense Description *</span>
                <input value={notes} onChange={(e) => setNotes(e.target.value)} required />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowForm(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detailModal && (
        <div className="modal-backdrop" onClick={() => setDetailModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Payment Allocations — {detailModal.payment_number}</strong>
              <button className="btn" onClick={() => setDetailModal(null)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ marginBottom: 12, fontSize: 13 }}>
              Mode: <strong>{detailModal.payment_mode.toUpperCase()}</strong> · Total:{' '}
              <strong>{formatMoney(detailModal.amount, currency)}</strong> · Status:{' '}
              <strong>{detailModal.cheque_status}</strong>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invoice / Bill</th>
                  <th>Date</th>
                  <th className="num">Doc Total</th>
                  <th className="num">Allocated</th>
                </tr>
              </thead>
              <tbody>
                {detailModal.allocations.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="empty-cell">
                      Unallocated advance / transfer.
                    </td>
                  </tr>
                ) : (
                  detailModal.allocations.map((a) => (
                    <tr key={a.id}>
                      <td style={{ fontWeight: 600 }}>{a.txn_number}</td>
                      <td>{a.txn_date}</td>
                      <td className="num">{formatMoney(a.txn_total, currency)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>
                        {formatMoney(a.allocated_amount, currency)}
                      </td>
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
