// Turns a grid of cells (from CSV or a spreadsheet) into BoQ items or claim
// lines. Real BoQs and claims put title rows above the header and use many
// spellings for the same column, so the header is found by scoring rows.

import { parseNumber } from './numbers.js';

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export const BOQ_COLUMNS = {
  bill: ['bill', 'billno', 'billnumber', 'section', 'sectionno'],
  item: ['item', 'itemno', 'itemref', 'ref', 'code', 'itemcode', 'sn', 'sno', 'no'],
  description: ['description', 'desc', 'particulars', 'descriptionofwork', 'workdescription', 'details'],
  unit: ['unit', 'units', 'uom', 'unitofmeasure'],
  qty: ['qty', 'quantity', 'boqqty', 'contractqty', 'quantities'],
  rate: ['rate', 'unitrate', 'boqrate', 'contractrate', 'rateperunit'],
  amount: ['amount', 'total', 'value', 'contractamount', 'boqamount'],
  ref: ['variationref', 'voref', 'instruction', 'instructionref', 'approvalref', 'siref', 'variationno', 'vono'],
};

export const CLAIM_COLUMNS = {
  bill: BOQ_COLUMNS.bill,
  item: BOQ_COLUMNS.item,
  description: BOQ_COLUMNS.description,
  unit: BOQ_COLUMNS.unit,
  boqQty: ['boqqty', 'contractqty', 'billqty', 'billedqty'],
  rate: BOQ_COLUMNS.rate,
  prevQty: ['previousqty', 'prevqty', 'previous', 'qtyprevious', 'previousquantity', 'qtypreviouslyclaimed', 'previouslyclaimed', 'previouscumulative', 'prevcumqty'],
  thisQty: ['thisqty', 'thisperiod', 'currentqty', 'qtythisperiod', 'thisperiodqty', 'currentperiod', 'qtythisclaim', 'thisclaim'],
  cumQty: ['cumulativeqty', 'cumqty', 'qtytodate', 'todateqty', 'cumulative', 'totalqtytodate', 'cumulativequantity', 'quantitytodate', 'qtydone', 'executedqty'],
  amount: ['amount', 'cumulativeamount', 'amounttodate', 'valuetodate', 'value', 'cumamount', 'totalamount', 'total'],
  thisAmount: ['thisamount', 'periodamount', 'amountthisperiod', 'thisperiodamount', 'currentamount', 'valuethisperiod'],
  qty: ['qty', 'quantity'],
};

function matchHeader(row, columns) {
  const mapping = {};
  row.forEach((cell, index) => {
    const key = norm(cell);
    if (!key) return;
    for (const [field, aliases] of Object.entries(columns)) {
      if (mapping[field] === undefined && aliases.includes(key)) {
        mapping[field] = index;
        return;
      }
    }
  });
  return mapping;
}

/** Finds the header row in the first 25 rows. */
export function findHeader(grid, columns, required) {
  let best = null;
  const limit = Math.min(grid.length, 25);
  for (let r = 0; r < limit; r += 1) {
    const mapping = matchHeader(grid[r], columns);
    const score = Object.keys(mapping).length;
    if (required.every((f) => f.split('|').some((alt) => mapping[alt] !== undefined)) && (!best || score > best.score)) {
      best = { rowIndex: r, mapping, score };
    }
  }
  return best;
}

const cell = (row, mapping, field) => (mapping[field] === undefined ? '' : (row[mapping[field]] ?? ''));

function numberCell(row, mapping, field, rowNumber, problems) {
  const raw = cell(row, mapping, field);
  const n = parseNumber(raw);
  if (Number.isNaN(n)) {
    problems.push({ row: rowNumber, message: `"${String(raw).slice(0, 40)}" in the ${field} column is not a number.` });
    return null;
  }
  return n;
}

export const itemKey = (bill, item) => {
  const i = String(item ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  const b = String(bill ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  return b ? `${b}/${i}` : i;
};

const UNIT_ALIASES = [
  [/^(m2|m²|sqm|sq\.?m|squaremetres?|squaremeters?|sm)$/, 'm2'],
  [/^(m3|m³|cum|cu\.?m|cubicmetres?|cubicmeters?)$/, 'm3'],
  [/^(m|lm|l\.?m|rm|r\.?m|linearmetres?|metres?|meters?|lin\.?m)$/, 'm'],
  [/^(nr|no|nos|no\.|number|each|ea|pcs|pc|piece|pieces|unit|units)$/, 'nr'],
  [/^(kg|kgs|kilogram|kilograms)$/, 'kg'],
  [/^(t|tonne|tonnes|ton|tons|mt)$/, 't'],
  [/^(sum|ls|l\.?s|lumpsum|item|it|ps|p\.?s|pc|prov|provsum|provisionalsum)$/, 'sum'],
  [/^(day|days)$/, 'day'],
  [/^(hr|hrs|hour|hours)$/, 'hr'],
  [/^(l|ltr|litre|litres|liter|liters)$/, 'l'],
];

export function normalizeUnit(unit) {
  const u = String(unit ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!u) return '';
  for (const [pattern, canonical] of UNIT_ALIASES) if (pattern.test(u)) return canonical;
  return u;
}

export const isSumItem = (unit, description = '') =>
  normalizeUnit(unit) === 'sum' || /provisional sum|prime cost|p\.?c\.? sum/i.test(description);

export const isProvisional = (unit, description = '') =>
  /^(ps|p\.?s|prov|provsum|provisionalsum)$/i.test(String(unit ?? '').replace(/\s+/g, '')) ||
  /provisional sum|prime cost|p\.?c\.? sum|contingenc/i.test(description);

/**
 * Parse a bill of quantities (or a list of approved variations, which uses
 * the same columns plus a variation reference).
 */
export function parseBoq(grid, { source = 'boq' } = {}) {
  const header = findHeader(grid, BOQ_COLUMNS, ['item', 'rate']);
  if (!header) {
    throw new Error('Could not find the header row. A BoQ needs at least an Item column and a Rate column.');
  }
  const { mapping, rowIndex } = header;
  const items = [];
  const problems = [];
  const seen = new Map();
  for (let r = rowIndex + 1; r < grid.length; r += 1) {
    const row = grid[r];
    const rowNumber = r + 1;
    const item = cell(row, mapping, 'item');
    const description = cell(row, mapping, 'description');
    const rate = numberCell(row, mapping, 'rate', rowNumber, problems);
    if (!item || rate === null) {
      // Bill headings ("BILL NO. 2: SUBSTRUCTURE") and collection rows have no rate.
      continue;
    }
    const bill = mapping.bill !== undefined ? cell(row, mapping, 'bill') : '';
    const key = itemKey(bill, item);
    const qty = numberCell(row, mapping, 'qty', rowNumber, problems);
    const amount = numberCell(row, mapping, 'amount', rowNumber, problems);
    const unit = cell(row, mapping, 'unit');
    if (seen.has(key)) {
      problems.push({
        row: rowNumber,
        message: `Item ${item} appears twice (rows ${seen.get(key)} and ${rowNumber}). Add a Bill column or make item references unique.`,
      });
      continue;
    }
    seen.set(key, rowNumber);
    items.push({
      key,
      bill,
      item: String(item).trim(),
      description,
      unit,
      qty,
      rate,
      amount: amount ?? (qty !== null ? Math.round(qty * rate * 100) / 100 : null),
      source,
      ref: cell(row, mapping, 'ref') || null,
      sum: isSumItem(unit, description),
      provisional: isProvisional(unit, description),
      row: rowNumber,
    });
  }
  if (items.length === 0) problems.push({ row: rowIndex + 1, message: 'No priced items were found under the header row.' });
  return { items, problems, headerRow: rowIndex + 1 };
}

const SUMMARY_PATTERNS = [
  ['amountDue', /amount\s+due|net\s+(amount|payment|due)|due\s+(this|for)|total\s+due|payable|amount\s+claimed\s+this/i],
  ['materialsOnSite', /materials?\s+(on|at)\s+site|\bm\.?o\.?s\b|unfixed materials/i],
  ['retention', /retention/i],
  ['advanceRecovery', /advance|mobili[sz]ation/i],
  ['previousCertificates', /previous(ly)?\s+(certificates?|certified|payments?|paid|valuations?)|less\s+previous/i],
  ['vat', /\bv\.?a\.?t\b|value added tax/i],
  ['wht', /withholding|\bw\.?h\.?t\b/i],
  ['workValue', /value\s+of\s+work|work\s+(executed|done|completed)|total\s+(value\s+of\s+)?works?\b|measured\s+work/i],
  ['grossValuation', /gross|total\s+valuation|valuation\s+to\s+date|sub-?\s*total|total\s+to\s+date|^\s*(grand\s+)?total\s*$/i],
];

function summaryKind(text) {
  for (const [kind, pattern] of SUMMARY_PATTERNS) if (pattern.test(text)) return kind;
  return null;
}

function lastNumber(row) {
  for (let i = row.length - 1; i >= 0; i -= 1) {
    const n = parseNumber(row[i]);
    if (n !== null && !Number.isNaN(n)) return n;
  }
  return null;
}

/**
 * Parse a contractor's interim payment application: measured lines plus the
 * summary rows under them (materials on site, retention, previous
 * certificates, amount due).
 */
export function parseClaim(grid) {
  const header = findHeader(grid, CLAIM_COLUMNS, ['item', 'cumQty|thisQty|qty|amount']);
  if (!header) {
    throw new Error('Could not find the header row. A claim needs an Item column and a quantity or amount column (for example "Qty to date").');
  }
  const mapping = { ...header.mapping };
  // A bare "Qty" means the quantity done to date when no cumulative column exists,
  // and the contract quantity when one does.
  if (mapping.qty !== undefined) {
    if (mapping.cumQty === undefined && mapping.thisQty === undefined) mapping.cumQty = mapping.qty;
    else if (mapping.boqQty === undefined) mapping.boqQty = mapping.qty;
  }
  const lines = [];
  const summary = {};
  const problems = [];
  for (let r = header.rowIndex + 1; r < grid.length; r += 1) {
    const row = grid[r];
    const rowNumber = r + 1;
    const item = cell(row, mapping, 'item');
    const description = cell(row, mapping, 'description');
    if (!item) {
      const label = description || row.find((c) => c && Number.isNaN(parseNumber(c))) || '';
      const kind = summaryKind(label);
      const value = mapping.amount !== undefined ? parseNumber(cell(row, mapping, 'amount')) : null;
      const amount = value !== null && !Number.isNaN(value) ? value : lastNumber(row);
      if (kind && amount !== null && summary[kind] === undefined) {
        summary[kind] = { amount: Math.abs(amount), label, row: rowNumber };
      }
      continue;
    }
    const kindFromItem = summaryKind(item);
    if (kindFromItem && !/\d/.test(item)) {
      const amount = lastNumber(row);
      if (amount !== null && summary[kindFromItem] === undefined) summary[kindFromItem] = { amount: Math.abs(amount), label: item, row: rowNumber };
      continue;
    }
    const line = {
      key: itemKey(mapping.bill !== undefined ? cell(row, mapping, 'bill') : '', item),
      item: String(item).trim(),
      description,
      unit: cell(row, mapping, 'unit'),
      boqQty: numberCell(row, mapping, 'boqQty', rowNumber, problems),
      rate: numberCell(row, mapping, 'rate', rowNumber, problems),
      prevQty: numberCell(row, mapping, 'prevQty', rowNumber, problems),
      thisQty: numberCell(row, mapping, 'thisQty', rowNumber, problems),
      cumQty: numberCell(row, mapping, 'cumQty', rowNumber, problems),
      amount: numberCell(row, mapping, 'amount', rowNumber, problems),
      thisAmount: numberCell(row, mapping, 'thisAmount', rowNumber, problems),
      row: rowNumber,
    };
    const hasNumbers = ['rate', 'prevQty', 'thisQty', 'cumQty', 'amount', 'thisAmount'].some((f) => line[f] !== null);
    if (hasNumbers) lines.push(line);
  }
  if (lines.length === 0) problems.push({ row: header.rowIndex + 1, message: 'No claimed lines were found under the header row.' });
  return { lines, summary, problems, headerRow: header.rowIndex + 1 };
}

/** Summary rows found anywhere in a grid, for workbooks with a separate summary sheet. */
export function scanSummary(grid) {
  const found = {};
  grid.forEach((row, r) => {
    const label = row.find((c) => c && Number.isNaN(parseNumber(c))) ?? '';
    const kind = summaryKind(label);
    const amount = lastNumber(row);
    if (kind && amount !== null && found[kind] === undefined) found[kind] = { amount: Math.abs(amount), label, row: r + 1 };
  });
  return found;
}

/** Pick the worksheet that holds the measured lines; take summary rows from the others. */
export function parseClaimSheets(sheets) {
  let best = null;
  const errors = [];
  for (const sheet of sheets) {
    try {
      const parsed = parseClaim(sheet.grid);
      if (!best || parsed.lines.length > best.parsed.lines.length) best = { sheet, parsed };
    } catch (e) {
      errors.push(`${sheet.name}: ${e.message}`);
    }
  }
  if (!best || best.parsed.lines.length === 0) {
    throw new Error(errors[0]?.replace(/^[^:]+: /, '') ?? 'No claimed lines were found in the workbook.');
  }
  const summary = { ...best.parsed.summary };
  for (const sheet of sheets) {
    if (sheet === best.sheet) continue;
    for (const [kind, value] of Object.entries(scanSummary(sheet.grid))) {
      if (summary[kind] === undefined) summary[kind] = { ...value, label: `${value.label} (${sheet.name})` };
    }
  }
  return { ...best.parsed, summary, sheet: best.sheet.name };
}

/** Read every worksheet that has a BoQ header; bills split across sheets are joined. */
export function parseBoqSheets(sheets, options) {
  const items = [];
  const problems = [];
  const seen = new Map();
  let found = 0;
  for (const sheet of sheets) {
    let parsed;
    try {
      parsed = parseBoq(sheet.grid, options);
    } catch {
      continue;
    }
    found += 1;
    for (const p of parsed.problems) problems.push({ ...p, sheet: sheet.name });
    for (const item of parsed.items) {
      if (seen.has(item.key)) {
        problems.push({ sheet: sheet.name, row: item.row, message: `Item ${item.item} is also on sheet ${seen.get(item.key)}. Add a Bill column or make item references unique.` });
        continue;
      }
      seen.set(item.key, sheet.name);
      items.push({ ...item, sheet: sheet.name });
    }
  }
  if (found === 0) throw new Error('Could not find a BoQ header on any sheet. A BoQ needs at least an Item column and a Rate column.');
  return { items, problems };
}
