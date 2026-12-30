export type GstRegistrationType = 'regular' | 'composition' | 'unregistered';
export type TaxClassification = 'taxable' | 'exempt' | 'nil_rated' | 'non_gst' | 'zero_rated';
export type SupplyType = 'intra_state' | 'inter_state';
export type TaxScheme = 'cgst_sgst' | 'cgst_utgst' | 'igst' | 'none';
export type CessMode = 'none' | 'percent' | 'per_unit' | 'both';
export type ExportType = '' | 'export_goods' | 'export_services' | 'sez_unit' | 'sez_developer';
export type ExportGstMode = '' | 'lut_bond' | 'igst_paid';
export type NoteReason =
  | 'goods_return'
  | 'price_correction'
  | 'qty_correction'
  | 'tax_adjustment'
  | 'post_sale_discount'
  | 'other';
export type CreditNoteTaxMode = 'gst_tax_adjust' | 'commercial_no_tax';

export interface Section34Evaluation {
  ruleVersion: 'PRE_2025_10_01' | 'FA2025_2025_10_01' | 'FA2026_2026_11_01';
  eligible: boolean;
  ineligibilityReason: string;
}

export function evaluateSection34Eligibility(params: {
  noteDate: string;
  noteReason: NoteReason | '';
  creditNoteTaxMode: CreditNoteTaxMode;
  originalSupplyFy?: string;
  recipientRegistered: boolean;
  recipientItcReversed?: boolean;
  itcReversalRef?: string;
  taxIncidenceNotPassed?: boolean;
}): Section34Evaluation {
  const noteDate = params.noteDate;
  const ruleVersion: Section34Evaluation['ruleVersion'] =
    noteDate >= '2026-11-01'
      ? 'FA2026_2026_11_01'
      : noteDate >= '2025-10-01'
        ? 'FA2025_2025_10_01'
        : 'PRE_2025_10_01';

  if (params.creditNoteTaxMode === 'commercial_no_tax') {
    return {
      ruleVersion,
      eligible: false,
      ineligibilityReason: 'Commercial credit note (no GST adjustment requested).',
    };
  }

  // Section 34(2) statutory time limit: 30th November following the end of FY of original supply
  if (params.originalSupplyFy) {
    const startYear = Number(params.originalSupplyFy.slice(0, 4));
    if (Number.isFinite(startYear) && startYear >= 2017) {
      const nov30Deadline = `${startYear + 2}-11-30`;
      if (noteDate > nov30Deadline) {
        return {
          ruleVersion,
          eligible: false,
          ineligibilityReason: `Issued after Section 34(2) statutory deadline (${nov30Deadline}) for FY ${params.originalSupplyFy}.`,
        };
      }
    }
  }

  if (ruleVersion === 'PRE_2025_10_01') {
    if (params.noteReason === 'post_sale_discount') {
      return {
        ruleVersion,
        eligible: false,
        ineligibilityReason:
          'Prior to 01-10-2025 / 01-11-2026, post-sale discount GST credit notes require pre-supply agreement & invoice linking; use Commercial Credit Note if unlinked.',
      };
    }
    if (!params.taxIncidenceNotPassed) {
      return {
        ruleVersion,
        eligible: false,
        ineligibilityReason: 'Proviso to Sec. 34(2): confirmation required that tax incidence has not been passed on.',
      };
    }
    return { ruleVersion, eligible: true, ineligibilityReason: '' };
  }

  if (ruleVersion === 'FA2025_2025_10_01') {
    if (params.noteReason === 'post_sale_discount') {
      return {
        ruleVersion,
        eligible: false,
        ineligibilityReason:
          'Post-sale discount as standalone Sec. 34(1) GST credit-note ground takes effect 01-11-2026 (Finance Act 2026).',
      };
    }
    if (params.recipientRegistered) {
      if (!params.recipientItcReversed) {
        return {
          ruleVersion,
          eligible: false,
          ineligibilityReason:
            'Sec. 34(2) proviso (w.e.f. 01-10-2025): registered recipient ITC reversal confirmation is required.',
        };
      }
      return { ruleVersion, eligible: true, ineligibilityReason: '' };
    }
    if (!params.taxIncidenceNotPassed) {
      return {
        ruleVersion,
        eligible: false,
        ineligibilityReason:
          'Sec. 34(2) proviso (w.e.f. 01-10-2025): confirmation required that tax incidence was not passed on.',
      };
    }
    return { ruleVersion, eligible: true, ineligibilityReason: '' };
  }

  // FA2026_2026_11_01: post_sale_discount u/s 15(3)(b) is eligible u/s 34(1), subject to Sec. 34(2)
  if (params.recipientRegistered) {
    if (!params.recipientItcReversed) {
      return {
        ruleVersion,
        eligible: false,
        ineligibilityReason:
          'Sec. 34(2) proviso & Finance Act 2026: registered recipient must reverse attributable ITC.',
      };
    }
    return { ruleVersion, eligible: true, ineligibilityReason: '' };
  }
  if (!params.taxIncidenceNotPassed) {
    return {
      ruleVersion,
      eligible: false,
      ineligibilityReason:
        'Sec. 34(2) proviso: confirmation required that tax incidence has not been passed on.',
    };
  }
  return { ruleVersion, eligible: true, ineligibilityReason: '' };
}

export interface RcmRule {
  id: number;
  rule_code: string;
  supply_category: string;
  notification_ref: string;
  default_tax_percent: number;
  applies_to_unregistered: boolean;
  itc_eligible_default: boolean;
  is_active: boolean;
}

export function calculateCessPaise(params: {
  qtyMilli: number;
  taxablePaise: number;
  cessMode?: CessMode;
  cessRatePercent?: number;
  cessPerUnitPaise?: number;
}): number {
  const mode = params.cessMode ?? 'none';
  if (mode === 'none') return 0;
  let cess = 0;
  if (mode === 'percent' || mode === 'both') {
    const bps = Math.round((params.cessRatePercent ?? 0) * 100);
    cess += Math.round((params.taxablePaise * bps) / 10000);
  }
  if (mode === 'per_unit' || mode === 'both') {
    cess += Math.round((params.qtyMilli * (params.cessPerUnitPaise ?? 0)) / 1000);
  }
  return Math.max(0, cess);
}

export function validateExportSupply(params: {
  exportType: ExportType;
  exportGstMode: ExportGstMode;
  recipientCountry?: string;
  partyStateCode?: string;
  exportCurrency?: string;
  exchangeRate?: number;
  notDistinctPerson?: boolean;
}): { valid: boolean; error?: string } {
  if (!params.exportType) return { valid: true };
  if (!params.exportGstMode) {
    return { valid: false, error: 'Select LUT/Bond (Without IGST) or With Payment of IGST for zero-rated supply.' };
  }
  if (params.exportType === 'export_goods' || params.exportType === 'export_services') {
    const country = (params.recipientCountry || '').trim().toUpperCase();
    if (!country || country === 'IN' || country === 'INDIA') {
      return { valid: false, error: 'Export of goods/services requires a recipient country outside India.' };
    }
    if (params.exchangeRate !== undefined && params.exchangeRate <= 0) {
      return { valid: false, error: 'Exchange rate must be greater than zero for export supplies.' };
    }
    if (params.exportType === 'export_services' && params.notDistinctPerson === false) {
      return {
        valid: false,
        error: 'Export of services requires supplier and recipient not to be establishments of a distinct person (Sec. 2(6)(v) IGST Act).',
      };
    }
  }
  return { valid: true };
}

export interface IndianStateInfo {
  code: string;
  name: string;
  isUtWithoutLegislature: boolean;
}

export const INDIAN_STATES: IndianStateInfo[] = [
  { code: '01', name: 'Jammu and Kashmir', isUtWithoutLegislature: false },
  { code: '02', name: 'Himachal Pradesh', isUtWithoutLegislature: false },
  { code: '03', name: 'Punjab', isUtWithoutLegislature: false },
  { code: '04', name: 'Chandigarh', isUtWithoutLegislature: true },
  { code: '05', name: 'Uttarakhand', isUtWithoutLegislature: false },
  { code: '06', name: 'Haryana', isUtWithoutLegislature: false },
  { code: '07', name: 'Delhi', isUtWithoutLegislature: false },
  { code: '08', name: 'Rajasthan', isUtWithoutLegislature: false },
  { code: '09', name: 'Uttar Pradesh', isUtWithoutLegislature: false },
  { code: '10', name: 'Bihar', isUtWithoutLegislature: false },
  { code: '11', name: 'Sikkim', isUtWithoutLegislature: false },
  { code: '12', name: 'Arunachal Pradesh', isUtWithoutLegislature: false },
  { code: '13', name: 'Nagaland', isUtWithoutLegislature: false },
  { code: '14', name: 'Manipur', isUtWithoutLegislature: false },
  { code: '15', name: 'Mizoram', isUtWithoutLegislature: false },
  { code: '16', name: 'Tripura', isUtWithoutLegislature: false },
  { code: '17', name: 'Meghalaya', isUtWithoutLegislature: false },
  { code: '18', name: 'Assam', isUtWithoutLegislature: false },
  { code: '19', name: 'West Bengal', isUtWithoutLegislature: false },
  { code: '20', name: 'Jharkhand', isUtWithoutLegislature: false },
  { code: '21', name: 'Odisha', isUtWithoutLegislature: false },
  { code: '22', name: 'Chhattisgarh', isUtWithoutLegislature: false },
  { code: '23', name: 'Madhya Pradesh', isUtWithoutLegislature: false },
  { code: '24', name: 'Gujarat', isUtWithoutLegislature: false },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu', isUtWithoutLegislature: true },
  { code: '27', name: 'Maharashtra', isUtWithoutLegislature: false },
  { code: '29', name: 'Karnataka', isUtWithoutLegislature: false },
  { code: '30', name: 'Goa', isUtWithoutLegislature: false },
  { code: '31', name: 'Lakshadweep', isUtWithoutLegislature: true },
  { code: '32', name: 'Kerala', isUtWithoutLegislature: false },
  { code: '33', name: 'Tamil Nadu', isUtWithoutLegislature: false },
  { code: '34', name: 'Puducherry', isUtWithoutLegislature: false },
  { code: '35', name: 'Andaman and Nicobar Islands', isUtWithoutLegislature: true },
  { code: '36', name: 'Telangana', isUtWithoutLegislature: false },
  { code: '37', name: 'Andhra Pradesh', isUtWithoutLegislature: false },
  { code: '38', name: 'Ladakh', isUtWithoutLegislature: true },
  { code: '97', name: 'Other Territory', isUtWithoutLegislature: true },
];

export const COMMON_HSN_SAC: Array<{
  code: string;
  item_type: 'product' | 'service';
  description: string;
  default_gst_percent: number;
}> = [
  { code: '8471', item_type: 'product', description: 'Computers and data processing machines', default_gst_percent: 18 },
  { code: '8517', item_type: 'product', description: 'Telephones, smartphones, networking equipment', default_gst_percent: 18 },
  { code: '8528', item_type: 'product', description: 'Monitors, projectors, and display panels', default_gst_percent: 18 },
  { code: '3004', item_type: 'product', description: 'Medicaments / Pharmaceutical products', default_gst_percent: 12 },
  { code: '1006', item_type: 'product', description: 'Rice', default_gst_percent: 0 },
  { code: '4901', item_type: 'product', description: 'Printed books, brochures, leaflets', default_gst_percent: 0 },
  { code: '9403', item_type: 'product', description: 'Office and household furniture', default_gst_percent: 18 },
  { code: '998314', item_type: 'service', description: 'IT design and development services', default_gst_percent: 18 },
  { code: '998222', item_type: 'service', description: 'Accounting, auditing and bookkeeping services', default_gst_percent: 18 },
  { code: '996511', item_type: 'service', description: 'Road transport of goods (GTA)', default_gst_percent: 5 },
  { code: '9954', item_type: 'service', description: 'Construction and installation services', default_gst_percent: 18 },
];

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function getStateByCode(code: string): IndianStateInfo | undefined {
  const norm = code.trim().padStart(2, '0');
  return INDIAN_STATES.find((s) => s.code === norm);
}

export function computeGstinCheckDigit(gstinPrefix14: string): string {
  const upper = gstinPrefix14.toUpperCase();
  if (upper.length !== 14) return '';
  let factor = 2;
  let sum = 0;
  for (let i = upper.length - 1; i >= 0; i--) {
    const codePoint = GSTIN_CHARS.indexOf(upper[i]);
    if (codePoint < 0) return '';
    let addend = factor * codePoint;
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / 36) + (addend % 36);
    sum += addend;
  }
  const remainder = sum % 36;
  const checkCodePoint = (36 - remainder) % 36;
  return GSTIN_CHARS[checkCodePoint];
}

export interface GstinValidationResult {
  valid: boolean;
  error?: string;
  stateCode?: string;
  stateName?: string;
  isUtWithoutLegislature?: boolean;
  pan?: string;
  formatOnly: true;
}

export function validateGstin(raw: string): GstinValidationResult {
  const gstin = raw.trim().toUpperCase();
  if (!gstin) {
    return { valid: false, error: 'GSTIN is required.', formatOnly: true };
  }
  if (gstin.length !== 15) {
    return { valid: false, error: 'GSTIN must be exactly 15 characters.', formatOnly: true };
  }
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin)) {
    return {
      valid: false,
      error: 'Invalid GSTIN structure (expected 2-digit state + 10-char PAN + entity + Z + checksum).',
      formatOnly: true,
    };
  }

  const stateCode = gstin.slice(0, 2);
  const state = getStateByCode(stateCode);
  if (!state) {
    return { valid: false, error: `Unsupported GST state code "${stateCode}".`, formatOnly: true };
  }

  const expectedCheck = computeGstinCheckDigit(gstin.slice(0, 14));
  if (expectedCheck !== gstin[14]) {
    return {
      valid: false,
      error: `Invalid GSTIN checksum digit (expected "${expectedCheck}", got "${gstin[14]}").`,
      formatOnly: true,
    };
  }

  return {
    valid: true,
    stateCode: state.code,
    stateName: state.name,
    isUtWithoutLegislature: state.isUtWithoutLegislature,
    pan: gstin.slice(2, 12),
    formatOnly: true,
  };
}

export function validateHsnSac(
  rawCode: string,
  itemType: 'product' | 'service',
  minDigits = 4
): { valid: boolean; error?: string; formatOnly: true } {
  const code = rawCode.trim();
  if (!code) return { valid: true, formatOnly: true };
  if (!/^\d+$/.test(code)) {
    return {
      valid: false,
      error: `${itemType === 'service' ? 'SAC' : 'HSN'} code must contain digits only.`,
      formatOnly: true,
    };
  }
  if (itemType === 'service') {
    if (!code.startsWith('99') || (code.length !== 4 && code.length !== 6)) {
      return {
        valid: false,
        error: 'SAC code for services must start with 99 and be 4 or 6 digits.',
        formatOnly: true,
      };
    }
    return { valid: true, formatOnly: true };
  }
  const allowedLengths = minDigits <= 2 ? [2, 4, 6, 8] : minDigits <= 4 ? [4, 6, 8] : [6, 8];
  if (!allowedLengths.includes(code.length)) {
    return {
      valid: false,
      error: `HSN code must be ${allowedLengths.join(', ')} digits.`,
      formatOnly: true,
    };
  }
  return { valid: true, formatOnly: true };
}

export function determineSupplyType(params: {
  supplierStateCode: string;
  placeOfSupplyStateCode: string;
  registrationType?: GstRegistrationType;
}): {
  supplyType: SupplyType;
  taxScheme: TaxScheme;
  placeOfSupplyStateCode: string;
} {
  const sup = (params.supplierStateCode || '').trim().padStart(2, '0');
  const pos = (params.placeOfSupplyStateCode || sup).trim().padStart(2, '0');
  if (params.registrationType === 'unregistered' || params.registrationType === 'composition') {
    return { supplyType: sup && pos && sup !== pos ? 'inter_state' : 'intra_state', taxScheme: 'none', placeOfSupplyStateCode: pos };
  }
  if (sup && pos && sup !== pos) {
    return { supplyType: 'inter_state', taxScheme: 'igst', placeOfSupplyStateCode: pos };
  }
  const st = getStateByCode(pos || sup);
  if (st?.isUtWithoutLegislature) {
    return { supplyType: 'intra_state', taxScheme: 'cgst_utgst', placeOfSupplyStateCode: pos };
  }
  return { supplyType: 'intra_state', taxScheme: 'cgst_sgst', placeOfSupplyStateCode: pos };
}

export interface GstLineInput {
  qtyMilli: number;
  unitPricePaise: number;
  discountPercent: number;
  taxRatePercent: number;
  taxMode: 'without_tax' | 'with_tax';
  taxClassification?: TaxClassification;
}

export interface GstLineComputed {
  grossPaise: number;
  lineDiscountPaise: number;
  invoiceDiscountPaise: number;
  taxablePaise: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  utgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
  effectiveRatePercent: number;
  taxClassification: TaxClassification;
}

export interface GstInvoiceComputed {
  supplyType: SupplyType;
  taxScheme: TaxScheme;
  placeOfSupplyStateCode: string;
  subtotalPaise: number;
  invoiceDiscountPaise: number;
  taxableTotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  utgstPaise: number;
  igstPaise: number;
  taxTotalPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  lines: GstLineComputed[];
}

export function calculateGstInvoice(params: {
  supplierStateCode: string;
  placeOfSupplyStateCode: string;
  registrationType?: GstRegistrationType;
  invoiceDiscountPaise?: number;
  roundOffPaise?: number;
  lines: GstLineInput[];
}): GstInvoiceComputed {
  const { supplyType, taxScheme, placeOfSupplyStateCode } = determineSupplyType({
    supplierStateCode: params.supplierStateCode,
    placeOfSupplyStateCode: params.placeOfSupplyStateCode,
    registrationType: params.registrationType,
  });

  const basePreDisc = params.lines.map((l) => {
    const gross = Math.round((l.qtyMilli * l.unitPricePaise) / 1000);
    const lineDisc = Math.round((gross * (l.discountPercent || 0)) / 100);
    const netAfterLineDisc = Math.max(0, gross - lineDisc);
    return { gross, lineDisc, netAfterLineDisc };
  });

  const totalBaseForAlloc = basePreDisc.reduce((s, b) => s + b.netAfterLineDisc, 0);
  const invDiscount = Math.min(totalBaseForAlloc, Math.max(0, Math.round(params.invoiceDiscountPaise ?? 0)));

  // Proportional invoice discount allocation with largest-remainder paise reconciliation
  const allocDiscounts = new Array<number>(params.lines.length).fill(0);
  if (invDiscount > 0 && totalBaseForAlloc > 0) {
    let assigned = 0;
    const remainders: Array<{ idx: number; rem: number }> = [];
    for (let i = 0; i < basePreDisc.length; i++) {
      const exact = (invDiscount * basePreDisc[i].netAfterLineDisc) / totalBaseForAlloc;
      const floorVal = Math.floor(exact);
      allocDiscounts[i] = floorVal;
      assigned += floorVal;
      remainders.push({ idx: i, rem: exact - floorVal });
    }
    let leftover = invDiscount - assigned;
    remainders.sort((a, b) => b.rem - a.rem);
    for (let k = 0; k < remainders.length && leftover > 0; k++) {
      allocDiscounts[remainders[k].idx] += 1;
      leftover -= 1;
    }
  }

  let subtotalPaise = 0;
  let taxableTotalPaise = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let utgstTotal = 0;
  let igstTotal = 0;

  const computedLines: GstLineComputed[] = params.lines.map((l, idx) => {
    const classification: TaxClassification = l.taxClassification ?? 'taxable';
    const isTaxableCategory = classification === 'taxable' && taxScheme !== 'none';
    const effectiveRate = isTaxableCategory ? Math.max(0, l.taxRatePercent || 0) : 0;
    const rateBps = Math.round(effectiveRate * 100);

    const { gross, lineDisc, netAfterLineDisc } = basePreDisc[idx];
    const lineInvDisc = allocDiscounts[idx];
    const netAmount = Math.max(0, netAfterLineDisc - lineInvDisc);

    let taxablePaise: number;
    let taxPaise: number;
    let lineTotalPaise: number;

    if (l.taxMode === 'with_tax' && rateBps > 0) {
      lineTotalPaise = netAmount;
      taxablePaise = Math.round((lineTotalPaise * 10000) / (10000 + rateBps));
      taxPaise = lineTotalPaise - taxablePaise;
    } else {
      taxablePaise = netAmount;
      taxPaise = Math.round((taxablePaise * rateBps) / 10000);
      lineTotalPaise = taxablePaise + taxPaise;
    }

    let cgstPaise = 0;
    let sgstPaise = 0;
    let utgstPaise = 0;
    let igstPaise = 0;

    if (taxPaise > 0) {
      if (taxScheme === 'igst') {
        igstPaise = taxPaise;
      } else if (taxScheme === 'cgst_utgst') {
        cgstPaise = Math.floor(taxPaise / 2);
        utgstPaise = taxPaise - cgstPaise;
      } else if (taxScheme === 'cgst_sgst') {
        cgstPaise = Math.floor(taxPaise / 2);
        sgstPaise = taxPaise - cgstPaise;
      }
    }

    subtotalPaise += taxablePaise + lineInvDisc;
    taxableTotalPaise += taxablePaise;
    cgstTotal += cgstPaise;
    sgstTotal += sgstPaise;
    utgstTotal += utgstPaise;
    igstTotal += igstPaise;

    return {
      grossPaise: gross,
      lineDiscountPaise: lineDisc,
      invoiceDiscountPaise: lineInvDisc,
      taxablePaise,
      taxPaise,
      cgstPaise,
      sgstPaise,
      utgstPaise,
      igstPaise,
      lineTotalPaise,
      effectiveRatePercent: effectiveRate,
      taxClassification: classification,
    };
  });

  const taxTotalPaise = cgstTotal + sgstTotal + utgstTotal + igstTotal;
  const roundOffPaise = Math.round(params.roundOffPaise ?? 0);
  const grandTotalPaise = Math.max(0, taxableTotalPaise + taxTotalPaise + roundOffPaise);

  return {
    supplyType,
    taxScheme,
    placeOfSupplyStateCode,
    subtotalPaise,
    invoiceDiscountPaise: invDiscount,
    taxableTotalPaise,
    cgstPaise: cgstTotal,
    sgstPaise: sgstTotal,
    utgstPaise: utgstTotal,
    igstPaise: igstTotal,
    taxTotalPaise,
    roundOffPaise,
    grandTotalPaise,
    lines: computedLines,
  };
}
