import fs from 'node:fs';
import type { Database as SqlJsDatabase, SqlJsStatic } from 'sql.js';

export interface PersistenceFsOps {
  openSync: typeof fs.openSync;
  writeSync: typeof fs.writeSync;
  fsyncSync: typeof fs.fsyncSync;
  closeSync: typeof fs.closeSync;
  statSync: typeof fs.statSync;
  existsSync: typeof fs.existsSync;
  copyFileSync: typeof fs.copyFileSync;
  renameSync: typeof fs.renameSync;
}

const DEFAULT_FS_OPS: PersistenceFsOps = {
  openSync: fs.openSync,
  writeSync: fs.writeSync,
  fsyncSync: fs.fsyncSync,
  closeSync: fs.closeSync,
  statSync: fs.statSync,
  existsSync: fs.existsSync,
  copyFileSync: fs.copyFileSync,
  renameSync: fs.renameSync,
};

function sleepSync(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Short bounded wait for transient Windows file locks during renameSync
  }
}

export function verifySqliteIntegrity(db: SqlJsDatabase): boolean {
  try {
    const stmt = db.prepare('PRAGMA integrity_check;');
    const hasRow = stmt.step();
    const row = hasRow ? (stmt.getAsObject() as { integrity_check?: string }) : undefined;
    stmt.free();
    return row?.integrity_check === 'ok';
  } catch {
    return false;
  }
}

export function atomicSaveDb(
  db: SqlJsDatabase,
  filePath: string,
  fsOps: PersistenceFsOps = DEFAULT_FS_OPS
): void {
  const buf = Buffer.from(db.export());
  const tmpPath = `${filePath}.tmp`;
  const bakPath = `${filePath}.bak`;

  const fd = fsOps.openSync(tmpPath, 'w');
  try {
    fsOps.writeSync(fd, buf, 0, buf.length, 0);
    fsOps.fsyncSync(fd);
  } finally {
    fsOps.closeSync(fd);
  }

  const stat = fsOps.statSync(tmpPath);
  if (stat.size <= 0) {
    throw new Error(`Atomic write validation failed: empty temp file ${tmpPath}`);
  }

  if (fsOps.existsSync(filePath)) {
    fsOps.copyFileSync(filePath, bakPath);
  }

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fsOps.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === 'EPERM' || code === 'EBUSY') && attempt < 2) {
        sleepSync(50);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export function loadDbWithRecovery(
  sqlJs: SqlJsStatic,
  filePath: string
): { db: SqlJsDatabase; recoveredFrom: string | null } {
  const candidates = [filePath, `${filePath}.bak`, `${filePath}.tmp`];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const buf = fs.readFileSync(candidate);
      if (buf.length === 0) continue;
      const db = new sqlJs.Database(buf);
      if (verifySqliteIntegrity(db)) {
        if (candidate !== filePath) {
          atomicSaveDb(db, filePath);
          return { db, recoveredFrom: candidate };
        }
        return { db, recoveredFrom: null };
      }
      db.close();
    } catch {
      // Try next recovery candidate
    }
  }

  return { db: new sqlJs.Database(), recoveredFrom: null };
}
