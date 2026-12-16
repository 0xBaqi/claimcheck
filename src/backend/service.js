// ClaimCheck's application logic. Jira and storage are passed in, so the same
// code serves the issue panel, the contract page and the Rovo action, and the
// tests run it against in-memory fakes.

import { readTable, SUPPORTED } from '../engine/files.js';
import { parseBoqSheets, parseClaimSheets } from '../engine/sheet.js';
import { checkClaim, normalizeSettings, DEFAULT_SETTINGS } from '../engine/check.js';
import { toCertificate, ledgerSummary } from '../engine/ledger.js';
import { round2 } from '../engine/numbers.js';
import { reviewComment, certificateComment, revokeComment } from './adf.js';

export class UserError extends Error {
  constructor(message, code = 'USER_ERROR') {
    super(message);
    this.code = code;
  }
}

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_PASTE_CHARS = 2 * 1024 * 1024;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

function checkIssueKey(issueKey) {
  const key = String(issueKey ?? '').trim().toUpperCase();
  if (!ISSUE_KEY.test(key)) throw new UserError(`"${String(issueKey ?? '').slice(0, 30)}" is not an issue key like CB-12.`);
  return key;
}

const claimFiles = (attachments) =>
  attachments
    .filter((a) => SUPPORTED.test(a.filename))
    .sort((a, b) => String(b.created).localeCompare(String(a.created)))
    .map((a) => ({ id: String(a.id), filename: a.filename, size: a.size, created: a.created, author: a.author?.displayName ?? null }));

export function createService({ jira, store, now = () => new Date().toISOString() }) {
  async function loadIssue(issueKey) {
    const issue = await jira.getIssue(checkIssueKey(issueKey));
    return {
      id: String(issue.id),
      key: issue.key,
      summary: issue.fields?.summary ?? '',
      projectId: String(issue.fields?.project?.id),
      projectKey: issue.fields?.project?.key,
      attachments: issue.fields?.attachment ?? [],
    };
  }

  async function readSource(issue, source) {
    if (source?.text !== undefined) {
      const text = String(source.text);
      if (!text.trim()) throw new UserError('Paste the claim as CSV first.');
      if (text.length > MAX_PASTE_CHARS) throw new UserError('The pasted text is too long. Attach the file to the issue instead.');
      return { fileName: source.fileName || 'pasted claim.csv', sheets: await readTable('pasted.csv', text) };
    }
    const attachment = issue.attachments.find((a) => String(a.id) === String(source?.attachmentId));
    if (!attachment) throw new UserError('That file is no longer attached to the issue. Pick another file.');
    if (!SUPPORTED.test(attachment.filename)) throw new UserError(`${attachment.filename} is not a CSV or .xlsx file.`);
    if (attachment.size > MAX_ATTACHMENT_BYTES) throw new UserError(`${attachment.filename} is larger than 10 MB.`);
    const data = await jira.getAttachmentContent(attachment.id);
    try {
      return { fileName: attachment.filename, attachmentId: String(attachment.id), sheets: await readTable(attachment.filename, data) };
    } catch (e) {
      throw new UserError(`${attachment.filename}: ${e.message}`);
    }
  }

  async function loadContract(projectId) {
    const contract = await store.getContract(projectId);
    if (!contract || !contract.boq?.length) return null;
    return contract;
  }

  function contractSummary(contract) {
    if (!contract) return null;
    const settings = normalizeSettings(contract.settings);
    const boqTotal = round2(contract.boq.reduce((s, i) => s + (i.amount ?? 0), 0));
    return {
      settings,
      boqItems: contract.boq.length,
      boqTotal,
      variationItems: contract.variations?.length ?? 0,
      variationTotal: round2((contract.variations ?? []).reduce((s, i) => s + (i.amount ?? 0), 0)),
      contractSum: settings.contractSum ?? boqTotal,
      boqSource: contract.boqSource ?? null,
      variationSource: contract.variationSource ?? null,
      updatedAt: contract.updatedAt ?? null,
    };
  }

  /** The certificate this issue holds, and the one before it to check against. */
  async function ledgerPosition(projectId, issueId) {
    const ledger = await store.getLedger(projectId);
    const own = ledger.find((c) => c.issueId === issueId) ?? null;
    const lastCertNo = ledger.reduce((n, c) => Math.max(n, c.certNo), 0);
    const certNo = own ? own.certNo : lastCertNo + 1;
    const previousEntry = ledger.filter((c) => c.certNo < certNo).sort((a, b) => b.certNo - a.certNo)[0];
    const previous = previousEntry ? await store.getCertificate(projectId, previousEntry.certNo) : null;
    return { ledger, own, certNo, lastCertNo, previous };
  }

  async function runCheck(issue, source) {
    const contract = await loadContract(issue.projectId);
    if (!contract) throw new UserError('This project has no contract in ClaimCheck yet. A project admin can add the bill of quantities on the ClaimCheck project page.', 'NO_CONTRACT');
    const { fileName, attachmentId, sheets } = await readSource(issue, source);
    let claim;
    try {
      claim = parseClaimSheets(sheets);
    } catch (e) {
      throw new UserError(`${fileName}: ${e.message}`);
    }
    const position = await ledgerPosition(issue.projectId, issue.id);
    const report = checkClaim({ boq: contract.boq, variations: contract.variations ?? [], claim, previous: position.previous, settings: contract.settings });
    return { report, fileName, attachmentId, sheet: claim.sheet, problems: claim.problems.slice(0, 20), position };
  }

  async function permissions(issueKey) {
    const p = await jira.myPermissions({ issueKey }, ['EDIT_ISSUES', 'ADMINISTER_PROJECTS']);
    return { canCertify: Boolean(p.EDIT_ISSUES), canConfigure: Boolean(p.ADMINISTER_PROJECTS) };
  }

  return {
    async getIssueState({ issueKey }) {
      const issue = await loadIssue(issueKey);
      const [contract, position, perms, lastCheck] = await Promise.all([
        loadContract(issue.projectId),
        ledgerPosition(issue.projectId, issue.id),
        permissions(issue.key),
        store.getIssueState(issue.id),
      ]);
      const certificate = position.own ? await store.getCertificate(issue.projectId, position.own.certNo) : null;
      return {
        issue: { key: issue.key, id: issue.id, summary: issue.summary, projectKey: issue.projectKey },
        contract: contractSummary(contract),
        files: claimFiles(issue.attachments),
        certNo: position.certNo,
        isLatest: Boolean(position.own) && position.own.certNo === position.lastCertNo,
        certificate,
        permissions: perms,
        lastCheck: lastCheck ?? null,
      };
    },

    async check({ issueKey, source }) {
      const issue = await loadIssue(issueKey);
      const result = await runCheck(issue, source);
      const lastCheck = {
        checkedAt: now(),
        fileName: result.fileName,
        attachmentId: result.attachmentId ?? null,
        verdict: result.report.verdict,
        counts: result.report.counts,
        claimedDue: result.report.valuation.claimed.amountDue,
        certifiedDue: result.report.valuation.certified.amountDue,
      };
      await store.setIssueState(issue.id, lastCheck);
      return { report: result.report, fileName: result.fileName, sheet: result.sheet, problems: result.problems, certNo: result.position.certNo, lastCheck };
    },

    async postReview({ issueKey, source }) {
      const issue = await loadIssue(issueKey);
      const { report, fileName, position } = await runCheck(issue, source);
      await jira.addComment(issue.key, reviewComment(report, { certNo: position.certNo, fileName }));
      return { posted: true };
    },

    async issueCertificate({ issueKey, source, expectedAmountDue, accountId, userName }) {
      const issue = await loadIssue(issueKey);
      const perms = await permissions(issue.key);
      if (!perms.canCertify) throw new UserError('You need permission to edit this issue to issue a certificate.', 'FORBIDDEN');
      const { report, fileName, attachmentId, position } = await runCheck(issue, source);
      if (position.own) throw new UserError(`This issue already holds certificate No. ${position.own.certNo}.`, 'ALREADY_CERTIFIED');
      if (expectedAmountDue === undefined || Math.abs(report.valuation.certified.amountDue - Number(expectedAmountDue)) > 0.005) {
        throw new UserError('The claim or the contract changed since you checked it. Check the claim again, then issue the certificate.', 'STALE');
      }
      const certificate = toCertificate(report, {
        certNo: position.certNo,
        issueKey: issue.key,
        issueId: issue.id,
        claimFile: fileName,
        certifiedBy: accountId ?? null,
        date: now(),
      });
      certificate.attachmentId = attachmentId ?? null;
      const saved = await store.addCertificate(issue.projectId, certificate);
      if (!saved) throw new UserError(`Certificate No. ${certificate.certNo} was just issued on another issue. Check the claim again.`, 'STALE');
      await jira.setIssueProperty(issue.key, 'claimcheck-certificate', { certNo: certificate.certNo, amountDue: certificate.amountDue, payable: certificate.payable, date: certificate.date });
      await jira.addComment(issue.key, certificateComment(report, certificate, { userName }));
      return { certificate };
    },

    async revokeCertificate({ issueKey, accountId }) {
      const issue = await loadIssue(issueKey);
      const position = await ledgerPosition(issue.projectId, issue.id);
      if (!position.own) throw new UserError('This issue has no certificate to revoke.');
      if (position.own.certNo !== position.lastCertNo) throw new UserError(`Only the latest certificate (No. ${position.lastCertNo}) can be revoked.`);
      const perms = await permissions(issue.key);
      if (!perms.canConfigure && position.own.certifiedBy !== accountId) {
        throw new UserError('Only a project admin or the person who issued the certificate can revoke it.', 'FORBIDDEN');
      }
      await store.removeCertificate(issue.projectId, position.own.certNo);
      await jira.deleteIssueProperty(issue.key, 'claimcheck-certificate');
      await jira.addComment(issue.key, revokeComment(position.own.certNo));
      return { revoked: position.own.certNo };
    },

    async getContract({ projectId, projectKey }) {
      const [contract, ledger, perms] = await Promise.all([
        store.getContract(projectId),
        store.getLedger(projectId),
        jira.myPermissions({ projectKey }, ['ADMINISTER_PROJECTS']),
      ]);
      const summary = contract?.boq?.length ? contractSummary(contract) : null;
      const settings = normalizeSettings(contract?.settings ?? {});
      return {
        settings,
        defaults: DEFAULT_SETTINGS,
        summary,
        boq: contract?.boq ?? [],
        variations: contract?.variations ?? [],
        ledger: [...ledger].sort((a, b) => a.certNo - b.certNo),
        ledgerSummary: ledgerSummary(ledger, summary?.contractSum ?? 0),
        canConfigure: Boolean(perms.ADMINISTER_PROJECTS),
      };
    },

    async saveSettings({ projectId, projectKey, settings }) {
      const perms = await jira.myPermissions({ projectKey }, ['ADMINISTER_PROJECTS']);
      if (!perms.ADMINISTER_PROJECTS) throw new UserError('Only a project admin can change the contract settings.', 'FORBIDDEN');
      let clean;
      try {
        clean = normalizeSettings(settings);
      } catch (e) {
        throw new UserError(e.message);
      }
      const contract = (await store.getContract(projectId)) ?? {};
      await store.setContract(projectId, { ...contract, settings: clean, updatedAt: now() });
      return { settings: clean };
    },

    async listFiles({ issueKey }) {
      const issue = await loadIssue(issueKey);
      return { issueKey: issue.key, files: claimFiles(issue.attachments) };
    },

    async importContractFile({ projectId, projectKey, kind, source, replace = false }) {
      if (!['boq', 'variations'].includes(kind)) throw new UserError('Choose a bill of quantities or a list of variations.');
      const perms = await jira.myPermissions({ projectKey }, ['ADMINISTER_PROJECTS']);
      if (!perms.ADMINISTER_PROJECTS) throw new UserError('Only a project admin can change the contract.', 'FORBIDDEN');
      let issue = { attachments: [] };
      if (source?.issueKey) {
        issue = await loadIssue(source.issueKey);
        if (issue.projectId !== String(projectId)) throw new UserError(`${issue.key} is in another project. Attach the file to an issue in this project.`);
      }
      const { fileName, sheets } = await readSource(issue, source);
      let parsed;
      try {
        parsed = parseBoqSheets(sheets, { source: kind === 'boq' ? 'boq' : 'variation' });
      } catch (e) {
        throw new UserError(`${fileName}: ${e.message}`);
      }
      if (parsed.items.length === 0) throw new UserError(`${fileName}: no priced items were found.`);
      const contract = (await store.getContract(projectId)) ?? {};
      const ledger = await store.getLedger(projectId);
      if (kind === 'boq' && contract.boq?.length && ledger.length > 0 && !replace) {
        throw new UserError(`${ledger.length} certificate(s) have been issued against the current BoQ. Confirm that you want to replace it; changes after award normally go in as variations.`, 'CONFIRM_REPLACE');
      }
      const meta = { fileName, issueKey: source?.issueKey ? issue.key : null, importedAt: now(), items: parsed.items.length };
      const next = { ...contract, settings: contract.settings ?? {}, updatedAt: now() };
      if (kind === 'boq') {
        next.boq = parsed.items;
        next.boqSource = meta;
      } else {
        next.variations = parsed.items;
        next.variationSource = meta;
      }
      await store.setContract(projectId, next);
      return { items: parsed.items.length, total: round2(parsed.items.reduce((s, i) => s + (i.amount ?? 0), 0)), problems: parsed.problems.slice(0, 20), fileName };
    },

    /** Used by the Rovo action: check the newest claim file on an issue. */
    async checkForAgent({ issueKey, fileName }) {
      const issue = await loadIssue(issueKey);
      const files = claimFiles(issue.attachments);
      const file = fileName ? files.find((f) => f.filename.toLowerCase() === String(fileName).toLowerCase()) : files[0];
      if (!file) throw new UserError(`${issue.key} has no CSV or .xlsx claim attached${fileName ? ` named ${fileName}` : ''}.`);
      const { report, position } = await runCheck(issue, { attachmentId: file.id });
      const v = report.valuation;
      return {
        issueKey: issue.key,
        file: file.filename,
        certificateNo: position.certNo,
        alreadyCertified: Boolean(position.own),
        currency: report.settings.currency,
        verdict: report.verdict === 'clean' && Math.abs(v.difference) >= 0.005
          ? 'No errors found, but the contract terms change the amount to certify'
          : { clean: 'Can be certified as claimed', review: 'Needs checking before certifying', adjusted: 'Needs adjusting before certifying' }[report.verdict],
        claimedAmountDue: v.claimed.amountDue,
        recommendedAmountDue: v.certified.amountDue,
        difference: v.difference,
        payableIncludingTaxes: v.certified.payable,
        percentComplete: v.percentComplete,
        findings: report.findings.filter((f) => f.severity !== 'info' || f.impact).slice(0, 15).map((f) => ({ severity: f.severity, item: f.itemKey, finding: `${f.title}. ${f.detail}`, effect: f.impact })),
        note: 'Certificates are issued by a person from the ClaimCheck panel on the issue; this check changes nothing.',
      };
    },
  };
}
