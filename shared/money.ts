/**
 * Fixed-point integer arithmetic helpers for VyaparFlow.
 * - Money: INTEGER paise (1 INR = 100 paise)
 * - Quantity: INTEGER milli-units (1 unit = 1,000 milli-units)
 * - Unit Cost: INTEGER micros (1 INR = 1,000,000 micros; 1 paisa = 10,000 micros)
 */

export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) return 0;
  return Math.round(rupees * 100);
}

export function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function toMilli(qty: number): number {
  if (!Number.isFinite(qty)) return 0;
  return Math.round(qty * 1000);
}

export function fromMilli(qtyMilli: number): number {
  if (!Number.isFinite(qtyMilli)) return 0;
  return Math.round(qtyMilli) / 1000;
}

export function toMicros(rupees: number): number {
  if (!Number.isFinite(rupees)) return 0;
  return Math.round(rupees * 1_000_000);
}

export function fromMicros(micros: number): number {
  if (!Number.isFinite(micros)) return 0;
  return Math.round(micros) / 1_000_000;
}

export function computeCogsPaise(qtyMilli: number, avgCostMicros: number): number {
  return Math.round((qtyMilli * avgCostMicros) / 10_000_000);
}

export function calculateLineTotalsPaise(params: {
  qtyMilli: number;
  unitPricePaise: number;
  discountPercent: number;
  taxRatePercent: number;
  taxMode: 'without_tax' | 'with_tax';
  allocatedInvoiceDiscountPaise?: number;
}): {
  taxablePaise: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  lineTotalPaise: number;
} {
  const grossPaise = Math.round((params.qtyMilli * params.unitPricePaise) / 1000);
  const lineDiscPaise = Math.round((grossPaise * params.discountPercent) / 100);
  const invDiscPaise = Math.round(params.allocatedInvoiceDiscountPaise ?? 0);
  const netBeforeTaxOrTotal = Math.max(0, grossPaise - lineDiscPaise - invDiscPaise);
  const rateBps = Math.round(params.taxRatePercent * 100);

  let taxablePaise: number;
  let taxPaise: number;
  let lineTotalPaise: number;

  if (params.taxMode === 'with_tax') {
    lineTotalPaise = netBeforeTaxOrTotal;
    taxablePaise = Math.round((lineTotalPaise * 10000) / (10000 + rateBps));
    taxPaise = lineTotalPaise - taxablePaise;
  } else {
    taxablePaise = netBeforeTaxOrTotal;
    taxPaise = Math.round((taxablePaise * rateBps) / 10000);
    lineTotalPaise = taxablePaise + taxPaise;
  }

  const cgstPaise = Math.floor(taxPaise / 2);
  const sgstPaise = taxPaise - cgstPaise;

  return { taxablePaise, taxPaise, cgstPaise, sgstPaise, lineTotalPaise };
}
