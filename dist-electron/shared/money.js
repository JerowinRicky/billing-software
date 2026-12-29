"use strict";
/**
 * Fixed-point integer arithmetic helpers for VyaparFlow.
 * - Money: INTEGER paise (1 INR = 100 paise)
 * - Quantity: INTEGER milli-units (1 unit = 1,000 milli-units)
 * - Unit Cost: INTEGER micros (1 INR = 1,000,000 micros; 1 paisa = 10,000 micros)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.toPaise = toPaise;
exports.fromPaise = fromPaise;
exports.toMilli = toMilli;
exports.fromMilli = fromMilli;
exports.toMicros = toMicros;
exports.fromMicros = fromMicros;
exports.computeCogsPaise = computeCogsPaise;
exports.calculateLineTotalsPaise = calculateLineTotalsPaise;
function toPaise(rupees) {
    if (!Number.isFinite(rupees))
        return 0;
    return Math.round(rupees * 100);
}
function fromPaise(paise) {
    if (!Number.isFinite(paise))
        return 0;
    return Math.round(paise) / 100;
}
function toMilli(qty) {
    if (!Number.isFinite(qty))
        return 0;
    return Math.round(qty * 1000);
}
function fromMilli(qtyMilli) {
    if (!Number.isFinite(qtyMilli))
        return 0;
    return Math.round(qtyMilli) / 1000;
}
function toMicros(rupees) {
    if (!Number.isFinite(rupees))
        return 0;
    return Math.round(rupees * 1_000_000);
}
function fromMicros(micros) {
    if (!Number.isFinite(micros))
        return 0;
    return Math.round(micros) / 1_000_000;
}
function computeCogsPaise(qtyMilli, avgCostMicros) {
    return Math.round((qtyMilli * avgCostMicros) / 10_000_000);
}
function calculateLineTotalsPaise(params) {
    const grossPaise = Math.round((params.qtyMilli * params.unitPricePaise) / 1000);
    const lineDiscPaise = Math.round((grossPaise * params.discountPercent) / 100);
    const invDiscPaise = Math.round(params.allocatedInvoiceDiscountPaise ?? 0);
    const netBeforeTaxOrTotal = Math.max(0, grossPaise - lineDiscPaise - invDiscPaise);
    const rateBps = Math.round(params.taxRatePercent * 100);
    let taxablePaise;
    let taxPaise;
    let lineTotalPaise;
    if (params.taxMode === 'with_tax') {
        lineTotalPaise = netBeforeTaxOrTotal;
        taxablePaise = Math.round((lineTotalPaise * 10000) / (10000 + rateBps));
        taxPaise = lineTotalPaise - taxablePaise;
    }
    else {
        taxablePaise = netBeforeTaxOrTotal;
        taxPaise = Math.round((taxablePaise * rateBps) / 10000);
        lineTotalPaise = taxablePaise + taxPaise;
    }
    const cgstPaise = Math.floor(taxPaise / 2);
    const sgstPaise = taxPaise - cgstPaise;
    return { taxablePaise, taxPaise, cgstPaise, sgstPaise, lineTotalPaise };
}
