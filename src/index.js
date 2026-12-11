import { createService, UserError } from './backend/service.js';
import { createJira } from './backend/jira.js';
import { store } from './backend/store.js';

export { handler } from './resolvers/index.js';

const service = createService({ jira: createJira(), store });

/**
 * Rovo action: check the newest claim on an issue and say what should be
 * certified. It reads only; certificates are issued by a person in the panel.
 */
export async function checkPaymentClaim(payload) {
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey;
  if (!issueKey) return { error: 'Tell me which issue holds the payment claim, for example CB-12.' };
  try {
    return await service.checkForAgent({ issueKey: String(issueKey), fileName: payload?.fileName });
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    console.error('ClaimCheck action error', e);
    return { error: 'ClaimCheck could not check that claim. Try again from the ClaimCheck panel on the issue.' };
  }
}
