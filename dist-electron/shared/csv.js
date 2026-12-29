"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildCsvReport = buildCsvReport;
function escapeCsvCell(value) {
    const raw = value === null || value === undefined ? '' : String(value);
    if (raw.includes('"') || raw.includes(',') || raw.includes('\n') || raw.includes('\r')) {
        return `"${raw.replace(/"/g, '""')}"`;
    }
    return raw;
}
function buildCsvReport(headers, rows) {
    const lines = [
        headers.map(escapeCsvCell).join(','),
        ...rows.map((row) => row.map(escapeCsvCell).join(',')),
    ];
    return lines.join('\r\n');
}
