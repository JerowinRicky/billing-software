"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.numberToIndianWords = numberToIndianWords;
exports.isValidUpiId = isValidUpiId;
exports.buildUpiPaymentUri = buildUpiPaymentUri;
exports.getInvoiceGstBreakdown = getInvoiceGstBreakdown;
const ONES = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function twoDigits(n) {
    if (n < 20)
        return ONES[n];
    return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}
function intToIndianWords(num) {
    if (num === 0)
        return 'Zero';
    const parts = [];
    const crore = Math.floor(num / 10_000_000);
    const lakh = Math.floor((num % 10_000_000) / 100_000);
    const thousand = Math.floor((num % 100_000) / 1000);
    const hundred = Math.floor((num % 1000) / 100);
    const rest = num % 100;
    if (crore > 0)
        parts.push(`${intToIndianWords(crore)} Crore`);
    if (lakh > 0)
        parts.push(`${twoDigits(lakh)} Lakh`);
    if (thousand > 0)
        parts.push(`${twoDigits(thousand)} Thousand`);
    if (hundred > 0)
        parts.push(`${ONES[hundred]} Hundred`);
    if (rest > 0)
        parts.push(twoDigits(rest));
    return parts.join(' ');
}
function numberToIndianWords(amount) {
    const safe = Math.max(0, Math.round(amount * 100) / 100);
    const rupees = Math.floor(safe);
    const paise = Math.round((safe - rupees) * 100);
    const rupeePart = `${intToIndianWords(rupees)} Rupees`;
    if (paise > 0) {
        return `${rupeePart} and ${twoDigits(paise)} Paise Only`;
    }
    return `${rupeePart} Only`;
}
function isValidUpiId(upiId) {
    if (!upiId)
        return false;
    return /^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test(upiId.trim());
}
function buildUpiPaymentUri(params) {
    if (!isValidUpiId(params.upiId) || params.amount <= 0) {
        return null;
    }
    const pa = params.upiId.trim();
    const pn = encodeURIComponent(params.payeeName.trim() || 'Merchant');
    const am = params.amount.toFixed(2);
    const tn = encodeURIComponent(`Invoice ${params.txnRef}`);
    return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
}
function getInvoiceGstBreakdown(company, detail) {
    const taxableValue = Math.round(Math.max(0, detail.subtotal - detail.discount_amount) * 100) / 100;
    const savedTotalTax = (detail.cgst_amount ?? 0) +
        (detail.sgst_amount ?? 0) +
        (detail.utgst_amount ?? 0) +
        (detail.igst_amount ?? 0);
    if (savedTotalTax > 0 || detail.supply_type) {
        const isInterState = detail.supply_type === 'inter_state' || (detail.igst_amount ?? 0) > 0;
        const isUtgst = (detail.utgst_amount ?? 0) > 0;
        return {
            isInterState,
            isUtgst,
            taxableValue,
            cgst: Math.round((detail.cgst_amount ?? 0) * 100) / 100,
            sgst: Math.round((detail.sgst_amount ?? 0) * 100) / 100,
            utgst: Math.round((detail.utgst_amount ?? 0) * 100) / 100,
            igst: Math.round((detail.igst_amount ?? 0) * 100) / 100,
        };
    }
    const posState = detail.place_of_supply_state_code || detail.party_state_code || '';
    const isInterState = Boolean(posState) &&
        Boolean(company.state_code) &&
        posState !== company.state_code;
    const totalTax = Math.round(detail.tax_amount * 100) / 100;
    if (isInterState) {
        return { isInterState: true, isUtgst: false, taxableValue, cgst: 0, sgst: 0, utgst: 0, igst: totalTax };
    }
    const cgst = Math.floor(Math.round(totalTax * 100) / 2) / 100;
    const sgst = Math.round((totalTax - cgst) * 100) / 100;
    return { isInterState: false, isUtgst: false, taxableValue, cgst, sgst, utgst: 0, igst: 0 };
}
