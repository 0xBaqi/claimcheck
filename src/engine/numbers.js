// Number helpers. Money is rounded to 2 decimal places at every step a QS
// would round on paper, so certificate totals reconcile line by line.

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const round3 = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;

/** Money tolerance for "the same figure" after rounding: one currency unit. */
export const MONEY_TOLERANCE = 1;
/** Quantity tolerance for "the same quantity". */
export const QTY_TOLERANCE = 0.0005;

export const sameMoney = (a, b, tol = MONEY_TOLERANCE) => Math.abs(a - b) <= tol;
export const sameQty = (a, b, tol = QTY_TOLERANCE) => Math.abs(a - b) <= tol;

/**
 * Parse a cell the way a person typed it in a claim: "1,250.50", "₦ 3,000",
 * "(450.00)" for negatives, "-" or blank for nothing. Returns null when the
 * cell holds no number and NaN when it holds something that is not a number.
 */
export function parseNumber(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  let s = String(raw).trim();
  if (s === '' || s === '-' || s === '–' || s === '—' || /^n\/?a$/i.test(s) || /^nil$/i.test(s)) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[₦$€£]|NGN|USD|GBP|EUR/gi, '').replace(/[\s,]/g, '');
  if (s.endsWith('%')) s = s.slice(0, -1);
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^\d*\.?\d+(e[+-]?\d+)?$/i.test(s)) return NaN;
  const n = Number(s);
  return negative ? -n : n;
}

export function formatMoney(n, currency = 'NGN') {
  const symbol = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' }[currency] ?? `${currency} `;
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(round2(n)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${sign}${symbol}${abs}`;
}

export function formatQty(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '–';
  return round3(n).toLocaleString('en-US', { maximumFractionDigits: 3 });
}
