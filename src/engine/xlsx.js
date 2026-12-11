// Minimal .xlsx reader: enough to read the cell values (including the cached
// results of formulas) from every worksheet in a workbook. Claims and BoQs
// arrive as Excel files, and a small reader keeps the Forge bundle light.

import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_XML_CHARS = 40 * 1024 * 1024;
const MAX_ROWS = 5000;
const MAX_COLS = 60;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  trimValues: false,
  isArray: (name) => ['sheet', 'Relationship', 'row', 'c', 'si', 'r'].includes(name),
});

const text = (node) => {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  if (typeof node === 'object') {
    if ('#text' in node) return String(node['#text']);
    if ('t' in node) return text(node.t);
  }
  return '';
};

function columnIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

async function readXml(zip, path) {
  const file = zip.file(path);
  if (!file) return null;
  const xml = await file.async('string');
  if (xml.length > MAX_XML_CHARS) throw new Error('The spreadsheet is too large to check here.');
  return parser.parse(xml);
}

function resolveTarget(target) {
  const clean = target.replace(/^\/+/, '');
  return clean.startsWith('xl/') ? clean : `xl/${clean}`;
}

/**
 * @param {ArrayBuffer|Uint8Array|Buffer} data
 * @returns {Promise<Array<{name: string, grid: string[][]}>>}
 */
export async function readXlsx(data) {
  const size = data.byteLength ?? data.length;
  if (size > MAX_FILE_BYTES) throw new Error('The spreadsheet is larger than 10 MB.');
  let zip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new Error('This file is not a readable .xlsx workbook. Save it from Excel as .xlsx or export it as CSV.');
  }
  const workbook = await readXml(zip, 'xl/workbook.xml');
  if (!workbook) throw new Error('This file is not a readable .xlsx workbook.');
  const rels = (await readXml(zip, 'xl/_rels/workbook.xml.rels'))?.Relationships?.Relationship ?? [];
  const targets = new Map(rels.map((r) => [r['@_Id'], resolveTarget(r['@_Target'])]));
  const shared = ((await readXml(zip, 'xl/sharedStrings.xml'))?.sst?.si ?? []).map((si) => (si.r ? si.r.map((run) => text(run.t)).join('') : text(si.t)));

  const sheets = [];
  for (const sheet of workbook.workbook?.sheets?.sheet ?? []) {
    if (sheet['@_state'] === 'hidden' || sheet['@_state'] === 'veryHidden') continue;
    const path = targets.get(sheet['@_r:id']);
    if (!path) continue;
    const doc = await readXml(zip, path);
    const rows = doc?.worksheet?.sheetData?.row ?? [];
    const grid = [];
    for (const row of rows.slice(0, MAX_ROWS)) {
      const rowIndex = Number(row['@_r'] ?? grid.length + 1) - 1;
      const out = [];
      for (const c of row.c ?? []) {
        const col = c['@_r'] ? columnIndex(c['@_r']) : out.length;
        if (col >= MAX_COLS) continue;
        const type = c['@_t'];
        let value;
        if (type === 's') value = shared[Number(text(c.v))] ?? '';
        else if (type === 'inlineStr') value = text(c.is);
        else if (type === 'b') value = text(c.v) === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'e') value = '';
        else value = text(c.v);
        out[col] = value;
      }
      grid[rowIndex] = Array.from(out, (v) => (v ?? '').trim());
    }
    const compact = Array.from(grid, (r) => r ?? []).filter((r) => r.some((v) => v !== ''));
    sheets.push({ name: String(sheet['@_name'] ?? `Sheet${sheets.length + 1}`), grid: compact });
  }
  if (sheets.length === 0) throw new Error('The workbook has no visible worksheets.');
  return sheets;
}
