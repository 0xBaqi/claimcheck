import { describe, it, expect, beforeEach } from 'vitest';
import { createService, UserError } from '../src/backend/service.js';
import { readSample } from './helpers.js';

function fakeStore() {
  const contracts = new Map();
  const ledgers = new Map();
  const certs = new Map();
  const issues = new Map();
  return {
    getContract: async (p) => structuredClone(contracts.get(p) ?? null),
    setContract: async (p, c) => void contracts.set(p, structuredClone(c)),
    getLedger: async (p) => structuredClone(ledgers.get(p) ?? []),
    getCertificate: async (p, n) => structuredClone(certs.get(`${p}:${n}`) ?? null),
    addCertificate: async (p, c) => {
      if (certs.has(`${p}:${c.certNo}`)) return false;
      certs.set(`${p}:${c.certNo}`, structuredClone(c));
      ledgers.set(p, [...(ledgers.get(p) ?? []), { certNo: c.certNo, issueId: c.issueId, issueKey: c.issueKey, certifiedBy: c.certifiedBy, amountDue: c.amountDue, claimedDue: c.claimedDue, netCumulative: c.netCumulative }]);
      return true;
    },
    removeCertificate: async (p, n) => {
      certs.delete(`${p}:${n}`);
      ledgers.set(p, (ledgers.get(p) ?? []).filter((c) => c.certNo !== n));
    },
    getIssueState: async (id) => issues.get(id) ?? null,
    setIssueState: async (id, s) => void issues.set(id, s),
  };
}

function fakeJira({ perms = { EDIT_ISSUES: true, ADMINISTER_PROJECTS: true } } = {}) {
  const files = {
    101: { id: '101', filename: 'boq.csv', size: 3000, created: '2027-01-02T10:00:00Z', data: readSample('boq.csv') },
    102: { id: '102', filename: 'variations.csv', size: 300, created: '2027-01-03T10:00:00Z', data: readSample('variations.csv') },
    201: { id: '201', filename: 'claim-ipc01.csv', size: 3000, created: '2027-02-01T10:00:00Z', data: readSample('claim-ipc01.csv') },
    301: { id: '301', filename: 'claim-ipc02.xlsx', size: 9000, created: '2027-03-01T10:00:00Z', data: readSample('claim-ipc02.xlsx') },
    302: { id: '302', filename: 'site-photo.jpg', size: 9000, created: '2027-03-01T11:00:00Z', data: Buffer.from('x') },
  };
  const issues = {
    'CB-1': { id: '10001', attach: ['101', '102'] },
    'CB-2': { id: '10002', attach: ['201'] },
    'CB-3': { id: '10003', attach: ['301', '302'] },
    'OT-1': { id: '20001', attach: ['101'], project: { id: '200', key: 'OT' } },
  };
  const comments = [];
  const properties = {};
  return {
    comments,
    properties,
    perms,
    async getIssue(key) {
      const i = issues[key];
      if (!i) throw new UserError(`Reading issue ${key}: not found`, 'NOT_FOUND');
      return { id: i.id, key, fields: { summary: key, project: i.project ?? { id: '100', key: 'CB' }, attachment: i.attach.map((id) => ({ ...files[id], data: undefined })) } };
    },
    async getAttachmentContent(id) {
      return files[id].data;
    },
    async addComment(key, body) {
      comments.push({ key, body });
    },
    async setIssueProperty(key, prop, value) {
      properties[`${key}:${prop}`] = value;
    },
    async deleteIssueProperty(key, prop) {
      delete properties[`${key}:${prop}`];
    },
    async myPermissions(_target, keys) {
      return Object.fromEntries(keys.map((k) => [k, Boolean(this.perms[k])]));
    },
  };
}

const PROJECT = { projectId: '100', projectKey: 'CB' };

describe('service', () => {
  let jira;
  let svc;
  beforeEach(() => {
    jira = fakeJira();
    svc = createService({ jira, store: fakeStore(), now: () => '2027-03-02T09:00:00.000Z' });
  });

  async function setUpContract() {
    await svc.importContractFile({ ...PROJECT, kind: 'boq', source: { issueKey: 'CB-1', attachmentId: '101' } });
    await svc.importContractFile({ ...PROJECT, kind: 'variations', source: { issueKey: 'CB-1', attachmentId: '102' } });
    await svc.saveSettings({ ...PROJECT, settings: { advanceAmount: 28296225 } });
  }

  it('asks for a contract before checking a claim', async () => {
    await expect(svc.check({ issueKey: 'CB-2', source: { attachmentId: '201' } })).rejects.toMatchObject({ code: 'NO_CONTRACT' });
    const state = await svc.getIssueState({ issueKey: 'CB-2' });
    expect(state.contract).toBeNull();
    expect(state.files.map((f) => f.filename)).toEqual(['claim-ipc01.csv']);
  });

  it('imports the contract from issue attachments', async () => {
    const r = await svc.importContractFile({ ...PROJECT, kind: 'boq', source: { issueKey: 'CB-1', attachmentId: '101' } });
    expect(r).toMatchObject({ items: 24, total: 188641500, problems: [] });
    const c = await svc.getContract(PROJECT);
    expect(c.summary).toMatchObject({ boqItems: 24, contractSum: 188641500 });
    expect(c.canConfigure).toBe(true);
  });

  it('will not import a file from another project', async () => {
    await expect(svc.importContractFile({ ...PROJECT, kind: 'boq', source: { issueKey: 'OT-1', attachmentId: '101' } })).rejects.toThrow(/another project/);
  });

  it('runs the full certificate cycle across two claims', async () => {
    await setUpContract();

    const first = await svc.check({ issueKey: 'CB-2', source: { attachmentId: '201' } });
    expect(first.certNo).toBe(1);
    expect(first.report.valuation.certified.amountDue).toBe(21418950);
    const { certificate } = await svc.issueCertificate({ issueKey: 'CB-2', source: { attachmentId: '201' }, expectedAmountDue: 21418950, accountId: 'qs-1' });
    expect(certificate).toMatchObject({ certNo: 1, issueKey: 'CB-2', amountDue: 21418950 });
    expect(jira.properties['CB-2:claimcheck-certificate']).toMatchObject({ certNo: 1 });
    expect(jira.comments.at(-1).body.content[0].content[0].content[0].text).toMatch(/Certificate No\. 1 issued/);

    const second = await svc.check({ issueKey: 'CB-3', source: { attachmentId: '301' } });
    expect(second.certNo).toBe(2);
    expect(second.sheet).toBe('Measurement');
    expect(second.report.valuation.certified.amountDue).toBe(23067900);
    expect(second.report.counts.critical).toBe(5);

    await svc.postReview({ issueKey: 'CB-3', source: { attachmentId: '301' } });
    expect(JSON.stringify(jira.comments.at(-1).body)).toMatch(/Rate differs from the contract/);

    await expect(svc.issueCertificate({ issueKey: 'CB-3', source: { attachmentId: '301' }, expectedAmountDue: 37750287.5 })).rejects.toMatchObject({ code: 'STALE' });
    await svc.issueCertificate({ issueKey: 'CB-3', source: { attachmentId: '301' }, expectedAmountDue: 23067900, accountId: 'qs-1' });

    const contract = await svc.getContract(PROJECT);
    expect(contract.ledger.map((c) => c.certNo)).toEqual([1, 2]);
    expect(contract.ledgerSummary.netToDate).toBe(44486850);

    // Re-checking certificate 1's claim still compares it with nothing before it.
    const again = await svc.getIssueState({ issueKey: 'CB-2' });
    expect(again).toMatchObject({ certNo: 1, isLatest: false });
    expect(again.certificate.amountDue).toBe(21418950);
  });

  it('refuses a second certificate on the same issue and revokes only the latest', async () => {
    await setUpContract();
    await svc.issueCertificate({ issueKey: 'CB-2', source: { attachmentId: '201' }, expectedAmountDue: 21418950, accountId: 'qs-1' });
    await expect(svc.issueCertificate({ issueKey: 'CB-2', source: { attachmentId: '201' }, expectedAmountDue: 21418950 })).rejects.toMatchObject({ code: 'ALREADY_CERTIFIED' });
    await svc.issueCertificate({ issueKey: 'CB-3', source: { attachmentId: '301' }, expectedAmountDue: 23067900, accountId: 'qs-1' });
    await expect(svc.revokeCertificate({ issueKey: 'CB-2', accountId: 'qs-1' })).rejects.toThrow(/Only the latest/);
    expect(await svc.revokeCertificate({ issueKey: 'CB-3', accountId: 'qs-1' })).toEqual({ revoked: 2 });
    expect(jira.properties['CB-3:claimcheck-certificate']).toBeUndefined();
    expect((await svc.getIssueState({ issueKey: 'CB-3' })).certNo).toBe(2);
  });

  it('checks permissions', async () => {
    await setUpContract();
    jira.perms = { EDIT_ISSUES: false, ADMINISTER_PROJECTS: false };
    await expect(svc.issueCertificate({ issueKey: 'CB-2', source: { attachmentId: '201' }, expectedAmountDue: 21418950 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(svc.saveSettings({ ...PROJECT, settings: {} })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(svc.importContractFile({ ...PROJECT, kind: 'boq', source: { issueKey: 'CB-1', attachmentId: '101' } })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('asks before replacing a BoQ that has certificates against it', async () => {
    await setUpContract();
    await svc.issueCertificate({ issueKey: 'CB-2', source: { attachmentId: '201' }, expectedAmountDue: 21418950 });
    await expect(svc.importContractFile({ ...PROJECT, kind: 'boq', source: { issueKey: 'CB-1', attachmentId: '101' } })).rejects.toMatchObject({ code: 'CONFIRM_REPLACE' });
    await expect(svc.importContractFile({ ...PROJECT, kind: 'boq', replace: true, source: { issueKey: 'CB-1', attachmentId: '101' } })).resolves.toMatchObject({ items: 24 });
  });

  it('checks a pasted claim and explains bad input', async () => {
    await setUpContract();
    const pasted = readSample('claim-ipc01.csv').toString('utf8');
    const r = await svc.check({ issueKey: 'CB-2', source: { text: pasted } });
    expect(r.fileName).toBe('pasted claim.csv');
    await expect(svc.check({ issueKey: 'CB-2', source: { text: '   ' } })).rejects.toThrow(/Paste the claim/);
    await expect(svc.check({ issueKey: 'CB-2', source: { text: 'hello,world\n1,2' } })).rejects.toThrow(/header row/);
    await expect(svc.check({ issueKey: 'CB-3', source: { attachmentId: '302' } })).rejects.toThrow(/not a CSV or .xlsx/);
    await expect(svc.check({ issueKey: 'CB-3', source: { attachmentId: '999' } })).rejects.toThrow(/no longer attached/);
  });

  it('rejects bad settings with a plain message', async () => {
    await expect(svc.saveSettings({ ...PROJECT, settings: { retentionPct: 'abc' } })).rejects.toBeInstanceOf(UserError);
  });

  it('answers the Rovo action with a summary', async () => {
    await setUpContract();
    await svc.issueCertificate({ issueKey: 'CB-2', source: { attachmentId: '201' }, expectedAmountDue: 21418950 });
    const r = await svc.checkForAgent({ issueKey: 'cb-3' });
    expect(r).toMatchObject({ issueKey: 'CB-3', file: 'claim-ipc02.xlsx', certificateNo: 2, claimedAmountDue: 37750287.5, recommendedAmountDue: 23067900 });
    expect(r.findings.length).toBeGreaterThan(5);
    await expect(svc.checkForAgent({ issueKey: 'not a key' })).rejects.toThrow(/not an issue key/);
  });

  // IPC 01 has no errors, but materials on site at 80% and advance recovery make the
  // sum to certify (21,418,950) lower than the sum claimed (21,943,950).
  it('does not call an error-free claim "as claimed" when the contract terms change the sum', async () => {
    await setUpContract();
    const r = await svc.checkForAgent({ issueKey: 'CB-2' });
    expect(r).toMatchObject({ claimedAmountDue: 21943950, recommendedAmountDue: 21418950, difference: -525000 });
    expect(r.verdict).not.toMatch(/as claimed/i);
    expect(r.verdict).toMatch(/contract terms/);
    expect(r.findings.map((f) => f.finding).join(' ')).toMatch(/Materials on site/);
    expect(r.findings.reduce((s, f) => s + f.effect, 0)).toBe(-525000);

    await svc.postReview({ issueKey: 'CB-2', source: { attachmentId: '201' } });
    const comment = JSON.stringify(jira.comments.at(-1).body);
    expect(comment).not.toMatch(/certified as submitted/);
    expect(comment).toMatch(/contract terms adjust the amount/);
    expect(comment).toMatch(/Materials on site/);
  });
});
