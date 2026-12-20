import React from 'react';
import { invoke } from '@forge/bridge';
import { Inline, Label, Lozenge, SectionMessage, Text, Toggle } from '@forge/react';
import { formatMoney, formatQty } from '../engine/numbers.js';

// Every resolver answers { ok, data } or { ok: false, error, code }.
/** @returns {Promise<any>} */
export async function call(name, payload = undefined) {
  let res;
  try {
    res = await invoke(name, payload);
  } catch (e) {
    return { ok: false, error: 'ClaimCheck could not reach its backend. Reload the page and try again.', code: 'NETWORK' };
  }
  return res ?? { ok: false, error: 'ClaimCheck got no answer. Try again.', code: 'EMPTY' };
}

export const money = (n, currency) => (n === null || n === undefined ? '—' : formatMoney(n, currency));
export const qty = (n) => (n === null || n === undefined ? '—' : formatQty(n));
export const pct = (n) => (n === null || n === undefined ? '—' : `${Number(n).toFixed(1)}%`);

export const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

const SEVERITY = {
  critical: { label: 'Adjust', appearance: 'removed' },
  warning: { label: 'Check', appearance: 'moved' },
  info: { label: 'Note', appearance: 'default' },
};
export const SeverityLozenge = ({ severity }) => {
  const s = SEVERITY[severity] ?? SEVERITY.info;
  return <Lozenge appearance={s.appearance}>{s.label}</Lozenge>;
};

const VERDICT = {
  clean: { label: 'Certify as claimed', appearance: 'success' },
  cleanAdjusted: { label: 'Certify per terms', appearance: 'success' },
  review: { label: 'Certify after checks', appearance: 'moved' },
  adjusted: { label: 'Certify a lower sum', appearance: 'removed' },
};
// "As claimed" only when the sum to certify equals the sum claimed: a claim with no
// errors can still be adjusted by the contract terms (materials on site, advance recovery).
export const VerdictLozenge = ({ verdict, difference = 0 }) => {
  const key = verdict === 'clean' && Math.abs(difference) >= 0.005 ? 'cleanAdjusted' : verdict;
  const v = VERDICT[key] ?? VERDICT.review;
  return <Lozenge appearance={v.appearance} isBold>{v.label}</Lozenge>;
};

export const ErrorBox = ({ error, title = 'That did not work' }) =>
  error ? (
    <SectionMessage appearance="error" title={title}>
      <Text>{error}</Text>
    </SectionMessage>
  ) : null;

// UI Kit's Toggle uses its label for screen readers only, so show one beside it.
export const LabelledToggle = ({ id, label, ...props }) => (
  <Inline space="space.050" alignBlock="center">
    <Toggle id={id} label={label} {...props} />
    <Label labelFor={id}>{label}</Label>
  </Inline>
);
