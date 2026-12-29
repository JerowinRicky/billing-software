"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.queryAll = queryAll;
exports.queryOne = queryOne;
exports.lastInsertId = lastInsertId;
exports.runInTransaction = runInTransaction;
function queryAll(db, sql, params = []) {
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
        rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
}
function queryOne(db, sql, params = []) {
    return queryAll(db, sql, params)[0];
}
function lastInsertId(db) {
    const row = queryOne(db, 'SELECT last_insert_rowid() AS id');
    return row ? Number(row.id) : 0;
}
function runInTransaction(db, fn) {
    db.run('BEGIN TRANSACTION;');
    try {
        const result = fn();
        db.run('COMMIT;');
        return result;
    }
    catch (err) {
        db.run('ROLLBACK;');
        throw err;
    }
}
