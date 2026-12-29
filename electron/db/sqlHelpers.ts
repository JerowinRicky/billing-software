import type { Database as SqlJsDatabase } from 'sql.js';

export type SqlParam = string | number | null | Uint8Array;

export function queryAll<T>(db: SqlJsDatabase, sql: string, params: SqlParam[] = []): T[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as T);
  }
  stmt.free();
  return rows;
}

export function queryOne<T>(
  db: SqlJsDatabase,
  sql: string,
  params: SqlParam[] = []
): T | undefined {
  return queryAll<T>(db, sql, params)[0];
}

export function lastInsertId(db: SqlJsDatabase): number {
  const row = queryOne<{ id: number }>(db, 'SELECT last_insert_rowid() AS id');
  return row ? Number(row.id) : 0;
}

export function runInTransaction<T>(db: SqlJsDatabase, fn: () => T): T {
  db.run('BEGIN TRANSACTION;');
  try {
    const result = fn();
    db.run('COMMIT;');
    return result;
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}
