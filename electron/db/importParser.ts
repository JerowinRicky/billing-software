import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { ImportParsedFile } from '../../shared/types';

export const IMPORT_LIMITS = {
  MAX_FILE_BYTES: 25 * 1024 * 1024, // 25 MB compressed/raw file limit
  MAX_UNCOMPRESSED_ENTRY_BYTES: 20 * 1024 * 1024, // 20 MB per XML entry
  MAX_TOTAL_UNCOMPRESSED_BYTES: 50 * 1024 * 1024, // 50 MB total across workbook entries
  MAX_ZIP_ENTRIES: 250,
  MAX_COMPRESSION_RATIO: 100, // Reject >100:1 compression ratio (ZIP bomb guard)
  MAX_WORKSHEETS: 50,
  MAX_ROWS: 50_000,
  MAX_COLS: 200,
  MAX_CELL_CHARS: 32_767,
} as const;

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function rejectUnsafeXml(xml: string, entryName: string): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new Error(`Unsafe XML construct (DOCTYPE/ENTITY) rejected in ${entryName}.`);
  }
}

export function parseCsvText(rawText: string): string[][] {
  const text = stripBom(rawText);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (field.length < IMPORT_LIMITS.MAX_CELL_CHARS) {
          field += ch;
        } else {
          throw new Error(`Cell value exceeds maximum length of ${IMPORT_LIMITS.MAX_CELL_CHARS} characters.`);
        }
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      if (row.length >= IMPORT_LIMITS.MAX_COLS) {
        throw new Error(`Row exceeds maximum column limit of ${IMPORT_LIMITS.MAX_COLS}.`);
      }
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      if (row.length >= IMPORT_LIMITS.MAX_COLS) {
        throw new Error(`Row exceeds maximum column limit of ${IMPORT_LIMITS.MAX_COLS}.`);
      }
      row.push(field);
      rows.push(row);
      if (rows.length > IMPORT_LIMITS.MAX_ROWS + 1) {
        throw new Error(`File exceeds maximum row limit of ${IMPORT_LIMITS.MAX_ROWS}.`);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      if (row.length >= IMPORT_LIMITS.MAX_COLS) {
        throw new Error(`Row exceeds maximum column limit of ${IMPORT_LIMITS.MAX_COLS}.`);
      }
      row.push(field);
      rows.push(row);
      if (rows.length > IMPORT_LIMITS.MAX_ROWS + 1) {
        throw new Error(`File exceeds maximum row limit of ${IMPORT_LIMITS.MAX_ROWS}.`);
      }
      row = [];
      field = '';
    } else {
      if (field.length < IMPORT_LIMITS.MAX_CELL_CHARS) {
        field += ch;
      } else {
        throw new Error(`Cell value exceeds maximum length of ${IMPORT_LIMITS.MAX_CELL_CHARS} characters.`);
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    if (row.length >= IMPORT_LIMITS.MAX_COLS) {
      throw new Error(`Row exceeds maximum column limit of ${IMPORT_LIMITS.MAX_COLS}.`);
    }
    row.push(field);
    rows.push(row);
    if (rows.length > IMPORT_LIMITS.MAX_ROWS + 1) {
      throw new Error(`File exceeds maximum row limit of ${IMPORT_LIMITS.MAX_ROWS}.`);
    }
  }
  return rows;
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function readZipCentralDirectory(buf: Buffer): Map<string, ZipEntry> {
  // Locate End of Central Directory (EOCD: 0x06054b50) from end
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Failed to parse Excel (.xlsx) file: invalid ZIP archive.');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  if (totalEntries > IMPORT_LIMITS.MAX_ZIP_ENTRIES) {
    throw new Error(`XLSX archive exceeds maximum entry limit (${IMPORT_LIMITS.MAX_ZIP_ENTRIES}).`);
  }
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > buf.length) {
    throw new Error('Failed to parse Excel (.xlsx) file: corrupted central directory.');
  }

  const entries = new Map<string, ZipEntry>();
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Failed to parse Excel (.xlsx) file: malformed ZIP central directory entry.');
    }
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    const normName = rawName.replace(/\\/g, '/');
    if (normName.startsWith('/') || normName.includes('..')) {
      throw new Error(`Unsafe archive entry path rejected: ${rawName}`);
    }
    if (uncompressedSize > IMPORT_LIMITS.MAX_UNCOMPRESSED_ENTRY_BYTES) {
      throw new Error(`XLSX entry "${normName}" exceeds maximum uncompressed size limit.`);
    }
    if (compressedSize > 0 && uncompressedSize / compressedSize > IMPORT_LIMITS.MAX_COMPRESSION_RATIO) {
      throw new Error(`XLSX entry "${normName}" rejected: suspicious compression ratio (ZIP bomb protection).`);
    }
    entries.set(normName, { name: normName, method, compressedSize, uncompressedSize, localHeaderOffset });
  }
  return entries;
}

function extractZipEntry(buf: Buffer, entry: ZipEntry, totalReadState: { totalBytes: number }): string {
  const off = entry.localHeaderOffset;
  if (off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) {
    throw new Error(`Malformed ZIP local header for "${entry.name}".`);
  }
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new Error(`Truncated ZIP entry data for "${entry.name}".`);
  }
  const slice = buf.subarray(dataStart, dataEnd);

  let outBuf: Buffer;
  if (entry.method === 0) {
    outBuf = slice;
  } else if (entry.method === 8) {
    try {
      outBuf = zlib.inflateRawSync(slice, { maxOutputLength: IMPORT_LIMITS.MAX_UNCOMPRESSED_ENTRY_BYTES });
    } catch {
      throw new Error(`XLSX decompression failed or exceeded safety limit on "${entry.name}".`);
    }
  } else {
    throw new Error(`Unsupported ZIP compression method (${entry.method}) in "${entry.name}".`);
  }

  if (entry.compressedSize > 0 && outBuf.length / entry.compressedSize > IMPORT_LIMITS.MAX_COMPRESSION_RATIO) {
    throw new Error(`XLSX entry "${entry.name}" rejected: decompressed ratio exceeded safety limit.`);
  }
  totalReadState.totalBytes += outBuf.length;
  if (totalReadState.totalBytes > IMPORT_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES) {
    throw new Error('XLSX archive exceeds maximum total uncompressed size limit.');
  }

  const xml = outBuf.toString('utf8');
  rejectUnsafeXml(xml, entry.name);
  return xml;
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRegex.exec(xml)) !== null) {
    const inner = m[1];
    let text = '';
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRegex.exec(inner)) !== null) {
      text += decodeXmlEntities(tm[1]);
    }
    strings.push(text.slice(0, IMPORT_LIMITS.MAX_CELL_CHARS));
  }
  return strings;
}

function parseWorksheetXml(xml: string, sharedStrings: string[]): string[][] {
  // Reject external links / hyperlinks / external workbook references in formulas
  const rowMatches = xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g);
  const grid: string[][] = [];

  for (const rm of rowMatches) {
    if (grid.length > IMPORT_LIMITS.MAX_ROWS) {
      throw new Error(`Worksheet exceeds maximum row limit of ${IMPORT_LIMITS.MAX_ROWS}.`);
    }
    const rowInner = rm[1];
    const rowCells: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let cm: RegExpExecArray | null;
    let fallbackCol = 0;

    while ((cm = cellRegex.exec(rowInner)) !== null) {
      const attrs = cm[1];
      const cellInner = cm[2];

      const refMatch = /\br="([A-Za-z]+\d+)"/.exec(attrs);
      const colIdx = refMatch ? colRefToIndex(refMatch[1]) : fallbackCol;
      fallbackCol = colIdx + 1;

      if (colIdx >= IMPORT_LIMITS.MAX_COLS) {
        throw new Error(`Worksheet exceeds maximum column limit of ${IMPORT_LIMITS.MAX_COLS}.`);
      }

      // Reject formulas referencing external workbooks or external URIs
      const formulaMatch = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(cellInner);
      if (formulaMatch) {
        const formulaText = decodeXmlEntities(formulaMatch[1]);
        if (/\[.*\]|https?:\/\/|file:\/\//i.test(formulaText)) {
          throw new Error('External workbook or URL formula reference rejected for security.');
        }
      }

      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const cellType = typeMatch ? typeMatch[1] : '';
      let val = '';

      if (cellType === 'inlineStr') {
        const tMatch = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(cellInner);
        val = tMatch ? decodeXmlEntities(tMatch[1]) : '';
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cellInner);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const sIdx = Number(rawV);
          val = Number.isInteger(sIdx) && sIdx >= 0 && sIdx < sharedStrings.length ? sharedStrings[sIdx] : '';
        } else if (cellType === 'b') {
          val = rawV === '1' ? 'TRUE' : 'FALSE';
        } else if (cellType === 'e') {
          val = '';
        } else {
          val = rawV;
        }
      }

      if (val.length > IMPORT_LIMITS.MAX_CELL_CHARS) {
        throw new Error(`Cell value exceeds maximum length of ${IMPORT_LIMITS.MAX_CELL_CHARS} characters.`);
      }
      while (rowCells.length <= colIdx) rowCells.push('');
      rowCells[colIdx] = val;
    }

    if (rowCells.some((c) => c.trim() !== '')) {
      grid.push(rowCells);
    }
  }
  return grid;
}

function normalizeGrid(grid: string[][], filePath: string, format: 'csv' | 'xlsx'): ImportParsedFile {
  const nonEmpty = grid.filter((r) => r.some((c) => c.trim() !== ''));
  if (nonEmpty.length === 0) {
    throw new Error('The selected file is empty.');
  }
  if (nonEmpty.length > IMPORT_LIMITS.MAX_ROWS + 1) {
    throw new Error(`File exceeds maximum row limit of ${IMPORT_LIMITS.MAX_ROWS}.`);
  }

  const rawHeaders = nonEmpty[0].map((h, idx) => h.trim() || `Column_${idx + 1}`);
  const seen = new Map<string, number>();
  const duplicateHeaders: string[] = [];
  const headers = rawHeaders.map((h) => {
    const key = h.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count > 1) {
      duplicateHeaders.push(h);
      return `${h} (${count})`;
    }
    return h;
  });

  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < nonEmpty.length; i++) {
    const vals = nonEmpty[i];
    if (!vals.some((v) => v.trim() !== '')) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = (vals[c] ?? '').trim();
    }
    rows.push(obj);
  }

  if (rows.length === 0) {
    throw new Error('The selected file contains headers but no data rows.');
  }

  return {
    filePath,
    fileName: path.basename(filePath),
    format,
    headers,
    duplicateHeaders,
    rows,
    totalRows: rows.length,
  };
}

export async function parseImportFile(filePath: string): Promise<ImportParsedFile> {
  if (!fs.existsSync(filePath)) {
    throw new Error('Selected file does not exist.');
  }
  const stat = fs.statSync(filePath);
  if (stat.size === 0) {
    throw new Error('Selected file is empty.');
  }
  if (stat.size > IMPORT_LIMITS.MAX_FILE_BYTES) {
    throw new Error('Selected file exceeds the 25 MB import size limit.');
  }

  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    const raw = fs.readFileSync(filePath, 'utf8');
    const grid = parseCsvText(raw);
    return normalizeGrid(grid, filePath, 'csv');
  }

  if (ext === '.xlsx') {
    const buf = fs.readFileSync(filePath);
    const entries = readZipCentralDirectory(buf);
    const totalReadState = { totalBytes: 0 };

    // Reject macro-enabled or external-link-bearing parts
    for (const key of entries.keys()) {
      if (key.endsWith('vbaProject.bin') || key.startsWith('xl/externalLinks/')) {
        throw new Error(`Unsafe workbook content rejected (${key}).`);
      }
    }

    const sheetKeys = Array.from(entries.keys())
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (sheetKeys.length === 0) {
      throw new Error('Excel workbook contains no worksheets.');
    }
    if (sheetKeys.length > IMPORT_LIMITS.MAX_WORKSHEETS) {
      throw new Error(`Excel workbook exceeds maximum worksheet limit (${IMPORT_LIMITS.MAX_WORKSHEETS}).`);
    }

    const sharedEntry = entries.get('xl/sharedStrings.xml');
    const sharedStrings = sharedEntry ? parseSharedStrings(extractZipEntry(buf, sharedEntry, totalReadState)) : [];
    const sheetXml = extractZipEntry(buf, entries.get(sheetKeys[0])!, totalReadState);
    const grid = parseWorksheetXml(sheetXml, sharedStrings);
    return normalizeGrid(grid, filePath, 'xlsx');
  }

  throw new Error('Unsupported file format. Please select a .csv or .xlsx file.');
}
