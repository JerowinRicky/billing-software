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
const txDepth = new WeakMap();
function runInTransaction(db, fn) {
    const depth = txDepth.get(db) ?? 0;
    if (depth === 0) {
        db.run('BEGIN TRANSACTION;');
        txDepth.set(db, 1);
        try {
            const result = fn();
            db.run('COMMIT;');
            return result;
        }
        catch (err) {
            db.run('ROLLBACK;');
            throw err;
        }
        finally {
            txDepth.delete(db);
        }
    }
    const sp = `sp_${depth}`;
    db.run(`SAVEPOINT ${sp};`);
    txDepth.set(db, depth + 1);
    try {
        const result = fn();
        db.run(`RELEASE SAVEPOINT ${sp};`);
        return result;
    }
    catch (err) {
        db.run(`ROLLBACK TO SAVEPOINT ${sp};`);
        db.run(`RELEASE SAVEPOINT ${sp};`);
        throw err;
    }
    finally {
        txDepth.set(db, depth);
    }
}
