export type ReturnPeriodMode = 'monthly' | 'quarterly';
export type ReturnPrepStatus =
  | 'not_prepared'
  | 'prepared'
  | 'validation_errors'
  | 'ready_for_review'
  | 'exported';

export interface GstReturnPeriodInput {
  period_mode: ReturnPeriodMode;
  year: number;
  /** 1..12 for monthly; 1..4 for calendar/FY quarter (1=Apr-Jun, 2=Jul-Sep, 3=Oct-Dec, 4=Jan-Mar) */
  month_or_quarter: number;
}

export interface ResolvedGstPeriod {
  period_key: string;
  fp: string;
  from_date: string;
  to_date: string;
  label: string;
}

export function resolveGstReturnPeriod(input: GstReturnPeriodInput): ResolvedGstPeriod {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  if (input.period_mode === 'monthly') {
    const m = Math.max(1, Math.min(12, Math.floor(input.month_or_quarter)));
    const y = Math.floor(input.year);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const fp = `${pad2(m)}${y}`;
    return {
      period_key: `${y}-${pad2(m)}`,
      fp,
      from_date: `${y}-${pad2(m)}-01`,
      to_date: `${y}-${pad2(m)}-${pad2(lastDay)}`,
      label: `${y}-${pad2(m)} (Monthly)`,
    };
  }
  const q = Math.max(1, Math.min(4, Math.floor(input.month_or_quarter)));
  const y = Math.floor(input.year);
  // Indian GST QRMP quarters aligned to FY starting in `year`
  const ranges: Record<number, { sm: number; em: number; sy: number; ey: number; qLabel: string }> = {
    1: { sm: 4, em: 6, sy: y, ey: y, qLabel: `Q1 (Apr-Jun ${y})` },
    2: { sm: 7, em: 9, sy: y, ey: y, qLabel: `Q2 (Jul-Sep ${y})` },
    3: { sm: 10, em: 12, sy: y, ey: y, qLabel: `Q3 (Oct-Dec ${y})` },
    4: { sm: 1, em: 3, sy: y + 1, ey: y + 1, qLabel: `Q4 (Jan-Mar ${y + 1})` },
  };
  const r = ranges[q];
  const lastDay = new Date(Date.UTC(r.ey, r.em, 0)).getUTCDate();
  return {
    period_key: `FY${y}-Q${q}`,
    fp: `${pad2(r.em)}${r.ey}`,
    from_date: `${r.sy}-${pad2(r.sm)}-01`,
    to_date: `${r.ey}-${pad2(r.em)}-${pad2(lastDay)}`,
    label: r.qLabel,
  };
}

export interface Gstr1TaxBreakup {
  txval: number;
  cgst: number;
  sgst: number;
  utgst: number;
  igst: number;
  cess: number;
  val: number;
}

export interface Gstr1InvoiceRow extends Gstr1TaxBreakup {
  txn_id: number;
  inum: string;
  idt: string;
  pos: string;
  rchrg: 'Y' | 'N';
  inv_typ: 'R' | 'SEWP' | 'SEWOP';
  rate_percent: number;
}

export interface Gstr1B2bPartyGroup {
  ctin: string;
  party_name: string;
  invoices: Gstr1InvoiceRow[];
}

export interface Gstr1B2csRow extends Gstr1TaxBreakup {
  sply_ty: 'INTRA' | 'INTER';
  pos: string;
  rate_percent: number;
  txn_ids: number[];
}

export interface Gstr1ExpRow extends Gstr1TaxBreakup {
  txn_id: number;
  exp_typ: 'WPAY' | 'WOPAY';
  export_type: string;
  inum: string;
  idt: string;
  shipping_bill_no: string;
  shipping_bill_date: string;
  export_currency: string;
  exchange_rate: number;
  foreign_total_amount: number;
  lut_bond_ref: string;
}

export interface Gstr1CdnRow extends Gstr1TaxBreakup {
  txn_id: number;
  ctin: string;
  party_name: string;
  ntty: 'C' | 'D';
  nt_num: string;
  nt_dt: string;
  orig_inum: string;
  orig_idt: string;
  pos: string;
  note_reason: string;
  sec34_eligible: boolean;
  credit_note_tax_mode: string;
}

export interface Gstr1NilRow {
  sply_ty: 'INTRA' | 'INTER';
  nil_amt: number;
  expt_amt: number;
  ngst_amt: number;
  txn_ids: number[];
}

export interface Gstr1HsnRow {
  hsn_sc: string;
  description: string;
  uqc: string;
  qty: number;
  val: number;
  txval: number;
  iamt: number;
  camt: number;
  samt: number;
  csamt: number;
  txn_ids: number[];
}

export interface Gstr1DocSeriesRow {
  doc_type: string;
  from_num: string;
  to_num: string;
  totnum: number;
  cancel: number;
  net_issue: number;
}

export interface Gstr1Report {
  gstin: string;
  fp: string;
  period_key: string;
  from_date: string;
  to_date: string;
  b2b: Gstr1B2bPartyGroup[];
  b2cl: Gstr1InvoiceRow[];
  b2cs: Gstr1B2csRow[];
  exp: Gstr1ExpRow[];
  cdnr: Gstr1CdnRow[];
  cdnur: Gstr1CdnRow[];
  commercial_notes: Gstr1CdnRow[];
  nil: Gstr1NilRow[];
  hsn: Gstr1HsnRow[];
  hsn_b2b: Gstr1HsnRow[];
  hsn_b2c: Gstr1HsnRow[];
  hsn_bifurcated: boolean;
  doc_iss: Gstr1DocSeriesRow[];
  deferred_sections: string[];
  totals: Gstr1TaxBreakup;
}

export interface Gstr3bSectionRow {
  code: string;
  description: string;
  txval: number;
  iamt: number;
  camt: number;
  samt: number;
  csamt: number;
  txn_ids: number[];
}

export interface Gstr3bReport {
  gstin: string;
  fp: string;
  period_key: string;
  from_date: string;
  to_date: string;
  table3_1: {
    a_outward_taxable: Gstr3bSectionRow;
    b_zero_rated: Gstr3bSectionRow;
    c_nil_exempt: Gstr3bSectionRow;
    d_inward_rcm: Gstr3bSectionRow;
    e_non_gst: Gstr3bSectionRow;
  };
  table4: {
    itc_verification_status: 'books_only_pending_2b_reconciliation';
    a2_import_services_rcm: Gstr3bSectionRow;
    a3_inward_rcm_eligible: Gstr3bSectionRow;
    a5_all_other_itc: Gstr3bSectionRow;
    b1_permanent_reversals: Gstr3bSectionRow;
    b2_other_reversals: Gstr3bSectionRow;
    b_itc_reversed: Gstr3bSectionRow;
    c_net_itc: Gstr3bSectionRow;
    d1_reclaimed_itc: Gstr3bSectionRow;
    d2_ineligible_itc: Gstr3bSectionRow;
    d_ineligible_itc: Gstr3bSectionRow;
  };
  table5: {
    exempt_nil_intra: number;
    exempt_nil_inter: number;
    non_gst_intra: number;
    non_gst_inter: number;
  };
  table6: {
    tax_liability: { igst: number; cgst: number; sgst_utgst: number; cess: number; total: number };
    eligible_itc: { igst: number; cgst: number; sgst_utgst: number; cess: number; total: number };
    rcm_cash_required: { igst: number; cgst: number; sgst_utgst: number; cess: number; total: number };
    cash_ledger_deposits: { igst: number; cgst: number; sgst_utgst: number; cess: number; total: number };
    rcm_offsets_recorded: { igst: number; cgst: number; sgst_utgst: number; cess: number; total: number };
    net_cash_payable_estimate: number;
    portal_verification_status: 'user_recorded_unverified';
  };
}

export interface GstValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  txn_id?: number;
  txn_number?: string;
}

export type GstReconStatus =
  | 'matched'
  | 'mismatch'
  | 'missing_data'
  | 'not_applicable'
  | 'manual_verification';

export interface GstReconciliationRow {
  section: string;
  label: string;
  book_amount: number;
  return_amount: number;
  difference: number;
  status: GstReconStatus;
  drill_down_txn_ids: number[];
  notes: string;
}

export interface GstReturnBundle {
  period: ResolvedGstPeriod;
  prep_status: ReturnPrepStatus;
  is_period_locked: boolean;
  gstr1: Gstr1Report;
  gstr3b: Gstr3bReport;
  reconciliation: GstReconciliationRow[];
  issues: GstValidationIssue[];
  prepared_at: string;
  exported_at: string | null;
}

export interface GstReturnPrepRecord {
  id: number;
  return_type: 'GSTR1' | 'GSTR3B';
  period_key: string;
  period_mode: ReturnPeriodMode;
  from_date: string;
  to_date: string;
  status: ReturnPrepStatus;
  validation_errors_count: number;
  prepared_at: string;
  exported_at: string | null;
}
