const Resolver = require('@forge/resolver').default;
const api = require('@forge/api').default;
const { route } = require('@forge/api');
const {
  classifyIncident,
  buildPostMortemMarkdown,
  buildPostMortemStorageHtml,
  buildJiraTriageAdf,
} = require('./triage');

const resolver = new Resolver();

async function fetchJiraIssue(issueKey) {
  const res = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,description,priority,status,labels`
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to fetch Jira issue ${issueKey}: ${res.status} ${text}`);
  }
  return res.json();
}

async function searchConfluenceRunbooks(query) {
  const safeQuery = String(query || 'runbook').replace(/"/g, '\\"');
  const cql = `type = page AND text ~ "${safeQuery}"`;
  const res = await api.asApp().requestConfluence(
    route`/wiki/rest/api/content/search?cql=${cql}&limit=5`
  );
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

async function listConfluenceSpaces() {
  const res = await api.asApp().requestConfluence(
    route`/wiki/rest/api/space?type=global&limit=25`
  );
  if (!res.ok) {
    return [];
  }
  const data = await res.json();
  return (data.results || []).map((space) => ({
    key: space.key,
    name: space.name,
  }));
}

async function publishConfluencePostMortem(result, spaceKey) {
  const cleanSpaceKey = String(spaceKey || '').trim();
  if (!cleanSpaceKey) {
    throw new Error('A Confluence spaceKey is required to publish a post-mortem page.');
  }
  const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const title = `Post-Mortem: ${result.issueKey} — ${result.summary} (${timestamp} UTC)`;
  const storageValue = buildPostMortemStorageHtml(result);

  const res = await api.asApp().requestConfluence(route`/wiki/rest/api/content`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'page',
      title,
      space: { key: cleanSpaceKey },
      body: {
        storage: {
          value: storageValue,
          representation: 'storage',
        },
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to create Confluence page in space "${cleanSpaceKey}": ${res.status} ${text}`);
  }

  const page = await res.json();
  const baseUrl = page._links?.base || '';
  return {
    pageId: page.id,
    title: page.title,
    url: `${baseUrl}${page._links?.webui || ''}`,
    spaceKey: cleanSpaceKey,
  };
}

async function postJiraComment(issueKey, adfDoc) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: adfDoc }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to post comment on ${issueKey}: ${res.status} ${text}`);
  }
  const comment = await res.json();
  return { commentId: comment.id };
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

function getIssueKey(req) {
  const issueKey = req.context?.extension?.issue?.key || req.payload?.issueKey;
  if (!issueKey) {
    throw new Error('No Jira issue key found in context.');
  }
  return issueKey;
}

resolver.define('triageCurrentIssue', async (req) => {
  return triageIssueByKey(getIssueKey(req));
});

resolver.define('listSpaces', async () => {
  const spaces = await listConfluenceSpaces();
  return { spaces };
});

resolver.define('postTriageComment', async (req) => {
  const issueKey = getIssueKey(req);
  const result = await triageIssueByKey(issueKey);
  const adf = buildJiraTriageAdf(result);
  const comment = await postJiraComment(issueKey, adf);
  return { issueKey, ...comment };
});

resolver.define('generatePostMortem', async (req) => {
  const issueKey = getIssueKey(req);
  const result = await triageIssueByKey(issueKey);
  const markdown = buildPostMortemMarkdown(result);
  return { ...result, markdown };
});

resolver.define('publishPostMortem', async (req) => {
  const issueKey = getIssueKey(req);
  const spaceKey = req.payload?.spaceKey;
  const result = await triageIssueByKey(issueKey);
  const page = await publishConfluencePostMortem(result, spaceKey);
  const markdown = buildPostMortemMarkdown(result);
  return { ...result, markdown, page };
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
  let page = null;
  if (payload.spaceKey) {
    page = await publishConfluencePostMortem(result, payload.spaceKey);
  }
  return {
    issueKey: payload.issueKey,
    spaceKey: payload.spaceKey || null,
    published: Boolean(page),
    page,
    markdown,
  };
};
