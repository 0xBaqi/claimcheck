import { describe, it, expect } from 'vitest';
import { parseCsv } from '../src/engine/csv.js';
import { parseNumber } from '../src/engine/numbers.js';
import { parseBoq, parseClaim, normalizeUnit, parseClaimSheets, parseBoqSheets } from '../src/engine/sheet.js';
import { readTable } from '../src/engine/files.js';
import { readSample, sampleBoq, sampleClaim } from './helpers.js';

describe('parseNumber', () => {
  it.each([
    ['1,250.50', 1250.5],
    ['₦ 3,000', 3000],
    ['(450.00)', -450],
    ['-12', -12],
    ['', null],
    ['-', null],
    ['nil', null],
    ['7.5%', 7.5],
    [42, 42],
  ])('%s -> %s', (raw, expected) => expect(parseNumber(raw)).toBe(expected));
  it('returns NaN for text', () => expect(parseNumber('twelve')).toBeNaN());
});

describe('parseCsv', () => {
  it('handles quotes, embedded commas, newlines and a BOM', () => {
    const rows = parseCsv('﻿a,"b, c","say ""hi""\nthere"\r\n1,2,3\n\n');
    expect(rows).toEqual([['a', 'b, c', 'say "hi"\nthere'], ['1', '2', '3']]);
  });
  it('detects semicolons', () => expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]));
  it('rejects an unclosed quote', () => expect(() => parseCsv('a,"b\n1,2')).toThrow(/never closed/));
});

describe('parseBoq', () => {
  it('finds the header under title rows and skips bill headings', () => {
    const items = sampleBoq();
    expect(items).toHaveLength(24);
    expect(items[0]).toMatchObject({ key: '1A', unit: 'Item', qty: 1, rate: 4500000 });
    expect(items.find((i) => i.key === '7A')).toMatchObject({ provisional: true, sum: true });
    expect(items.reduce((s, i) => s + i.amount, 0)).toBeCloseTo(188641500, 2);
  });
  it('reports duplicate item references', () => {
    const { problems } = parseBoq([['Item', 'Rate'], ['A', '10'], ['A', '12']]);
    expect(problems[0].message).toMatch(/appears twice/);
  });
  it('uses a Bill column to tell repeated item letters apart', () => {
    const { items, problems } = parseBoq([['Bill', 'Item', 'Rate'], ['1', 'A', '10'], ['2', 'A', '12']]);
    expect(problems).toEqual([]);
    expect(items.map((i) => i.key)).toEqual(['1/A', '2/A']);
  });
  it('explains a missing header', () => expect(() => parseBoq([['foo', 'bar']])).toThrow(/Item column and a Rate column/));
  it('reports cells that are not numbers', () => {
    const { problems } = parseBoq([['Item', 'Qty', 'Rate'], ['A', 'lots', '10']]);
    expect(problems[0].message).toMatch(/not a number/);
  });
});

describe('parseClaim', () => {
  it('reads lines and the summary block', () => {
    const claim = sampleClaim('claim-ipc02.csv');
    expect(claim.lines).toHaveLength(16);
    expect(claim.lines.find((l) => l.key === '2H')).toMatchObject({ rate: 195000, prevQty: 0, thisQty: 60, cumQty: 60, amount: 11700000 });
    expect(claim.summary.materialsOnSite.amount).toBe(5200000);
    expect(claim.summary.retention.amount).toBe(1596637.5);
    expect(claim.summary.previousCertificates.amount).toBe(21943950);
    expect(claim.summary.amountDue.amount).toBe(37750287.5);
    expect(claim.summary.workValue.amount).toBe(63865500);
    expect(claim.summary.grossValuation.amount).toBe(69065500);
    expect(claim.summary.vat).toBeUndefined();
  });
  it('treats a bare Qty column as quantity to date', () => {
    const { lines } = parseClaim([['Item', 'Qty', 'Rate', 'Amount'], ['A', '5', '10', '50']]);
    expect(lines[0].cumQty).toBe(5);
  });
});

describe('units', () => {
  it.each([['m²', 'm2'], ['Sq.m', 'm2'], ['cu.m', 'm3'], ['Nos', 'nr'], ['Tonne', 't'], ['L.S', 'sum'], ['Item', 'sum'], ['lm', 'm']])('%s is %s', (u, n) => expect(normalizeUnit(u)).toBe(n));
});

describe('xlsx', () => {
  it('reads a workbook saved by a spreadsheet program, with the summary on its own sheet', async () => {
    const sheets = await readTable('claim-ipc02.xlsx', readSample('claim-ipc02.xlsx'));
    expect(sheets.map((s) => s.name)).toEqual(['Measurement', 'Summary']);
    const claim = parseClaimSheets(sheets);
    expect(claim.sheet).toBe('Measurement');
    expect(claim.lines).toHaveLength(16);
    expect(claim.summary.amountDue.amount).toBe(37750287.5);
    expect(claim.summary.materialsOnSite.label).toMatch(/Summary/);
  });
  it('rejects a file that is not a workbook', async () => {
    await expect(readTable('x.xlsx', new TextEncoder().encode('not a zip'))).rejects.toThrow(/not a readable/);
  });
  it('rejects old .xls files with a clear message', async () => {
    await expect(readTable('old.xls', new Uint8Array(4))).rejects.toThrow(/\.xlsx or CSV/);
  });
  it('joins bills spread over several sheets', () => {
    const { items, problems } = parseBoqSheets([
      { name: 'Bill 1', grid: [['Item', 'Rate'], ['1A', '5']] },
      { name: 'Notes', grid: [['Just notes']] },
      { name: 'Bill 2', grid: [['Item', 'Rate'], ['2A', '7'], ['1A', '9']] },
    ]);
    expect(items.map((i) => i.key)).toEqual(['1A', '2A']);
    expect(problems[0].message).toMatch(/also on sheet Bill 1/);
  });
});
