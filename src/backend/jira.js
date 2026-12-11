// Jira REST calls, made as the signed-in user so Jira's own permissions apply.

import api, { route } from '@forge/api';
import { UserError } from './service.js';

async function failure(res, what) {
  let detail = '';
  try {
    const body = await res.json();
    detail = [...(body.errorMessages ?? []), ...Object.values(body.errors ?? {})].join(' ');
  } catch {
    // body was not JSON
  }
  if (res.status === 404) return new UserError(`${what}: not found, or you don't have permission to see it.`, 'NOT_FOUND');
  if (res.status === 401 || res.status === 403) return new UserError(`${what}: you don't have permission to do this.`, 'FORBIDDEN');
  return new Error(`${what} failed (${res.status})${detail ? `: ${detail}` : ''}`);
}

export function createJira(asUser = () => api.asUser()) {
  const request = (r, init) => asUser().requestJira(r, init);
  return {
    async getIssue(issueKey) {
      const res = await request(route`/rest/api/3/issue/${issueKey}?fields=summary,project,attachment`, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw await failure(res, `Reading issue ${issueKey}`);
      return res.json();
    },

    async getAttachmentContent(attachmentId) {
      const res = await request(route`/rest/api/3/attachment/content/${attachmentId}?redirect=false`);
      if (!res.ok) throw await failure(res, 'Downloading the attachment');
      return res.arrayBuffer();
    },

    async addComment(issueKey, body) {
      const res = await request(route`/rest/api/3/issue/${issueKey}/comment`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      if (!res.ok) throw await failure(res, `Commenting on ${issueKey}`);
      return res.json();
    },

    async setIssueProperty(issueKey, propertyKey, value) {
      const res = await request(route`/rest/api/3/issue/${issueKey}/properties/${propertyKey}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value),
      });
      if (!res.ok) throw await failure(res, `Saving the certificate on ${issueKey}`);
    },

    async deleteIssueProperty(issueKey, propertyKey) {
      const res = await request(route`/rest/api/3/issue/${issueKey}/properties/${propertyKey}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw await failure(res, `Removing the certificate from ${issueKey}`);
    },

    /** @returns {Promise<Record<string, boolean>>} */
    async myPermissions({ issueKey, projectKey }, keys) {
      const permissions = keys.join(',');
      const r = issueKey
        ? route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=${permissions}`
        : route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${permissions}`;
      const res = await request(r, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw await failure(res, 'Checking your permissions');
      const body = await res.json();
      return Object.fromEntries(keys.map((key) => [key, Boolean(body.permissions?.[key]?.havePermission)]));
    },
  };
}
