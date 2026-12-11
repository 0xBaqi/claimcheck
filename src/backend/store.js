// Forge Key-Value Store persistence. Long item lists are split into chunks so
// a large bill of quantities stays well under the per-value size limit.

import { kvs } from '@forge/kvs';

const CHUNK = 150;
const k = {
  contract: (p) => `cc:contract:${p}`,
  items: (p, kind, i) => `cc:${kind}:${p}:${i}`,
  ledger: (p) => `cc:ledger:${p}`,
  cert: (p, n) => `cc:cert:${p}:${n}`,
  issue: (id) => `cc:issue:${id}`,
};

async function writeChunks(projectId, kind, items, previousCount) {
  const chunks = [];
  for (let i = 0; i < items.length; i += CHUNK) chunks.push(items.slice(i, i + CHUNK));
  await Promise.all(chunks.map((c, i) => kvs.set(k.items(projectId, kind, i), c)));
  for (let i = chunks.length; i < (previousCount ?? 0); i += 1) await kvs.delete(k.items(projectId, kind, i));
  return chunks.length;
}

async function readChunks(projectId, kind, count) {
  const chunks = await Promise.all(Array.from({ length: count ?? 0 }, (_, i) => kvs.get(k.items(projectId, kind, i))));
  return chunks.flatMap((c) => c ?? []);
}

const ledgerEntry = (c) => ({
  certNo: c.certNo,
  issueKey: c.issueKey,
  issueId: c.issueId,
  date: c.date,
  claimFile: c.claimFile,
  certifiedBy: c.certifiedBy,
  claimedDue: c.claimedDue,
  amountDue: c.amountDue,
  payable: c.payable,
  grossValuation: c.grossValuation,
  netCumulative: c.netCumulative,
  retention: c.retention,
  advanceRecovered: c.advanceRecovered,
  work: c.work,
  findings: c.findings,
});

export const store = {
  async getContract(projectId) {
    const head = await kvs.get(k.contract(projectId));
    if (!head) return null;
    const [boq, variations] = await Promise.all([readChunks(projectId, 'boq', head.boqChunks), readChunks(projectId, 'var', head.varChunks)]);
    const { boqChunks, varChunks, ...rest } = head;
    return { ...rest, boq, variations };
  },

  async setContract(projectId, contract) {
    const old = await kvs.get(k.contract(projectId));
    const { boq, variations, ...rest } = contract;
    const boqChunks = boq ? await writeChunks(projectId, 'boq', boq, old?.boqChunks) : old?.boqChunks ?? 0;
    const varChunks = variations ? await writeChunks(projectId, 'var', variations, old?.varChunks) : old?.varChunks ?? 0;
    await kvs.set(k.contract(projectId), { ...rest, boqChunks, varChunks });
  },

  async getLedger(projectId) {
    return (await kvs.get(k.ledger(projectId))) ?? [];
  },

  async getCertificate(projectId, certNo) {
    return (await kvs.get(k.cert(projectId, certNo))) ?? null;
  },

  /** Returns false when another certificate already took this number. */
  async addCertificate(projectId, certificate) {
    try {
      await kvs.set(k.cert(projectId, certificate.certNo), certificate, { keyPolicy: 'FAIL_IF_EXISTS' });
    } catch (e) {
      if (await kvs.get(k.cert(projectId, certificate.certNo))) return false;
      throw e;
    }
    const ledger = (await kvs.get(k.ledger(projectId))) ?? [];
    await kvs.set(k.ledger(projectId), [...ledger.filter((c) => c.certNo !== certificate.certNo), ledgerEntry(certificate)]);
    return true;
  },

  async removeCertificate(projectId, certNo) {
    const ledger = (await kvs.get(k.ledger(projectId))) ?? [];
    await kvs.set(k.ledger(projectId), ledger.filter((c) => c.certNo !== certNo));
    await kvs.delete(k.cert(projectId, certNo));
  },

  async getIssueState(issueId) {
    return (await kvs.get(k.issue(issueId))) ?? null;
  },

  async setIssueState(issueId, state) {
    await kvs.set(k.issue(issueId), state);
  },
};
