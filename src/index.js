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
  const seen = new Map();
  const addSpace = (key, name) => {
    const cleanKey = String(key || '').trim();
    if (cleanKey && !seen.has(cleanKey)) {
      seen.set(cleanKey, { key: cleanKey, name: String(name || cleanKey).trim() });
    }
  };

  // 1. Confluence REST API v1 spaces endpoint
  try {
    const res = await api.asApp().requestConfluence(route`/wiki/rest/api/space?limit=25`);
    if (res.ok) {
      const data = await res.json();
      for (const space of data.results || []) {
        addSpace(space.key, space.name);
      }
    } else {
      console.warn(`listConfluenceSpaces v1 failed: ${res.status}`);
    }
  } catch (err) {
    console.warn(`listConfluenceSpaces v1 error: ${err.message}`);
  }

  // 2. Fallback: extract spaces from accessible pages via CQL search (uses verified search:confluence scope)
  if (seen.size === 0) {
    try {
      const cql = 'type = page';
      const res = await api.asApp().requestConfluence(
        route`/wiki/rest/api/content/search?cql=${cql}&expand=space&limit=25`
      );
      if (res.ok) {
        const data = await res.json();
        for (const page of data.results || []) {
          if (page.space?.key) {
            addSpace(page.space.key, page.space.name || page.space.key);
          } else {
            const match = String(page._links?.webui || '').match(/\/spaces\/([^/]+)\//);
            if (match && match[1]) {
              addSpace(match[1], match[1]);
            }
          }
        }
      } else {
        console.warn(`listConfluenceSpaces CQL fallback failed: ${res.status}`);
      }
    } catch (err) {
      console.warn(`listConfluenceSpaces CQL fallback error: ${err.message}`);
    }
  }

  return Array.from(seen.values());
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
