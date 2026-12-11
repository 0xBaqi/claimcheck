import { describe, it, expect } from 'vitest';
import { parseBoq, parseClaim } from '../src/engine/sheet.js';
import { checkClaim, normalizeSettings } from '../src/engine/check.js';
import { toCertificate, ledgerSummary } from '../src/engine/ledger.js';
import { boqGrid, claimGrid, sampleBoq, sampleVariations, sampleClaim, SAMPLE_SETTINGS } from './helpers.js';

const BOQ = parseBoq(boqGrid([
  ['A', 'm3', 100, 1000],
  ['B', 'm2', 50, 200],
  ['C', 'nr', 10, 5000],
])).items; // contract sum 100,000 + 10,000 + 50,000 = 160,000

const NO_DEDUCTIONS = { retentionPct: 0, vatPct: 0 };
const run = (lines, opts = {}) => checkClaim({
  boq: opts.boq ?? BOQ,
  variations: opts.variations ?? [],
  claim: parseClaim(claimGrid(lines, opts.summary)),
  previous: opts.previous ?? null,
  settings: { ...NO_DEDUCTIONS, ...opts.settings },
});
const codes = (report) => report.findings.map((f) => f.code).filter((c) => c !== 'NO_LEDGER' && c !== 'RETENTION_MISSING');

describe('line checks', () => {
  it('certifies a clean claim in full', () => {
    const r = run([['A', 1000, 0, 10, 10, 10000], ['B', 200, 0, 5, 5, 1000]]);
    expect(codes(r)).toEqual([]);
    expect(r.valuation.certified.amountDue).toBe(11000);
    expect(r.valuation.difference).toBe(0);
    expect(r.verdict).toBe('clean');
  });

  it('values a wrong rate at the contract rate', () => {
    const r = run([['A', 1100, 0, 10, 10, 11000]]);
    expect(codes(r)).toEqual(['RATE_MISMATCH']);
    expect(r.lines[0].certified.amount).toBe(10000);
    expect(r.findings[0].impact).toBe(-1000);
  });

  it('catches an amount that is not quantity times rate', () => {
    const r = run([['A', 1000, 0, 10, 10, 10500]]);
    expect(codes(r)).toEqual(['ARITHMETIC']);
    expect(r.valuation.certified.work).toBe(10000);
  });

  it('accepts an amount column that holds the period amount', () => {
    const r = run([['A', 1000, 4, 6, 10, 6000]]);
    expect(codes(r)).not.toContain('ARITHMETIC');
  });

  it('caps a quantity over the BoQ quantity', () => {
    const r = run([['C', 5000, 0, 12, 12, 60000]]);
    expect(codes(r)).toEqual(['QTY_OVERRUN']);
    expect(r.lines[0].certified.cumQty).toBe(10);
    expect(r.findings[0].impact).toBe(-10000);
  });

  it('allows the overrun tolerance and can flag without capping', () => {
    expect(codes(run([['C', 5000, 0, 11, 11, 55000]], { settings: { overrunTolerancePct: 10 } }))).toEqual([]);
    const flagged = run([['C', 5000, 0, 12, 12, 60000]], { settings: { overrunPolicy: 'flag' } });
    expect(flagged.findings[0]).toMatchObject({ code: 'QTY_OVERRUN', severity: 'warning' });
    expect(flagged.lines[0].certified.cumQty).toBe(12);
  });

  it('values an item outside the contract at nil', () => {
    const r = run([['Z', 300, 0, 10, 10, 3000]]);
    expect(codes(r)).toEqual(['UNKNOWN_ITEM']);
    expect(r.valuation.certified.work).toBe(0);
    expect(r.findings[0].impact).toBe(-3000);
  });

  it('accepts an approved variation', () => {
    const variations = parseBoq([['Item', 'Unit', 'Qty', 'Rate', 'Variation Ref'], ['V1', 'nr', '1', '7000', 'AI-01']], { source: 'variation' }).items;
    const r = run([['V1', 7000, 0, 1, 1, 7000]], { variations });
    expect(codes(r)).toEqual([]);
    expect(r.lines[0].contract).toMatchObject({ source: 'variation', ref: 'AI-01' });
  });

  it('certifies a duplicated item once', () => {
    const r = run([['A', 1000, 0, 10, 10, 10000], ['A', 1000, 0, 10, 10, 10000]]);
    expect(codes(r)).toEqual(['DUPLICATE_ITEM']);
    expect(r.valuation.certified.work).toBe(10000);
  });

  it('catches previous + this period not adding up', () => {
    const r = run([['A', 1000, 4, 4, 10, 10000]]);
    expect(codes(r)).toEqual(['PERIOD_ARITHMETIC']);
  });

  it('flags a negative quantity', () => {
    const r = run([['A', 1000, 0, -5, -5, -5000]]);
    expect(codes(r)).toEqual(['NEGATIVE_QTY']);
    expect(r.lines[0].certified.cumQty).toBe(0);
  });

  it('flags a unit that differs from the contract', () => {
    const r = run([['A', 1000, 0, 10, 10, 10000, 'm2']]);
    expect(codes(r)).toEqual(['UNIT_MISMATCH']);
  });

  it('treats m³ and m3 as the same unit', () => {
    expect(codes(run([['A', 1000, 0, 10, 10, 10000, 'm³']]))).toEqual([]);
  });

  it('works the quantity back from the amount when none is given', () => {
    const r = run([['B', 200, null, null, null, 1000]]);
    expect(codes(r)).toEqual(['QTY_DERIVED']);
    expect(r.lines[0].certified.cumQty).toBe(5);
  });
});

describe('ledger checks', () => {
  const previous = { certNo: 3, lines: { A: 10, B: 5 }, grossValuation: 11000, netCumulative: 11000, advanceRecovered: 0 };

  it('checks previous quantities and payments against the last certificate', () => {
    const r = run([['A', 1000, 12, 3, 15, 15000], ['B', 200, 5, 0, 5, 1000]], {
      previous,
      summary: [['Less previous certificates', 12000]],
    });
    expect(codes(r)).toEqual(['PREVIOUS_CERTS_MISMATCH', 'PREVIOUS_MISMATCH']);
    expect(r.valuation.certified.previousCertificates).toBe(11000);
    expect(r.valuation.certified.amountDue).toBe(5000);
  });

  it('flags a quantity below what was certified', () => {
    const r = run([['A', 1000, 10, -2, 8, 8000], ['B', 200, 5, 0, 5, 1000]], { previous });
    expect(codes(r)).toContain('QTY_DECREASE');
    expect(r.valuation.certified.amountDue).toBe(-2000);
    expect(codes(r)).toContain('NEGATIVE_DUE');
  });

  it('carries forward an item left off the claim', () => {
    const r = run([['A', 1000, 10, 2, 12, 12000]], { previous });
    expect(codes(r)).toContain('OMITTED_ITEM');
    expect(r.valuation.certified.work).toBe(13000);
  });
});

describe('valuation', () => {
  it('holds retention up to the limit', () => {
    const r = run([['A', 1000, 0, 100, 100, 100000]], { settings: { retentionPct: 10, retentionLimitPct: 5 } });
    expect(r.valuation.certified.retention).toBe(8000); // 5% of 160,000, not 10% of 100,000
  });

  it('applies retention, VAT and withholding tax', () => {
    const r = run([['A', 1000, 0, 10, 10, 10000]], { settings: { retentionPct: 5, vatPct: 7.5, whtPct: 2.5 } });
    expect(r.valuation.certified).toMatchObject({ retention: 500, amountDue: 9500, vat: 712.5, wht: 237.5, payable: 9975 });
  });

  it('starts advance recovery after the threshold and recovers it all by 90%', () => {
    const settings = { advanceAmount: 20000 };
    const first = run([['A', 1000, 0, 10, 10, 10000]], { settings }); // 6.25% of 160,000
    expect(first.valuation.certified.advanceRecoveredThis).toBe(0);
    const second = run([['A', 1000, 0, 40, 40, 40000]], { settings }); // 25%: recover 25% of 40,000
    expect(second.valuation.certified.advanceRecoveredThis).toBe(10000);
    const prev = toCertificate(second, { certNo: 1 });
    const third = run([['A', 1000, 40, 60, 100, 100000], ['B', 200, 0, 50, 50, 10000], ['C', 5000, 0, 6, 6, 30000]], { settings, previous: prev });
    // 140,000 of 160,000 is 87.5%: 25% of 100,000 = 25,000, capped at the 10,000 left
    expect(third.valuation.certified.advanceRecoveredThis).toBe(10000);
    expect(third.valuation.certified.advanceRecoveredCumulative).toBe(20000);
  });

  it('certifies materials on site at the set percentage', () => {
    const r = run([['A', 1000, 0, 10, 10, 10000]], { summary: [['Materials on site', 5000]] });
    expect(r.valuation.certified.materialsOnSite).toBe(4000);
  });

  it("catches a claim whose totals don't follow from its lines", () => {
    const r = run([['A', 1000, 0, 10, 10, 10000]], {
      summary: [['Value of work executed to date', 11000], ['Amount due', 9000]],
    });
    expect(codes(r)).toEqual(expect.arrayContaining(['CLAIM_TOTAL_MISMATCH', 'SUMMARY_ARITHMETIC']));
    expect(r.valuation.unexplained).toBe(0);
  });

  it('rejects bad settings', () => {
    expect(() => normalizeSettings({ retentionPct: 120 })).toThrow(/between 0 and 100/);
    expect(() => normalizeSettings({ overrunPolicy: 'ignore' })).toThrow(/cap/);
    expect(normalizeSettings({ currency: 'usd' }).currency).toBe('USD');
  });
});

describe('sample contract: two certificates', () => {
  const boq = sampleBoq();
  const variations = sampleVariations();

  const ipc1 = checkClaim({ boq, variations, claim: sampleClaim('claim-ipc01.csv'), settings: SAMPLE_SETTINGS });
  const cert1 = toCertificate(ipc1, { certNo: 1, issueKey: 'CB-1' });
  const ipc2 = checkClaim({ boq, variations, claim: sampleClaim('claim-ipc02.csv'), previous: cert1, settings: SAMPLE_SETTINGS });

  it('certificate 1 has no errors in the work', () => {
    expect(ipc1.counts.critical).toBe(0);
    expect(ipc1.valuation.certified).toMatchObject({ work: 27598500, materialsOnSite: 2800000, retention: 1379925, advanceRecoveredThis: 7599625, amountDue: 21418950 });
  });

  it('certificate 2 finds the planted errors', () => {
    const found = ipc2.findings.map((f) => `${f.code}:${f.itemKey ?? ''}`);
    expect(found).toEqual(expect.arrayContaining([
      'QTY_OVERRUN:2D', 'RATE_MISMATCH:2H', 'ARITHMETIC:3A', 'UNKNOWN_ITEM:3X', 'PREVIOUS_MISMATCH:2G',
      'PROVISIONAL_SUM:7A', 'RETENTION_SHORT:', 'ADVANCE_RECOVERY_SHORT:', 'PREVIOUS_CERTS_MISMATCH:',
    ]));
    expect(found.some((f) => f.startsWith('UNKNOWN_ITEM:V1'))).toBe(false);
  });

  it('certificate 2 reconciles to the naira', () => {
    expect(ipc2.valuation.claimed.amountDue).toBe(37750287.5);
    expect(ipc2.valuation.certified.amountDue).toBe(23067900);
    expect(ipc2.valuation.difference).toBe(-14682387.5);
    expect(ipc2.valuation.unexplained).toBe(0);
  });

  it('builds the ledger', () => {
    const cert2 = toCertificate(ipc2, { certNo: 2 });
    expect(cert2.lines['2D']).toBe(48);
    expect(cert2.lines['3X']).toBeUndefined();
    const summary = ledgerSummary([cert2, cert1], ipc2.contract.sum);
    expect(summary).toMatchObject({ count: 2, lastCertNo: 2, netToDate: 44486850, certifiedTotal: 44486850 });
  });
});
