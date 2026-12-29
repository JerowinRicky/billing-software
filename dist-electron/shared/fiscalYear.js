"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatLocalYmd = formatLocalYmd;
exports.addDaysLocal = addDaysLocal;
exports.diffDaysLocal = diffDaysLocal;
exports.getFiscalYearForDate = getFiscalYearForDate;
exports.computeDueDate = computeDueDate;
function daysInMonth(year, month1To12) {
    return new Date(year, month1To12, 0).getDate();
}
function formatLocalYmd(year, month1To12, day) {
    const d = new Date(year, month1To12 - 1, day);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
}
function addDaysLocal(ymd, days) {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d + days);
    return formatLocalYmd(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}
function diffDaysLocal(laterYmd, earlierYmd) {
    const [y1, m1, d1] = laterYmd.split('-').map(Number);
    const [y2, m2, d2] = earlierYmd.split('-').map(Number);
    const t1 = Date.UTC(y1, m1 - 1, d1);
    const t2 = Date.UTC(y2, m2 - 1, d2);
    return Math.floor((t1 - t2) / 86_400_000);
}
function getFiscalYearForDate(ymd, startMonth = 4, startDay = 1) {
    const [y, m, d] = ymd.split('-').map(Number);
    const isBeforeStart = m < startMonth || (m === startMonth && d < startDay);
    const startYear = isBeforeStart ? y - 1 : y;
    const endYear = startMonth === 1 && startDay === 1 ? startYear : startYear + 1;
    const clampedStartDay = Math.min(startDay, daysInMonth(startYear, startMonth));
    const startDate = formatLocalYmd(startYear, startMonth, clampedStartDay);
    const nextFyStart = formatLocalYmd(startYear + 1, startMonth, Math.min(startDay, daysInMonth(startYear + 1, startMonth)));
    const endDate = addDaysLocal(nextFyStart, -1);
    const fyKey = startYear === endYear
        ? `${startYear}`
        : `${startYear}-${String(endYear).slice(-2)}`;
    const label = `FY ${fyKey}`;
    return { fyKey, label, startDate, endDate };
}
function computeDueDate(txnDate, terms, explicitDueDate) {
    const trimmedExplicit = explicitDueDate?.trim();
    if (trimmedExplicit)
        return trimmedExplicit;
    switch (terms) {
        case 'due_on_receipt':
            return txnDate;
        case 'net_7':
            return addDaysLocal(txnDate, 7);
        case 'net_15':
            return addDaysLocal(txnDate, 15);
        case 'net_30':
            return addDaysLocal(txnDate, 30);
        case 'net_45':
            return addDaysLocal(txnDate, 45);
        default:
            return null;
    }
}
