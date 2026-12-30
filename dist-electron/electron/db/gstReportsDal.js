"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GstReportsDal = void 0;
const gst_1 = require("../../shared/gst");
const gstReports_1 = require("../../shared/gstReports");
const money_1 = require("../../shared/money");
const sqlHelpers_1 = require("./sqlHelpers");
const B2CL_THRESHOLD_AUG2024_PAISE = 10000000; // ₹1,00,000 w.e.f. 01-08-2024 (Notif. 12/2024-CT)
const B2CL_THRESHOLD_LEGACY_PAISE = 25000000; // ₹2,50,000 prior to 01-08-2024
const GST_PORTAL_JSON_MAX_BYTES = 5 * 1024 * 1024; // 5 MB single JSON upload limit on gst.gov.in
function toPortalDate(ymd) {
    const parts = (ymd || '').split('-');
    if (parts.length !== 3)
        return ymd;
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
}
function r2(n) {
    return Math.round(n * 100) / 100;
}
class GstReportsDal {
    getDb;
    persist;
    getCompany;
    constructor(getDb, persist, getCompany) {
        this.getDb = getDb;
        this.persist = persist;
        this.getCompany = getCompany;
    }
    isPeriodLocked(periodKey) {
        const db = this.getDb();
        const row = (0, sqlHelpers_1.queryOne)(db, 'SELECT period_key FROM gst_period_locks WHERE period_key = ?', [periodKey]);
        return Boolean(row);
    }
    lockPeriod(periodKey, notes = '') {
        const db = this.getDb();
        db.run('INSERT OR REPLACE INTO gst_period_locks (period_key, locked_at, notes) VALUES (?, datetime("now"), ?)', [periodKey, notes.trim()]);
        this.persist();
    }
    listPreparations() {
        const db = this.getDb();
        const rows = (0, sqlHelpers_1.queryAll)(db, 'SELECT * FROM gst_return_preparations ORDER BY from_date DESC, return_type ASC');
        return rows;
    }
    prepareReturns(input, savePreparation = true) {
        const db = this.getDb();
        const company = this.getCompany();
        const gstin = (company?.gstin || '').trim();
        const period = (0, gstReports_1.resolveGstReturnPeriod)(input);
        const issues = [];
        if (!gstin || !(0, gst_1.validateGstin)(gstin).valid) {
            issues.push({
                severity: 'error',
                code: 'COMPANY_GSTIN_INVALID',
                message: 'Company GSTIN is missing or invalid; GST Portal JSON export requires a valid 15-char GSTIN.',
            });
        }
        const outwardTxns = (0, sqlHelpers_1.queryAll)(db, `SELECT t.*, p.name AS party_name, p.gstin AS party_gstin
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.txn_date >= ? AND t.txn_date <= ?
         AND t.status NOT IN ('draft', 'cancelled')
         AND (
           t.txn_type IN ('sale', 'sale_return')
           OR (t.txn_type IN ('credit_note', 'debit_note') AND t.note_direction != 'purchase')
         )
       ORDER BY t.txn_date ASC, t.id ASC`, [period.from_date, period.to_date]);
        const outwardItems = (0, sqlHelpers_1.queryAll)(db, `SELECT ti.transaction_id, t.txn_type, t.supply_type, t.note_direction,
              t.credit_note_tax_mode, t.output_tax_adj_eligible,
              COALESCE(i.hsn_sac, '') AS hsn_sac, ti.description,
              COALESCE(i.unit, 'NOS') AS unit, ti.qty_milli,
              COALESCE(ti.tax_classification, 'taxable') AS tax_classification,
              COALESCE(tr.rate_percent, 0) AS tax_rate_percent,
              ti.tax_paise, ti.cgst_paise, ti.sgst_paise, ti.utgst_paise, ti.igst_paise, ti.cess_paise,
              ti.line_total_paise
       FROM transaction_items ti
       JOIN transactions t ON t.id = ti.transaction_id
       LEFT JOIN items i ON i.id = ti.item_id
       LEFT JOIN tax_rates tr ON tr.id = ti.tax_rate_id
       WHERE t.txn_date >= ? AND t.txn_date <= ?
         AND t.status NOT IN ('draft', 'cancelled')
         AND (
           t.txn_type IN ('sale', 'sale_return')
           OR (t.txn_type IN ('credit_note', 'debit_note') AND t.note_direction != 'purchase')
         )`, [period.from_date, period.to_date]);
        const itemsByTxn = new Map();
        for (const it of outwardItems) {
            const list = itemsByTxn.get(it.transaction_id) ?? [];
            list.push(it);
            itemsByTxn.set(it.transaction_id, list);
        }
        const b2bMap = new Map();
        const b2cl = [];
        const b2csMap = new Map();
        const exp = [];
        const cdnr = [];
        const cdnur = [];
        const commercial_notes = [];
        const nilMap = new Map();
        const gstr1Totals = { txval: 0, cgst: 0, sgst: 0, utgst: 0, igst: 0, cess: 0, val: 0 };
        // GSTR-3B 3.1 buckets (in paise first for precision)
        const t31a = { tx: 0, i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const t31b = { tx: 0, i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const t31c = { tx: 0, ids: new Set() };
        const t31e = { tx: 0, ids: new Set() };
        for (const t of outwardTxns) {
            const lines = itemsByTxn.get(t.id) ?? [];
            const partyGstin = (t.party_gstin || '').trim();
            const isRegistered = partyGstin.length === 15;
            if (partyGstin && !(0, gst_1.validateGstin)(partyGstin).valid) {
                issues.push({
                    severity: 'error',
                    code: 'PARTY_GSTIN_INVALID',
                    message: `Invalid party GSTIN "${partyGstin}" on ${t.txn_number}.`,
                    txn_id: t.id,
                    txn_number: t.txn_number,
                });
            }
            const taxablePaise = Math.max(0, t.subtotal_paise - t.discount_paise);
            const sgstUtgstPaise = t.sgst_paise + t.utgst_paise;
            const pos = (t.place_of_supply_state_code || company?.state_code || '29').padStart(2, '0');
            const splyTy = t.supply_type === 'inter_state' ? 'INTER' : 'INTRA';
            // Determine non-taxable line splits (nil_rated, exempt, non_gst)
            let nilAmtP = 0;
            let exptAmtP = 0;
            let ngstAmtP = 0;
            for (const ln of lines) {
                if (ln.tax_classification === 'nil_rated')
                    nilAmtP += ln.line_total_paise;
                else if (ln.tax_classification === 'exempt')
                    exptAmtP += ln.line_total_paise;
                else if (ln.tax_classification === 'non_gst')
                    ngstAmtP += ln.line_total_paise;
            }
            if (t.txn_type === 'sale') {
                if (nilAmtP > 0 || exptAmtP > 0 || ngstAmtP > 0) {
                    const cur = nilMap.get(splyTy) ?? {
                        sply_ty: splyTy,
                        nil_amt: 0,
                        expt_amt: 0,
                        ngst_amt: 0,
                        txn_ids: [],
                    };
                    cur.nil_amt = r2(cur.nil_amt + (0, money_1.fromPaise)(nilAmtP));
                    cur.expt_amt = r2(cur.expt_amt + (0, money_1.fromPaise)(exptAmtP));
                    cur.ngst_amt = r2(cur.ngst_amt + (0, money_1.fromPaise)(ngstAmtP));
                    if (!cur.txn_ids.includes(t.id))
                        cur.txn_ids.push(t.id);
                    nilMap.set(splyTy, cur);
                    if (nilAmtP + exptAmtP > 0) {
                        t31c.tx += nilAmtP + exptAmtP;
                        t31c.ids.add(t.id);
                    }
                    if (ngstAmtP > 0) {
                        t31e.tx += ngstAmtP;
                        t31e.ids.add(t.id);
                    }
                }
                const taxableSupplyPaise = Math.max(0, taxablePaise - nilAmtP - exptAmtP - ngstAmtP);
                if (t.export_type) {
                    const expTyp = t.export_gst_mode === 'igst_paid' ? 'WPAY' : 'WOPAY';
                    if (t.export_type === 'export_goods' && !t.shipping_bill_no) {
                        issues.push({
                            severity: 'warning',
                            code: 'EXPORT_MISSING_SB',
                            message: `Export invoice ${t.txn_number} has no Shipping Bill number.`,
                            txn_id: t.id,
                            txn_number: t.txn_number,
                        });
                    }
                    if (t.export_type === 'sez_unit' || t.export_type === 'sez_developer') {
                        if (!isRegistered) {
                            issues.push({
                                severity: 'error',
                                code: 'SEZ_MISSING_GSTIN',
                                message: `SEZ supply ${t.txn_number} requires a valid recipient GSTIN.`,
                                txn_id: t.id,
                                txn_number: t.txn_number,
                            });
                        }
                        else {
                            const grp = b2bMap.get(partyGstin) ?? {
                                ctin: partyGstin,
                                party_name: t.party_name || partyGstin,
                                invoices: [],
                            };
                            grp.invoices.push({
                                txn_id: t.id,
                                inum: t.txn_number,
                                idt: toPortalDate(t.txn_date),
                                pos,
                                rchrg: 'N',
                                inv_typ: expTyp === 'WPAY' ? 'SEWP' : 'SEWOP',
                                rate_percent: lines[0]?.tax_rate_percent ?? 0,
                                txval: (0, money_1.fromPaise)(taxablePaise),
                                cgst: 0,
                                sgst: 0,
                                utgst: 0,
                                igst: (0, money_1.fromPaise)(t.igst_paise),
                                cess: (0, money_1.fromPaise)(t.cess_paise),
                                val: (0, money_1.fromPaise)(t.total_paise),
                            });
                            b2bMap.set(partyGstin, grp);
                        }
                    }
                    else {
                        exp.push({
                            txn_id: t.id,
                            exp_typ: expTyp,
                            export_type: t.export_type,
                            inum: t.txn_number,
                            idt: toPortalDate(t.txn_date),
                            shipping_bill_no: t.shipping_bill_no,
                            shipping_bill_date: t.shipping_bill_date ? toPortalDate(t.shipping_bill_date) : '',
                            export_currency: t.export_currency || 'USD',
                            exchange_rate: t.exchange_rate || 1,
                            foreign_total_amount: t.foreign_total_amount || 0,
                            lut_bond_ref: t.lut_bond_ref,
                            txval: (0, money_1.fromPaise)(taxablePaise),
                            cgst: 0,
                            sgst: 0,
                            utgst: 0,
                            igst: (0, money_1.fromPaise)(t.igst_paise),
                            cess: (0, money_1.fromPaise)(t.cess_paise),
                            val: (0, money_1.fromPaise)(t.total_paise),
                        });
                    }
                    t31b.tx += taxablePaise;
                    t31b.i += t.igst_paise;
                    t31b.cs += t.cess_paise;
                    t31b.ids.add(t.id);
                    gstr1Totals.txval = r2(gstr1Totals.txval + (0, money_1.fromPaise)(taxablePaise));
                    gstr1Totals.igst = r2(gstr1Totals.igst + (0, money_1.fromPaise)(t.igst_paise));
                    gstr1Totals.cess = r2(gstr1Totals.cess + (0, money_1.fromPaise)(t.cess_paise));
                    gstr1Totals.val = r2(gstr1Totals.val + (0, money_1.fromPaise)(t.total_paise));
                }
                else if (taxableSupplyPaise > 0 || t.tax_paise > 0 || t.cess_paise > 0) {
                    const ratePct = lines.find((l) => l.tax_classification === 'taxable')?.tax_rate_percent ?? 0;
                    if (isRegistered) {
                        const grp = b2bMap.get(partyGstin) ?? {
                            ctin: partyGstin,
                            party_name: t.party_name || partyGstin,
                            invoices: [],
                        };
                        grp.invoices.push({
                            txn_id: t.id,
                            inum: t.txn_number,
                            idt: toPortalDate(t.txn_date),
                            pos,
                            rchrg: 'N',
                            inv_typ: 'R',
                            rate_percent: ratePct,
                            txval: (0, money_1.fromPaise)(taxableSupplyPaise),
                            cgst: (0, money_1.fromPaise)(t.cgst_paise),
                            sgst: (0, money_1.fromPaise)(t.sgst_paise),
                            utgst: (0, money_1.fromPaise)(t.utgst_paise),
                            igst: (0, money_1.fromPaise)(t.igst_paise),
                            cess: (0, money_1.fromPaise)(t.cess_paise),
                            val: (0, money_1.fromPaise)(t.total_paise),
                        });
                        b2bMap.set(partyGstin, grp);
                    }
                    else {
                        const b2clThresholdPaise = t.txn_date >= '2024-08-01' ? B2CL_THRESHOLD_AUG2024_PAISE : B2CL_THRESHOLD_LEGACY_PAISE;
                        if (splyTy === 'INTER' && t.total_paise > b2clThresholdPaise) {
                            b2cl.push({
                                txn_id: t.id,
                                inum: t.txn_number,
                                idt: toPortalDate(t.txn_date),
                                pos,
                                rchrg: 'N',
                                inv_typ: 'R',
                                rate_percent: ratePct,
                                txval: (0, money_1.fromPaise)(taxableSupplyPaise),
                                cgst: 0,
                                sgst: 0,
                                utgst: 0,
                                igst: (0, money_1.fromPaise)(t.igst_paise),
                                cess: (0, money_1.fromPaise)(t.cess_paise),
                                val: (0, money_1.fromPaise)(t.total_paise),
                            });
                        }
                        else {
                            const key = `${splyTy}|${pos}|${ratePct}`;
                            const cur = b2csMap.get(key) ?? {
                                sply_ty: splyTy,
                                pos,
                                rate_percent: ratePct,
                                txval: 0,
                                cgst: 0,
                                sgst: 0,
                                utgst: 0,
                                igst: 0,
                                cess: 0,
                                val: 0,
                                txn_ids: [],
                            };
                            cur.txval = r2(cur.txval + (0, money_1.fromPaise)(taxableSupplyPaise));
                            cur.cgst = r2(cur.cgst + (0, money_1.fromPaise)(t.cgst_paise));
                            cur.sgst = r2(cur.sgst + (0, money_1.fromPaise)(t.sgst_paise));
                            cur.utgst = r2(cur.utgst + (0, money_1.fromPaise)(t.utgst_paise));
                            cur.igst = r2(cur.igst + (0, money_1.fromPaise)(t.igst_paise));
                            cur.cess = r2(cur.cess + (0, money_1.fromPaise)(t.cess_paise));
                            cur.val = r2(cur.val + (0, money_1.fromPaise)(t.total_paise));
                            cur.txn_ids.push(t.id);
                            b2csMap.set(key, cur);
                        }
                    }
                    t31a.tx += taxableSupplyPaise;
                    t31a.i += t.igst_paise;
                    t31a.c += t.cgst_paise;
                    t31a.s += sgstUtgstPaise;
                    t31a.cs += t.cess_paise;
                    t31a.ids.add(t.id);
                    gstr1Totals.txval = r2(gstr1Totals.txval + (0, money_1.fromPaise)(taxableSupplyPaise));
                    gstr1Totals.cgst = r2(gstr1Totals.cgst + (0, money_1.fromPaise)(t.cgst_paise));
                    gstr1Totals.sgst = r2(gstr1Totals.sgst + (0, money_1.fromPaise)(t.sgst_paise));
                    gstr1Totals.utgst = r2(gstr1Totals.utgst + (0, money_1.fromPaise)(t.utgst_paise));
                    gstr1Totals.igst = r2(gstr1Totals.igst + (0, money_1.fromPaise)(t.igst_paise));
                    gstr1Totals.cess = r2(gstr1Totals.cess + (0, money_1.fromPaise)(t.cess_paise));
                    gstr1Totals.val = r2(gstr1Totals.val + (0, money_1.fromPaise)(t.total_paise));
                }
            }
            else {
                // sale_return, credit_note, debit_note (outward)
                const isDebit = t.txn_type === 'debit_note';
                const isCommercial = !isDebit &&
                    t.txn_type === 'credit_note' &&
                    (t.credit_note_tax_mode === 'commercial_no_tax' || t.output_tax_adj_eligible === 0);
                let origInum = '';
                let origIdt = '';
                if (t.original_txn_id) {
                    const orig = (0, sqlHelpers_1.queryOne)(db, 'SELECT txn_number, txn_date FROM transactions WHERE id = ?', [t.original_txn_id]);
                    if (orig) {
                        origInum = orig.txn_number;
                        origIdt = toPortalDate(orig.txn_date);
                        if (orig.txn_date < period.from_date) {
                            issues.push({
                                severity: 'warning',
                                code: 'PREVIOUS_PERIOD_NOTE',
                                message: `${t.txn_number} (${t.txn_date}) adjusts ${orig.txn_number} from an earlier period (${orig.txn_date}).`,
                                txn_id: t.id,
                                txn_number: t.txn_number,
                            });
                        }
                    }
                }
                const cdnRow = {
                    txn_id: t.id,
                    ctin: partyGstin,
                    party_name: t.party_name || 'Unregistered',
                    ntty: isDebit ? 'D' : 'C',
                    nt_num: t.txn_number,
                    nt_dt: toPortalDate(t.txn_date),
                    orig_inum: origInum,
                    orig_idt: origIdt,
                    pos,
                    note_reason: t.note_reason || t.txn_type,
                    sec34_eligible: t.output_tax_adj_eligible !== 0,
                    credit_note_tax_mode: t.credit_note_tax_mode || 'gst_tax_adjust',
                    txval: (0, money_1.fromPaise)(taxablePaise),
                    cgst: (0, money_1.fromPaise)(t.cgst_paise),
                    sgst: (0, money_1.fromPaise)(t.sgst_paise),
                    utgst: (0, money_1.fromPaise)(t.utgst_paise),
                    igst: (0, money_1.fromPaise)(t.igst_paise),
                    cess: (0, money_1.fromPaise)(t.cess_paise),
                    val: (0, money_1.fromPaise)(t.total_paise),
                };
                if (isCommercial) {
                    commercial_notes.push(cdnRow);
                }
                else {
                    if (isRegistered)
                        cdnr.push(cdnRow);
                    else
                        cdnur.push(cdnRow);
                    const sign = isDebit ? 1 : -1;
                    t31a.tx += sign * taxablePaise;
                    t31a.i += sign * t.igst_paise;
                    t31a.c += sign * t.cgst_paise;
                    t31a.s += sign * sgstUtgstPaise;
                    t31a.cs += sign * t.cess_paise;
                    t31a.ids.add(t.id);
                    gstr1Totals.txval = r2(gstr1Totals.txval + sign * (0, money_1.fromPaise)(taxablePaise));
                    gstr1Totals.cgst = r2(gstr1Totals.cgst + sign * (0, money_1.fromPaise)(t.cgst_paise));
                    gstr1Totals.sgst = r2(gstr1Totals.sgst + sign * (0, money_1.fromPaise)(t.sgst_paise));
                    gstr1Totals.utgst = r2(gstr1Totals.utgst + sign * (0, money_1.fromPaise)(t.utgst_paise));
                    gstr1Totals.igst = r2(gstr1Totals.igst + sign * (0, money_1.fromPaise)(t.igst_paise));
                    gstr1Totals.cess = r2(gstr1Totals.cess + sign * (0, money_1.fromPaise)(t.cess_paise));
                    gstr1Totals.val = r2(gstr1Totals.val + sign * (0, money_1.fromPaise)(t.total_paise));
                }
            }
        }
        // HSN Summary (Table 12 — bifurcated into hsn_b2b & hsn_b2c from May 2025 onwards)
        const txnPartyRegistered = new Map();
        for (const t of outwardTxns) {
            txnPartyRegistered.set(t.id, (t.party_gstin || '').trim().length === 15);
        }
        const hsnBifurcated = period.from_date >= '2025-05-01';
        const hsnMap = new Map();
        const hsnB2bMap = new Map();
        const hsnB2cMap = new Map();
        const addToHsnMap = (map, ln, sign) => {
            const hsnSc = ln.hsn_sac || 'UNSPECIFIED';
            const uqc = (ln.unit || 'NOS').toUpperCase();
            const key = `${hsnSc}|${uqc}`;
            const cur = map.get(key) ?? {
                hsn_sc: hsnSc,
                description: ln.description,
                uqc,
                qty: 0,
                val: 0,
                txval: 0,
                iamt: 0,
                camt: 0,
                samt: 0,
                csamt: 0,
                txn_ids: [],
            };
            const txP = ln.line_total_paise - ln.tax_paise - ln.cess_paise;
            cur.qty = r2(cur.qty + sign * (0, money_1.fromMilli)(ln.qty_milli));
            cur.val = r2(cur.val + sign * (0, money_1.fromPaise)(ln.line_total_paise));
            cur.txval = r2(cur.txval + sign * (0, money_1.fromPaise)(txP));
            cur.iamt = r2(cur.iamt + sign * (0, money_1.fromPaise)(ln.igst_paise));
            cur.camt = r2(cur.camt + sign * (0, money_1.fromPaise)(ln.cgst_paise));
            cur.samt = r2(cur.samt + sign * (0, money_1.fromPaise)(ln.sgst_paise + ln.utgst_paise));
            cur.csamt = r2(cur.csamt + sign * (0, money_1.fromPaise)(ln.cess_paise));
            if (!cur.txn_ids.includes(ln.transaction_id))
                cur.txn_ids.push(ln.transaction_id);
            map.set(key, cur);
        };
        for (const ln of outwardItems) {
            if (ln.txn_type === 'credit_note' &&
                (ln.credit_note_tax_mode === 'commercial_no_tax' || ln.output_tax_adj_eligible === 0)) {
                continue;
            }
            const sign = ln.txn_type === 'sale_return' || ln.txn_type === 'credit_note' ? -1 : 1;
            addToHsnMap(hsnMap, ln, sign);
            if (txnPartyRegistered.get(ln.transaction_id)) {
                addToHsnMap(hsnB2bMap, ln, sign);
            }
            else {
                addToHsnMap(hsnB2cMap, ln, sign);
            }
        }
        // Document Series Summary (Table 13)
        const docTypes = [
            { type: 'sale', label: 'Invoices for outward supply' },
            { type: 'credit_note', label: 'Credit Notes' },
            { type: 'debit_note', label: 'Debit Notes' },
            { type: 'sale_return', label: 'Credit Notes (Sale Returns)' },
        ];
        const doc_iss = [];
        for (const dt of docTypes) {
            const docs = (0, sqlHelpers_1.queryAll)(db, `SELECT txn_number, status FROM transactions
         WHERE txn_type = ? AND txn_date >= ? AND txn_date <= ? AND status != 'draft'
         ORDER BY id ASC`, [dt.type, period.from_date, period.to_date]);
            if (docs.length > 0) {
                const cancelCount = docs.filter((d) => d.status === 'cancelled').length;
                doc_iss.push({
                    doc_type: dt.label,
                    from_num: docs[0].txn_number,
                    to_num: docs[docs.length - 1].txn_number,
                    totnum: docs.length,
                    cancel: cancelCount,
                    net_issue: docs.length - cancelCount,
                });
            }
        }
        const gstr1 = {
            gstin,
            fp: period.fp,
            period_key: period.period_key,
            from_date: period.from_date,
            to_date: period.to_date,
            b2b: Array.from(b2bMap.values()),
            b2cl,
            b2cs: Array.from(b2csMap.values()),
            exp,
            cdnr,
            cdnur,
            commercial_notes,
            nil: Array.from(nilMap.values()),
            hsn: Array.from(hsnMap.values()),
            hsn_b2b: Array.from(hsnB2bMap.values()),
            hsn_b2c: Array.from(hsnB2cMap.values()),
            hsn_bifurcated: hsnBifurcated,
            doc_iss,
            deferred_sections: [
                'Table 11A/11B (Advances Received & Adjusted)',
                'Table 9A/9C/10 (Amendments to Earlier Invoices/Notes)',
                'Table 14/15 (E-Commerce Operator Supplies)',
            ],
            totals: gstr1Totals,
        };
        // GSTR-3B Inward Supplies (Purchases, Purchase Returns, Purchase Notes, RCM Offsets)
        const inwardTxns = (0, sqlHelpers_1.queryAll)(db, `SELECT t.*, p.name AS party_name, p.gstin AS party_gstin
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.txn_date >= ? AND t.txn_date <= ?
         AND t.status NOT IN ('draft', 'cancelled')
         AND (
           t.txn_type IN ('purchase', 'purchase_return')
           OR (t.txn_type IN ('credit_note', 'debit_note') AND t.note_direction = 'purchase')
         )`, [period.from_date, period.to_date]);
        const inwardItems = (0, sqlHelpers_1.queryAll)(db, `SELECT ti.transaction_id, t.supply_type,
              COALESCE(ti.tax_classification, 'taxable') AS tax_classification,
              ti.line_total_paise
       FROM transaction_items ti
       JOIN transactions t ON t.id = ti.transaction_id
       WHERE t.txn_date >= ? AND t.txn_date <= ?
         AND t.status NOT IN ('draft', 'cancelled')
         AND t.txn_type = 'purchase'`, [period.from_date, period.to_date]);
        const isRegularCompany = (company?.gst_registration_type ?? 'regular') === 'regular';
        const t31d = { tx: 0, i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const t4a5 = { i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const t4b1 = { i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const t4b2 = { i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const t4b = { i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const t4d1 = { i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const t4d = { i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        let t5ExemptIntra = 0;
        let t5ExemptInter = 0;
        let t5NonGstIntra = 0;
        let t5NonGstInter = 0;
        for (const ln of inwardItems) {
            const isInter = ln.supply_type === 'inter_state';
            if (ln.tax_classification === 'exempt' || ln.tax_classification === 'nil_rated') {
                if (isInter)
                    t5ExemptInter += ln.line_total_paise;
                else
                    t5ExemptIntra += ln.line_total_paise;
            }
            else if (ln.tax_classification === 'non_gst') {
                if (isInter)
                    t5NonGstInter += ln.line_total_paise;
                else
                    t5NonGstIntra += ln.line_total_paise;
            }
        }
        for (const p of inwardTxns) {
            const sgstUtgstP = p.sgst_paise + p.utgst_paise;
            const taxableP = Math.max(0, p.subtotal_paise - p.discount_paise);
            if (p.txn_type === 'purchase') {
                if (p.is_rcm === 1) {
                    t31d.tx += taxableP;
                    t31d.i += p.igst_paise;
                    t31d.c += p.cgst_paise;
                    t31d.s += sgstUtgstP;
                    t31d.cs += p.cess_paise;
                    t31d.ids.add(p.id);
                    if (p.rcm_itc_eligible === 0 || !isRegularCompany) {
                        t4d.i += p.igst_paise;
                        t4d.c += p.cgst_paise;
                        t4d.s += sgstUtgstP;
                        t4d.cs += p.cess_paise;
                        t4d.ids.add(p.id);
                    }
                }
                else if (isRegularCompany) {
                    t4a5.i += p.igst_paise;
                    t4a5.c += p.cgst_paise;
                    t4a5.s += sgstUtgstP;
                    t4a5.cs += p.cess_paise;
                    t4a5.ids.add(p.id);
                }
                else {
                    t4d.i += p.igst_paise;
                    t4d.c += p.cgst_paise;
                    t4d.s += sgstUtgstP;
                    t4d.cs += p.cess_paise;
                    t4d.ids.add(p.id);
                }
            }
            else if (p.txn_type === 'purchase_return' || p.txn_type === 'credit_note') {
                if (isRegularCompany) {
                    t4b2.i += p.igst_paise;
                    t4b2.c += p.cgst_paise;
                    t4b2.s += sgstUtgstP;
                    t4b2.cs += p.cess_paise;
                    t4b2.ids.add(p.id);
                    t4b.i += p.igst_paise;
                    t4b.c += p.cgst_paise;
                    t4b.s += sgstUtgstP;
                    t4b.cs += p.cess_paise;
                    t4b.ids.add(p.id);
                }
            }
            else if (p.txn_type === 'debit_note') {
                if (isRegularCompany) {
                    t4a5.i += p.igst_paise;
                    t4a5.c += p.cgst_paise;
                    t4a5.s += sgstUtgstP;
                    t4a5.cs += p.cess_paise;
                    t4a5.ids.add(p.id);
                }
            }
        }
        // RCM ITC eligible ONLY to the extent actually discharged via rcm_settlements in this period (Sec. 16(2)(c))
        const rcmOffsets = (0, sqlHelpers_1.queryAll)(db, `SELECT rs.transaction_id, t.rcm_rule_code, t.rcm_itc_eligible,
              rs.cgst_paise, rs.sgst_paise, rs.utgst_paise, rs.igst_paise, rs.cess_paise
       FROM rcm_settlements rs
       JOIN transactions t ON t.id = rs.transaction_id
       WHERE rs.is_reversed = 0 AND rs.payment_date >= ? AND rs.payment_date <= ?`, [period.from_date, period.to_date]);
        const t4a2 = { i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const t4a3 = { i: 0, c: 0, s: 0, cs: 0, ids: new Set() };
        const offTotals = { i: 0, c: 0, s: 0, cs: 0 };
        for (const ro of rcmOffsets) {
            const su = ro.sgst_paise + ro.utgst_paise;
            offTotals.i += ro.igst_paise;
            offTotals.c += ro.cgst_paise;
            offTotals.s += su;
            offTotals.cs += ro.cess_paise;
            if (isRegularCompany && ro.rcm_itc_eligible === 1) {
                if (ro.rcm_rule_code === 'RCM-IMP-SVC-18') {
                    t4a2.i += ro.igst_paise;
                    t4a2.c += ro.cgst_paise;
                    t4a2.s += su;
                    t4a2.cs += ro.cess_paise;
                    t4a2.ids.add(ro.transaction_id);
                }
                else {
                    t4a3.i += ro.igst_paise;
                    t4a3.c += ro.cgst_paise;
                    t4a3.s += su;
                    t4a3.cs += ro.cess_paise;
                    t4a3.ids.add(ro.transaction_id);
                }
            }
        }
        const depTotals = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(igst_paise), 0) AS i,
                COALESCE(SUM(cgst_paise), 0) AS c,
                COALESCE(SUM(sgst_paise + utgst_paise), 0) AS s,
                COALESCE(SUM(cess_paise), 0) AS cs
         FROM gst_cash_ledger_deposits
         WHERE is_reversed = 0 AND deposit_date >= ? AND deposit_date <= ?`, [period.from_date, period.to_date]) ?? { i: 0, c: 0, s: 0, cs: 0 };
        const to3bRow = (code, description, b) => ({
            code,
            description,
            txval: (0, money_1.fromPaise)(b.tx ?? 0),
            iamt: (0, money_1.fromPaise)(b.i),
            camt: (0, money_1.fromPaise)(b.c),
            samt: (0, money_1.fromPaise)(b.s),
            csamt: (0, money_1.fromPaise)(b.cs),
            txn_ids: Array.from(b.ids),
        });
        // Include explicit GSTR-2B ITC reversals (4(B)(1) permanent vs 4(B)(2) temporary) & reclaims (4(A)(5) + 4(D)(1))
        if (isRegularCompany) {
            const claimRows = (0, sqlHelpers_1.queryAll)(db, `SELECT action_type, rule_ref, igst_paise, cgst_paise, sgst_paise, cess_paise
         FROM gst2b_itc_claims
         WHERE period_key = ?`, [period.period_key]);
            for (const c of claimRows) {
                if (c.action_type === 'reversal') {
                    const ref = (c.rule_ref || '').toLowerCase();
                    const isPermanent = ref.includes('42') ||
                        ref.includes('43') ||
                        ref.includes('38') ||
                        ref.includes('17(5)') ||
                        ref.includes('17_5') ||
                        ref.includes('permanent');
                    const targetB = isPermanent ? t4b1 : t4b2;
                    targetB.i += c.igst_paise;
                    targetB.c += c.cgst_paise;
                    targetB.s += c.sgst_paise;
                    targetB.cs += c.cess_paise;
                    t4b.i += c.igst_paise;
                    t4b.c += c.cgst_paise;
                    t4b.s += c.sgst_paise;
                    t4b.cs += c.cess_paise;
                }
                else if (c.action_type === 'reclaim') {
                    // Circular 170/02/2022-GST: Reclaim must be added to 4(A)(5) AND disclosed in 4(D)(1)
                    t4a5.i += c.igst_paise;
                    t4a5.c += c.cgst_paise;
                    t4a5.s += c.sgst_paise;
                    t4a5.cs += c.cess_paise;
                    t4d1.i += c.igst_paise;
                    t4d1.c += c.cgst_paise;
                    t4d1.s += c.sgst_paise;
                    t4d1.cs += c.cess_paise;
                }
            }
        }
        const netItcI = t4a2.i + t4a3.i + t4a5.i - t4b.i;
        const netItcC = t4a2.c + t4a3.c + t4a5.c - t4b.c;
        const netItcS = t4a2.s + t4a3.s + t4a5.s - t4b.s;
        const netItcCs = t4a2.cs + t4a3.cs + t4a5.cs - t4b.cs;
        const liabI = t31a.i + t31b.i + t31d.i;
        const liabC = t31a.c + t31d.c;
        const liabS = t31a.s + t31d.s;
        const liabCs = t31a.cs + t31b.cs + t31d.cs;
        const gstr3b = {
            gstin,
            fp: period.fp,
            period_key: period.period_key,
            from_date: period.from_date,
            to_date: period.to_date,
            table3_1: {
                a_outward_taxable: to3bRow('3.1(a)', 'Outward taxable supplies (other than zero-rated, nil, exempt)', t31a),
                b_zero_rated: to3bRow('3.1(b)', 'Outward taxable supplies (zero-rated)', t31b),
                c_nil_exempt: to3bRow('3.1(c)', 'Other outward supplies (Nil rated, exempted)', {
                    tx: t31c.tx,
                    i: 0,
                    c: 0,
                    s: 0,
                    cs: 0,
                    ids: t31c.ids,
                }),
                d_inward_rcm: to3bRow('3.1(d)', 'Inward supplies (liable to reverse charge)', t31d),
                e_non_gst: to3bRow('3.1(e)', 'Non-GST outward supplies', {
                    tx: t31e.tx,
                    i: 0,
                    c: 0,
                    s: 0,
                    cs: 0,
                    ids: t31e.ids,
                }),
            },
            table4: {
                itc_verification_status: 'books_only_pending_2b_reconciliation',
                a2_import_services_rcm: to3bRow('4(A)(2)', 'Import of services (RCM discharged)', t4a2),
                a3_inward_rcm_eligible: to3bRow('4(A)(3)', 'Inward supplies liable to reverse charge (discharged)', t4a3),
                a5_all_other_itc: to3bRow('4(A)(5)', 'All other ITC (forward-charge & reclaimed ITC)', t4a5),
                b1_permanent_reversals: to3bRow('4(B)(1)', 'ITC Reversed — Permanent (Rules 38/42/43 & Sec. 17(5))', t4b1),
                b2_other_reversals: to3bRow('4(B)(2)', 'ITC Reversed — Temporary / Others (Rule 37, 37A, CN/Returns)', t4b2),
                b_itc_reversed: to3bRow('4(B)', 'ITC Reversed Total (4(B)(1) + 4(B)(2))', t4b),
                c_net_itc: to3bRow('4(C)', 'Net ITC Available (4A - 4B)', {
                    i: netItcI,
                    c: netItcC,
                    s: netItcS,
                    cs: netItcCs,
                    ids: new Set([...t4a2.ids, ...t4a3.ids, ...t4a5.ids, ...t4b.ids]),
                }),
                d1_reclaimed_itc: to3bRow('4(D)(1)', 'ITC Reclaimed (previously reversed under Table 4(B)(2))', t4d1),
                d2_ineligible_itc: to3bRow('4(D)(2)', 'Ineligible / Blocked ITC (Sec. 16(4), 17(5), RCM ineligible)', t4d),
                d_ineligible_itc: to3bRow('4(D)', 'Ineligible / Blocked ITC', t4d),
            },
            table5: {
                exempt_nil_intra: (0, money_1.fromPaise)(t5ExemptIntra),
                exempt_nil_inter: (0, money_1.fromPaise)(t5ExemptInter),
                non_gst_intra: (0, money_1.fromPaise)(t5NonGstIntra),
                non_gst_inter: (0, money_1.fromPaise)(t5NonGstInter),
            },
            table6: {
                tax_liability: {
                    igst: (0, money_1.fromPaise)(liabI),
                    cgst: (0, money_1.fromPaise)(liabC),
                    sgst_utgst: (0, money_1.fromPaise)(liabS),
                    cess: (0, money_1.fromPaise)(liabCs),
                    total: (0, money_1.fromPaise)(liabI + liabC + liabS + liabCs),
                },
                eligible_itc: {
                    igst: (0, money_1.fromPaise)(netItcI),
                    cgst: (0, money_1.fromPaise)(netItcC),
                    sgst_utgst: (0, money_1.fromPaise)(netItcS),
                    cess: (0, money_1.fromPaise)(netItcCs),
                    total: (0, money_1.fromPaise)(netItcI + netItcC + netItcS + netItcCs),
                },
                rcm_cash_required: {
                    igst: (0, money_1.fromPaise)(t31d.i),
                    cgst: (0, money_1.fromPaise)(t31d.c),
                    sgst_utgst: (0, money_1.fromPaise)(t31d.s),
                    cess: (0, money_1.fromPaise)(t31d.cs),
                    total: (0, money_1.fromPaise)(t31d.i + t31d.c + t31d.s + t31d.cs),
                },
                cash_ledger_deposits: {
                    igst: (0, money_1.fromPaise)(depTotals.i),
                    cgst: (0, money_1.fromPaise)(depTotals.c),
                    sgst_utgst: (0, money_1.fromPaise)(depTotals.s),
                    cess: (0, money_1.fromPaise)(depTotals.cs),
                    total: (0, money_1.fromPaise)(depTotals.i + depTotals.c + depTotals.s + depTotals.cs),
                },
                rcm_offsets_recorded: {
                    igst: (0, money_1.fromPaise)(offTotals.i),
                    cgst: (0, money_1.fromPaise)(offTotals.c),
                    sgst_utgst: (0, money_1.fromPaise)(offTotals.s),
                    cess: (0, money_1.fromPaise)(offTotals.cs),
                    total: (0, money_1.fromPaise)(offTotals.i + offTotals.c + offTotals.s + offTotals.cs),
                },
                net_cash_payable_estimate: r2(Math.max(0, (0, money_1.fromPaise)(liabI + liabC + liabS - (netItcI + netItcC + netItcS))) +
                    Math.max(0, (0, money_1.fromPaise)(liabCs - netItcCs))),
                portal_verification_status: 'user_recorded_unverified',
            },
        };
        // Reconciliation Rows
        const salesReg = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(
         CASE WHEN txn_type = 'sale' THEN subtotal_paise - discount_paise
              WHEN txn_type = 'debit_note' AND note_direction != 'purchase' THEN subtotal_paise - discount_paise
              WHEN (txn_type = 'sale_return' OR (txn_type = 'credit_note' AND note_direction != 'purchase' AND credit_note_tax_mode != 'commercial_no_tax' AND output_tax_adj_eligible = 1))
                THEN -(subtotal_paise - discount_paise)
              ELSE 0 END
       ), 0) AS s,
       COALESCE(SUM(
         CASE WHEN txn_type = 'sale' THEN tax_paise + cess_paise
              WHEN txn_type = 'debit_note' AND note_direction != 'purchase' THEN tax_paise + cess_paise
              WHEN (txn_type = 'sale_return' OR (txn_type = 'credit_note' AND note_direction != 'purchase' AND credit_note_tax_mode != 'commercial_no_tax' AND output_tax_adj_eligible = 1))
                THEN -(tax_paise + cess_paise)
              ELSE 0 END
       ), 0) AS t
       FROM transactions
       WHERE txn_date >= ? AND txn_date <= ? AND status NOT IN ('draft', 'cancelled')`, [period.from_date, period.to_date]) ?? { s: 0, t: 0 };
        const gstr1TaxSum = r2(gstr1.totals.cgst + gstr1.totals.sgst + gstr1.totals.utgst + gstr1.totals.igst + gstr1.totals.cess);
        const gstr3bOutwardTax = r2(gstr3b.table3_1.a_outward_taxable.iamt +
            gstr3b.table3_1.a_outward_taxable.camt +
            gstr3b.table3_1.a_outward_taxable.samt +
            gstr3b.table3_1.a_outward_taxable.csamt +
            gstr3b.table3_1.b_zero_rated.iamt +
            gstr3b.table3_1.b_zero_rated.csamt);
        const rcmLiabTotal = gstr3b.table6.rcm_cash_required.total;
        const rcmOffTotal = gstr3b.table6.rcm_offsets_recorded.total;
        const diffOutwardTax = r2(gstr1TaxSum - gstr3bOutwardTax);
        const diffSalesReg = r2((0, money_1.fromPaise)(salesReg.t) - gstr1TaxSum);
        const diffRcm = r2(rcmLiabTotal - rcmOffTotal);
        const gstr2bImp = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM gst2b_imports WHERE period_key = ? AND status = 'imported'", [period.period_key]);
        const gstr2bAgg = gstr2bImp
            ? (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(
                    CASE WHEN r.recon_status IN ('matched', 'matched_with_difference')
                         THEN COALESCE(d.igst_paise + d.cgst_paise + d.sgst_paise + d.cess_paise, 0)
                         ELSE 0 END
                  ), 0) AS matched_paise,
                  COALESCE(SUM(CASE WHEN r.eligibility_decision = 'pending_review' THEN 1 ELSE 0 END), 0) AS pending_cnt
           FROM gst2b_reconciliation r
           LEFT JOIN gst2b_documents d ON d.id = r.gst2b_doc_id
           WHERE r.import_id = ?`, [gstr2bImp.id]) ?? { matched_paise: 0, pending_cnt: 0 }
            : null;
        const book4a5Total = r2(gstr3b.table4.a5_all_other_itc.iamt +
            gstr3b.table4.a5_all_other_itc.camt +
            gstr3b.table4.a5_all_other_itc.samt +
            gstr3b.table4.a5_all_other_itc.csamt);
        const gstr2bMatchedAmt = gstr2bAgg ? (0, money_1.fromPaise)(gstr2bAgg.matched_paise) : 0;
        const diff2b = r2(book4a5Total - gstr2bMatchedAmt);
        const reconciliation = [
            {
                section: 'Sales Register vs GSTR-1',
                label: 'Outward GST + Cess (Books vs GSTR-1)',
                book_amount: (0, money_1.fromPaise)(salesReg.t),
                return_amount: gstr1TaxSum,
                difference: diffSalesReg,
                status: Math.abs(diffSalesReg) < 0.01 ? 'matched' : 'mismatch',
                drill_down_txn_ids: Array.from(new Set([...t31a.ids, ...t31b.ids])),
                notes: 'Excludes commercial credit notes that do not adjust GST liability.',
            },
            {
                section: 'GSTR-1 vs GSTR-3B',
                label: 'Outward Tax Liability (GSTR-1 vs 3B 3.1a+3.1b)',
                book_amount: gstr1TaxSum,
                return_amount: gstr3bOutwardTax,
                difference: diffOutwardTax,
                status: Math.abs(diffOutwardTax) < 0.01 ? 'matched' : 'mismatch',
                drill_down_txn_ids: Array.from(new Set([...t31a.ids, ...t31b.ids])),
                notes: 'Must reconcile across B2B, B2CL, B2CS, Exports, and GST-adjusting notes.',
            },
            {
                section: 'RCM Liability vs Cash Offsets',
                label: 'RCM Tax Payable (3.1d) vs Electronic Cash Offsets',
                book_amount: rcmLiabTotal,
                return_amount: rcmOffTotal,
                difference: diffRcm,
                status: rcmLiabTotal === 0 ? 'not_applicable' : Math.abs(diffRcm) < 0.01 ? 'matched' : 'manual_verification',
                drill_down_txn_ids: Array.from(t31d.ids),
                notes: diffRcm > 0 ? 'Unpaid RCM liability remains; RCM ITC is held in RCM ITC Clearing until offset.' : 'RCM tax discharged via Electronic Cash Ledger.',
            },
            {
                section: 'Purchase Register vs GSTR-2B',
                label: 'Table 4(A)(5) Book ITC vs GSTR-2B Statement',
                book_amount: book4a5Total,
                return_amount: gstr2bMatchedAmt,
                difference: diff2b,
                status: !gstr2bImp ? 'missing_data' : Math.abs(diff2b) < 0.01 ? 'matched' : 'mismatch',
                drill_down_txn_ids: Array.from(t4a5.ids),
                notes: !gstr2bImp
                    ? 'GSTR-2B statement not imported; Table 4(A)(5) reflects books-only ITC pending GSTR-2B reconciliation.'
                    : Math.abs(diff2b) < 0.01
                        ? 'Imported GSTR-2B matched ITC reconciles with Table 4(A)(5) book ITC.'
                        : 'Difference between book purchase ITC and imported GSTR-2B matched ITC; review GSTR-2B tab.',
            },
            {
                section: 'Cess Reconciliation',
                label: 'Outward Cess vs Eligible Input Cess Credit',
                book_amount: r2(gstr3b.table3_1.a_outward_taxable.csamt + gstr3b.table3_1.b_zero_rated.csamt + gstr3b.table3_1.d_inward_rcm.csamt),
                return_amount: gstr3b.table4.c_net_itc.csamt,
                difference: r2(gstr3b.table3_1.a_outward_taxable.csamt + gstr3b.table3_1.b_zero_rated.csamt + gstr3b.table3_1.d_inward_rcm.csamt - gstr3b.table4.c_net_itc.csamt),
                status: 'manual_verification',
                drill_down_txn_ids: Array.from(new Set([...t31a.ids, ...t4a5.ids])),
                notes: 'Cess ITC can only offset Compensation Cess liability, never CGST/SGST/IGST.',
            },
        ];
        if (!gstr2bImp && t4a5.i + t4a5.c + t4a5.s + t4a5.cs > 0) {
            issues.push({
                severity: 'warning',
                code: 'GSTR2B_NOT_IMPORTED',
                message: 'GSTR-3B Table 4(A)(5) reflects books-only purchase ITC; GSTR-2B reconciliation is required before filing.',
            });
        }
        else if (gstr2bAgg && gstr2bAgg.pending_cnt > 0) {
            issues.push({
                severity: 'warning',
                code: 'GSTR2B_PENDING_REVIEW',
                message: `GSTR-2B imported, but ${gstr2bAgg.pending_cnt} document(s) still require manual ITC eligibility review.`,
            });
        }
        if (t31d.i + t31d.c + t31d.s + t31d.cs > 0 || offTotals.i + offTotals.c + offTotals.s + offTotals.cs > 0) {
            issues.push({
                severity: 'warning',
                code: 'RCM_USER_RECORDED_UNVERIFIED',
                message: 'PMT-06 challan, CIN, and RCM cash-ledger offsets are user-recorded and unverified against GST Portal.',
            });
        }
        const errCount = issues.filter((i) => i.severity === 'error').length;
        const prepStatus = errCount > 0 ? 'validation_errors' : 'ready_for_review';
        const isLocked = this.isPeriodLocked(period.period_key);
        const preparedAt = new Date().toISOString();
        if (savePreparation) {
            db.run(`INSERT INTO gst_return_preparations (return_type, period_key, period_mode, from_date, to_date, status, summary_json, validation_errors_count, prepared_at)
         VALUES ('GSTR1', ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(return_type, period_key) DO UPDATE SET
           status = excluded.status,
           summary_json = excluded.summary_json,
           validation_errors_count = excluded.validation_errors_count,
           prepared_at = excluded.prepared_at`, [period.period_key, input.period_mode, period.from_date, period.to_date, prepStatus, JSON.stringify(gstr1.totals), errCount, preparedAt]);
            db.run(`INSERT INTO gst_return_preparations (return_type, period_key, period_mode, from_date, to_date, status, summary_json, validation_errors_count, prepared_at)
         VALUES ('GSTR3B', ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(return_type, period_key) DO UPDATE SET
           status = excluded.status,
           summary_json = excluded.summary_json,
           validation_errors_count = excluded.validation_errors_count,
           prepared_at = excluded.prepared_at`, [period.period_key, input.period_mode, period.from_date, period.to_date, prepStatus, JSON.stringify(gstr3b.table6), errCount, preparedAt]);
            this.persist();
        }
        const existingExp = (0, sqlHelpers_1.queryOne)(db, "SELECT exported_at FROM gst_return_preparations WHERE return_type = 'GSTR1' AND period_key = ?", [period.period_key])?.exported_at ?? null;
        return {
            period,
            prep_status: existingExp && errCount === 0 ? 'exported' : prepStatus,
            is_period_locked: isLocked,
            gstr1,
            gstr3b,
            reconciliation,
            issues,
            prepared_at: preparedAt,
            exported_at: existingExp,
        };
    }
    exportGstr1PortalJson(input) {
        const bundle = this.prepareReturns(input, true);
        const errors = bundle.issues.filter((i) => i.severity === 'error');
        if (errors.length > 0) {
            throw new Error(`Cannot export GSTR-1 JSON: ${errors.map((e) => e.message).join(' | ')}`);
        }
        const g1 = bundle.gstr1;
        if (!g1.gstin || !(0, gst_1.validateGstin)(g1.gstin).valid) {
            throw new Error('Valid 15-character Company GSTIN is required for GSTR-1 JSON export.');
        }
        if (!/^\d{6}$/.test(g1.fp)) {
            throw new Error(`Invalid GSTR-1 return period fp "${g1.fp}" (expected MMYYYY).`);
        }
        const mapHsnList = (list) => list.map((h, idx) => ({
            num: idx + 1,
            hsn_sc: h.hsn_sc,
            desc: h.description,
            uqc: h.uqc,
            qty: h.qty,
            val: h.val,
            txval: h.txval,
            iamt: h.iamt,
            camt: h.camt,
            samt: h.samt,
            csamt: h.csamt,
        }));
        const payload = {
            gstin: g1.gstin,
            fp: g1.fp,
            export_note: 'Unverified local draft generated from VyaparFlow; validate with GST Offline Tool before portal upload.',
            b2b: g1.b2b.map((grp) => ({
                ctin: grp.ctin,
                inv: grp.invoices.map((inv) => ({
                    inum: inv.inum,
                    idt: inv.idt,
                    val: inv.val,
                    pos: inv.pos,
                    rchrg: inv.rchrg,
                    inv_typ: inv.inv_typ,
                    itms: [
                        {
                            num: 1,
                            itm_det: {
                                txval: inv.txval,
                                rt: inv.rate_percent,
                                camt: inv.cgst,
                                samt: r2(inv.sgst + inv.utgst),
                                iamt: inv.igst,
                                csamt: inv.cess,
                            },
                        },
                    ],
                })),
            })),
            b2cl: g1.b2cl.map((inv) => ({
                pos: inv.pos,
                inv: [
                    {
                        inum: inv.inum,
                        idt: inv.idt,
                        val: inv.val,
                        itms: [
                            {
                                num: 1,
                                itm_det: {
                                    txval: inv.txval,
                                    rt: inv.rate_percent,
                                    iamt: inv.igst,
                                    csamt: inv.cess,
                                },
                            },
                        ],
                    },
                ],
            })),
            b2cs: g1.b2cs.map((row) => ({
                sply_ty: row.sply_ty,
                pos: row.pos,
                typ: 'OE',
                rt: row.rate_percent,
                txval: row.txval,
                camt: row.cgst,
                samt: r2(row.sgst + row.utgst),
                iamt: row.igst,
                csamt: row.cess,
            })),
            exp: g1.exp.map((e) => ({
                exp_typ: e.exp_typ,
                inv: [
                    {
                        inum: e.inum,
                        idt: e.idt,
                        val: e.val,
                        sbnum: e.shipping_bill_no || undefined,
                        sbdt: e.shipping_bill_date || undefined,
                        itms: [
                            {
                                txval: e.txval,
                                rt: e.igst > 0 && e.txval > 0 ? r2((e.igst / e.txval) * 100) : 0,
                                iamt: e.igst,
                                csamt: e.cess,
                            },
                        ],
                    },
                ],
            })),
            cdnr: g1.cdnr.map((n) => ({
                ctin: n.ctin,
                nt: [
                    {
                        ntty: n.ntty,
                        nt_num: n.nt_num,
                        nt_dt: n.nt_dt,
                        p_gst: 'N',
                        inum: n.orig_inum || undefined,
                        idt: n.orig_idt || undefined,
                        val: n.val,
                        pos: n.pos,
                        itms: [
                            {
                                num: 1,
                                itm_det: {
                                    txval: n.txval,
                                    camt: n.cgst,
                                    samt: r2(n.sgst + n.utgst),
                                    iamt: n.igst,
                                    csamt: n.cess,
                                },
                            },
                        ],
                    },
                ],
            })),
            cdnur: g1.cdnur.map((n) => ({
                ntty: n.ntty,
                nt_num: n.nt_num,
                nt_dt: n.nt_dt,
                val: n.val,
                pos: n.pos,
                itms: [
                    {
                        num: 1,
                        itm_det: {
                            txval: n.txval,
                            camt: n.cgst,
                            samt: r2(n.sgst + n.utgst),
                            iamt: n.igst,
                            csamt: n.cess,
                        },
                    },
                ],
            })),
            nil: {
                inv: g1.nil.map((n) => ({
                    sply_ty: n.sply_ty,
                    nil_amt: n.nil_amt,
                    expt_amt: n.expt_amt,
                    ngst_amt: n.ngst_amt,
                })),
            },
            hsn: g1.hsn_bifurcated
                ? {
                    hsn_b2b: mapHsnList(g1.hsn_b2b),
                    hsn_b2c: mapHsnList(g1.hsn_b2c),
                }
                : {
                    data: mapHsnList(g1.hsn),
                },
            doc_iss: {
                doc_det: g1.doc_iss.map((d, idx) => ({
                    doc_num: idx + 1,
                    doc_typ: d.doc_type,
                    from: d.from_num,
                    to: d.to_num,
                    totnum: d.totnum,
                    cancel: d.cancel,
                    net_issue: d.net_issue,
                })),
            },
        };
        const jsonString = JSON.stringify(payload, null, 2);
        const byteSize = Buffer.byteLength(jsonString, 'utf8');
        if (byteSize > GST_PORTAL_JSON_MAX_BYTES) {
            throw new Error(`GSTR-1 JSON export size (${(byteSize / (1024 * 1024)).toFixed(2)} MB) exceeds the 5 MB GST Portal single-file upload limit.`);
        }
        const db = this.getDb();
        const now = new Date().toISOString();
        db.run("UPDATE gst_return_preparations SET status = 'exported', exported_at = ? WHERE period_key = ?", [now, g1.period_key]);
        this.persist();
        return {
            schema_version: 'unverified_local_draft',
            schema_verification_status: 'unverified_local_draft',
            byte_size: byteSize,
            json_string: jsonString,
            payload,
        };
    }
}
exports.GstReportsDal = GstReportsDal;
