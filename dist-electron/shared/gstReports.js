"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveGstReturnPeriod = resolveGstReturnPeriod;
function resolveGstReturnPeriod(input) {
    const pad2 = (n) => String(n).padStart(2, '0');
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
    const ranges = {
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
