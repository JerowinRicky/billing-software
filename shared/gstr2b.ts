export type Gst2bSection =
  | 'b2b'
  | 'b2ba'
  | 'cdnr'
  | 'cdnra'
  | 'isd'
  | 'isda'
  | 'impg'
  | 'impgsez'
  | 'ecom'
  | 'ecoma'
  | 'docRejdata';

export type ImsStatus = 'accepted' | 'rejected' | 'pending' | 'not_specified';
export type PortalItcCategory = 'available' | 'unavailable' | 'reversed' | 'ims_rejected' | 'unverified';
export type SupplierFilingEvidence = 'present_in_gstr2b' | 'requires_manual_verification';
export type ItcReversalCategory =
  | 'rule_37_180_days'
  | 'rule_37a_supplier_non_filing'
  | 'ims_rejected'
  | 'rule_42_43_exempt'
  | 'requires_manual_verification'
  | 'other';

export type Gst2bReconStatus =
  | 'matched'
  | 'matched_with_difference'
  | 'missing_in_books'
  | 'missing_in_gstr2b'
  | 'duplicate_in_gstr2b'
  | 'possible_match'
  | 'amended_document'
  | 'credit_note_mismatch'
  | 'ineligible_itc'
  | 'manual_review';

export type ItcEligibilityDecision =
  | 'pending_review'
  | 'eligible'
  | 'ineligible'
  | 'blocked_17_5'
  | 'reversed'
  | 'claimed';

export interface Gst2bPreviewResult {
  gstin: string;
  rtnprd: string;
  period_key: string;
  gen_dt: string;
  file_hash: string;
  is_duplicate_file: boolean;
  total_docs: number;
  duplicate_docs: number;
  rejected_docs: number;
  rejected_reasons: string[];
  unsupported_sections: string[];
  section_counts: Record<string, number>;
  totals: { taxable: number; igst: number; cgst: number; sgst: number; cess: number };
}

export interface Gst2bImportRecord {
  id: number;
  period_key: string;
  rtnprd: string;
  gstin: string;
  gen_dt: string;
  source_filename: string;
  file_hash: string;
  unsupported_sections: string[];
  status: 'imported' | 'superseded' | 'rejected';
  total_docs: number;
  duplicate_docs: number;
  rejected_docs: number;
  imported_at: string;
}

export interface Gst2bReconciliationRow {
  id: number;
  period_key: string;
  import_id: number;
  gst2b_doc_id: number | null;
  purchase_txn_id: number | null;
  recon_status: Gst2bReconStatus;
  section: string;
  supplier_gstin: string;
  supplier_name: string;
  doc_type: string;
  doc_number: string;
  doc_date: string;
  is_rcm: boolean;
  itc_avl: string;
  itc_avl_reason: string;
  ims_status: ImsStatus;
  portal_itc_category: PortalItcCategory;
  gstr2b_taxable: number;
  gstr2b_igst: number;
  gstr2b_cgst: number;
  gstr2b_sgst: number;
  gstr2b_cess: number;
  book_txn_number: string;
  book_txn_date: string;
  book_taxable: number;
  book_igst: number;
  book_cgst: number;
  book_sgst: number;
  book_cess: number;
  taxable_diff: number;
  igst_diff: number;
  cgst_diff: number;
  sgst_diff: number;
  cess_diff: number;
  eligibility_decision: ItcEligibilityDecision;
  eligibility_reason: string;
  reviewer_note: string;
  decision_date: string;
  claimed_in_period: string;
  claimed_igst: number;
  claimed_cgst: number;
  claimed_sgst: number;
  claimed_cess: number;
  supplier_filing_evidence: SupplierFilingEvidence;
  candidate_txn_ids: number[];
}

export interface Gst2bItcClaimEntry {
  id: number;
  recon_id: number;
  period_key: string;
  action_type: 'claim' | 'reversal' | 'reclaim';
  igst_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  cess_amount: number;
  reason: string;
  rule_ref: string;
  created_at: string;
}

export interface TaxHeadBreakdown {
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  total: number;
}

export interface ItcReconciliationBridge {
  period_key: string;
  book_itc: {
    opening_input_gst_balance: { gst_1300: number; cess_1310: number; total: number };
    current_period_eligible_purchase_itc: TaxHeadBreakdown;
    rcm_itc_recognized_on_discharge: TaxHeadBreakdown;
    other_eligible_credits_and_adjustments: TaxHeadBreakdown & { ledger_adjustments: number };
    expected_closing_book_itc: number;
    closing_input_gst_ledger_balance: { gst_1300: number; cess_1310: number; total: number };
    unexplained_difference: number;
  };
  portal_itc: {
    available: TaxHeadBreakdown;
    unavailable: TaxHeadBreakdown;
    ims_rejected: TaxHeadBreakdown;
  };
  return_reported_itc: {
    claimed_in_returns: TaxHeadBreakdown;
    reversed_permanent_4b1: TaxHeadBreakdown;
    reversed_temporary_4b2: TaxHeadBreakdown;
    reversed_total_4b: TaxHeadBreakdown;
    reclaimed_4d1_and_4a5: TaxHeadBreakdown;
    net_return_reported: TaxHeadBreakdown;
  };
  variances: {
    book_vs_portal_available: TaxHeadBreakdown;
    portal_available_vs_return_net: TaxHeadBreakdown;
  };
}

export interface ItcAccountingReconciliationReport {
  portal_available_itc: number;
  portal_unavailable_itc: number;
  ims_rejected_itc: number;
  eligible_pending_review_itc: number;
  claimed_by_period: Array<{
    period_key: string;
    igst: number;
    cgst: number;
    sgst: number;
    cess: number;
    total: number;
  }>;
  reversed_itc: number;
  reclaimed_itc: number;
  remaining_unclaimed_itc: number;
  input_gst_ledger_balance: number;
  ledger_vs_claimed_difference: number;
  bridge: ItcReconciliationBridge;
  discrepancies: string[];
}

export interface Gst2bReconciliationSummary {
  period_key: string;
  imports: Gst2bImportRecord[];
  counts: Record<Gst2bReconStatus, number>;
  itc_summary: {
    imported_gstr2b_itc: number;
    portal_available_itc: number;
    portal_unavailable_itc: number;
    portal_reversed_itc: number;
    ims_rejected_itc: number;
    book_purchase_tax: number;
    matched_itc: number;
    unmatched_itc: number;
    potentially_eligible_itc: number;
    blocked_or_ineligible_itc: number;
    reversed_itc: number;
    claimed_itc: number;
    pending_review_itc: number;
  };
  rows: Gst2bReconciliationRow[];
}
