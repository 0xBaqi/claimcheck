// The claim check. Given the contract (bill of quantities, approved
// variations, contract settings), the last certificate ClaimCheck issued and a
// contractor's interim payment application, it works out what a quantity
// surveyor would certify and lists every place the claim departs from it.
//
// Retention and advance recovery follow the FIDIC 1999 Red Book pattern
// (Sub-Clauses 14.2 and 14.3), with every percentage configurable per contract.

import { round2, round3, sameMoney, sameQty, formatMoney, formatQty } from './numbers.js';
import { normalizeUnit } from './sheet.js';

export const DEFAULT_SETTINGS = Object.freeze({
  currency: 'NGN',
  contractSum: null, // null: the BoQ total is used
  retentionPct: 5,
  retentionLimitPct: 5, // of the contract sum
  retentionOnMaterials: false,
  materialsOnSitePct: 80, // share of claimed unfixed materials that is certified
  advanceAmount: 0,
  advanceRecoveryStartPct: 10, // recovery starts once certified value passes this share of the contract sum
  advanceRecoveryRatePct: 25, // share of each certificate deducted
  advanceFullRecoveryByPct: 90, // whatever is left is recovered once certified value reaches this share
  vatPct: 7.5,
  whtPct: 0,
  overrunTolerancePct: 0,
  overrunPolicy: 'cap', // 'cap': certify up to the contract quantity; 'flag': certify as claimed and flag
});

export const SEVERITY = { critical: 'critical', warning: 'warning', info: 'info' };
const Q = formatQty;
const SEVERITY_ORDER = { critical: 0, warning: 1, info: 2 };

export function normalizeSettings(input = {}) {
  const s = { ...DEFAULT_SETTINGS };
  for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
    const v = input[key];
    if (v === undefined || v === null || v === '') continue;
    if (typeof def === 'number' || key === 'contractSum') {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new Error(`Setting ${key} must be a number of 0 or more.`);
      if (key.endsWith('Pct') && n > 100) throw new Error(`Setting ${key} must be a percentage between 0 and 100.`);
      s[key] = n;
    } else if (typeof def === 'boolean') {
      s[key] = v === true || v === 'true';
    } else if (key === 'overrunPolicy') {
      if (!['cap', 'flag'].includes(v)) throw new Error('Setting overrunPolicy must be "cap" or "flag".');
      s[key] = v;
    } else {
      s[key] = String(v).trim().toUpperCase() || def;
    }
  }
  return s;
}

/** Contract items keyed by item reference; variations sit beside BoQ items. */
export function buildContract(boqItems, variationItems = []) {
  const byKey = new Map();
  const conflicts = [];
  for (const item of boqItems) byKey.set(item.key, item);
  for (const v of variationItems) {
    if (byKey.has(v.key)) {
      conflicts.push(v.key);
      continue;
    }
    byKey.set(v.key, { ...v, source: 'variation' });
  }
  const boqTotal = round2(boqItems.reduce((sum, i) => sum + (i.amount ?? 0), 0));
  const variationTotal = round2(variationItems.reduce((sum, i) => sum + (i.amount ?? 0), 0));
  return { byKey, boqTotal, variationTotal, conflicts };
}

function lineValue(item, cumQty) {
  return round2(cumQty * item.rate);
}

/**
 * @param {object} args
 * @param {Array} args.boq parsed BoQ items
 * @param {Array} [args.variations] parsed approved variation items
 * @param {{lines:Array, summary:object}} args.claim parsed claim
 * @param {object|null} [args.previous] the last certificate in the ledger
 * @param {object} [args.settings]
 */
export function checkClaim({ boq, variations = [], claim, previous = null, settings = {} }) {
  const s = normalizeSettings(settings);
  const M = (n) => formatMoney(n, s.currency);
  const contract = buildContract(boq, variations);
  const contractSum = s.contractSum ?? contract.boqTotal;
  const findings = [];
  const add = (f) => findings.push({ id: `F${findings.length + 1}`, impact: 0, ...f });
  const prevLines = previous?.lines ?? {};
  const hasLedger = Boolean(previous);

  const lines = [];
  const claimedKeys = new Set();

  for (const c of claim.lines) {
    const item = contract.byKey.get(c.key);
    const ledgerPrev = prevLines[c.key] ?? 0;

    // What the contractor says the quantity to date is.
    let claimedCum = c.cumQty;
    if (claimedCum === null && c.prevQty !== null && c.thisQty !== null) claimedCum = round3(c.prevQty + c.thisQty);
    if (claimedCum === null && c.thisQty !== null && !c.prevQty) claimedCum = round3((hasLedger ? ledgerPrev : 0) + c.thisQty);
    const claimedRate = c.rate ?? item?.rate ?? null;
    if (claimedCum === null && c.amount !== null && claimedRate) {
      claimedCum = round3(c.amount / claimedRate);
      add({ code: 'QTY_DERIVED', severity: SEVERITY.info, itemKey: c.key, title: 'Quantity worked back from the amount', detail: `No quantity to date was given for item ${c.item}, so it was taken as the amount divided by the rate (${Q(claimedCum)}).` });
    }
    const claimedAmount = c.amount ?? (claimedCum !== null && claimedRate !== null ? round2(claimedCum * claimedRate) : 0);

    const line = {
      key: c.key,
      item: c.item,
      description: c.description || item?.description || '',
      unit: item?.unit || c.unit,
      row: c.row,
      contract: item ? { qty: item.qty, rate: item.rate, amount: item.amount, source: item.source, ref: item.ref } : null,
      claimed: { prevQty: c.prevQty, thisQty: c.thisQty, cumQty: claimedCum, rate: c.rate, amount: claimedAmount },
      certified: { prevQty: hasLedger ? ledgerPrev : (c.prevQty ?? 0), cumQty: 0, rate: item?.rate ?? null, amount: 0 },
      findings: [],
    };
    const before = findings.length;

    if (claimedKeys.has(c.key)) {
      add({ code: 'DUPLICATE_ITEM', severity: SEVERITY.critical, itemKey: c.key, title: 'Item claimed twice', detail: `Item ${c.item} appears more than once in the claim (again on row ${c.row}). Only the first line is certified.`, impact: -claimedAmount });
      line.certified.cumQty = 0;
      line.certified.amount = 0;
      line.duplicate = true;
      line.findings = findings.slice(before).map((f) => f.id);
      lines.push(line);
      continue;
    }
    claimedKeys.add(c.key);

    if (!item) {
      add({ code: 'UNKNOWN_ITEM', severity: SEVERITY.critical, itemKey: c.key, title: 'Item not in the contract', detail: `Item ${c.item}${c.description ? ` (${c.description})` : ''} is not in the bill of quantities or the approved variations. It is valued at nil until a variation is approved.`, impact: -claimedAmount });
      line.findings = findings.slice(before).map((f) => f.id);
      lines.push(line);
      continue;
    }

    if (claimedCum === null) {
      add({ code: 'NO_QUANTITY', severity: SEVERITY.warning, itemKey: c.key, title: 'No quantity claimed', detail: `Item ${c.item} has no quantity to date, so the previously certified quantity is carried forward.` });
      claimedCum = ledgerPrev;
    }

    let certCum = claimedCum;

    if (claimedCum < 0) {
      add({ code: 'NEGATIVE_QTY', severity: SEVERITY.critical, itemKey: c.key, title: 'Negative quantity', detail: `Item ${c.item} claims a negative quantity to date (${Q(claimedCum)}). The previously certified quantity is kept.` });
      certCum = ledgerPrev;
    }

    if (c.rate !== null && !sameMoney(c.rate, item.rate, 0.005)) {
      add({ code: 'RATE_MISMATCH', severity: SEVERITY.critical, itemKey: c.key, title: 'Rate differs from the contract', detail: `Item ${c.item} is claimed at ${M(c.rate)} per ${item.unit || 'unit'} but the ${item.source === 'variation' ? 'approved variation' : 'contract'} rate is ${M(item.rate)}. Valued at the contract rate.` });
    }

    if (c.amount !== null && claimedCum !== null && c.rate !== null) {
      const expected = round2(claimedCum * c.rate);
      const periodExpected = c.thisQty !== null ? round2(c.thisQty * c.rate) : null;
      const matchesPeriod = periodExpected !== null && sameMoney(c.amount, periodExpected);
      if (!sameMoney(c.amount, expected) && !matchesPeriod) {
        add({ code: 'ARITHMETIC', severity: SEVERITY.critical, itemKey: c.key, title: 'Amount does not equal quantity × rate', detail: `Item ${c.item}: ${Q(claimedCum)} × ${M(c.rate)} = ${M(expected)}, but the claim shows ${M(c.amount)}.` });
      }
    }

    if (c.prevQty !== null && c.thisQty !== null && c.cumQty !== null && !sameQty(c.prevQty + c.thisQty, c.cumQty)) {
      add({ code: 'PERIOD_ARITHMETIC', severity: SEVERITY.warning, itemKey: c.key, title: 'Previous + this period ≠ to date', detail: `Item ${c.item}: ${Q(c.prevQty)} + ${Q(c.thisQty)} = ${Q(c.prevQty + c.thisQty)}, but the quantity to date is shown as ${Q(c.cumQty)}. The quantity to date is used.` });
    }

    if (hasLedger && c.prevQty !== null && !sameQty(c.prevQty, ledgerPrev)) {
      add({ code: 'PREVIOUS_MISMATCH', severity: SEVERITY.warning, itemKey: c.key, title: 'Previous quantity differs from the last certificate', detail: `Item ${c.item}: the claim says ${Q(c.prevQty)} was done before, but certificate ${previous.certNo} certified ${Q(ledgerPrev)}.` });
    }

    const unitClaimed = normalizeUnit(c.unit);
    const unitContract = normalizeUnit(item.unit);
    if (unitClaimed && unitContract && unitClaimed !== unitContract) {
      add({ code: 'UNIT_MISMATCH', severity: SEVERITY.warning, itemKey: c.key, title: 'Unit differs from the contract', detail: `Item ${c.item} is measured in ${c.unit} in the claim but in ${item.unit} in the contract. Check the measurement before relying on it.` });
    }

    if (item.qty !== null && item.qty > 0 && certCum > 0) {
      const allowed = round3(item.qty * (1 + s.overrunTolerancePct / 100));
      if (certCum > allowed + 1e-9) {
        const pct = round2(((certCum - item.qty) / item.qty) * 100);
        const capped = s.overrunPolicy === 'cap';
        add({
          code: 'QTY_OVERRUN',
          severity: capped ? SEVERITY.critical : SEVERITY.warning,
          itemKey: c.key,
          title: `Quantity ${pct}% over the contract quantity`,
          detail: `Item ${c.item}: ${Q(certCum)} ${item.unit || ''} claimed to date against ${Q(item.qty)} in the ${item.source === 'variation' ? 'variation' : 'BoQ'}. ${capped ? `Certified up to ${Q(allowed)} until a remeasurement or variation covers the rest.` : 'Certified as claimed; it needs a remeasurement or a variation.'}`.replace(/\s+/g, ' '),
        });
        if (capped) certCum = allowed;
      }
    }

    if (hasLedger && certCum < ledgerPrev - 1e-9) {
      add({ code: 'QTY_DECREASE', severity: SEVERITY.warning, itemKey: c.key, title: 'Less than previously certified', detail: `Item ${c.item}: ${Q(certCum)} to date is less than the ${Q(ledgerPrev)} certified in certificate ${previous.certNo}. The lower figure is used, which reduces the amount due.` });
    }

    if (item.provisional && certCum > 0) {
      add({ code: 'PROVISIONAL_SUM', severity: SEVERITY.warning, itemKey: c.key, title: 'Provisional or prime cost sum claimed', detail: `Item ${c.item} is a provisional or prime cost sum. It should only be paid against an instruction and invoices.` });
    }

    line.certified.cumQty = round3(certCum);
    line.certified.amount = lineValue(item, certCum);
    const lineFindings = findings.slice(before);
    // Rate, arithmetic and quantity findings each explain part of one difference,
    // so the money impact is recorded once, on the line's first critical finding.
    const diff = round2(line.certified.amount - claimedAmount);
    if (!sameMoney(diff, 0)) {
      const carrier = lineFindings.find((f) => f.severity === SEVERITY.critical) ?? lineFindings[0];
      if (carrier) carrier.impact = diff;
    }
    line.findings = lineFindings.map((f) => f.id);
    lines.push(line);
  }

  // Items certified before but left off this claim keep their certified quantity.
  for (const [key, qty] of Object.entries(prevLines)) {
    if (claimedKeys.has(key) || !qty) continue;
    const item = contract.byKey.get(key);
    if (!item) continue;
    const before = findings.length;
    add({ code: 'OMITTED_ITEM', severity: SEVERITY.info, itemKey: key, title: 'Previously certified item left off the claim', detail: `Item ${item.item} was certified at ${Q(qty)} in certificate ${previous.certNo} but is not in this claim. The certified quantity is carried forward.` });
    lines.push({
      key,
      item: item.item,
      description: item.description,
      unit: item.unit,
      row: null,
      contract: { qty: item.qty, rate: item.rate, amount: item.amount, source: item.source, ref: item.ref },
      claimed: { prevQty: null, thisQty: null, cumQty: null, rate: null, amount: 0 },
      certified: { prevQty: qty, cumQty: qty, rate: item.rate, amount: lineValue(item, qty) },
      findings: findings.slice(before).map((f) => f.id),
      carriedForward: true,
    });
  }

  const valuation = value({ lines, claim, previous, settings: s, contractSum, add, M });

  if (!hasLedger) {
    add({ code: 'NO_LEDGER', severity: SEVERITY.info, itemKey: null, title: 'First certificate in ClaimCheck', detail: 'No earlier certificate is on record for this contract, so previous quantities and previous payments are taken from the claim as stated. They could not be checked.' });
  }
  for (const key of contract.conflicts) {
    add({ code: 'VARIATION_CLASH', severity: SEVERITY.warning, itemKey: key, title: 'Variation reuses a BoQ item reference', detail: `Variation item ${key} has the same reference as a BoQ item, so the BoQ item is used. Give the variation its own reference.` });
  }

  // Every naira of the difference should be traced to a finding.
  const explained = round2(findings.reduce((sum, f) => sum + (f.impact ?? 0), 0));
  valuation.explained = explained;
  valuation.unexplained = round2(valuation.difference - explained);

  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || Number(a.id.slice(1)) - Number(b.id.slice(1)));
  const counts = { critical: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity] += 1;

  return {
    settings: s,
    contract: { sum: contractSum, boqTotal: contract.boqTotal, variationTotal: contract.variationTotal, items: contract.byKey.size },
    previous: previous ? { certNo: previous.certNo, netCumulative: previous.netCumulative, grossValuation: previous.grossValuation } : null,
    lines,
    findings,
    counts,
    valuation,
    verdict: counts.critical > 0 ? 'adjusted' : counts.warning > 0 ? 'review' : 'clean',
  };
}

function value({ lines, claim, previous, settings: s, contractSum, add, M }) {
  const summary = claim.summary ?? {};
  const claimedWork = round2(lines.filter((l) => !l.carriedForward).reduce((sum, l) => sum + (l.claimed.amount ?? 0), 0));
  const certifiedWork = round2(lines.reduce((sum, l) => sum + l.certified.amount, 0));

  // Materials on site
  const claimedMos = summary.materialsOnSite?.amount ?? 0;
  const certifiedMos = round2(claimedMos * (s.materialsOnSitePct / 100));

  if (summary.workValue && !sameMoney(summary.workValue.amount, claimedWork)) {
    add({ code: 'CLAIM_TOTAL_MISMATCH', severity: SEVERITY.critical, itemKey: null, title: "Claim's work total doesn't add up", detail: `The claimed lines add up to ${M(claimedWork)}, but the claim gives the value of work as ${M(summary.workValue.amount)}.`, impact: round2(claimedWork - summary.workValue.amount) });
  }
  const claimedWorkTotal = summary.workValue?.amount ?? claimedWork;
  const claimedGross = summary.grossValuation?.amount ?? round2(claimedWorkTotal + claimedMos);
  if (summary.grossValuation && !sameMoney(summary.grossValuation.amount, round2(claimedWorkTotal + claimedMos)) && !sameMoney(summary.grossValuation.amount, claimedWorkTotal)) {
    add({ code: 'CLAIM_TOTAL_MISMATCH', severity: SEVERITY.critical, itemKey: null, title: "Claim's gross valuation doesn't add up", detail: `Work of ${M(claimedWorkTotal)}${claimedMos ? ` plus materials on site of ${M(claimedMos)}` : ''} is ${M(round2(claimedWorkTotal + claimedMos))}, but the claim's gross valuation is ${M(summary.grossValuation.amount)}.`, impact: round2(claimedWorkTotal + claimedMos - summary.grossValuation.amount) });
  }
  const certifiedGross = round2(certifiedWork + certifiedMos);

  // Retention (FIDIC 14.3(c)): a share of the value, up to the limit of retention.
  const retentionBase = s.retentionOnMaterials ? certifiedGross : certifiedWork;
  const retentionLimit = round2(contractSum * (s.retentionLimitPct / 100));
  const certifiedRetention = round2(Math.min(retentionBase * (s.retentionPct / 100), retentionLimit));

  // Advance payment recovery (FIDIC 14.2).
  const prevGross = previous?.grossValuation ?? 0;
  const prevRecovered = previous?.advanceRecovered ?? 0;
  let recoveryThis = 0;
  if (s.advanceAmount > 0) {
    const outstanding = round2(s.advanceAmount - prevRecovered);
    const thisAmount = Math.max(0, round2(certifiedGross - prevGross));
    if (outstanding > 0 && certifiedGross > contractSum * (s.advanceRecoveryStartPct / 100)) {
      recoveryThis = certifiedGross >= contractSum * (s.advanceFullRecoveryByPct / 100)
        ? outstanding
        : Math.min(outstanding, round2(thisAmount * (s.advanceRecoveryRatePct / 100)));
    }
  }
  const certifiedRecoveredCum = round2(prevRecovered + recoveryThis);

  const certifiedNet = round2(certifiedGross - certifiedRetention - certifiedRecoveredCum);
  const previousCertified = previous ? previous.netCumulative : (summary.previousCertificates?.amount ?? 0);
  const amountDue = round2(certifiedNet - previousCertified);
  const vat = round2(Math.max(0, amountDue) * (s.vatPct / 100));
  const wht = round2(Math.max(0, amountDue) * (s.whtPct / 100));
  const payable = round2(amountDue + vat - wht);

  // What the contractor asked for, worked out from their own summary.
  const claimedRetention = summary.retention?.amount ?? null;
  const claimedRecovery = summary.advanceRecovery?.amount ?? null;
  const claimedPrevious = summary.previousCertificates?.amount ?? null;
  const claimedDueComputed = round2(claimedGross - (claimedRetention ?? 0) - (claimedRecovery ?? 0) - (claimedPrevious ?? 0));
  const claimedDue = summary.amountDue?.amount ?? claimedDueComputed;

  if (summary.amountDue && !sameMoney(summary.amountDue.amount, claimedDueComputed)) {
    add({ code: 'SUMMARY_ARITHMETIC', severity: SEVERITY.critical, itemKey: null, title: "Claim's amount due doesn't follow from its own figures", detail: `Gross ${M(claimedGross)} less retention ${M(claimedRetention ?? 0)}, advance recovery ${M(claimedRecovery ?? 0)} and previous certificates ${M(claimedPrevious ?? 0)} is ${M(claimedDueComputed)}, but the claim asks for ${M(summary.amountDue.amount)}.`, impact: round2(claimedDueComputed - summary.amountDue.amount) });
  }
  if (claimedRetention === null && certifiedRetention > 0) {
    add({ code: 'RETENTION_MISSING', severity: SEVERITY.warning, itemKey: null, title: 'No retention deducted in the claim', detail: `Retention of ${s.retentionPct}% applies. ${M(certifiedRetention)} is held to date.`, impact: -certifiedRetention });
  } else if (claimedRetention !== null && !sameMoney(claimedRetention, certifiedRetention)) {
    const short = claimedRetention < certifiedRetention;
    add({ code: short ? 'RETENTION_SHORT' : 'RETENTION_OVER', severity: short ? SEVERITY.warning : SEVERITY.info, itemKey: null, title: short ? 'Retention under-deducted' : 'Retention over-deducted', detail: `The claim deducts ${M(claimedRetention)} retention; ${s.retentionPct}% of the certified value${s.retentionOnMaterials ? ' including materials' : ''}, up to the limit of ${M(retentionLimit)}, is ${M(certifiedRetention)}.`, impact: round2(claimedRetention - certifiedRetention) });
  }
  if (s.advanceAmount > 0 || claimedRecovery) {
    const claimedCum = claimedRecovery ?? 0;
    if (!sameMoney(claimedCum, certifiedRecoveredCum)) {
      const short = claimedCum < certifiedRecoveredCum;
      add({
        code: short ? 'ADVANCE_RECOVERY_SHORT' : 'ADVANCE_RECOVERY_OVER',
        severity: short ? SEVERITY.warning : SEVERITY.info,
        itemKey: null,
        title: short ? 'Advance payment under-recovered' : 'Advance payment over-recovered',
        detail: recoveryThis > 0
          ? `Certified value has passed ${s.advanceRecoveryStartPct}% of the contract sum, so ${M(recoveryThis)} of the advance is recovered on this certificate (${M(certifiedRecoveredCum)} to date of ${M(s.advanceAmount)}). The claim deducts ${claimedRecovery === null ? 'nothing' : M(claimedRecovery)} to date.`
          : `${M(certifiedRecoveredCum)} of the advance has been recovered to date; the claim deducts ${claimedRecovery === null ? 'nothing' : M(claimedRecovery)}.`,
        impact: round2(claimedCum - certifiedRecoveredCum),
      });
    }
  }
  if (previous && claimedPrevious !== null && !sameMoney(claimedPrevious, previous.netCumulative)) {
    add({ code: 'PREVIOUS_CERTS_MISMATCH', severity: SEVERITY.critical, itemKey: null, title: 'Previous payments differ from the ledger', detail: `The claim deducts ${M(claimedPrevious)} for previous certificates, but certificates up to No. ${previous.certNo} total ${M(previous.netCumulative)}.`, impact: round2(claimedPrevious - previous.netCumulative) });
  } else if (previous && claimedPrevious === null) {
    add({ code: 'PREVIOUS_CERTS_MISSING', severity: SEVERITY.info, itemKey: null, title: 'Claim does not deduct previous payments', detail: `Certificates up to No. ${previous.certNo} total ${M(previous.netCumulative)}; that amount is deducted.`, impact: -previous.netCumulative });
  }
  if (claimedMos > 0 && s.materialsOnSitePct < 100) {
    add({ code: 'MATERIALS_ON_SITE', severity: SEVERITY.info, itemKey: null, title: `Materials on site certified at ${s.materialsOnSitePct}%`, detail: `${M(claimedMos)} claimed for unfixed materials; ${M(certifiedMos)} certified. Check delivery tickets and that the materials are protected on site.`, impact: round2(certifiedMos - claimedMos) });
  }
  if (amountDue < 0) {
    add({ code: 'NEGATIVE_DUE', severity: SEVERITY.warning, itemKey: null, title: 'Net amount due is negative', detail: `This valuation is ${M(Math.abs(amountDue))} below what has already been certified, so nothing is payable and the difference is carried as an overpayment.` });
  }

  return {
    claimed: { work: claimedWork, materialsOnSite: claimedMos, gross: claimedGross, retention: claimedRetention, advanceRecovery: claimedRecovery, previousCertificates: claimedPrevious, amountDue: claimedDue },
    certified: {
      work: certifiedWork,
      materialsOnSite: certifiedMos,
      gross: certifiedGross,
      retention: certifiedRetention,
      retentionLimit,
      advanceRecoveredThis: recoveryThis,
      advanceRecoveredCumulative: certifiedRecoveredCum,
      netCumulative: certifiedNet,
      previousCertificates: previousCertified,
      amountDue,
      vat,
      wht,
      payable,
    },
    difference: round2(amountDue - claimedDue),
    percentComplete: contractSum > 0 ? round2((certifiedWork / contractSum) * 100) : null,
  };
}
