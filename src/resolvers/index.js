import Resolver from '@forge/resolver';
import { createService, UserError } from '../backend/service.js';
import { createJira } from '../backend/jira.js';
import { store } from '../backend/store.js';

const service = createService({ jira: createJira(), store });
const resolver = new Resolver();

// Every resolver answers { ok: true, data } or { ok: false, error }, so the UI can
// show a plain message instead of a stack trace.
const handle = (fn) => async (req) => {
  try {
    return { ok: true, data: await fn(req) };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message, code: e.code };
    console.error('ClaimCheck resolver error', e);
    return { ok: false, error: 'Something went wrong in ClaimCheck. Try again, and if it keeps happening, check the app logs.', code: 'INTERNAL' };
  }
};

// Where the panel is rendered, Forge supplies the issue and project; the client never names them.
const issueKey = (context) => {
  const key = context?.extension?.issue?.key;
  if (!key) throw new UserError('Open ClaimCheck from a Jira issue.');
  return key;
};
const project = (context) => {
  const p = context?.extension?.project;
  if (!p?.id) throw new UserError('Open ClaimCheck from a Jira project.');
  return { projectId: String(p.id), projectKey: p.key };
};
const source = (payload) => (payload?.text !== undefined ? { text: payload.text, fileName: payload.fileName } : { attachmentId: payload?.attachmentId });

resolver.define('getIssueState', handle(({ context }) => service.getIssueState({ issueKey: issueKey(context) })));
resolver.define('checkClaim', handle(({ payload, context }) => service.check({ issueKey: issueKey(context), source: source(payload) })));
resolver.define('postReview', handle(({ payload, context }) => service.postReview({ issueKey: issueKey(context), source: source(payload) })));
resolver.define('issueCertificate', handle(({ payload, context }) => service.issueCertificate({
  issueKey: issueKey(context),
  source: source(payload),
  expectedAmountDue: payload?.expectedAmountDue,
  accountId: context.accountId,
})));
resolver.define('revokeCertificate', handle(({ context }) => service.revokeCertificate({ issueKey: issueKey(context), accountId: context.accountId })));

resolver.define('getContract', handle(({ context }) => service.getContract(project(context))));
resolver.define('saveSettings', handle(({ payload, context }) => service.saveSettings({ ...project(context), settings: payload?.settings ?? {} })));
resolver.define('listFiles', handle(({ payload }) => service.listFiles({ issueKey: payload?.issueKey })));
resolver.define('importContractFile', handle(({ payload, context }) => service.importContractFile({
  ...project(context),
  kind: payload?.kind,
  replace: Boolean(payload?.replace),
  source: payload?.text !== undefined ? { text: payload.text, fileName: payload.fileName } : { issueKey: payload?.issueKey, attachmentId: payload?.attachmentId },
})));

export const handler = resolver.getDefinitions();
