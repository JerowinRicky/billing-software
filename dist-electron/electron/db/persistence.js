"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifySqliteIntegrity = verifySqliteIntegrity;
exports.atomicSaveDb = atomicSaveDb;
exports.loadDbWithRecovery = loadDbWithRecovery;
const node_fs_1 = __importDefault(require("node:fs"));
const DEFAULT_FS_OPS = {
    openSync: node_fs_1.default.openSync,
    writeSync: node_fs_1.default.writeSync,
    fsyncSync: node_fs_1.default.fsyncSync,
    closeSync: node_fs_1.default.closeSync,
    statSync: node_fs_1.default.statSync,
    existsSync: node_fs_1.default.existsSync,
    copyFileSync: node_fs_1.default.copyFileSync,
    renameSync: node_fs_1.default.renameSync,
};
function sleepSync(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        // Short bounded wait for transient Windows file locks during renameSync
    }
}
function verifySqliteIntegrity(db) {
    try {
        const stmt = db.prepare('PRAGMA integrity_check;');
        const hasRow = stmt.step();
        const row = hasRow ? stmt.getAsObject() : undefined;
        stmt.free();
        return row?.integrity_check === 'ok';
    }
    catch {
        return false;
    }
}
function atomicSaveDb(db, filePath, fsOps = DEFAULT_FS_OPS) {
    const buf = Buffer.from(db.export());
    const tmpPath = `${filePath}.tmp`;
    const bakPath = `${filePath}.bak`;
    const fd = fsOps.openSync(tmpPath, 'w');
    try {
        fsOps.writeSync(fd, buf, 0, buf.length, 0);
        fsOps.fsyncSync(fd);
    }
    finally {
        fsOps.closeSync(fd);
    }
    const stat = fsOps.statSync(tmpPath);
    if (stat.size <= 0) {
        throw new Error(`Atomic write validation failed: empty temp file ${tmpPath}`);
    }
    if (fsOps.existsSync(filePath)) {
        fsOps.copyFileSync(filePath, bakPath);
    }
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            fsOps.renameSync(tmpPath, filePath);
            return;
        }
        catch (err) {
            lastErr = err;
            const code = err?.code;
            if ((code === 'EPERM' || code === 'EBUSY') && attempt < 2) {
                sleepSync(50);
                continue;
            }
            throw err;
        }
    }
    throw lastErr;
}
function loadDbWithRecovery(sqlJs, filePath) {
    const candidates = [filePath, `${filePath}.bak`, `${filePath}.tmp`];
    for (const candidate of candidates) {
        if (!node_fs_1.default.existsSync(candidate))
            continue;
        try {
            const buf = node_fs_1.default.readFileSync(candidate);
            if (buf.length === 0)
                continue;
            const db = new sqlJs.Database(buf);
            if (verifySqliteIntegrity(db)) {
                if (candidate !== filePath) {
                    atomicSaveDb(db, filePath);
                    return { db, recoveredFrom: candidate };
                }
                return { db, recoveredFrom: null };
            }
            db.close();
        }
        catch {
            // Try next recovery candidate
        }
    }
    return { db: new sqlJs.Database(), recoveredFrom: null };
}
