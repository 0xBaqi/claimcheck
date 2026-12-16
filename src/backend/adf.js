// Atlassian Document Format bodies for the comments ClaimCheck posts on a
// claim issue: a review of the claim, and the certificate when it is issued.

import { formatMoney } from '../engine/numbers.js';

const text = (value, marks) => ({ type: 'text', text: String(value), ...(marks ? { marks } : {}) });
const strong = (value) => text(value, [{ type: 'strong' }]);
const paragraph = (...content) => ({ type: 'paragraph', content: content.filter(Boolean).map((c) => (typeof c === 'string' ? text(c) : c)) });
const heading = (level, value) => ({ type: 'heading', attrs: { level }, content: [text(value)] });
const cell = (value, header = false) => ({ type: header ? 'tableHeader' : 'tableCell', content: [paragraph(value === '' ? ' ' : value)] });
const table = (header, rows) => ({
  type: 'table',
  attrs: { isNumberColumnEnabled: false, layout: 'default' },
  content: [
    { type: 'tableRow', content: header.map((h) => cell(h, true)) },
    ...rows.map((r) => ({ type: 'tableRow', content: r.map((v) => cell(v)) })),
  ],
});
const panel = (panelType, ...content) => ({ type: 'panel', attrs: { panelType }, content });
const bullets = (items) => ({ type: 'bulletList', content: items.map((i) => ({ type: 'listItem', content: [paragraph(i)] })) });

const SEVERITY_LABEL = { critical: 'Adjusted', warning: 'Check', info: 'Note' };
const MAX_FINDINGS = 25;

function valuationRows(report) {
  const m = (n) => (n === null || n === undefined ? '–' : formatMoney(n, report.settings.currency));
  const c = report.valuation.claimed;
  const v = report.valuation.certified;
  return [
    ['Work to date', m(c.work), m(v.work)],
    ['Materials on site', m(c.materialsOnSite), m(v.materialsOnSite)],
    ['Gross valuation', m(c.gross), m(v.gross)],
    ['Less retention', m(c.retention), m(v.retention)],
    ['Less advance recovery (to date)', m(c.advanceRecovery), m(v.advanceRecoveredCumulative)],
    ['Less previous certificates', m(c.previousCertificates), m(v.previousCertificates)],
    ['Amount due (excl. VAT)', m(c.amountDue), m(v.amountDue)],
  ];
}

export function reviewComment(report, { certNo, fileName }) {
  const m = (n) => formatMoney(n, report.settings.currency);
  const v = report.valuation;
  // Notes that change the amount (materials on site, advance recovery) are shown too,
  // so the difference is explained in the comment.
  const listed = report.findings.filter((f) => f.severity !== 'info' || f.impact);
  const shown = listed.slice(0, MAX_FINDINGS);
  const asClaimed = Math.abs(v.difference) < 0.005;
  const termsNote = `The contract terms adjust the amount: ${m(v.certified.amountDue)} is due against ${m(v.claimed.amountDue)} claimed.`;
  const verdict = {
    clean: ['success', asClaimed ? 'No errors found. The claim can be certified as submitted.' : `No errors found. ${termsNote}`],
    review: ['warning', asClaimed ? 'No money changes, but some items need checking before certifying.' : `Some items need checking before certifying. ${termsNote}`],
    adjusted: ['error', `The claim needs adjusting: ${m(v.certified.amountDue)} is due against ${m(v.claimed.amountDue)} claimed.`],
  }[report.verdict];
  const content = [
    heading(3, `ClaimCheck review for certificate No. ${certNo}`),
    panel(verdict[0] === 'error' ? 'error' : verdict[0], paragraph(strong(verdict[1]))),
    paragraph(
      `Checked ${fileName ?? 'the claim'} against the contract: `,
      strong(`${report.counts.critical} adjusted, ${report.counts.warning} to check, ${report.counts.info} notes. `),
      `Difference ${m(v.difference)}${v.unexplained && Math.abs(v.unexplained) > 1 ? ` (${m(v.unexplained)} not traced to a finding)` : ', all of it traced to findings'}.`,
    ),
  ];
  if (shown.length > 0) {
    content.push(table(['', 'Item', 'Finding', 'Effect'], shown.map((f) => [SEVERITY_LABEL[f.severity], f.itemKey ?? 'Summary', `${f.title}. ${f.detail}`, f.impact ? m(f.impact) : '–'])));
    if (listed.length > shown.length) {
      content.push(paragraph(`Showing the first ${MAX_FINDINGS} findings. Open ClaimCheck on this issue to see them all.`));
    }
  }
  content.push(table(['', 'Claimed', 'Certified'], valuationRows(report)));
  return { type: 'doc', version: 1, content };
}

export function certificateComment(report, certificate, { userName } = {}) {
  const m = (n) => formatMoney(n, report.settings.currency);
  const v = report.valuation.certified;
  const lines = [
    `Gross valuation to date ${m(v.gross)}, retention held ${m(v.retention)}, advance recovered to date ${m(v.advanceRecoveredCumulative)}.`,
    `Amount due ${m(v.amountDue)}, VAT ${m(v.vat)}${v.wht ? `, withholding tax ${m(v.wht)}` : ''}, payable ${m(v.payable)}.`,
  ];
  if (report.counts.critical > 0) lines.push(`${report.counts.critical} items were adjusted from the claim of ${m(report.valuation.claimed.amountDue)}.`);
  return {
    type: 'doc',
    version: 1,
    content: [
      panel('success', paragraph(strong(`Interim Payment Certificate No. ${certificate.certNo} issued for ${m(v.payable)}`))),
      bullets(lines),
      paragraph(`Recorded in the ClaimCheck ledger${userName ? ` by ${userName}` : ''}. The next claim on this contract is checked against these quantities.`),
    ],
  };
}

export function revokeComment(certNo) {
  return {
    type: 'doc',
    version: 1,
    content: [panel('warning', paragraph(strong(`Interim Payment Certificate No. ${certNo} was revoked in ClaimCheck.`), ' The ledger is back to the previous certificate.'))],
  };
}
