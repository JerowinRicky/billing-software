"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Gstr2bDal = void 0;
exports.normalizeDocNo = normalizeDocNo;
const node_crypto_1 = __importDefault(require("node:crypto"));
const fiscalYear_1 = require("../../shared/fiscalYear");
const gst_1 = require("../../shared/gst");
const money_1 = require("../../shared/money");
const sqlHelpers_1 = require("./sqlHelpers");
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const KNOWN_SECTIONS = new Set([
    'b2b',
    'b2ba',
    'cdnr',
    'cdnra',
    'isd',
    'isda',
    'impg',
    'impgsez',
    'ecom',
    'ecoma',
    'docRejdata',
]);
function normalizeDocNo(raw) {
    return (raw || '').trim().toUpperCase().replace(/\s+/g, '');
}
function parsePortalDate(d) {
    const s = (d || '').trim();
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s);
    if (m)
        return `${m[3]}-${m[2]}-${m[1]}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s))
        return s;
    return s;
}
function rtnprdToPeriodKey(rtnprd) {
    if (!/^\d{6}$/.test(rtnprd)) {
        throw new Error(`Invalid GSTR-2B rtnprd "${rtnprd}" (expected MMYYYY).`);
    }
    const mm = rtnprd.slice(0, 2);
    const yyyy = rtnprd.slice(2, 6);
    const mNum = Number(mm);
    if (mNum < 1 || mNum > 12)
        throw new Error(`Invalid month in GSTR-2B rtnprd "${rtnprd}".`);
    return `${yyyy}-${mm}`;
}
class Gstr2bDal {
    getDb;
    persist;
    getCompany;
    journal;
    constructor(getDb, persist, getCompany, journal) {
        this.getDb = getDb;
        this.persist = persist;
        this.getCompany = getCompany;
        this.journal = journal;
    }
    parsePayload(rawJson, expectedPeriodKey) {
        if (!rawJson || typeof rawJson !== 'string') {
            throw new Error('GSTR-2B file content is empty.');
        }
        if (Buffer.byteLength(rawJson, 'utf8') > MAX_IMPORT_BYTES) {
            throw new Error('GSTR-2B file exceeds 10 MB safety limit.');
        }
        let parsed;
        try {
            parsed = JSON.parse(rawJson);
        }
        catch {
            throw new Error('Invalid JSON file. Only official GST Portal GSTR-2B JSON format is supported.');
        }
        const root = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
        const gstin = String(root.gstin || '').trim().toUpperCase();
        if (!gstin || !(0, gst_1.validateGstin)(gstin).valid) {
            throw new Error(`Invalid or missing GSTIN "${gstin}" in GSTR-2B file.`);
        }
        const companyGstin = (this.getCompany()?.gstin || '').trim().toUpperCase();
        if (companyGstin && companyGstin !== gstin) {
            throw new Error(`GSTR-2B GSTIN (${gstin}) does not match active company GSTIN (${companyGstin}).`);
        }
        const rtnprd = String(root.rtnprd || '').trim();
        const periodKey = rtnprdToPeriodKey(rtnprd);
        if (expectedPeriodKey && expectedPeriodKey !== periodKey) {
            throw new Error(`GSTR-2B return period (${periodKey}) does not match selected period (${expectedPeriodKey}).`);
        }
        const docdata = root.docdata;
        if (!docdata || typeof docdata !== 'object') {
            throw new Error('Missing "docdata" object in GSTR-2B JSON.');
        }
        const unsupported_sections = [];
        for (const k of Object.keys(docdata)) {
            if (!KNOWN_SECTIONS.has(k))
                unsupported_sections.push(k);
        }
        const docs = [];
        const rejected_reasons = [];
        const section_counts = {};
        const seenKeys = new Set();
        let duplicate_docs = 0;
        const sumItems = (itms, fallback) => {
            const lines = [];
            let tx = 0;
            let ig = 0;
            let cg = 0;
            let sg = 0;
            let cs = 0;
            let itcAvl = 'Y';
            const arr = Array.isArray(itms) && itms.length > 0 ? itms : fallback ? [fallback] : [];
            arr.forEach((it, idx) => {
                const det = it.itm_det && typeof it.itm_det === 'object' ? it.itm_det : it;
                const lTx = (0, money_1.toPaise)(Number(det.txval ?? 0));
                const lIg = (0, money_1.toPaise)(Number(det.igst ?? det.iamt ?? 0));
                const lCg = (0, money_1.toPaise)(Number(det.cgst ?? det.camt ?? 0));
                const lSg = (0, money_1.toPaise)(Number(det.sgst ?? det.samt ?? 0));
                const lCs = (0, money_1.toPaise)(Number(det.cess ?? det.csamt ?? 0));
                const avl = String(it.itcavl ?? it.itc_avl ?? 'Y').toUpperCase() === 'N' ? 'N' : 'Y';
                if (avl === 'N')
                    itcAvl = 'N';
                tx += lTx;
                ig += lIg;
                cg += lCg;
                sg += lSg;
                cs += lCs;
                lines.push({
                    line_num: Number(it.num ?? idx + 1),
                    rate_percent: Number(det.rt ?? 0),
                    taxable_paise: lTx,
                    igst_paise: lIg,
                    cgst_paise: lCg,
                    sgst_paise: lSg,
                    cess_paise: lCs,
                    itc_avl: avl,
                });
            });
            return { lines, tx, ig, cg, sg, cs, itcAvl };
        };
        const pushDoc = (d) => {
            const key = `${d.supplier_gstin}|${d.doc_type}|${d.doc_number_norm}`;
            if (seenKeys.has(key))
                duplicate_docs += 1;
            seenKeys.add(key);
            docs.push(d);
            section_counts[d.section] = (section_counts[d.section] ?? 0) + 1;
        };
        // B2B & B2BA
        for (const sec of ['b2b', 'b2ba']) {
            const arr = Array.isArray(docdata[sec]) ? docdata[sec] : [];
            for (const sup of arr) {
                const ctin = String(sup.ctin || '').trim().toUpperCase();
                if (!(0, gst_1.validateGstin)(ctin).valid) {
                    rejected_reasons.push(`${sec}: Invalid supplier GSTIN "${ctin}".`);
                    continue;
                }
                const trdnm = String(sup.trdnm || '');
                const invs = Array.isArray(sup.inv) ? sup.inv : [];
                for (const inv of invs) {
                    const inum = String(inv.inum || '').trim();
                    const idt = parsePortalDate(String(inv.idt || ''));
                    if (!inum || !idt) {
                        rejected_reasons.push(`${sec} (${ctin}): Missing invoice number or date.`);
                        continue;
                    }
                    const s = sumItems(inv.itms, inv);
                    const rootAvl = String(inv.itcavl ?? inv.itc_avl ?? s.itcAvl).toUpperCase() === 'N' ? 'N' : 'Y';
                    pushDoc({
                        section: sec,
                        supplier_gstin: ctin,
                        supplier_name: trdnm,
                        doc_type: 'INV',
                        doc_number: inum,
                        doc_number_norm: normalizeDocNo(inum),
                        doc_date: idt,
                        orig_doc_number: String(inv.org_inum || inv.oinum || ''),
                        orig_doc_date: parsePortalDate(String(inv.org_idt || inv.oidt || '')),
                        pos: String(inv.pos || ''),
                        is_rcm: String(inv.rev ?? inv.rchrg ?? 'N').toUpperCase() === 'Y',
                        itc_avl: rootAvl,
                        itc_avl_reason: String(inv.rsn || inv.reason || ''),
                        ims_status: String(inv.ims_actn || inv.imsactn || '').toUpperCase() === 'R'
                            ? 'rejected'
                            : String(inv.ims_actn || inv.imsactn || '').toUpperCase() === 'A'
                                ? 'accepted'
                                : String(inv.ims_actn || inv.imsactn || '').toUpperCase() === 'P'
                                    ? 'pending'
                                    : 'not_specified',
                        portal_itc_category: String(inv.ims_actn || inv.imsactn || '').toUpperCase() === 'R'
                            ? 'ims_rejected'
                            : rootAvl === 'N'
                                ? 'unavailable'
                                : 'available',
                        port_code: '',
                        taxable_paise: s.tx,
                        igst_paise: s.ig,
                        cgst_paise: s.cg,
                        sgst_paise: s.sg,
                        cess_paise: s.cs,
                        total_paise: (0, money_1.toPaise)(Number(inv.val ?? (0, money_1.fromPaise)(s.tx + s.ig + s.cg + s.sg + s.cs))),
                        lines: s.lines,
                        raw_doc_json: JSON.stringify(inv),
                    });
                }
            }
        }
        // CDNR & CDNRA
        for (const sec of ['cdnr', 'cdnra']) {
            const arr = Array.isArray(docdata[sec]) ? docdata[sec] : [];
            for (const sup of arr) {
                const ctin = String(sup.ctin || '').trim().toUpperCase();
                if (!(0, gst_1.validateGstin)(ctin).valid) {
                    rejected_reasons.push(`${sec}: Invalid supplier GSTIN "${ctin}".`);
                    continue;
                }
                const trdnm = String(sup.trdnm || '');
                const nts = Array.isArray(sup.nt) ? sup.nt : [];
                for (const nt of nts) {
                    const ntnum = String(nt.ntnum || nt.nt_num || '').trim();
                    const ntdt = parsePortalDate(String(nt.ntdt || nt.nt_dt || ''));
                    if (!ntnum || !ntdt) {
                        rejected_reasons.push(`${sec} (${ctin}): Missing note number or date.`);
                        continue;
                    }
                    const ntty = String(nt.typ || nt.ntty || 'C').toUpperCase() === 'D' ? 'DN' : 'CN';
                    const s = sumItems(nt.itms, nt);
                    const rootAvl = String(nt.itcavl ?? nt.itc_avl ?? s.itcAvl).toUpperCase() === 'N' ? 'N' : 'Y';
                    pushDoc({
                        section: sec,
                        supplier_gstin: ctin,
                        supplier_name: trdnm,
                        doc_type: ntty,
                        doc_number: ntnum,
                        doc_number_norm: normalizeDocNo(ntnum),
                        doc_date: ntdt,
                        orig_doc_number: String(nt.ontnum || nt.inum || ''),
                        orig_doc_date: parsePortalDate(String(nt.ontdt || nt.idt || '')),
                        pos: String(nt.pos || ''),
                        is_rcm: String(nt.rev ?? nt.rchrg ?? 'N').toUpperCase() === 'Y',
                        itc_avl: rootAvl,
                        itc_avl_reason: String(nt.rsn || nt.reason || ''),
                        ims_status: String(nt.ims_actn || nt.imsactn || '').toUpperCase() === 'R'
                            ? 'rejected'
                            : String(nt.ims_actn || nt.imsactn || '').toUpperCase() === 'A'
                                ? 'accepted'
                                : 'not_specified',
                        portal_itc_category: String(nt.ims_actn || nt.imsactn || '').toUpperCase() === 'R'
                            ? 'ims_rejected'
                            : rootAvl === 'N'
                                ? 'unavailable'
                                : 'available',
                        port_code: '',
                        taxable_paise: s.tx,
                        igst_paise: s.ig,
                        cgst_paise: s.cg,
                        sgst_paise: s.sg,
                        cess_paise: s.cs,
                        total_paise: (0, money_1.toPaise)(Number(nt.val ?? (0, money_1.fromPaise)(s.tx + s.ig + s.cg + s.sg + s.cs))),
                        lines: s.lines,
                        raw_doc_json: JSON.stringify(nt),
                    });
                }
            }
        }
        // ISD & ISDA
        for (const sec of ['isd', 'isda']) {
            const arr = Array.isArray(docdata[sec]) ? docdata[sec] : [];
            for (const sup of arr) {
                const ctin = String(sup.ctin || '').trim().toUpperCase();
                const doclist = Array.isArray(sup.doclist) ? sup.doclist : [];
                for (const d of doclist) {
                    const docnum = String(d.docnum || '').trim();
                    const docdt = parsePortalDate(String(d.docdt || ''));
                    if (!docnum || !docdt)
                        continue;
                    const s = sumItems([], d);
                    pushDoc({
                        section: sec,
                        supplier_gstin: ctin,
                        supplier_name: String(sup.trdnm || ''),
                        doc_type: 'ISD',
                        doc_number: docnum,
                        doc_number_norm: normalizeDocNo(docnum),
                        doc_date: docdt,
                        orig_doc_number: String(d.odocnum || ''),
                        orig_doc_date: parsePortalDate(String(d.odocdt || '')),
                        pos: '',
                        is_rcm: false,
                        itc_avl: String(d.itcavl ?? 'Y').toUpperCase() === 'N' ? 'N' : 'Y',
                        itc_avl_reason: String(d.rsn || ''),
                        ims_status: 'not_specified',
                        portal_itc_category: String(d.itcavl ?? 'Y').toUpperCase() === 'N' ? 'unavailable' : 'available',
                        port_code: '',
                        taxable_paise: s.tx,
                        igst_paise: s.ig,
                        cgst_paise: s.cg,
                        sgst_paise: s.sg,
                        cess_paise: s.cs,
                        total_paise: s.tx + s.ig + s.cg + s.sg + s.cs,
                        lines: s.lines,
                        raw_doc_json: JSON.stringify(d),
                    });
                }
            }
        }
        // IMPG & IMPGSEZ (Import of Goods / SEZ Bill of Entry)
        for (const sec of ['impg', 'impgsez']) {
            const arr = Array.isArray(docdata[sec]) ? docdata[sec] : [];
            for (const boe of arr) {
                const boen = String(boe.boen || boe.refnum || '').trim();
                const boedt = parsePortalDate(String(boe.boedt || boe.refdt || ''));
                if (!boen || !boedt) {
                    rejected_reasons.push(`${sec}: Missing Bill of Entry number or date.`);
                    continue;
                }
                const s = sumItems(boe.itms, boe);
                pushDoc({
                    section: sec,
                    supplier_gstin: String(boe.ctin || '').trim().toUpperCase(),
                    supplier_name: String(boe.trdnm || 'ICEGATE Import'),
                    doc_type: 'BOE',
                    doc_number: boen,
                    doc_number_norm: normalizeDocNo(boen),
                    doc_date: boedt,
                    orig_doc_number: '',
                    orig_doc_date: '',
                    pos: '',
                    is_rcm: false,
                    itc_avl: String(boe.isamd ?? 'N') === 'Y' ? 'Y' : String(boe.itcavl ?? 'Y').toUpperCase() === 'N' ? 'N' : 'Y',
                    itc_avl_reason: String(boe.rsn || ''),
                    ims_status: 'not_specified',
                    portal_itc_category: String(boe.itcavl ?? 'Y').toUpperCase() === 'N' ? 'unavailable' : 'available',
                    port_code: String(boe.portcode || boe.port_code || ''),
                    taxable_paise: s.tx,
                    igst_paise: s.ig,
                    cgst_paise: s.cg,
                    sgst_paise: s.sg,
                    cess_paise: s.cs,
                    total_paise: (0, money_1.toPaise)(Number(boe.val ?? (0, money_1.fromPaise)(s.tx + s.ig + s.cg + s.sg + s.cs))),
                    lines: s.lines,
                    raw_doc_json: JSON.stringify(boe),
                });
            }
        }
        // ECOM & ECOMA (E-Commerce Operator supplies)
        for (const sec of ['ecom', 'ecoma']) {
            const arr = Array.isArray(docdata[sec]) ? docdata[sec] : [];
            for (const sup of arr) {
                const ctin = String(sup.ctin || sup.etin || '').trim().toUpperCase();
                const invs = Array.isArray(sup.inv) ? sup.inv : [];
                for (const inv of invs) {
                    const inum = String(inv.inum || '').trim();
                    const idt = parsePortalDate(String(inv.idt || ''));
                    if (!inum || !idt)
                        continue;
                    const s = sumItems(inv.itms, inv);
                    const rootAvl = String(inv.itcavl ?? s.itcAvl).toUpperCase() === 'N' ? 'N' : 'Y';
                    pushDoc({
                        section: sec,
                        supplier_gstin: ctin,
                        supplier_name: String(sup.trdnm || 'ECO Supply'),
                        doc_type: 'INV',
                        doc_number: inum,
                        doc_number_norm: normalizeDocNo(inum),
                        doc_date: idt,
                        orig_doc_number: String(inv.org_inum || ''),
                        orig_doc_date: parsePortalDate(String(inv.org_idt || '')),
                        pos: String(inv.pos || ''),
                        is_rcm: String(inv.rev ?? inv.rchrg ?? 'N').toUpperCase() === 'Y',
                        itc_avl: rootAvl,
                        itc_avl_reason: String(inv.rsn || ''),
                        ims_status: 'not_specified',
                        portal_itc_category: rootAvl === 'N' ? 'unavailable' : 'available',
                        port_code: '',
                        taxable_paise: s.tx,
                        igst_paise: s.ig,
                        cgst_paise: s.cg,
                        sgst_paise: s.sg,
                        cess_paise: s.cs,
                        total_paise: (0, money_1.toPaise)(Number(inv.val ?? (0, money_1.fromPaise)(s.tx + s.ig + s.cg + s.sg + s.cs))),
                        lines: s.lines,
                        raw_doc_json: JSON.stringify(inv),
                    });
                }
            }
        }
        // docRejdata (IMS Rejected documents — kept strictly separate from available ITC!)
        const rejData = docdata.docRejdata;
        if (rejData && typeof rejData === 'object') {
            const rejB2b = Array.isArray(rejData.b2b) ? rejData.b2b : [];
            for (const sup of rejB2b) {
                const ctin = String(sup.ctin || '').trim().toUpperCase();
                const invs = Array.isArray(sup.inv) ? sup.inv : [];
                for (const inv of invs) {
                    const inum = String(inv.inum || '').trim();
                    const idt = parsePortalDate(String(inv.idt || ''));
                    if (!inum || !idt)
                        continue;
                    const s = sumItems(inv.itms, inv);
                    pushDoc({
                        section: 'docRejdata',
                        supplier_gstin: ctin,
                        supplier_name: String(sup.trdnm || ''),
                        doc_type: 'INV',
                        doc_number: inum,
                        doc_number_norm: normalizeDocNo(inum),
                        doc_date: idt,
                        orig_doc_number: '',
                        orig_doc_date: '',
                        pos: String(inv.pos || ''),
                        is_rcm: false,
                        itc_avl: 'N',
                        itc_avl_reason: String(inv.rsn || 'Rejected in IMS'),
                        ims_status: 'rejected',
                        portal_itc_category: 'ims_rejected',
                        port_code: '',
                        taxable_paise: s.tx,
                        igst_paise: s.ig,
                        cgst_paise: s.cg,
                        sgst_paise: s.sg,
                        cess_paise: s.cs,
                        total_paise: (0, money_1.toPaise)(Number(inv.val ?? (0, money_1.fromPaise)(s.tx + s.ig + s.cg + s.sg + s.cs))),
                        lines: s.lines,
                        raw_doc_json: JSON.stringify(inv),
                    });
                }
            }
        }
        const fileHash = node_crypto_1.default.createHash('sha256').update(rawJson, 'utf8').digest('hex');
        return {
            gstin,
            rtnprd,
            period_key: periodKey,
            gen_dt: String(root.gendt || ''),
            file_hash: fileHash,
            docs,
            duplicate_docs,
            rejected_reasons,
            unsupported_sections,
            section_counts,
        };
    }
    previewGstr2bJson(params) {
        const db = this.getDb();
        const p = this.parsePayload(params.raw_json, params.expected_period_key);
        const existing = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM gst2b_imports WHERE file_hash = ? AND status = 'imported'", [p.file_hash]);
        let tx = 0;
        let ig = 0;
        let cg = 0;
        let sg = 0;
        let cs = 0;
        for (const d of p.docs) {
            tx += d.taxable_paise;
            ig += d.igst_paise;
            cg += d.cgst_paise;
            sg += d.sgst_paise;
            cs += d.cess_paise;
        }
        return {
            gstin: p.gstin,
            rtnprd: p.rtnprd,
            period_key: p.period_key,
            gen_dt: p.gen_dt,
            file_hash: p.file_hash,
            is_duplicate_file: Boolean(existing),
            total_docs: p.docs.length,
            duplicate_docs: p.duplicate_docs,
            rejected_docs: p.rejected_reasons.length,
            rejected_reasons: p.rejected_reasons,
            unsupported_sections: p.unsupported_sections,
            section_counts: p.section_counts,
            totals: {
                taxable: (0, money_1.fromPaise)(tx),
                igst: (0, money_1.fromPaise)(ig),
                cgst: (0, money_1.fromPaise)(cg),
                sgst: (0, money_1.fromPaise)(sg),
                cess: (0, money_1.fromPaise)(cs),
            },
        };
    }
    importGstr2bJson(params) {
        const db = this.getDb();
        const p = this.parsePayload(params.raw_json, params.expected_period_key);
        const dupHash = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM gst2b_imports WHERE file_hash = ? AND status = 'imported'", [p.file_hash]);
        if (dupHash) {
            throw new Error(`Duplicate GSTR-2B file import rejected (hash ${p.file_hash.slice(0, 12)}...).`);
        }
        const existingPeriod = (0, sqlHelpers_1.queryOne)(db, "SELECT id FROM gst2b_imports WHERE period_key = ? AND status = 'imported'", [p.period_key]);
        if (existingPeriod && !params.overwrite_existing) {
            throw new Error(`An imported GSTR-2B already exists for period ${p.period_key}. Confirm overwrite to supersede it.`);
        }
        let importId = 0;
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            if (existingPeriod) {
                db.run("UPDATE gst2b_imports SET status = 'superseded' WHERE period_key = ? AND status = 'imported'", [
                    p.period_key,
                ]);
            }
            db.run(`INSERT INTO gst2b_imports (
           period_key, rtnprd, gstin, gen_dt, source_filename, file_hash, raw_json,
           unsupported_sections, status, total_docs, duplicate_docs, rejected_docs
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'imported', ?, ?, ?)`, [
                p.period_key,
                p.rtnprd,
                p.gstin,
                p.gen_dt,
                params.source_filename || 'gstr2b.json',
                p.file_hash,
                params.raw_json,
                JSON.stringify(p.unsupported_sections),
                p.docs.length,
                p.duplicate_docs,
                p.rejected_reasons.length,
            ]);
            importId = (0, sqlHelpers_1.lastInsertId)(db);
            const insertedDocIds = [];
            for (const d of p.docs) {
                db.run(`INSERT INTO gst2b_documents (
             import_id, period_key, section, supplier_gstin, supplier_name, doc_type,
             doc_number, doc_number_norm, doc_date, orig_doc_number, orig_doc_date, pos,
             is_rcm, itc_avl, itc_avl_reason, ims_status, portal_itc_category, port_code,
             taxable_paise, igst_paise, cgst_paise, sgst_paise, utgst_paise, cess_paise, total_paise, raw_doc_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`, [
                    importId,
                    p.period_key,
                    d.section,
                    d.supplier_gstin,
                    d.supplier_name,
                    d.doc_type,
                    d.doc_number,
                    d.doc_number_norm,
                    d.doc_date,
                    d.orig_doc_number,
                    d.orig_doc_date,
                    d.pos,
                    d.is_rcm ? 1 : 0,
                    d.itc_avl,
                    d.itc_avl_reason,
                    d.ims_status,
                    d.portal_itc_category,
                    d.port_code,
                    d.taxable_paise,
                    d.igst_paise,
                    d.cgst_paise,
                    d.sgst_paise,
                    d.cess_paise,
                    d.total_paise,
                    d.raw_doc_json,
                ]);
                const docId = (0, sqlHelpers_1.lastInsertId)(db);
                insertedDocIds.push(docId);
                for (const ln of d.lines) {
                    db.run(`INSERT INTO gst2b_document_lines (
               document_id, line_num, rate_percent, taxable_paise, igst_paise, cgst_paise, sgst_paise, cess_paise, itc_avl
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
                        docId,
                        ln.line_num,
                        ln.rate_percent,
                        ln.taxable_paise,
                        ln.igst_paise,
                        ln.cgst_paise,
                        ln.sgst_paise,
                        ln.cess_paise,
                        ln.itc_avl,
                    ]);
                }
            }
            this.runMatchingInTx(db, importId, p.period_key, p.docs, insertedDocIds);
            this.journal.recordAuditLog({
                entity_type: 'gst2b_import',
                entity_id: importId,
                action: 'import',
                reason: `Imported GSTR-2B for ${p.period_key} (${p.docs.length} docs)`,
                after: { period_key: p.period_key, file_hash: p.file_hash, total_docs: p.docs.length },
            });
        });
        this.persist();
        const rec = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM gst2b_imports WHERE id = ?', [importId]);
        return {
            import_record: {
                ...rec,
                unsupported_sections: JSON.parse(rec.unsupported_sections || '[]'),
            },
            summary: this.getGstr2bSummary(p.period_key),
        };
    }
    runMatchingInTx(db, importId, periodKey, docs, docIds) {
        const [yyyy, mm] = periodKey.split('-');
        const lastDay = new Date(Date.UTC(Number(yyyy), Number(mm), 0)).getUTCDate();
        const fromDate = `${yyyy}-${mm}-01`;
        const toDate = `${yyyy}-${mm}-${String(lastDay).padStart(2, '0')}`;
        const bookPurchases = (0, sqlHelpers_1.queryAll)(db, `SELECT t.id, t.txn_type, t.txn_number, t.txn_date,
              UPPER(TRIM(COALESCE(p.gstin, ''))) AS party_gstin,
              t.subtotal_paise, t.discount_paise,
              t.igst_paise, t.cgst_paise, t.sgst_paise, t.utgst_paise, t.cess_paise
       FROM transactions t
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE t.status NOT IN ('draft', 'cancelled')
         AND (
           t.txn_type IN ('purchase', 'purchase_return')
           OR (t.txn_type IN ('credit_note', 'debit_note') AND t.note_direction = 'purchase')
         )
         AND t.txn_date <= ?`, [toDate]);
        const seenKeys = new Map();
        const matchedBookIds = new Set();
        const TOL = 100; // ₹1 rounding tolerance in paise
        const docMatchesType = (gDocType, txnType) => {
            if (gDocType === 'CN')
                return txnType === 'purchase_return' || txnType === 'credit_note';
            if (gDocType === 'DN')
                return txnType === 'debit_note';
            return txnType === 'purchase';
        };
        docs.forEach((d, idx) => {
            const docId = docIds[idx];
            const docFy = (0, fiscalYear_1.getFiscalYearForDate)(d.doc_date).fyKey;
            const key = `${d.supplier_gstin}|${d.doc_type}|${d.doc_number_norm}|${docFy}`;
            const count = (seenKeys.get(key) ?? 0) + 1;
            seenKeys.set(key, count);
            if (count > 1) {
                db.run(`INSERT INTO gst2b_reconciliation (
             period_key, import_id, gst2b_doc_id, purchase_txn_id, recon_status, eligibility_decision
           ) VALUES (?, ?, ?, NULL, 'duplicate_in_gstr2b', 'ineligible')`, [periodKey, importId, docId]);
                return;
            }
            const isAmendment = d.section === 'b2ba' || d.section === 'cdnra' || d.section === 'isda' || d.section === 'ecoma';
            const origNorm = normalizeDocNo(d.orig_doc_number);
            const origFy = d.orig_doc_date ? (0, fiscalYear_1.getFiscalYearForDate)(d.orig_doc_date).fyKey : docFy;
            const exact = bookPurchases.find((b) => !matchedBookIds.has(b.id) &&
                b.party_gstin === d.supplier_gstin &&
                docMatchesType(d.doc_type, b.txn_type) &&
                ((normalizeDocNo(b.txn_number) === d.doc_number_norm && (0, fiscalYear_1.getFiscalYearForDate)(b.txn_date).fyKey === docFy) ||
                    (isAmendment && origNorm && normalizeDocNo(b.txn_number) === origNorm && (0, fiscalYear_1.getFiscalYearForDate)(b.txn_date).fyKey === origFy)));
            if (exact) {
                matchedBookIds.add(exact.id);
                const bookTx = Math.max(0, exact.subtotal_paise - exact.discount_paise);
                const bookSg = exact.sgst_paise + exact.utgst_paise;
                const txDiff = d.taxable_paise - bookTx;
                const igDiff = d.igst_paise - exact.igst_paise;
                const cgDiff = d.cgst_paise - exact.cgst_paise;
                const sgDiff = d.sgst_paise - bookSg;
                const csDiff = d.cess_paise - exact.cess_paise;
                let status = 'matched';
                let decision = 'pending_review';
                if (d.ims_status === 'rejected' || d.portal_itc_category === 'ims_rejected' || d.itc_avl === 'N') {
                    status = 'ineligible_itc';
                    decision = 'ineligible';
                }
                else if (d.section === 'b2ba' || d.section === 'cdnra' || d.section === 'isda' || d.section === 'ecoma') {
                    status = 'amended_document';
                }
                else if (Math.abs(txDiff) > TOL ||
                    igDiff !== 0 ||
                    cgDiff !== 0 ||
                    sgDiff !== 0 ||
                    csDiff !== 0) {
                    status = d.doc_type === 'CN' || d.doc_type === 'DN' ? 'credit_note_mismatch' : 'matched_with_difference';
                }
                db.run(`INSERT INTO gst2b_reconciliation (
             period_key, import_id, gst2b_doc_id, purchase_txn_id, recon_status,
             taxable_diff_paise, igst_diff_paise, cgst_diff_paise, sgst_diff_paise, cess_diff_paise,
             eligibility_decision
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [periodKey, importId, docId, exact.id, status, txDiff, igDiff, cgDiff, sgDiff, csDiff, decision]);
                return;
            }
            // Candidate matching by same supplier GSTIN + taxable within tolerance (or same doc_number_norm)
            const candidates = bookPurchases.filter((b) => !matchedBookIds.has(b.id) &&
                ((d.supplier_gstin &&
                    b.party_gstin === d.supplier_gstin &&
                    Math.abs(Math.max(0, b.subtotal_paise - b.discount_paise) - d.taxable_paise) <= TOL) ||
                    normalizeDocNo(b.txn_number) === d.doc_number_norm));
            let status = 'missing_in_books';
            let decision = 'pending_review';
            if (d.itc_avl === 'N') {
                status = 'ineligible_itc';
                decision = 'ineligible';
            }
            else if (d.section === 'b2ba' || d.section === 'cdnra' || d.section === 'isda') {
                status = 'amended_document';
            }
            else if (candidates.length > 0) {
                status = 'possible_match';
            }
            db.run(`INSERT INTO gst2b_reconciliation (
           period_key, import_id, gst2b_doc_id, purchase_txn_id, recon_status,
           eligibility_decision, candidate_txn_ids
         ) VALUES (?, ?, ?, NULL, ?, ?, ?)`, [
                periodKey,
                importId,
                docId,
                status,
                decision,
                JSON.stringify(candidates.map((c) => c.id)),
            ]);
        });
        // Period purchases missing in GSTR-2B
        for (const b of bookPurchases) {
            if (b.txn_date >= fromDate && b.txn_date <= toDate && !matchedBookIds.has(b.id)) {
                db.run(`INSERT INTO gst2b_reconciliation (
             period_key, import_id, gst2b_doc_id, purchase_txn_id, recon_status, eligibility_decision
           ) VALUES (?, ?, NULL, ?, 'missing_in_gstr2b', 'pending_review')`, [periodKey, importId, b.id]);
            }
        }
    }
    confirmGstr2bMatch(reconId, purchaseTxnId) {
        const db = this.getDb();
        const row = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, period_key, gst2b_doc_id FROM gst2b_reconciliation WHERE id = ?', [reconId]);
        if (!row || !row.gst2b_doc_id)
            throw new Error('Reconciliation row or GSTR-2B document not found.');
        const doc = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM gst2b_documents WHERE id = ?', [row.gst2b_doc_id]);
        const pur = (0, sqlHelpers_1.queryOne)(db, 'SELECT * FROM transactions WHERE id = ?', [purchaseTxnId]);
        if (!doc || !pur)
            throw new Error('Document or purchase transaction not found.');
        const bookTx = Math.max(0, pur.subtotal_paise - pur.discount_paise);
        const bookSg = pur.sgst_paise + pur.utgst_paise;
        const txDiff = doc.taxable_paise - bookTx;
        const igDiff = doc.igst_paise - pur.igst_paise;
        const cgDiff = doc.cgst_paise - pur.cgst_paise;
        const sgDiff = doc.sgst_paise - bookSg;
        const csDiff = doc.cess_paise - pur.cess_paise;
        const TOL = 100;
        const newStatus = Math.abs(txDiff) > TOL || Math.abs(igDiff) > TOL || Math.abs(cgDiff) > TOL || Math.abs(sgDiff) > TOL || Math.abs(csDiff) > TOL
            ? 'matched_with_difference'
            : 'matched';
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            db.run(`UPDATE gst2b_reconciliation
         SET purchase_txn_id = ?, recon_status = ?,
             taxable_diff_paise = ?, igst_diff_paise = ?, cgst_diff_paise = ?, sgst_diff_paise = ?, cess_diff_paise = ?,
             updated_at = datetime('now')
         WHERE id = ?`, [purchaseTxnId, newStatus, txDiff, igDiff, cgDiff, sgDiff, csDiff, reconId]);
            // Remove any standalone missing_in_gstr2b row for this purchase in the same period
            db.run("DELETE FROM gst2b_reconciliation WHERE period_key = ? AND purchase_txn_id = ? AND recon_status = 'missing_in_gstr2b'", [row.period_key, purchaseTxnId]);
            this.journal.recordAuditLog({
                entity_type: 'gst2b_reconciliation',
                entity_id: reconId,
                action: 'manual_match',
                reason: `Manually matched GSTR-2B doc ${doc.doc_number} to purchase ${pur.txn_number}`,
                after: { purchase_txn_id: purchaseTxnId, recon_status: newStatus },
            });
        });
        this.persist();
        return this.getGstr2bSummary(row.period_key);
    }
    setEligibilityDecision(params) {
        const db = this.getDb();
        const r = (0, sqlHelpers_1.queryOne)(db, 'SELECT id, period_key, gst2b_doc_id, purchase_txn_id FROM gst2b_reconciliation WHERE id = ?', [
            params.recon_id,
        ]);
        if (!r)
            throw new Error('GSTR-2B reconciliation record not found.');
        const claimedPeriod = params.decision === 'claimed' ? (params.claimed_in_period || r.period_key) : '';
        if (params.decision === 'claimed' && r.purchase_txn_id) {
            const dupClaim = (0, sqlHelpers_1.queryOne)(db, `SELECT id, period_key FROM gst2b_reconciliation
         WHERE purchase_txn_id = ? AND eligibility_decision = 'claimed' AND id != ?`, [r.purchase_txn_id, r.id]);
            if (dupClaim) {
                throw new Error(`Duplicate ITC claim prevented: purchase #${r.purchase_txn_id} was already claimed in period ${dupClaim.period_key}.`);
            }
        }
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            db.run(`UPDATE gst2b_reconciliation
         SET eligibility_decision = ?, eligibility_reason = ?, reviewer_note = ?,
             decision_date = date('now'), claimed_in_period = ?, updated_at = datetime('now')
         WHERE id = ?`, [
                params.decision,
                params.reason.trim(),
                (params.reviewer_note || '').trim(),
                claimedPeriod,
                params.recon_id,
            ]);
            this.journal.recordAuditLog({
                entity_type: 'gst2b_reconciliation',
                entity_id: params.recon_id,
                action: 'itc_eligibility_decision',
                reason: `${params.decision}: ${params.reason.trim()}`,
                after: { decision: params.decision, claimed_in_period: claimedPeriod },
            });
        });
        this.persist();
        return this.getGstr2bSummary(r.period_key);
    }
    listItcClaims(reconId) {
        const db = this.getDb();
        const rows = (0, sqlHelpers_1.queryAll)(db, 'SELECT * FROM gst2b_itc_claims WHERE recon_id = ? ORDER BY id ASC', [reconId]);
        return rows.map((r) => ({
            id: r.id,
            recon_id: r.recon_id,
            period_key: r.period_key,
            action_type: r.action_type,
            igst_amount: (0, money_1.fromPaise)(r.igst_paise),
            cgst_amount: (0, money_1.fromPaise)(r.cgst_paise),
            sgst_amount: (0, money_1.fromPaise)(r.sgst_paise),
            cess_amount: (0, money_1.fromPaise)(r.cess_paise),
            reason: r.reason,
            rule_ref: r.rule_ref,
            created_at: r.created_at,
        }));
    }
    recordItcClaim(params) {
        const db = this.getDb();
        const r = (0, sqlHelpers_1.queryOne)(db, `SELECT r.*, d.igst_paise AS d_ig, d.cgst_paise AS d_cg, d.sgst_paise AS d_sg, d.cess_paise AS d_cs,
              d.ims_status, d.itc_avl
       FROM gst2b_reconciliation r
       LEFT JOIN gst2b_documents d ON d.id = r.gst2b_doc_id
       WHERE r.id = ?`, [params.recon_id]);
        if (!r)
            throw new Error('GSTR-2B reconciliation record not found.');
        if (params.action_type !== 'reversal' && (r.ims_status === 'rejected' || r.itc_avl === 'N')) {
            throw new Error('Cannot claim or reclaim ITC for an IMS-rejected or portal-unavailable document.');
        }
        const igP = (0, money_1.toPaise)(params.igst_amount);
        const cgP = (0, money_1.toPaise)(params.cgst_amount);
        const sgP = (0, money_1.toPaise)(params.sgst_amount);
        const csP = (0, money_1.toPaise)(params.cess_amount);
        if (igP < 0 || cgP < 0 || sgP < 0 || csP < 0 || igP + cgP + sgP + csP <= 0) {
            throw new Error('Claim/reversal amounts must be non-negative and total > 0.');
        }
        const sign = params.action_type === 'reversal' ? -1 : 1;
        const nextIg = r.claimed_igst_paise + sign * igP;
        const nextCg = r.claimed_cgst_paise + sign * cgP;
        const nextSg = r.claimed_sgst_paise + sign * sgP;
        const nextCs = r.claimed_cess_paise + sign * csP;
        if (nextIg < 0 || nextCg < 0 || nextSg < 0 || nextCs < 0) {
            throw new Error('Reversal exceeds net claimed ITC for one or more tax heads.');
        }
        const maxIg = Number(r.d_ig ?? 0);
        const maxCg = Number(r.d_cg ?? 0);
        const maxSg = Number(r.d_sg ?? 0);
        const maxCs = Number(r.d_cs ?? 0);
        if (r.gst2b_doc_id && (nextIg > maxIg || nextCg > maxCg || nextSg > maxSg || nextCs > maxCs)) {
            throw new Error('Cumulative claimed ITC exceeds GSTR-2B document tax-head amount (duplicate/excess claim prevented).');
        }
        // Cross-period / amendment duplicate claim check across all reconciliation rows for the same purchase_txn_id
        if (params.action_type === 'claim' && r.purchase_txn_id) {
            const otherClaims = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(claimed_igst_paise), 0) AS ig,
                COALESCE(SUM(claimed_cgst_paise), 0) AS cg,
                COALESCE(SUM(claimed_sgst_paise), 0) AS sg,
                COALESCE(SUM(claimed_cess_paise), 0) AS cs
         FROM gst2b_reconciliation
         WHERE purchase_txn_id = ? AND id != ?`, [r.purchase_txn_id, r.id]) ?? { ig: 0, cg: 0, sg: 0, cs: 0 };
            if (r.gst2b_doc_id &&
                (otherClaims.ig + nextIg > maxIg ||
                    otherClaims.cg + nextCg > maxCg ||
                    otherClaims.sg + nextSg > maxSg ||
                    otherClaims.cs + nextCs > maxCs)) {
                throw new Error('Duplicate ITC claim prevented: cumulative claimed ITC across original and amended periods exceeds GSTR-2B tax-head amount.');
            }
        }
        // Enforce reclaim <= (prior temporary reversals - prior reclaims) per tax head; permanent reversals cannot be reclaimed
        if (params.action_type === 'reclaim') {
            const histRows = (0, sqlHelpers_1.queryAll)(db, `SELECT action_type, rule_ref, igst_paise, cgst_paise, sgst_paise, cess_paise
         FROM gst2b_itc_claims
         WHERE recon_id = ?`, [params.recon_id]);
            let tempRevIg = 0, tempRevCg = 0, tempRevSg = 0, tempRevCs = 0;
            let prevReclIg = 0, prevReclCg = 0, prevReclSg = 0, prevReclCs = 0;
            for (const h of histRows) {
                if (h.action_type === 'reversal') {
                    const ref = (h.rule_ref || '').toLowerCase();
                    const isPerm = ref.includes('42') ||
                        ref.includes('43') ||
                        ref.includes('38') ||
                        ref.includes('17(5)') ||
                        ref.includes('17_5') ||
                        ref.includes('permanent') ||
                        ref.includes('ims_rejected');
                    if (!isPerm) {
                        tempRevIg += h.igst_paise;
                        tempRevCg += h.cgst_paise;
                        tempRevSg += h.sgst_paise;
                        tempRevCs += h.cess_paise;
                    }
                }
                else if (h.action_type === 'reclaim') {
                    prevReclIg += h.igst_paise;
                    prevReclCg += h.cgst_paise;
                    prevReclSg += h.sgst_paise;
                    prevReclCs += h.cess_paise;
                }
            }
            if (igP > tempRevIg - prevReclIg ||
                cgP > tempRevCg - prevReclCg ||
                sgP > tempRevSg - prevReclSg ||
                csP > tempRevCs - prevReclCs) {
                throw new Error('Reclaim exceeds previously temporarily-reversed eligible ITC (permanent reversals and duplicate reclaims are blocked).');
            }
        }
        const nextDecision = nextIg + nextCg + nextSg + nextCs === 0
            ? params.action_type === 'reversal'
                ? 'reversed'
                : r.eligibility_decision
            : 'claimed';
        (0, sqlHelpers_1.runInTransaction)(db, () => {
            db.run(`INSERT INTO gst2b_itc_claims (
           recon_id, period_key, action_type, igst_paise, cgst_paise, sgst_paise, cess_paise, reason, rule_ref
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [params.recon_id, params.period_key, params.action_type, igP, cgP, sgP, csP, params.reason.trim(), (params.rule_ref || '').trim()]);
            db.run(`UPDATE gst2b_reconciliation
         SET claimed_igst_paise = ?, claimed_cgst_paise = ?, claimed_sgst_paise = ?, claimed_cess_paise = ?,
             eligibility_decision = ?, claimed_in_period = ?, eligibility_reason = ?, decision_date = date('now'),
             updated_at = datetime('now')
         WHERE id = ?`, [nextIg, nextCg, nextSg, nextCs, nextDecision, params.period_key, params.reason.trim(), params.recon_id]);
            this.journal.recordAuditLog({
                entity_type: 'gst2b_itc_claim',
                entity_id: params.recon_id,
                action: params.action_type,
                reason: `${params.action_type} (${params.rule_ref || 'Sec 16'}): ${params.reason.trim()}`,
                after: { period_key: params.period_key, igst_paise: igP, cgst_paise: cgP, sgst_paise: sgP, cess_paise: csP },
            });
        });
        this.persist();
        return this.getGstr2bSummary(r.period_key);
    }
    getGstr2bSummary(periodKey) {
        const db = this.getDb();
        const importsRaw = (0, sqlHelpers_1.queryAll)(db, 'SELECT * FROM gst2b_imports WHERE period_key = ? ORDER BY id DESC', [periodKey]);
        const imports = importsRaw.map((r) => ({
            ...r,
            unsupported_sections: JSON.parse(r.unsupported_sections || '[]'),
        }));
        const activeImport = imports.find((i) => i.status === 'imported');
        const counts = {
            matched: 0,
            matched_with_difference: 0,
            missing_in_books: 0,
            missing_in_gstr2b: 0,
            duplicate_in_gstr2b: 0,
            possible_match: 0,
            amended_document: 0,
            credit_note_mismatch: 0,
            ineligible_itc: 0,
            manual_review: 0,
        };
        const itc = {
            imported_gstr2b_itc: 0,
            portal_available_itc: 0,
            portal_unavailable_itc: 0,
            portal_reversed_itc: 0,
            ims_rejected_itc: 0,
            book_purchase_tax: 0,
            matched_itc: 0,
            unmatched_itc: 0,
            potentially_eligible_itc: 0,
            blocked_or_ineligible_itc: 0,
            reversed_itc: 0,
            claimed_itc: 0,
            pending_review_itc: 0,
        };
        if (!activeImport) {
            return { period_key: periodKey, imports, counts, itc_summary: itc, rows: [] };
        }
        const rawRows = (0, sqlHelpers_1.queryAll)(db, `SELECT r.*,
              d.section, d.supplier_gstin, d.supplier_name, d.doc_type, d.doc_number, d.doc_date,
              d.is_rcm AS d_rcm, d.itc_avl, d.itc_avl_reason, d.ims_status, d.portal_itc_category,
              COALESCE(d.taxable_paise, 0) AS d_tx,
              COALESCE(d.igst_paise, 0) AS d_ig,
              COALESCE(d.cgst_paise, 0) AS d_cg,
              COALESCE(d.sgst_paise, 0) AS d_sg,
              COALESCE(d.cess_paise, 0) AS d_cs,
              t.txn_number AS b_num, t.txn_date AS b_dt,
              COALESCE(p.gstin, '') AS b_gstin, COALESCE(p.name, '') AS b_party,
              COALESCE(t.subtotal_paise - t.discount_paise, 0) AS b_tx,
              COALESCE(t.igst_paise, 0) AS b_ig,
              COALESCE(t.cgst_paise, 0) AS b_cg,
              COALESCE(t.sgst_paise + t.utgst_paise, 0) AS b_sg,
              COALESCE(t.cess_paise, 0) AS b_cs
       FROM gst2b_reconciliation r
       LEFT JOIN gst2b_documents d ON d.id = r.gst2b_doc_id
       LEFT JOIN transactions t ON t.id = r.purchase_txn_id
       LEFT JOIN parties p ON p.id = t.party_id
       WHERE r.import_id = ?
       ORDER BY r.id ASC`, [activeImport.id]);
        const rows = rawRows.map((x) => {
            const status = x.recon_status;
            counts[status] = (counts[status] ?? 0) + 1;
            const gTaxP = Number(x.d_ig) + Number(x.d_cg) + Number(x.d_sg) + Number(x.d_cs);
            const bTaxP = Number(x.b_ig) + Number(x.b_cg) + Number(x.b_sg) + Number(x.b_cs);
            if (x.gst2b_doc_id) {
                itc.imported_gstr2b_itc += gTaxP;
                const pCat = (x.portal_itc_category || 'available');
                if (pCat === 'ims_rejected')
                    itc.ims_rejected_itc += gTaxP;
                else if (pCat === 'unavailable')
                    itc.portal_unavailable_itc += gTaxP;
                else if (pCat === 'reversed')
                    itc.portal_reversed_itc += gTaxP;
                else
                    itc.portal_available_itc += gTaxP;
            }
            if (x.purchase_txn_id)
                itc.book_purchase_tax += bTaxP;
            if (status === 'matched' || status === 'matched_with_difference')
                itc.matched_itc += gTaxP;
            else if (x.gst2b_doc_id)
                itc.unmatched_itc += gTaxP;
            const dec = x.eligibility_decision;
            const refItc = x.gst2b_doc_id ? gTaxP : bTaxP;
            if (dec === 'eligible')
                itc.potentially_eligible_itc += refItc;
            else if (dec === 'ineligible' || dec === 'blocked_17_5')
                itc.blocked_or_ineligible_itc += refItc;
            else if (dec === 'reversed')
                itc.reversed_itc += refItc;
            else if (dec === 'claimed')
                itc.claimed_itc += refItc;
            else
                itc.pending_review_itc += refItc;
            return {
                id: x.id,
                period_key: x.period_key,
                import_id: x.import_id,
                gst2b_doc_id: x.gst2b_doc_id ?? null,
                purchase_txn_id: x.purchase_txn_id ?? null,
                recon_status: status,
                section: x.section || 'BOOKS',
                supplier_gstin: x.supplier_gstin || x.b_gstin || '',
                supplier_name: x.supplier_name || x.b_party || '',
                doc_type: x.doc_type || 'PUR',
                doc_number: x.doc_number || x.b_num || '',
                doc_date: x.doc_date || x.b_dt || '',
                is_rcm: x.d_rcm === 1,
                itc_avl: x.itc_avl || 'Y',
                itc_avl_reason: x.itc_avl_reason || '',
                ims_status: (x.ims_status || 'not_specified'),
                portal_itc_category: (x.portal_itc_category || 'available'),
                gstr2b_taxable: (0, money_1.fromPaise)(Number(x.d_tx)),
                gstr2b_igst: (0, money_1.fromPaise)(Number(x.d_ig)),
                gstr2b_cgst: (0, money_1.fromPaise)(Number(x.d_cg)),
                gstr2b_sgst: (0, money_1.fromPaise)(Number(x.d_sg)),
                gstr2b_cess: (0, money_1.fromPaise)(Number(x.d_cs)),
                book_txn_number: x.b_num || '',
                book_txn_date: x.b_dt || '',
                book_taxable: (0, money_1.fromPaise)(Number(x.b_tx)),
                book_igst: (0, money_1.fromPaise)(Number(x.b_ig)),
                book_cgst: (0, money_1.fromPaise)(Number(x.b_cg)),
                book_sgst: (0, money_1.fromPaise)(Number(x.b_sg)),
                book_cess: (0, money_1.fromPaise)(Number(x.b_cs)),
                taxable_diff: (0, money_1.fromPaise)(Number(x.taxable_diff_paise)),
                igst_diff: (0, money_1.fromPaise)(Number(x.igst_diff_paise)),
                cgst_diff: (0, money_1.fromPaise)(Number(x.cgst_diff_paise)),
                sgst_diff: (0, money_1.fromPaise)(Number(x.sgst_diff_paise)),
                cess_diff: (0, money_1.fromPaise)(Number(x.cess_diff_paise)),
                eligibility_decision: dec,
                eligibility_reason: x.eligibility_reason || '',
                reviewer_note: x.reviewer_note || '',
                decision_date: x.decision_date || '',
                claimed_in_period: x.claimed_in_period || '',
                claimed_igst: (0, money_1.fromPaise)(Number(x.claimed_igst_paise ?? 0)),
                claimed_cgst: (0, money_1.fromPaise)(Number(x.claimed_cgst_paise ?? 0)),
                claimed_sgst: (0, money_1.fromPaise)(Number(x.claimed_sgst_paise ?? 0)),
                claimed_cess: (0, money_1.fromPaise)(Number(x.claimed_cess_paise ?? 0)),
                // GSTR-2B presence only indicates the document appeared in 2B; Rule 37A GSTR-3B filing requires separate verification.
                // IMS acceptance/rejection is never treated as automatic Rule 37A supplier-filing evidence.
                supplier_filing_evidence: (x.gst2b_doc_id && x.ims_status !== 'rejected'
                    ? 'present_in_gstr2b'
                    : 'requires_manual_verification'),
                candidate_txn_ids: JSON.parse(x.candidate_txn_ids || '[]'),
            };
        });
        return {
            period_key: periodKey,
            imports,
            counts,
            itc_summary: {
                imported_gstr2b_itc: (0, money_1.fromPaise)(itc.imported_gstr2b_itc),
                portal_available_itc: (0, money_1.fromPaise)(itc.portal_available_itc),
                portal_unavailable_itc: (0, money_1.fromPaise)(itc.portal_unavailable_itc),
                portal_reversed_itc: (0, money_1.fromPaise)(itc.portal_reversed_itc),
                ims_rejected_itc: (0, money_1.fromPaise)(itc.ims_rejected_itc),
                book_purchase_tax: (0, money_1.fromPaise)(itc.book_purchase_tax),
                matched_itc: (0, money_1.fromPaise)(itc.matched_itc),
                unmatched_itc: (0, money_1.fromPaise)(itc.unmatched_itc),
                potentially_eligible_itc: (0, money_1.fromPaise)(itc.potentially_eligible_itc),
                blocked_or_ineligible_itc: (0, money_1.fromPaise)(itc.blocked_or_ineligible_itc),
                reversed_itc: (0, money_1.fromPaise)(itc.reversed_itc),
                claimed_itc: (0, money_1.fromPaise)(itc.claimed_itc),
                pending_review_itc: (0, money_1.fromPaise)(itc.pending_review_itc),
            },
            rows,
        };
    }
    getItcAccountingReconciliation(periodKey) {
        const db = this.getDb();
        const mkHead = (igP, cgP, sgP, csP) => ({
            igst: (0, money_1.fromPaise)(igP),
            cgst: (0, money_1.fromPaise)(cgP),
            sgst: (0, money_1.fromPaise)(sgP),
            cess: (0, money_1.fromPaise)(csP),
            total: (0, money_1.fromPaise)(igP + cgP + sgP + csP),
        });
        let fromDate = '0000-01-01';
        let toDate = '9999-12-31';
        if (periodKey) {
            const [yyyy, mm] = periodKey.split('-');
            const lastDay = new Date(Date.UTC(Number(yyyy), Number(mm), 0)).getUTCDate();
            fromDate = `${yyyy}-${mm}-01`;
            toDate = `${yyyy}-${mm}-${String(lastDay).padStart(2, '0')}`;
        }
        const periodFilter = periodKey ? 'AND r.period_key = ?' : '';
        const params = periodKey ? [periodKey] : [];
        // 1. Portal (GSTR-2B) ITC by category & tax head
        const docHeadRows = (0, sqlHelpers_1.queryAll)(db, `SELECT d.portal_itc_category,
              COALESCE(SUM(d.igst_paise), 0) AS ig,
              COALESCE(SUM(d.cgst_paise), 0) AS cg,
              COALESCE(SUM(d.sgst_paise), 0) AS sg,
              COALESCE(SUM(d.cess_paise), 0) AS cs
       FROM gst2b_reconciliation r
       JOIN gst2b_imports i ON i.id = r.import_id AND i.status = 'imported'
       JOIN gst2b_documents d ON d.id = r.gst2b_doc_id
       WHERE 1=1 ${periodFilter}
       GROUP BY d.portal_itc_category`, params);
        const pAvail = { ig: 0, cg: 0, sg: 0, cs: 0 };
        const pUnavail = { ig: 0, cg: 0, sg: 0, cs: 0 };
        const pImsRej = { ig: 0, cg: 0, sg: 0, cs: 0 };
        for (const row of docHeadRows) {
            const tgt = row.portal_itc_category === 'unavailable'
                ? pUnavail
                : row.portal_itc_category === 'ims_rejected'
                    ? pImsRej
                    : row.portal_itc_category === 'available'
                        ? pAvail
                        : null;
            if (tgt) {
                tgt.ig += row.ig;
                tgt.cg += row.cg;
                tgt.sg += row.sg;
                tgt.cs += row.cs;
            }
        }
        const pendP = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(d.igst_paise + d.cgst_paise + d.sgst_paise + d.cess_paise), 0) AS pend
         FROM gst2b_reconciliation r
         JOIN gst2b_imports i ON i.id = r.import_id AND i.status = 'imported'
         JOIN gst2b_documents d ON d.id = r.gst2b_doc_id
         WHERE r.eligibility_decision IN ('pending_review', 'eligible')
           AND d.portal_itc_category = 'available' ${periodFilter}`, params)?.pend ?? 0;
        // 2. Return-Reported (GSTR-3B) ITC via gst2b_itc_claims
        const claimPeriodFilter = periodKey ? 'WHERE period_key = ?' : '';
        const claimRows = (0, sqlHelpers_1.queryAll)(db, `SELECT period_key,
              COALESCE(SUM(CASE WHEN action_type IN ('claim','reclaim') THEN igst_paise ELSE -igst_paise END), 0) AS ig,
              COALESCE(SUM(CASE WHEN action_type IN ('claim','reclaim') THEN cgst_paise ELSE -cgst_paise END), 0) AS cg,
              COALESCE(SUM(CASE WHEN action_type IN ('claim','reclaim') THEN sgst_paise ELSE -sgst_paise END), 0) AS sg,
              COALESCE(SUM(CASE WHEN action_type IN ('claim','reclaim') THEN cess_paise ELSE -cess_paise END), 0) AS cs
       FROM gst2b_itc_claims
       ${claimPeriodFilter}
       GROUP BY period_key
       ORDER BY period_key ASC`, params);
        const claimDetailRows = (0, sqlHelpers_1.queryAll)(db, `SELECT action_type, rule_ref, igst_paise, cgst_paise, sgst_paise, cess_paise
       FROM gst2b_itc_claims ${claimPeriodFilter}`, params);
        const rClaimed = { ig: 0, cg: 0, sg: 0, cs: 0 };
        const rRevPerm = { ig: 0, cg: 0, sg: 0, cs: 0 };
        const rRevTemp = { ig: 0, cg: 0, sg: 0, cs: 0 };
        const rRecl = { ig: 0, cg: 0, sg: 0, cs: 0 };
        for (const c of claimDetailRows) {
            if (c.action_type === 'claim') {
                rClaimed.ig += c.igst_paise;
                rClaimed.cg += c.cgst_paise;
                rClaimed.sg += c.sgst_paise;
                rClaimed.cs += c.cess_paise;
            }
            else if (c.action_type === 'reclaim') {
                rRecl.ig += c.igst_paise;
                rRecl.cg += c.cgst_paise;
                rRecl.sg += c.sgst_paise;
                rRecl.cs += c.cess_paise;
            }
            else if (c.action_type === 'reversal') {
                const ref = (c.rule_ref || '').toLowerCase();
                const isPerm = ref.includes('42') ||
                    ref.includes('43') ||
                    ref.includes('38') ||
                    ref.includes('17(5)') ||
                    ref.includes('17_5') ||
                    ref.includes('permanent');
                const tgt = isPerm ? rRevPerm : rRevTemp;
                tgt.ig += c.igst_paise;
                tgt.cg += c.cgst_paise;
                tgt.sg += c.sgst_paise;
                tgt.cs += c.cess_paise;
            }
        }
        const rRevTot = {
            ig: rRevPerm.ig + rRevTemp.ig,
            cg: rRevPerm.cg + rRevTemp.cg,
            sg: rRevPerm.sg + rRevTemp.sg,
            cs: rRevPerm.cs + rRevTemp.cs,
        };
        const rNet = {
            ig: rClaimed.ig + rRecl.ig - rRevTot.ig,
            cg: rClaimed.cg + rRecl.cg - rRevTot.cg,
            sg: rClaimed.sg + rRecl.sg - rRevTot.sg,
            cs: rClaimed.cs + rRecl.cs - rRevTot.cs,
        };
        // 3. Book ITC Bridge (Opening Input GST + Current Eligible Purchases + RCM Discharged + Other Credits/Adjustments = Closing Ledger)
        const ledgerAt = (op, dateVal) => {
            const rows = (0, sqlHelpers_1.queryAll)(db, `SELECT a.code, COALESCE(SUM(le.debit_paise - le.credit_paise), 0) AS bal
         FROM ledger_entries le
         JOIN journal_entries je ON je.id = le.journal_id
         JOIN accounts a ON a.id = le.account_id
         WHERE a.code IN ('1300', '1310') AND je.entry_date ${op} ?
         GROUP BY a.code`, [dateVal]);
            const gst1300 = rows.find((r) => r.code === '1300')?.bal ?? 0;
            const cess1310 = rows.find((r) => r.code === '1310')?.bal ?? 0;
            return { gst1300, cess1310, total: gst1300 + cess1310 };
        };
        const openingLedger = periodKey ? ledgerAt('<', fromDate) : { gst1300: 0, cess1310: 0, total: 0 };
        const closingLedger = ledgerAt('<=', toDate);
        const company = this.getCompany();
        const isRegular = (company?.gst_registration_type || 'regular') === 'regular';
        const bookPur = isRegular
            ? ((0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(igst_paise), 0) AS ig,
                  COALESCE(SUM(cgst_paise), 0) AS cg,
                  COALESCE(SUM(sgst_paise + utgst_paise), 0) AS sg,
                  COALESCE(SUM(cess_paise), 0) AS cs
           FROM transactions
           WHERE status NOT IN ('draft', 'cancelled')
             AND is_rcm = 0
             AND (txn_type = 'purchase' OR (txn_type = 'debit_note' AND note_direction = 'purchase'))
             AND txn_date >= ? AND txn_date <= ?`, [fromDate, toDate]) ?? { ig: 0, cg: 0, sg: 0, cs: 0 })
            : { ig: 0, cg: 0, sg: 0, cs: 0 };
        const bookRcm = isRegular
            ? ((0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(rs.igst_paise), 0) AS ig,
                  COALESCE(SUM(rs.cgst_paise), 0) AS cg,
                  COALESCE(SUM(rs.sgst_paise + rs.utgst_paise), 0) AS sg,
                  COALESCE(SUM(rs.cess_paise), 0) AS cs
           FROM rcm_settlements rs
           JOIN transactions t ON t.id = rs.transaction_id
           WHERE rs.is_reversed = 0 AND t.rcm_itc_eligible = 1
             AND rs.payment_date >= ? AND rs.payment_date <= ?`, [fromDate, toDate]) ?? { ig: 0, cg: 0, sg: 0, cs: 0 })
            : { ig: 0, cg: 0, sg: 0, cs: 0 };
        // Purchase returns / credit notes reduce book ITC
        const bookRet = isRegular
            ? ((0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(igst_paise), 0) AS ig,
                  COALESCE(SUM(cgst_paise), 0) AS cg,
                  COALESCE(SUM(sgst_paise + utgst_paise), 0) AS sg,
                  COALESCE(SUM(cess_paise), 0) AS cs
           FROM transactions
           WHERE status NOT IN ('draft', 'cancelled')
             AND (txn_type = 'purchase_return' OR (txn_type = 'credit_note' AND note_direction = 'purchase'))
             AND txn_date >= ? AND txn_date <= ?`, [fromDate, toDate]) ?? { ig: 0, cg: 0, sg: 0, cs: 0 })
            : { ig: 0, cg: 0, sg: 0, cs: 0 };
        // Non-purchase/non-RCM ledger adjustments on 1300/1310 (e.g. manual journals, tax set-off, opening balances)
        const manualLedgerAdj = (0, sqlHelpers_1.queryOne)(db, `SELECT COALESCE(SUM(le.debit_paise - le.credit_paise), 0) AS bal
         FROM ledger_entries le
         JOIN journal_entries je ON je.id = le.journal_id
         JOIN accounts a ON a.id = le.account_id
         WHERE a.code IN ('1300', '1310')
           AND je.entry_date >= ? AND je.entry_date <= ?
           AND je.source_type NOT IN ('transaction', 'reversal', 'rcm_settlement')`, [fromDate, toDate])?.bal ?? 0;
        const purTotP = bookPur.ig + bookPur.cg + bookPur.sg + bookPur.cs;
        const rcmTotP = bookRcm.ig + bookRcm.cg + bookRcm.sg + bookRcm.cs;
        const retTotP = bookRet.ig + bookRet.cg + bookRet.sg + bookRet.cs;
        const expectedClosingBookP = openingLedger.total + purTotP + rcmTotP - retTotP + manualLedgerAdj;
        const unexplainedDiffP = closingLedger.total - expectedClosingBookP;
        let netClaimedPaise = 0;
        const claimed_by_period = claimRows.map((c) => {
            const tot = c.ig + c.cg + c.sg + c.cs;
            netClaimedPaise += tot;
            return {
                period_key: c.period_key,
                igst: (0, money_1.fromPaise)(c.ig),
                cgst: (0, money_1.fromPaise)(c.cg),
                sgst: (0, money_1.fromPaise)(c.sg),
                cess: (0, money_1.fromPaise)(c.cs),
                total: (0, money_1.fromPaise)(tot),
            };
        });
        const pAvailTot = pAvail.ig + pAvail.cg + pAvail.sg + pAvail.cs;
        const pUnavailTot = pUnavail.ig + pUnavail.cg + pUnavail.sg + pUnavail.cs;
        const pImsRejTot = pImsRej.ig + pImsRej.cg + pImsRej.sg + pImsRej.cs;
        const revTot = rRevTot.ig + rRevTot.cg + rRevTot.sg + rRevTot.cs;
        const reclTot = rRecl.ig + rRecl.cg + rRecl.sg + rRecl.cs;
        const remainingUnclaimedP = Math.max(0, pAvailTot - netClaimedPaise);
        const diffP = closingLedger.total - netClaimedPaise;
        const discrepancies = [];
        if (unexplainedDiffP !== 0) {
            discrepancies.push(`Unexplained Input GST ledger bridge difference of ${(0, money_1.fromPaise)(unexplainedDiffP)} between Closing Ledger (${(0, money_1.fromPaise)(closingLedger.total)}) and Expected Book ITC (${(0, money_1.fromPaise)(expectedClosingBookP)}).`);
        }
        const bookPeriodNetIg = bookPur.ig + bookRcm.ig - bookRet.ig;
        const bookPeriodNetCg = bookPur.cg + bookRcm.cg - bookRet.cg;
        const bookPeriodNetSg = bookPur.sg + bookRcm.sg - bookRet.sg;
        const bookPeriodNetCs = bookPur.cs + bookRcm.cs - bookRet.cs;
        if (bookPeriodNetIg !== pAvail.ig ||
            bookPeriodNetCg !== pAvail.cg ||
            bookPeriodNetSg !== pAvail.sg ||
            bookPeriodNetCs !== pAvail.cs) {
            discrepancies.push(`Book ITC differs from Portal GSTR-2B available ITC (IGST ${(0, money_1.fromPaise)(bookPeriodNetIg - pAvail.ig)}, CGST ${(0, money_1.fromPaise)(bookPeriodNetCg - pAvail.cg)}, SGST ${(0, money_1.fromPaise)(bookPeriodNetSg - pAvail.sg)}, Cess ${(0, money_1.fromPaise)(bookPeriodNetCs - pAvail.cs)}).`);
        }
        const bridge = {
            period_key: periodKey || 'ALL',
            book_itc: {
                opening_input_gst_balance: {
                    gst_1300: (0, money_1.fromPaise)(openingLedger.gst1300),
                    cess_1310: (0, money_1.fromPaise)(openingLedger.cess1310),
                    total: (0, money_1.fromPaise)(openingLedger.total),
                },
                current_period_eligible_purchase_itc: mkHead(bookPur.ig, bookPur.cg, bookPur.sg, bookPur.cs),
                rcm_itc_recognized_on_discharge: mkHead(bookRcm.ig, bookRcm.cg, bookRcm.sg, bookRcm.cs),
                other_eligible_credits_and_adjustments: {
                    ...mkHead(-bookRet.ig, -bookRet.cg, -bookRet.sg, -bookRet.cs),
                    total: (0, money_1.fromPaise)(-retTotP + manualLedgerAdj),
                    ledger_adjustments: (0, money_1.fromPaise)(manualLedgerAdj),
                },
                expected_closing_book_itc: (0, money_1.fromPaise)(expectedClosingBookP),
                closing_input_gst_ledger_balance: {
                    gst_1300: (0, money_1.fromPaise)(closingLedger.gst1300),
                    cess_1310: (0, money_1.fromPaise)(closingLedger.cess1310),
                    total: (0, money_1.fromPaise)(closingLedger.total),
                },
                unexplained_difference: (0, money_1.fromPaise)(unexplainedDiffP),
            },
            portal_itc: {
                available: mkHead(pAvail.ig, pAvail.cg, pAvail.sg, pAvail.cs),
                unavailable: mkHead(pUnavail.ig, pUnavail.cg, pUnavail.sg, pUnavail.cs),
                ims_rejected: mkHead(pImsRej.ig, pImsRej.cg, pImsRej.sg, pImsRej.cs),
            },
            return_reported_itc: {
                claimed_in_returns: mkHead(rClaimed.ig, rClaimed.cg, rClaimed.sg, rClaimed.cs),
                reversed_permanent_4b1: mkHead(rRevPerm.ig, rRevPerm.cg, rRevPerm.sg, rRevPerm.cs),
                reversed_temporary_4b2: mkHead(rRevTemp.ig, rRevTemp.cg, rRevTemp.sg, rRevTemp.cs),
                reversed_total_4b: mkHead(rRevTot.ig, rRevTot.cg, rRevTot.sg, rRevTot.cs),
                reclaimed_4d1_and_4a5: mkHead(rRecl.ig, rRecl.cg, rRecl.sg, rRecl.cs),
                net_return_reported: mkHead(rNet.ig, rNet.cg, rNet.sg, rNet.cs),
            },
            variances: {
                book_vs_portal_available: mkHead(bookPeriodNetIg - pAvail.ig, bookPeriodNetCg - pAvail.cg, bookPeriodNetSg - pAvail.sg, bookPeriodNetCs - pAvail.cs),
                portal_available_vs_return_net: mkHead(pAvail.ig - rNet.ig, pAvail.cg - rNet.cg, pAvail.sg - rNet.sg, pAvail.cs - rNet.cs),
            },
        };
        return {
            portal_available_itc: (0, money_1.fromPaise)(pAvailTot),
            portal_unavailable_itc: (0, money_1.fromPaise)(pUnavailTot),
            ims_rejected_itc: (0, money_1.fromPaise)(pImsRejTot),
            eligible_pending_review_itc: (0, money_1.fromPaise)(pendP),
            claimed_by_period,
            reversed_itc: (0, money_1.fromPaise)(revTot),
            reclaimed_itc: (0, money_1.fromPaise)(reclTot),
            remaining_unclaimed_itc: (0, money_1.fromPaise)(remainingUnclaimedP),
            input_gst_ledger_balance: (0, money_1.fromPaise)(closingLedger.total),
            ledger_vs_claimed_difference: (0, money_1.fromPaise)(diffP),
            bridge,
            discrepancies,
        };
    }
}
exports.Gstr2bDal = Gstr2bDal;
