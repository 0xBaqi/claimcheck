import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from '../src/engine/csv.js';
import { parseBoq, parseClaim } from '../src/engine/sheet.js';

export const SAMPLES = path.join(__dirname, '..', 'samples');
export const readSample = (name) => fs.readFileSync(path.join(SAMPLES, name));
export const sampleBoq = () => parseBoq(parseCsv(readSample('boq.csv').toString('utf8'))).items;
export const sampleVariations = () => parseBoq(parseCsv(readSample('variations.csv').toString('utf8')), { source: 'variation' }).items;
export const sampleClaim = (name) => parseClaim(parseCsv(readSample(name).toString('utf8')));
export const SAMPLE_SETTINGS = { advanceAmount: 28296225 };

/** Build a claim grid from rows of [item, rate, prev, this, cum, amount]. */
export function claimGrid(lines, summary = []) {
  return [
    ['Item', 'Description', 'Unit', 'Rate', 'Previous Qty', 'This Period Qty', 'Qty to Date', 'Amount to Date'],
    ...lines.map(([item, rate, prev, thisQty, cum, amount, unit = '']) => [item, `Work ${item}`, unit, String(rate ?? ''), String(prev ?? ''), String(thisQty ?? ''), String(cum ?? ''), String(amount ?? '')]),
    ...summary.map(([label, amount]) => ['', label, '', '', '', '', '', String(amount)]),
  ];
}

export const boqGrid = (items) => [
  ['Item', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
  ...items.map(([item, unit, qty, rate]) => [item, `Work ${item}`, unit, String(qty), String(rate), String(qty * rate)]),
];
