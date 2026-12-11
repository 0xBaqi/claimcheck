// The certificate ledger: what ClaimCheck stores when a certificate is issued,
// so the next claim is checked against what was actually certified.

import { round2 } from './numbers.js';

export function toCertificate(report, { certNo, issueKey, issueId, claimFile, certifiedBy, date }) {
  const lines = {};
  for (const l of report.lines) {
    if (l.duplicate || !l.contract) continue;
    if (l.certified.cumQty) lines[l.key] = l.certified.cumQty;
  }
  const v = report.valuation.certified;
  return {
    certNo,
    issueKey,
    issueId,
    claimFile: claimFile ?? null,
    certifiedBy: certifiedBy ?? null,
    date: date ?? new Date().toISOString(),
    lines,
    work: v.work,
    materialsOnSite: v.materialsOnSite,
    grossValuation: v.gross,
    retention: v.retention,
    advanceRecovered: v.advanceRecoveredCumulative,
    netCumulative: v.netCumulative,
    amountDue: v.amountDue,
    vat: v.vat,
    wht: v.wht,
    payable: v.payable,
    claimedDue: report.valuation.claimed.amountDue,
    findings: { ...report.counts },
  };
}

/** Summary of a ledger for the contract page. */
export function ledgerSummary(certificates, contractSum) {
  const sorted = [...certificates].sort((a, b) => a.certNo - b.certNo);
  const last = sorted[sorted.length - 1] ?? null;
  return {
    count: sorted.length,
    lastCertNo: last?.certNo ?? 0,
    grossToDate: last?.grossValuation ?? 0,
    netToDate: last?.netCumulative ?? 0,
    retentionHeld: last?.retention ?? 0,
    advanceRecovered: last?.advanceRecovered ?? 0,
    percentComplete: contractSum > 0 && last ? round2((last.work / contractSum) * 100) : 0,
    claimedTotal: round2(sorted.reduce((s, c) => s + (c.claimedDue ?? 0), 0)),
    certifiedTotal: round2(sorted.reduce((s, c) => s + (c.amountDue ?? 0), 0)),
  };
}
