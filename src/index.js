const Resolver = require('@forge/resolver').default;
const api = require('@forge/api').default;
const { route } = require('@forge/api');
const { classifyIncident, buildPostMortemMarkdown } = require('./triage');

const resolver = new Resolver();

async function fetchJiraIssue(issueKey) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,priority,status,labels`);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to fetch Jira issue ${issueKey}: ${res.status} ${text}`);
  }
  return res.json();
}

async function searchConfluenceRunbooks(query) {
  const safeQuery = String(query || 'runbook').replace(/"/g, '\\"');
  const cql = `type = page AND text ~ "${safeQuery}"`;
  const res = await api.asApp().requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=5`);
  if (!res.ok) {
    return [];
  }
  const data = await res.json();
  const baseUrl = data._links?.base || '';
  return (data.results || []).map((page) => ({
    id: page.id,
    title: page.title,
    url: `${baseUrl}${page._links?.webui || ''}`,
  }));
}

async function triageIssueByKey(issueKey) {
  const issue = await fetchJiraIssue(issueKey);
  const summary = issue.fields?.summary || '';
  const description = issue.fields?.description || '';
  const priority = issue.fields?.priority?.name || 'Medium';
  const status = issue.fields?.status?.name || 'Open';

  const triage = classifyIncident(summary, description, priority);
  const runbooks = await searchConfluenceRunbooks(triage.runbookQuery);

  return {
    issueKey,
    summary,
    priority,
    status,
    triage,
    runbooks,
  };
}

resolver.define('triageCurrentIssue', async (req) => {
  const issueKey = req.context?.extension?.issue?.key || req.payload?.issueKey;
  if (!issueKey) {
    throw new Error('No Jira issue key found in context.');
  }
  return triageIssueByKey(issueKey);
});

resolver.define('generatePostMortem', async (req) => {
  const issueKey = req.context?.extension?.issue?.key || req.payload?.issueKey;
  if (!issueKey) {
    throw new Error('No Jira issue key found in context.');
  }
  const result = await triageIssueByKey(issueKey);
  const markdown = buildPostMortemMarkdown(result);
  return { ...result, markdown };
});

exports.panelResolverHandler = resolver.getDefinitions();

exports.rovoTriageHandler = async (payload) => {
  return triageIssueByKey(payload.issueKey);
};

exports.rovoRunbookHandler = async (payload) => {
  const runbooks = await searchConfluenceRunbooks(payload.query);
  return { query: payload.query, count: runbooks.length, runbooks };
};

exports.rovoPostmortemHandler = async (payload) => {
  const result = await triageIssueByKey(payload.issueKey);
  const markdown = buildPostMortemMarkdown(result);
  return {
    issueKey: payload.issueKey,
    spaceKey: payload.spaceKey || null,
    markdown,
  };
};
