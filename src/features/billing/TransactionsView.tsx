import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRightLeft, Download, Plus, Printer, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { computeDueDate } from '@shared/fiscalYear';
import {
  calculateCessPaise,
  INDIAN_STATES,
  type CreditNoteTaxMode,
  type ExportGstMode,
  type ExportType,
  type NoteReason,
  type RcmRule,
} from '@shared/gst';
import { fromPaise, toPaise } from '@shared/money';
import type {
  BankAccount,
  Company,
  EligibleSaleForReturn,
  Item,
  Party,
  PaymentTerms,
  SaleReturnContext,
  TaxRate,
  Transaction,
  TransactionDetail,
  TransactionItemInput,
  TxnType,
  Warehouse,
} from '@shared/types';
import { InvoicePrintModal } from '@src/components/InvoicePrintModal';

interface TransactionsViewProps {
  mode: 'sales' | 'purchases' | 'estimates';
  company: Company;
  onDataChanged: () => void;
}

interface DraftLine {
  item_id: string;
  description: string;
  qty: string;
  unit_price: string;
  discount_percent: string;
  tax_rate_id: string;
  batch_number?: string;
  mfg_date?: string;
  expiry_date?: string;
}

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function TransactionsView({ mode, company, onDataChanged }: TransactionsViewProps) {
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState<string>('');
  const [placeOfSupply, setPlaceOfSupply] = useState<string>('');
  const [posOverrideReason, setPosOverrideReason] = useState<string>('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TxnType>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(0);
  const [totalTxns, setTotalTxns] = useState(0);
  const PAGE_SIZE = 100;
  const [showCreate, setShowCreate] = useState(false);
  const [printDetail, setPrintDetail] = useState<TransactionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Linked Sales Return modal state
  const [showSaleReturn, setShowSaleReturn] = useState(false);
  const [eligibleSales, setEligibleSales] = useState<EligibleSaleForReturn[]>([]);
  const [saleSearch, setSaleSearch] = useState('');
  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null);
  const [returnContext, setReturnContext] = useState<SaleReturnContext | null>(null);
  const [returnQtyMap, setReturnQtyMap] = useState<Record<number, string>>({});
  const [returnSettlement, setReturnSettlement] = useState<'credit' | 'cash' | 'bank'>('credit');
  const [returnBankAccountId, setReturnBankAccountId] = useState<string>('');
  const [returnRefundAmount, setReturnRefundAmount] = useState<string>('0');
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [returnHistoryCtx, setReturnHistoryCtx] = useState<SaleReturnContext | null>(null);

  const defaultTxnType: TxnType =
    mode === 'sales' ? 'sale' : mode === 'purchases' ? 'purchase' : 'estimate';

  const [txnType, setTxnType] = useState<TxnType>(defaultTxnType);
  const [txnNumber, setTxnNumber] = useState('');
  const [txnDate, setTxnDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentTerms, setPaymentTerms] = useState<PaymentTerms>('');
  const [dueDate, setDueDate] = useState('');
  const [partyId, setPartyId] = useState('');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [paidAmount, setPaidAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [rcmRules, setRcmRules] = useState<RcmRule[]>([]);
  const [noteDirection, setNoteDirection] = useState<'sale' | 'purchase'>('sale');
  const [noteReason, setNoteReason] = useState<NoteReason>('goods_return');
  const [affectInventory, setAffectInventory] = useState(false);
  const [creditNoteTaxMode, setCreditNoteTaxMode] = useState<CreditNoteTaxMode>('gst_tax_adjust');
  const [recipientItcReversed, setRecipientItcReversed] = useState(false);
  const [itcReversalRef, setItcReversalRef] = useState('');
  const [taxIncidenceNotPassed, setTaxIncidenceNotPassed] = useState(false);
  const [originalTxnId, setOriginalTxnId] = useState('');
  const [isRcm, setIsRcm] = useState(false);
  const [rcmRuleCode, setRcmRuleCode] = useState('');
  const [rcmItcEligible, setRcmItcEligible] = useState(true);
  const [exportType, setExportType] = useState<ExportType>('');
  const [exportGstMode, setExportGstMode] = useState<ExportGstMode>('lut_bond');
  const [lutBondRef, setLutBondRef] = useState('');
  const [notDistinctPerson, setNotDistinctPerson] = useState(true);
  const [shippingBillNo, setShippingBillNo] = useState('');
  const [shippingBillDate, setShippingBillDate] = useState('');
  const [exportCurrency, setExportCurrency] = useState('USD');
  const [exchangeRate, setExchangeRate] = useState('1');
  const [recipientCountry, setRecipientCountry] = useState('');
  const [rcmSettleTxn, setRcmSettleTxn] = useState<Transaction | null>(null);
  const [rcmSettleDate, setRcmSettleDate] = useState(new Date().toISOString().slice(0, 10));
  const [rcmSettleAccountId, setRcmSettleAccountId] = useState('');
  const [rcmSettleAmount, setRcmSettleAmount] = useState('0');
  const [rcmSettleRef, setRcmSettleRef] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    { item_id: '', description: '', qty: '1', unit_price: '0', discount_percent: '0', tax_rate_id: '' },
  ]);

  const modeTypes: TxnType[] =
    mode === 'sales'
      ? ['sale', 'sale_return', 'credit_note', 'debit_note']
      : mode === 'purchases'
        ? ['purchase', 'purchase_return', 'credit_note', 'debit_note']
        : ['estimate'];

  const activeTypes: TxnType[] = typeFilter === 'all' ? modeTypes : [typeFilter];

  useEffect(() => {
    setPage(0);
    setTypeFilter('all');
    setFromDate('');
    setToDate('');
    setSearch('');
  }, [mode]);

  const loadAll = useCallback(async () => {
    const [txnPage, partyList, itemList, taxList, whList, rulesList, banks] = await Promise.all([
      window.billingApi.listTransactionsPage(activeTypes, {
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        search: search.trim() || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      }),
      window.billingApi.listParties(),
      window.billingApi.listItems(),
      window.billingApi.listTaxRates(),
      window.billingApi.listWarehouses(false),
      window.billingApi.listRcmRules(),
      window.billingApi.listBankAccounts(),
    ]);
    setTxns(txnPage.rows);
    setTotalTxns(txnPage.total);
    setParties(partyList);
    setItems(itemList);
    setTaxRates(taxList);
    setWarehouses(whList);
    setRcmRules(rulesList);
    setBankAccounts(banks);
    if (!warehouseId && whList.length > 0) {
      const def = whList.find((w) => w.is_default) ?? whList[0];
      setWarehouseId(String(def.id));
    }
  }, [mode, page, search, typeFilter, fromDate, toDate]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openCreateModal = async (type: TxnType) => {
    setError(null);
    if (type === 'sale_return') {
      const [nextNo, eligible, banks] = await Promise.all([
        window.billingApi.getNextTxnNumber('sale_return'),
        window.billingApi.listEligibleSalesForReturn(),
        window.billingApi.listBankAccounts(),
      ]);
      setTxnType('sale_return');
      setTxnNumber(nextNo);
      setTxnDate(new Date().toISOString().slice(0, 10));
      setNotes('');
      setEligibleSales(eligible);
      setBankAccounts(banks);
      setSaleSearch('');
      setSelectedSaleId(null);
      setReturnContext(null);
      setReturnQtyMap({});
      setReturnSettlement('credit');
      setReturnBankAccountId(banks[0] ? String(banks[0].account_id) : '');
      setReturnRefundAmount('0');
      setShowSaleReturn(true);
      return;
    }

    setTxnType(type);
    const today = new Date().toISOString().slice(0, 10);
    setTxnDate(today);
    setPaymentTerms('');
    setDueDate('');
    setPartyId('');
    setPlaceOfSupply(company.state_code || '29');
    setPosOverrideReason('');
    setDiscountAmount('0');
    setPaidAmount('0');
    setNotes('');
    setNoteDirection(mode === 'purchases' ? 'purchase' : 'sale');
    setNoteReason(type === 'debit_note' ? 'price_correction' : 'goods_return');
    setAffectInventory(false);
    setCreditNoteTaxMode('gst_tax_adjust');
    setRecipientItcReversed(false);
    setItcReversalRef('');
    setTaxIncidenceNotPassed(false);
    setOriginalTxnId('');
    setIsRcm(false);
    setRcmRuleCode('');
    setRcmItcEligible(true);
    setExportType('');
    setExportGstMode('lut_bond');
    setLutBondRef('');
    setNotDistinctPerson(true);
    setShippingBillNo('');
    setShippingBillDate('');
    setExportCurrency('USD');
    setExchangeRate('1');
    setRecipientCountry('');
    setLines([
      { item_id: '', description: '', qty: '1', unit_price: '0', discount_percent: '0', tax_rate_id: '' },
    ]);
    const nextNo = await window.billingApi.getNextTxnNumber(type);
    setTxnNumber(nextNo);
    setShowCreate(true);
  };

  const handleSelectOriginalSale = async (saleId: number) => {
    setError(null);
    setSelectedSaleId(saleId);
    const ctx = await window.billingApi.getSaleReturnContext(saleId);
    setReturnContext(ctx);
    const initialQty: Record<number, string> = {};
    for (const l of ctx.lines) {
      initialQty[l.parent_item_id] = '0';
    }
    setReturnQtyMap(initialQty);
  };

  const handleViewReturnHistory = async (saleId: number) => {
    setError(null);
    try {
      const ctx = await window.billingApi.getSaleReturnContext(saleId);
      setReturnHistoryCtx(ctx);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load return history.');
    }
  };

  const returnCalcLines = (returnContext?.lines ?? [])
    .map((l) => {
      const qty = Math.max(0, Number(returnQtyMap[l.parent_item_id]) || 0);
      const base = qty * l.unit_price * (1 - l.discount_percent / 100);
      const taxAmt = Math.round(base * (l.tax_rate_percent / 100) * 100) / 100;
      const lineTotal = Math.round((base + taxAmt) * 100) / 100;
      return {
        line: l,
        qty,
        taxable: Math.round(base * 100) / 100,
        taxAmt,
        lineTotal,
      };
    })
    .filter((x) => x.qty > 0);

  const returnSubTotal = Math.round(returnCalcLines.reduce((s, x) => s + x.taxable, 0) * 100) / 100;
  const returnTotalTax = Math.round(returnCalcLines.reduce((s, x) => s + x.taxAmt, 0) * 100) / 100;
  const returnGrandTotal = Math.round((returnSubTotal + returnTotalTax) * 100) / 100;
  const isReturnInterState =
    Boolean(returnContext?.invoice.party_state_code) &&
    returnContext?.invoice.party_state_code !== company.state_code;

  const handleSaveSaleReturn = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!returnContext) {
      setError('Please select an original sales invoice.');
      return;
    }
    if (returnCalcLines.length === 0) {
      setError('Enter a return quantity greater than zero for at least one item.');
      return;
    }
    for (const c of returnCalcLines) {
      if (c.qty > c.line.remaining_qty) {
        setError(`Return quantity for "${c.line.description}" exceeds remaining returnable quantity (${c.line.remaining_qty}).`);
        return;
      }
    }
    const refundAmt =
      returnSettlement === 'credit'
        ? 0
        : Math.min(returnGrandTotal, Math.max(0, Number(returnRefundAmount) || 0));

    try {
      await window.billingApi.createTransaction({
        txn_type: 'sale_return',
        txn_number: txnNumber,
        txn_date: txnDate,
        due_date: undefined,
        warehouse_id: warehouseId ? Number(warehouseId) : null,
        party_id: returnContext.invoice.party_id,
        discount_amount: 0,
        paid_amount: refundAmt,
        payment_mode: returnSettlement === 'bank' ? 'bank' : 'cash',
        payment_account_id:
          returnSettlement === 'bank' && returnBankAccountId ? Number(returnBankAccountId) : undefined,
        notes: notes || `Return against ${returnContext.invoice.txn_number}`,
        items: returnCalcLines.map((c) => ({
          item_id: c.line.item_id,
          description: c.line.description,
          qty: c.qty,
          unit_price: c.line.unit_price,
          discount_percent: c.line.discount_percent,
          tax_rate_id: c.line.tax_rate_id,
          tax_amount: c.taxAmt,
          line_total: c.lineTotal,
        })),
        source_links: returnCalcLines.map((c, idx) => ({
          line_index: idx,
          parent_txn_id: returnContext.invoice.id,
          parent_item_id: c.line.parent_item_id,
          converted_qty: c.qty,
        })),
      });
      setShowSaleReturn(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save sales return.');
    }
  };

  const computeLine = (line: DraftLine): TransactionItemInput => {
    const qty = Number(line.qty) || 0;
    const price = Number(line.unit_price) || 0;
    const discPct = Number(line.discount_percent) || 0;
    const base = qty * price * (1 - discPct / 100);
    const matchedItem = items.find((i) => String(i.id) === line.item_id);
    const isTaxableItem = !matchedItem?.tax_classification || matchedItem.tax_classification === 'taxable';
    const isTaxableCompany = company.gst_registration_type !== 'unregistered' && company.gst_registration_type !== 'composition';
    const isZeroRatedLut = txnType === 'sale' && Boolean(exportType) && exportGstMode === 'lut_bond';
    const isCommercialCn = txnType === 'credit_note' && creditNoteTaxMode === 'commercial_no_tax';
    const taxObj = taxRates.find((t) => String(t.id) === line.tax_rate_id);
    const taxPct = isTaxableItem && isTaxableCompany && !isZeroRatedLut && !isCommercialCn ? (taxObj?.rate_percent ?? 0) : 0;
    const taxAmt = Math.round(base * (taxPct / 100) * 100) / 100;
    const cessPaise =
      isTaxableItem && isTaxableCompany && !isZeroRatedLut && !isCommercialCn && matchedItem?.cess_mode && matchedItem.cess_mode !== 'none'
        ? calculateCessPaise({
            taxablePaise: toPaise(base),
            qtyMilli: Math.round(qty * 1000),
            cessMode: matchedItem.cess_mode,
            cessRatePercent: matchedItem.cess_rate_percent ?? 0,
            cessPerUnitPaise: toPaise(matchedItem.cess_per_unit ?? 0),
          })
        : 0;
    const cessAmt = fromPaise(cessPaise);
    const lineTotal = Math.round((base + taxAmt + cessAmt) * 100) / 100;
    return {
      item_id: line.item_id ? Number(line.item_id) : null,
      description: line.description || 'Item',
      qty,
      unit_price: price,
      discount_percent: discPct,
      tax_rate_id: line.tax_rate_id ? Number(line.tax_rate_id) : null,
      tax_amount: taxAmt,
      cess_amount: cessAmt,
      line_total: lineTotal,
      batch_number: line.batch_number?.trim() || undefined,
      mfg_date: line.mfg_date?.trim() || undefined,
      expiry_date: line.expiry_date?.trim() || undefined,
    };
  };

  const computedLines = lines.map(computeLine);
  const subTotal = computedLines.reduce((acc, l) => acc + (l.line_total - l.tax_amount - (l.cess_amount ?? 0)), 0);
  const totalTax = computedLines.reduce((acc, l) => acc + l.tax_amount, 0);
  const totalCess = computedLines.reduce((acc, l) => acc + (l.cess_amount ?? 0), 0);
  const grandTotal = Math.max(0, subTotal + totalTax + totalCess - (Number(discountAmount) || 0));

  const updateLineItem = (idx: number, selectedItemId: string) => {
    const item = items.find((i) => String(i.id) === selectedItemId);
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        if (!item) return { ...l, item_id: '' };
        const price =
          txnType === 'purchase' || txnType === 'purchase_return'
            ? item.purchase_price
            : item.sale_price;
        return {
          ...l,
          item_id: selectedItemId,
          description: item.name,
          unit_price: String(price),
          tax_rate_id: item.tax_rate_id ? String(item.tax_rate_id) : '',
        };
      })
    );
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (computedLines.length === 0 || computedLines.every((l) => l.qty <= 0)) {
      setError('Add at least one line item with quantity > 0.');
      return;
    }
    if (txnType === 'purchase') {
      for (const l of computedLines) {
        const it = items.find((i) => i.id === l.item_id);
        if (it?.type === 'product' && it.track_batch_expiry) {
          if (!l.batch_number?.trim()) {
            setError(`Batch number is required for batch-tracked item "${it.name}".`);
            return;
          }
          if (!l.expiry_date?.trim()) {
            setError(`Expiry date is required for batch-tracked item "${it.name}".`);
            return;
          }
          if (l.mfg_date && l.expiry_date && l.expiry_date < l.mfg_date) {
            setError(`Expiry date cannot be earlier than manufacturing date for "${it.name}".`);
            return;
          }
        }
      }
    }
    try {
      await window.billingApi.createTransaction({
        txn_type: txnType,
        txn_number: txnNumber,
        txn_date: txnDate,
        due_date: dueDate || null,
        payment_terms: paymentTerms,
        warehouse_id: warehouseId ? Number(warehouseId) : null,
        party_id: partyId ? Number(partyId) : null,
        place_of_supply_state_code: placeOfSupply || company.state_code || '29',
        pos_override_reason: posOverrideReason.trim() || undefined,
        discount_amount: Number(discountAmount) || 0,
        paid_amount: Number(paidAmount) || 0,
        notes:
          (txnType === 'credit_note' || txnType === 'debit_note') && originalTxnId
            ? `${notes ? notes + ' | ' : ''}Ref: ${txns.find((x) => String(x.id) === originalTxnId)?.txn_number ?? originalTxnId}`
            : notes,
        note_direction: txnType === 'credit_note' || txnType === 'debit_note' ? noteDirection : undefined,
        note_reason: txnType === 'credit_note' || txnType === 'debit_note' ? noteReason : undefined,
        credit_note_tax_mode: txnType === 'credit_note' ? creditNoteTaxMode : undefined,
        recipient_itc_reversed:
          txnType === 'credit_note' && noteDirection === 'sale' ? recipientItcReversed : undefined,
        itc_reversal_ref:
          txnType === 'credit_note' && noteDirection === 'sale' ? itcReversalRef.trim() : undefined,
        tax_incidence_not_passed:
          txnType === 'credit_note' && noteDirection === 'sale' ? taxIncidenceNotPassed : undefined,
        original_txn_id:
          (txnType === 'credit_note' || txnType === 'debit_note') && originalTxnId
            ? Number(originalTxnId)
            : null,
        affect_inventory: txnType === 'credit_note' || txnType === 'debit_note' ? affectInventory : undefined,
        is_rcm: txnType === 'purchase' ? isRcm : false,
        rcm_rule_code: txnType === 'purchase' && isRcm ? rcmRuleCode : undefined,
        rcm_itc_eligible: txnType === 'purchase' && isRcm ? rcmItcEligible : undefined,
        export_type: txnType === 'sale' ? exportType : '',
        export_gst_mode: txnType === 'sale' && exportType ? exportGstMode : undefined,
        lut_bond_ref: txnType === 'sale' && exportType && exportGstMode === 'lut_bond' ? lutBondRef.trim() : undefined,
        not_distinct_person: txnType === 'sale' && exportType === 'export_services' ? notDistinctPerson : undefined,
        shipping_bill_no: txnType === 'sale' && exportType ? shippingBillNo.trim() : undefined,
        shipping_bill_date: txnType === 'sale' && exportType && shippingBillDate ? shippingBillDate : undefined,
        export_currency: txnType === 'sale' && exportType ? exportCurrency.trim() || 'USD' : undefined,
        exchange_rate: txnType === 'sale' && exportType ? Number(exchangeRate) || 1 : undefined,
        recipient_country: txnType === 'sale' && exportType ? recipientCountry.trim() : undefined,
        items: computedLines,
      });
      setShowCreate(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save transaction.');
    }
  };

  const handlePrint = async (txnId: number) => {
    const detail = await window.billingApi.getTransactionDetail(txnId);
    setPrintDetail(detail);
  };

  const handleConvertEstimate = async (estimateId: number) => {
    setError(null);
    try {
      await window.billingApi.convertEstimateToSale(estimateId);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to convert estimate.');
    }
  };

  const handleDelete = async (txnId: number) => {
    setError(null);
    try {
      await window.billingApi.deleteTransaction(txnId);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete transaction.');
    }
  };

  const filtered = txns;

  const handleExportCsv = async () => {
    try {
      const allRows = await window.billingApi.listTransactions(activeTypes, {
        search: search.trim() || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      });
      const esc = (v: unknown) => {
        const s = String(v ?? '');
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const header = ['Date', 'Number', 'Type', 'Party', 'Status', 'Total', 'Paid', 'Balance Due'];
      const lines = [
        header.join(','),
        ...allRows.map((r) =>
          [
            r.txn_date,
            r.txn_number,
            r.txn_type,
            r.party_name || '',
            r.status,
            r.total_amount.toFixed(2),
            r.paid_amount.toFixed(2),
            r.balance_due.toFixed(2),
          ]
            .map(esc)
            .join(',')
        ),
      ];
      await window.billingApi.exportCsvFile(`${mode}-transactions`, lines.join('\r\n'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export CSV.');
    }
  };

  return (
    <div className="card">
      <div className="toolbar">
        <div className="toolbar-left" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="search-box">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search number or party..."
            />
          </div>
          {mode !== 'estimates' && (
            <select
              aria-label="Transaction Type Filter"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as 'all' | TxnType);
                setPage(0);
              }}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 13 }}
            >
              <option value="all">All Types</option>
              {modeTypes.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, ' ').toUpperCase()}
                </option>
              ))}
            </select>
          )}
          <input
            aria-label="From Date"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(0);
            }}
            style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 13 }}
          />
          <input
            aria-label="To Date"
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(0);
            }}
            style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 13 }}
          />
          {(search || typeFilter !== 'all' || fromDate || toDate) && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setSearch('');
                setTypeFilter('all');
                setFromDate('');
                setToDate('');
                setPage(0);
              }}
            >
              Reset
            </button>
          )}
          <button type="button" className="btn" onClick={() => void handleExportCsv()}>
            <Download size={15} /> Export CSV
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {mode === 'sales' && (
            <>
              <button className="btn" onClick={() => void openCreateModal('credit_note')}>
                <Plus size={15} /> Credit Note
              </button>
              <button className="btn" onClick={() => void openCreateModal('debit_note')}>
                <Plus size={15} /> Debit Note
              </button>
              <button className="btn" onClick={() => void openCreateModal('sale_return')}>
                <Plus size={15} /> Sale Return
              </button>
              <button className="btn btn-primary" onClick={() => void openCreateModal('sale')}>
                <Plus size={15} /> New Sale Invoice
              </button>
            </>
          )}
          {mode === 'purchases' && (
            <>
              <button className="btn" onClick={() => void openCreateModal('credit_note')}>
                <Plus size={15} /> Credit Note
              </button>
              <button className="btn" onClick={() => void openCreateModal('debit_note')}>
                <Plus size={15} /> Debit Note
              </button>
              <button className="btn" onClick={() => void openCreateModal('purchase_return')}>
                <Plus size={15} /> Purchase Return
              </button>
              <button className="btn btn-primary" onClick={() => void openCreateModal('purchase')}>
                <Plus size={15} /> New Purchase Bill
              </button>
            </>
          )}
          {mode === 'estimates' && (
            <button className="btn btn-primary" onClick={() => void openCreateModal('estimate')}>
              <Plus size={15} /> New Estimate
            </button>
          )}
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Number</th>
              <th>Type</th>
              <th>Party</th>
              <th>Status</th>
              <th className="num">Total</th>
              <th className="num">Balance</th>
              <th className="num">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="empty-cell">
                  No records yet. Click the button above to create one.
                </td>
              </tr>
            ) : (
              filtered.map((t) => (
                <tr key={t.id}>
                  <td>{t.txn_date}</td>
                  <td style={{ fontWeight: 600 }}>{t.txn_number}</td>
                  <td>
                    <span className="badge">{t.txn_type.replace('_', ' ')}</span>
                    {t.is_rcm && <span className="badge" style={{ marginLeft: 4 }}>RCM</span>}
                    {t.export_type && (
                      <span className="badge" style={{ marginLeft: 4 }}>
                        {t.export_type.replace('_', ' ')}
                      </span>
                    )}
                  </td>
                  <td>{t.party_name || 'Walk-in / Cash'}</td>
                  <td>
                    <span className={`badge badge-${t.status}`}>{t.status}</span>
                  </td>
                  <td className="num" style={{ fontWeight: 600 }}>
                    {formatMoney(t.total_amount, company.currency)}
                  </td>
                  <td className="num">{formatMoney(t.balance_due, company.currency)}</td>
                  <td className="num">
                    <div className="row-actions">
                      {t.txn_type === 'estimate' && t.status !== 'converted' && (
                        <button
                          className="icon-btn"
                          title="Convert to Sale Invoice"
                          onClick={() => void handleConvertEstimate(t.id)}
                        >
                          <ArrowRightLeft size={14} />
                        </button>
                      )}
                      {t.is_rcm &&
                        t.status !== 'cancelled' &&
                        t.status !== 'draft' &&
                        (t.tax_amount + (t.cess_amount ?? 0) - (t.rcm_settled_amount ?? 0)) > 0.005 && (
                          <button
                            className="btn"
                            style={{ padding: '2px 8px', fontSize: 11 }}
                            onClick={() => {
                              setRcmSettleTxn(t);
                              setRcmSettleDate(new Date().toISOString().slice(0, 10));
                              setRcmSettleAccountId(bankAccounts[0] ? String(bankAccounts[0].account_id) : '');
                              setRcmSettleAmount(
                                String(
                                  Math.round(
                                    (t.tax_amount + (t.cess_amount ?? 0) - (t.rcm_settled_amount ?? 0)) * 100
                                  ) / 100
                                )
                              );
                              setRcmSettleRef('');
                            }}
                          >
                            Settle RCM
                          </button>
                        )}
                      {t.txn_type === 'sale' && (
                        <button
                          className="icon-btn"
                          title="Return History"
                          onClick={() => void handleViewReturnHistory(t.id)}
                        >
                          <RotateCcw size={14} />
                        </button>
                      )}
                      <button
                        className="icon-btn"
                        title="Print / PDF"
                        onClick={() => void handlePrint(t.id)}
                      >
                        <Printer size={14} />
                      </button>
                      <button
                        className="icon-btn danger"
                        title="Delete"
                        onClick={() => void handleDelete(t.id)}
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
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderTop: '1px solid #e2e8f0', fontSize: 13 }}>
          <span>
            Showing {txns.length === 0 ? 0 : page * PAGE_SIZE + 1}–{page * PAGE_SIZE + txns.length} of {totalTxns}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              Prev
            </button>
            <button
              type="button"
              className="btn"
              disabled={(page + 1) * PAGE_SIZE >= totalTxns}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Create {txnType.replace('_', ' ').toUpperCase()}</strong>
              <button className="btn" onClick={() => setShowCreate(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)}>
              <div className="form-grid" style={{ gridTemplateColumns: '1.4fr 1fr 1fr' }}>
                <label className="field">
                  <span>Party</span>
                  <select
                    className="select-input"
                    value={partyId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setPartyId(pid);
                      const p = parties.find((x) => String(x.id) === pid);
                      if (p?.default_payment_terms && (txnType === 'sale' || txnType === 'purchase')) {
                        setPaymentTerms(p.default_payment_terms);
                        setDueDate(computeDueDate(txnDate, p.default_payment_terms) || '');
                      }
                    }}
                  >
                    <option value="">Walk-in / Cash</option>
                    {parties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.type})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Number</span>
                  <input value={txnNumber} onChange={(e) => setTxnNumber(e.target.value)} required />
                </label>
                <label className="field">
                  <span>Date</span>
                  <input
                    type="date"
                    value={txnDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setTxnDate(nextDate);
                      if (paymentTerms && paymentTerms !== 'custom') {
                        setDueDate(computeDueDate(nextDate, paymentTerms) || '');
                      }
                    }}
                    required
                  />
                </label>
              </div>
              {(txnType === 'credit_note' || txnType === 'debit_note') && (
                <div className="form-grid" style={{ marginTop: 10 }}>
                  <label className="field">
                    <span>Note Side</span>
                    <select
                      className="select-input"
                      value={noteDirection}
                      onChange={(e) => setNoteDirection(e.target.value as 'sale' | 'purchase')}
                    >
                      <option value="sale">Sales-Side Note</option>
                      <option value="purchase">Purchase-Side Note</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Section 34 Reason</span>
                    <select
                      className="select-input"
                      value={noteReason}
                      onChange={(e) => setNoteReason(e.target.value as NoteReason)}
                    >
                      <option value="goods_return">Goods Returned</option>
                      <option value="price_correction">Price / Rate Correction</option>
                      <option value="qty_correction">Quantity Shortage / Correction</option>
                      <option value="tax_adjustment">Tax Adjustment</option>
                      <option value="post_sale_discount">Post-Sale Discount (Sec. 15(3)(b))</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Original Invoice / Bill (Optional)</span>
                    <select
                      className="select-input"
                      value={originalTxnId}
                      onChange={(e) => setOriginalTxnId(e.target.value)}
                    >
                      <option value="">Standalone Note (No Link)</option>
                      {txns
                        .filter((x) =>
                          noteDirection === 'sale' ? x.txn_type === 'sale' : x.txn_type === 'purchase'
                        )
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.txn_number} — {x.party_name || 'Walk-in'} ({formatMoney(x.total_amount, company.currency)})
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="field" style={{ justifyContent: 'center' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={affectInventory}
                        onChange={(e) => setAffectInventory(e.target.checked)}
                      />
                      Adjust Inventory Stock
                    </span>
                  </label>
                  {txnType === 'credit_note' && (
                    <>
                      <label className="field">
                        <span>GST Tax Adjustment (Sec. 34)</span>
                        <select
                          className="select-input"
                          value={creditNoteTaxMode}
                          onChange={(e) => setCreditNoteTaxMode(e.target.value as CreditNoteTaxMode)}
                        >
                          <option value="gst_tax_adjust">GST Credit Note (Adjusts GST Liability)</option>
                          <option value="commercial_no_tax">Commercial Credit Note (No GST Adjustment)</option>
                        </select>
                      </label>
                      {noteDirection === 'sale' && creditNoteTaxMode === 'gst_tax_adjust' && (
                        <>
                          <label className="field" style={{ justifyContent: 'center' }}>
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <input
                                type="checkbox"
                                checked={recipientItcReversed}
                                onChange={(e) => setRecipientItcReversed(e.target.checked)}
                              />
                              Registered Recipient ITC Reversed (Sec. 34(2))
                            </span>
                          </label>
                          {recipientItcReversed && (
                            <label className="field">
                              <span>Recipient ITC Reversal Ref / IMS</span>
                              <input
                                value={itcReversalRef}
                                onChange={(e) => setItcReversalRef(e.target.value)}
                                placeholder="e.g. IMS-ACK-2026-01"
                              />
                            </label>
                          )}
                          <label className="field" style={{ justifyContent: 'center' }}>
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <input
                                type="checkbox"
                                checked={taxIncidenceNotPassed}
                                onChange={(e) => setTaxIncidenceNotPassed(e.target.checked)}
                              />
                              Tax Incidence Not Passed On (Unregistered)
                            </span>
                          </label>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
              {txnType === 'purchase' && (
                <div className="form-grid" style={{ marginTop: 10 }}>
                  <label className="field" style={{ justifyContent: 'center' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={isRcm}
                        onChange={(e) => setIsRcm(e.target.checked)}
                      />
                      Reverse Charge (RCM) Applicable
                    </span>
                  </label>
                  {isRcm && (
                    <>
                      <label className="field">
                        <span>RCM Rule / Notification</span>
                        <select
                          className="select-input"
                          value={rcmRuleCode}
                          onChange={(e) => {
                            const code = e.target.value;
                            setRcmRuleCode(code);
                            const rule = rcmRules.find((r) => r.rule_code === code);
                            if (rule) setRcmItcEligible(rule.itc_eligible_default);
                          }}
                        >
                          <option value="">Select RCM Rule...</option>
                          {rcmRules.map((r) => (
                            <option key={r.rule_code} value={r.rule_code}>
                              {r.supply_category} ({r.notification_ref})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field" style={{ justifyContent: 'center' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            type="checkbox"
                            checked={rcmItcEligible}
                            onChange={(e) => setRcmItcEligible(e.target.checked)}
                          />
                          Eligible for RCM Input Tax Credit
                        </span>
                      </label>
                    </>
                  )}
                </div>
              )}
              {txnType === 'sale' && (
                <div className="form-grid" style={{ marginTop: 10 }}>
                  <label className="field">
                    <span>Supply / Export Type</span>
                    <select
                      className="select-input"
                      value={exportType}
                      onChange={(e) => setExportType(e.target.value as ExportType)}
                    >
                      <option value="">Domestic Supply</option>
                      <option value="export_goods">Export of Goods</option>
                      <option value="export_services">Export of Services</option>
                      <option value="sez_unit">Supply to SEZ Unit</option>
                      <option value="sez_developer">Supply to SEZ Developer</option>
                    </select>
                  </label>
                  {Boolean(exportType) && (
                    <>
                      <label className="field">
                        <span>Zero-Rated GST Mode</span>
                        <select
                          className="select-input"
                          value={exportGstMode}
                          onChange={(e) => setExportGstMode(e.target.value as ExportGstMode)}
                        >
                          <option value="lut_bond">Without Payment of IGST (LUT / Bond)</option>
                          <option value="igst_paid">With Payment of IGST</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>Shipping Bill / Endorsement No.</span>
                        <input value={shippingBillNo} onChange={(e) => setShippingBillNo(e.target.value)} />
                      </label>
                      <label className="field">
                        <span>Shipping Bill Date</span>
                        <input type="date" value={shippingBillDate} onChange={(e) => setShippingBillDate(e.target.value)} />
                      </label>
                      <label className="field">
                        <span>Export Currency / Rate</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <input
                            style={{ width: 70 }}
                            value={exportCurrency}
                            onChange={(e) => setExportCurrency(e.target.value.toUpperCase())}
                            placeholder="USD"
                          />
                          <input
                            type="number"
                            step="0.0001"
                            value={exchangeRate}
                            onChange={(e) => setExchangeRate(e.target.value)}
                            placeholder="FX Rate"
                          />
                        </div>
                      </label>
                      <label className="field">
                        <span>Destination Country</span>
                        <input
                          value={recipientCountry}
                          onChange={(e) => setRecipientCountry(e.target.value)}
                          placeholder="e.g. United States"
                        />
                      </label>
                      {exportGstMode === 'lut_bond' && (
                        <label className="field">
                          <span>LUT / Bond ARN Reference</span>
                          <input
                            value={lutBondRef}
                            onChange={(e) => setLutBondRef(e.target.value)}
                            placeholder="e.g. AD290326000123A"
                          />
                        </label>
                      )}
                      {exportType === 'export_services' && (
                        <label className="field" style={{ justifyContent: 'center' }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <input
                              type="checkbox"
                              checked={notDistinctPerson}
                              onChange={(e) => setNotDistinctPerson(e.target.checked)}
                            />
                            Not Distinct Persons (Sec. 2(6)(v))
                          </span>
                        </label>
                      )}
                    </>
                  )}
                </div>
              )}
              {(txnType === 'sale' || txnType === 'purchase') && (
                <div className="form-grid" style={{ marginTop: 10 }}>
                  <label className="field">
                    <span>Payment Terms</span>
                    <select
                      className="select-input"
                      value={paymentTerms}
                      onChange={(e) => {
                        const t = e.target.value as PaymentTerms;
                        setPaymentTerms(t);
                        if (t !== 'custom') {
                          setDueDate(computeDueDate(txnDate, t) || '');
                        }
                      }}
                    >
                      <option value="">None</option>
                      <option value="due_on_receipt">Due Immediately</option>
                      <option value="net_7">7 Days</option>
                      <option value="net_15">15 Days</option>
                      <option value="net_30">30 Days</option>
                      <option value="net_45">45 Days</option>
                      <option value="custom">Custom Due Date</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Due Date</span>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => {
                        setDueDate(e.target.value);
                        setPaymentTerms('custom');
                      }}
                    />
                  </label>
                  <label className="field">
                    <span>Warehouse</span>
                    <select
                      className="select-input"
                      value={warehouseId}
                      onChange={(e) => setWarehouseId(e.target.value)}
                    >
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.code})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Place of Supply</span>
                    <select
                      className="select-input"
                      value={placeOfSupply}
                      onChange={(e) => setPlaceOfSupply(e.target.value)}
                    >
                      {INDIAN_STATES.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.code} — {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(() => {
                    const selectedParty = parties.find((p) => String(p.id) === partyId);
                    if (selectedParty?.state_code && placeOfSupply && selectedParty.state_code !== placeOfSupply) {
                      return (
                        <label className="field">
                          <span>Place of Supply Override Reason *</span>
                          <input
                            value={posOverrideReason}
                            onChange={(e) => setPosOverrideReason(e.target.value)}
                            placeholder="e.g. Bill-to / Ship-to or Site installation"
                            required
                          />
                        </label>
                      );
                    }
                    return null;
                  })()}
                </div>
              )}

              <div style={{ marginTop: 14 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th style={{ width: 80 }}>Qty</th>
                      <th style={{ width: 110 }}>Price</th>
                      <th style={{ width: 120 }}>Tax</th>
                      <th className="num" style={{ width: 110 }}>
                        Total
                      </th>
                      <th style={{ width: 40 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, idx) => {
                      const calc = computedLines[idx];
                      return (
                        <tr key={idx}>
                          <td>
                            <select
                              className="select-input"
                              style={{ width: '100%' }}
                              value={line.item_id}
                              onChange={(e) => updateLineItem(idx, e.target.value)}
                            >
                              <option value="">Select item...</option>
                              {items.map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.name}
                                </option>
                              ))}
                            </select>
                            {txnType === 'purchase' &&
                              items.find((it) => String(it.id) === line.item_id)?.track_batch_expiry && (
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4, marginTop: 4 }}>
                                  <input
                                    type="text"
                                    placeholder="Batch # *"
                                    className="cell-input"
                                    value={line.batch_number ?? ''}
                                    onChange={(e) =>
                                      setLines((prev) =>
                                        prev.map((l, i) => (i === idx ? { ...l, batch_number: e.target.value } : l))
                                      )
                                    }
                                  />
                                  <input
                                    type="date"
                                    title="Mfg Date (optional)"
                                    className="cell-input"
                                    value={line.mfg_date ?? ''}
                                    onChange={(e) =>
                                      setLines((prev) =>
                                        prev.map((l, i) => (i === idx ? { ...l, mfg_date: e.target.value } : l))
                                      )
                                    }
                                  />
                                  <input
                                    type="date"
                                    title="Expiry Date *"
                                    className="cell-input"
                                    value={line.expiry_date ?? ''}
                                    onChange={(e) =>
                                      setLines((prev) =>
                                        prev.map((l, i) => (i === idx ? { ...l, expiry_date: e.target.value } : l))
                                      )
                                    }
                                  />
                                </div>
                              )}
                          </td>
                          <td>
                            <input
                              type="number"
                              step="0.01"
                              className="cell-input"
                              value={line.qty}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((l, i) => (i === idx ? { ...l, qty: e.target.value } : l))
                                )
                              }
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              step="0.01"
                              className="cell-input"
                              value={line.unit_price}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((l, i) =>
                                    i === idx ? { ...l, unit_price: e.target.value } : l
                                  )
                                )
                              }
                            />
                          </td>
                          <td>
                            <select
                              className="select-input"
                              style={{ width: '100%' }}
                              value={line.tax_rate_id}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((l, i) =>
                                    i === idx ? { ...l, tax_rate_id: e.target.value } : l
                                  )
                                )
                              }
                            >
                              <option value="">0%</option>
                              {taxRates.map((tr) => (
                                <option key={tr.id} value={tr.id}>
                                  {tr.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="num" style={{ fontWeight: 600 }}>
                            {formatMoney(calc.line_total, company.currency)}
                          </td>
                          <td>
                            {lines.length > 1 && (
                              <button
                                type="button"
                                className="icon-btn danger"
                                onClick={() =>
                                  setLines((prev) => prev.filter((_, i) => i !== idx))
                                }
                              >
                                <X size={13} />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <button
                  type="button"
                  className="btn"
                  style={{ marginTop: 8 }}
                  onClick={() =>
                    setLines((prev) => [
                      ...prev,
                      {
                        item_id: '',
                        description: '',
                        qty: '1',
                        unit_price: '0',
                        discount_percent: '0',
                        tax_rate_id: '',
                      },
                    ])
                  }
                >
                  <Plus size={14} /> Add Line
                </button>
              </div>

              <div className="form-grid" style={{ marginTop: 14 }}>
                <label className="field">
                  <span>Notes</span>
                  <input value={notes} onChange={(e) => setNotes(e.target.value)} />
                </label>
                <div style={{ display: 'grid', gap: 8 }}>
                  <div className="meta-row">
                    <span className="meta-key">Subtotal + Tax{totalCess > 0 ? ' + Cess' : ''}</span>
                    <strong>{formatMoney(subTotal + totalTax + totalCess, company.currency)}</strong>
                  </div>
                  <label className="field">
                    <span>Extra Discount</span>
                    <input
                      type="number"
                      step="0.01"
                      value={discountAmount}
                      onChange={(e) => setDiscountAmount(e.target.value)}
                    />
                  </label>
                  {txnType !== 'estimate' && (
                    <label className="field">
                      <span>Paid Amount (Total: {formatMoney(grandTotal, company.currency)})</span>
                      <input
                        type="number"
                        step="0.01"
                        value={paidAmount}
                        onChange={(e) => setPaidAmount(e.target.value)}
                      />
                    </label>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button type="button" className="btn" onClick={() => setShowCreate(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save {txnType.replace('_', ' ')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showSaleReturn && (
        <div className="modal-backdrop" onClick={() => setShowSaleReturn(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Create Sales Return (Credit Note)</strong>
              <button className="btn" onClick={() => setShowSaleReturn(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveSaleReturn(e)}>
              <div className="form-grid" style={{ gridTemplateColumns: '1.5fr 1fr 1fr' }}>
                <label className="field">
                  <span>Search Original Sale Invoice</span>
                  <input
                    value={saleSearch}
                    onChange={(e) => setSaleSearch(e.target.value)}
                    placeholder="Invoice #, customer, or date..."
                  />
                </label>
                <label className="field">
                  <span>Credit Note #</span>
                  <input value={txnNumber} onChange={(e) => setTxnNumber(e.target.value)} required />
                </label>
                <label className="field">
                  <span>Return Date</span>
                  <input
                    type="date"
                    value={txnDate}
                    onChange={(e) => setTxnDate(e.target.value)}
                    required
                  />
                </label>
              </div>
              <div className="field" style={{ marginTop: 8 }}>
                <span>Return To Warehouse</span>
                <select className="select-input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="field" style={{ marginTop: 10 }}>
                <span>Select Eligible Sale Invoice *</span>
                <select
                  className="select-input"
                  value={selectedSaleId ?? ''}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    if (id) void handleSelectOriginalSale(id);
                  }}
                  required
                >
                  <option value="">Choose a posted sale invoice...</option>
                  {eligibleSales
                    .filter((s) => {
                      const q = saleSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        s.txn_number.toLowerCase().includes(q) ||
                        s.party_name.toLowerCase().includes(q) ||
                        s.txn_date.includes(q)
                      );
                    })
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.txn_number} · {s.party_name} · {s.txn_date} · {formatMoney(s.total_amount, company.currency)} (Returnable Qty: {s.remaining_returnable_qty})
                      </option>
                    ))}
                </select>
              </div>

              {returnContext && (
                <>
                  <div style={{ marginTop: 12 }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Item</th>
                          <th className="num">Sold</th>
                          <th className="num">Prev Ret</th>
                          <th className="num">Rem</th>
                          <th className="num">Rate</th>
                          <th className="num">Disc %</th>
                          <th>GST</th>
                          <th className="num">Orig Taxable</th>
                          <th style={{ width: 90 }}>Return Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {returnContext.lines.map((l) => (
                          <tr key={l.parent_item_id}>
                            <td>{l.description}</td>
                            <td className="num">{l.original_qty}</td>
                            <td className="num">{l.returned_qty}</td>
                            <td className="num">{l.remaining_qty}</td>
                            <td className="num">{formatMoney(l.unit_price, company.currency)}</td>
                            <td className="num">{l.discount_percent}%</td>
                            <td>{l.tax_rate_name}</td>
                            <td className="num">{formatMoney(l.original_taxable, company.currency)}</td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                max={l.remaining_qty}
                                step="0.01"
                                className="cell-input"
                                disabled={l.remaining_qty <= 0}
                                value={returnQtyMap[l.parent_item_id] ?? '0'}
                                onChange={(e) =>
                                  setReturnQtyMap((prev) => ({
                                    ...prev,
                                    [l.parent_item_id]: e.target.value,
                                  }))
                                }
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="form-grid" style={{ marginTop: 12 }}>
                    <div style={{ display: 'grid', gap: 8 }}>
                      <label className="field">
                        <span>Refund / Settlement Mode</span>
                        <select
                          className="select-input"
                          value={returnSettlement}
                          onChange={(e) => {
                            const m = e.target.value as 'credit' | 'cash' | 'bank';
                            setReturnSettlement(m);
                            if (m !== 'credit') setReturnRefundAmount(String(returnGrandTotal));
                          }}
                        >
                          <option value="credit">Credit Note (Adjust Customer Balance)</option>
                          <option value="cash">Cash Refund</option>
                          <option value="bank">Bank Refund</option>
                        </select>
                      </label>
                      {returnSettlement === 'bank' && (
                        <label className="field">
                          <span>Refund Bank Account</span>
                          <select
                            className="select-input"
                            value={returnBankAccountId}
                            onChange={(e) => setReturnBankAccountId(e.target.value)}
                          >
                            {bankAccounts.map((b) => (
                              <option key={b.id} value={b.account_id}>
                                {b.account_name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {returnSettlement !== 'credit' && (
                        <label className="field">
                          <span>Refund Amount</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max={returnGrandTotal}
                            value={returnRefundAmount}
                            onChange={(e) => setReturnRefundAmount(e.target.value)}
                          />
                        </label>
                      )}
                      <label className="field">
                        <span>Notes</span>
                        <input value={notes} onChange={(e) => setNotes(e.target.value)} />
                      </label>
                    </div>

                    <div style={{ display: 'grid', gap: 6, alignContent: 'start' }}>
                      <div className="meta-row">
                        <span className="meta-key">Return Subtotal</span>
                        <strong>{formatMoney(returnSubTotal, company.currency)}</strong>
                      </div>
                      {isReturnInterState ? (
                        <div className="meta-row">
                          <span className="meta-key">IGST</span>
                          <strong>{formatMoney(returnTotalTax, company.currency)}</strong>
                        </div>
                      ) : (
                        <>
                          <div className="meta-row">
                            <span className="meta-key">CGST</span>
                            <strong>{formatMoney(Math.round((returnTotalTax / 2) * 100) / 100, company.currency)}</strong>
                          </div>
                          <div className="meta-row">
                            <span className="meta-key">SGST</span>
                            <strong>{formatMoney(Math.round((returnTotalTax - Math.round((returnTotalTax / 2) * 100) / 100) * 100) / 100, company.currency)}</strong>
                          </div>
                        </>
                      )}
                      <div className="meta-row">
                        <span className="meta-key">Total Return Amount</span>
                        <strong>{formatMoney(returnGrandTotal, company.currency)}</strong>
                      </div>
                    </div>
                  </div>
                </>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button type="button" className="btn" onClick={() => setShowSaleReturn(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={!returnContext || returnCalcLines.length === 0}>
                  Save Sales Return
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {returnHistoryCtx && (
        <div className="modal-backdrop" onClick={() => setReturnHistoryCtx(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Return History — {returnHistoryCtx.invoice.txn_number}</strong>
              <button className="btn" onClick={() => setReturnHistoryCtx(null)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ marginBottom: 12 }}>
              <strong>{returnHistoryCtx.invoice.party_name || 'Walk-in / Cash'}</strong> · Date: {returnHistoryCtx.invoice.txn_date} · Total: {formatMoney(returnHistoryCtx.invoice.total_amount, company.currency)}
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="num">Sold Qty</th>
                  <th className="num">Returned Qty</th>
                  <th className="num">Remaining Qty</th>
                </tr>
              </thead>
              <tbody>
                {returnHistoryCtx.lines.map((l) => (
                  <tr key={l.parent_item_id}>
                    <td>{l.description}</td>
                    <td className="num">{l.original_qty}</td>
                    <td className="num">{l.returned_qty}</td>
                    <td className="num">{l.remaining_qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h4 style={{ marginTop: 14, marginBottom: 8 }}>Linked Sales Returns</h4>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Return #</th>
                  <th>Date</th>
                  <th className="num">Returned Qty</th>
                  <th className="num">Amount</th>
                  <th className="num">Refunded</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {returnHistoryCtx.linked_returns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="empty-cell">No sales returns recorded against this invoice.</td>
                  </tr>
                ) : (
                  returnHistoryCtx.linked_returns.map((r) => (
                    <tr key={r.id}>
                      <td>{r.txn_number}</td>
                      <td>{r.txn_date}</td>
                      <td className="num">{r.returned_qty}</td>
                      <td className="num">{formatMoney(r.total_amount, company.currency)}</td>
                      <td className="num">{formatMoney(r.paid_amount, company.currency)}</td>
                      <td>{r.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {rcmSettleTxn && (
        <div className="modal-backdrop" onClick={() => setRcmSettleTxn(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Government RCM Tax Payment (Cash/Bank — Sec. 49(4)) — {rcmSettleTxn.txn_number}</strong>
              <button className="btn" onClick={() => setRcmSettleTxn(null)}>
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                try {
                  await window.billingApi.settleRcmLiability({
                    transaction_id: rcmSettleTxn.id,
                    payment_date: rcmSettleDate,
                    account_id: Number(rcmSettleAccountId),
                    amount: Number(rcmSettleAmount) || 0,
                    reference_no: rcmSettleRef,
                  });
                  setRcmSettleTxn(null);
                  await loadAll();
                  onDataChanged();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to settle RCM liability.');
                }
              }}
            >
              <div className="form-grid">
                <label className="field">
                  <span>Payment Date</span>
                  <input
                    type="date"
                    value={rcmSettleDate}
                    onChange={(e) => setRcmSettleDate(e.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span>Payment Account</span>
                  <select
                    className="select-input"
                    value={rcmSettleAccountId}
                    onChange={(e) => setRcmSettleAccountId(e.target.value)}
                    required
                  >
                    <option value="">Select Account...</option>
                    {bankAccounts.map((b) => (
                      <option key={b.id} value={b.account_id}>
                        {b.bank_name} ({b.account_number})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Amount</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={rcmSettleAmount}
                    onChange={(e) => setRcmSettleAmount(e.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span>Challan / Reference No.</span>
                  <input value={rcmSettleRef} onChange={(e) => setRcmSettleRef(e.target.value)} />
                </label>
              </div>
              <div className="modal-actions" style={{ marginTop: 14 }}>
                <button type="button" className="btn" onClick={() => setRcmSettleTxn(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Settle RCM
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printDetail && (
        <InvoicePrintModal
          company={company}
          detail={printDetail}
          onClose={() => setPrintDetail(null)}
        />
      )}
    </div>
  );
}
