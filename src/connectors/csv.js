// Minimal RFC-4180 CSV reader.
//
// vAuto and DealerVault exports both contain quoted fields with embedded commas
// (dealer names, trim strings) and the occasional embedded newline in a comment
// column, so a naive split(',') corrupts rows. No dependency needed for this.

import { readFile } from 'node:fs/promises';

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  // Strip a UTF-8 BOM — Excel puts one on every export and it poisons the first header.
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Header-keyed objects. Headers are normalized so "Days In Stock" -> "daysinstock". */
export function parseCsvObjects(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  return rows.slice(1).map((r) => {
    const o = {};
    headers.forEach((h, i) => { o[h] = (r[i] ?? '').trim(); });
    return o;
  });
}

export async function readCsvFile(path) {
  return parseCsvObjects(await readFile(path, 'utf8'));
}

/** "$12,345.00" / "(1,234)" / "" -> number | null. Accounting negatives included. */
export function toNumber(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s);
  const n = Number(s.replace(/[()$,%\s]/g, ''));
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** Accepts MM/DD/YYYY, M/D/YY, and ISO. Returns YYYY-MM-DD or null. */
export function toDate(value) {
  if (!value) return null;
  const s = String(value).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    let [, mm, dd, yy] = m;
    if (yy.length === 2) yy = String(2000 + Number(yy));
    return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** Finds the first present key from a list of aliases — export headers drift. */
export const pick = (row, ...aliases) => {
  for (const a of aliases) if (row[a] !== undefined && row[a] !== '') return row[a];
  return null;
};
