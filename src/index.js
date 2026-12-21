const Resolver = require('@forge/resolver').default;
const api = require('@forge/api').default;
const { route } = require('@forge/api');
const {
  classifyIncident,
  buildPostMortemMarkdown,
  buildPostMortemStorageHtml,
  buildJiraTriageAdf,
  buildFollowUpIssues,
} = require('./triage');

const STATE_PROPERTY_KEY = 'incidentpulse.state';

const resolver = new Resolver();

async function fetchJiraIssue(issueKey) {
  const res = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,description,priority,status,labels,project`
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to fetch Jira issue ${issueKey}: ${res.status} ${text}`);
  }
  return res.json();
}

async function getIncidentState(issueKey) {
  try {
    const res = await api.asApp().requestJira(
      route`/rest/api/3/issue/${issueKey}/properties/${STATE_PROPERTY_KEY}`
    );
    if (!res.ok) {
      return { comments: [], pages: [], followUps: [], lastTriagedAt: null };
    }
    const data = await res.json();
    const val = data.value || {};
    return {
      comments: Array.isArray(val.comments) ? val.comments : [],
      pages: Array.isArray(val.pages) ? val.pages : [],
      followUps: Array.isArray(val.followUps) ? val.followUps : [],
      lastTriagedAt: val.lastTriagedAt || null,
    };
  } catch {
    return { comments: [], pages: [], followUps: [], lastTriagedAt: null };
  }
}

async function saveIncidentState(issueKey, nextState) {
  const res = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/${STATE_PROPERTY_KEY}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(nextState),
    }
  );
  if (!res.ok) {
    console.warn(`saveIncidentState failed for ${issueKey}: ${res.status}`);
  }
  return nextState;
}

async function createFollowUpJiraTasks(result, siteUrl) {
  const projectKey = result.projectKey;
  if (!projectKey) {
    throw new Error('Could not determine Jira project key for follow-up tasks.');
  }
  const cleanSiteUrl = String(siteUrl || '').replace(/\/+$/, '');
  const templates = buildFollowUpIssues(result);
  const created = [];

  for (const tpl of templates) {
    const res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          project: { key: projectKey },
          issuetype: { name: 'Task' },
          summary: tpl.summary,
          labels: tpl.labels,
          description: {
            type: 'doc',
            version: 1,
            content: tpl.description.split('\n\n').map((para) => ({
              type: 'paragraph',
              content: [{ type: 'text', text: para }],
            })),
          },
        },
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Failed to create follow-up task: ${res.status} ${text}`);
    }
    const issue = await res.json();
    const issueUrl = cleanSiteUrl
      ? `${cleanSiteUrl}/browse/${issue.key}`
      : '';
    created.push({
      key: issue.key,
      summary: tpl.summary,
      url: issueUrl,
    });
  }

  return created;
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
  const addSpace = (id, key, name) => {
    const cleanKey = String(key || id || '').trim();
    if (cleanKey && !seen.has(cleanKey)) {
      seen.set(cleanKey, {
        id: id ? String(id) : '',
        key: cleanKey,
        name: String(name || cleanKey).trim(),
      });
    }
  };

  // 1. Confluence REST API v2 spaces endpoint
  try {
    const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?limit=25`);
    if (res.ok) {
      const data = await res.json();
      for (const space of data.results || []) {
        addSpace(space.id, space.key, space.name);
      }
    } else {
      console.warn(`listConfluenceSpaces v2 failed: ${res.status}`);
    }
  } catch (err) {
    console.warn(`listConfluenceSpaces v2 error: ${err.message}`);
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
            addSpace(page.space.id, page.space.key, page.space.name || page.space.key);
          } else {
            const match = String(page._links?.webui || '').match(/\/spaces\/([^/]+)\//);
            if (match && match[1]) {
              addSpace('', match[1], match[1]);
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

async function resolveSpaceId(spaceKey, providedSpaceId) {
  if (providedSpaceId) return String(providedSpaceId);
  const spaces = await listConfluenceSpaces();
  const match = spaces.find((s) => s.key === spaceKey || s.id === spaceKey);
  if (match?.id) return String(match.id);

  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}&limit=1`);
  if (res.ok) {
    const data = await res.json();
    if (data.results?.[0]?.id) {
      return String(data.results[0].id);
    }
  }
  throw new Error(`Could not resolve numeric spaceId for Confluence space "${spaceKey}".`);
}

async function publishConfluencePostMortem(result, spaceKey, providedSpaceId) {
  const cleanSpaceKey = String(spaceKey || '').trim();
  if (!cleanSpaceKey && !providedSpaceId) {
    throw new Error('A Confluence spaceKey is required to publish a post-mortem page.');
  }
  const spaceId = await resolveSpaceId(cleanSpaceKey, providedSpaceId);
  const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const title = `Post-Mortem: ${result.issueKey} — ${result.summary} (${timestamp} UTC)`;
  const storageValue = buildPostMortemStorageHtml(result);

  // Confluence REST API v2 (v1 POST /wiki/rest/api/content returns 410 Gone)
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      spaceId,
      status: 'current',
      title,
      body: {
        representation: 'storage',
        value: storageValue,
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to create Confluence page in space "${cleanSpaceKey || spaceId}": ${res.status} ${text}`);
  }

  const page = await res.json();
  const baseUrl = page._links?.base || '';
  return {
    pageId: page.id,
    title: page.title,
    url: `${baseUrl}${page._links?.webui || ''}`,
    spaceKey: cleanSpaceKey || spaceId,
    spaceId,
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
  const projectKey = issue.fields?.project?.key || '';

  const triage = classifyIncident(summary, description, priority);
  const [runbooks, state] = await Promise.all([
    searchConfluenceRunbooks(triage.runbookQuery),
    getIncidentState(issueKey),
  ]);

  return {
    issueKey,
    projectKey,
    summary,
    priority,
    status,
    triage,
    runbooks,
    state,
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
  const nextState = {
    ...result.state,
    lastTriagedAt: new Date().toISOString(),
    comments: [
      { id: comment.commentId, postedAt: new Date().toISOString() },
      ...(result.state.comments || []),
    ].slice(0, 10),
  };
  await saveIncidentState(issueKey, nextState);
  return { issueKey, ...comment, state: nextState };
});

resolver.define('createFollowUps', async (req) => {
  const issueKey = getIssueKey(req);
  const siteUrl = req.context?.siteUrl || '';
  const result = await triageIssueByKey(issueKey);
  const followUps = await createFollowUpJiraTasks(result, siteUrl);
  const nextState = {
    ...result.state,
    lastTriagedAt: new Date().toISOString(),
    followUps: [...followUps, ...(result.state.followUps || [])].slice(0, 20),
  };
  await saveIncidentState(issueKey, nextState);
  return { issueKey, followUps, state: nextState };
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
  const spaceId = req.payload?.spaceId;
  const result = await triageIssueByKey(issueKey);
  const page = await publishConfluencePostMortem(result, spaceKey, spaceId);
  const markdown = buildPostMortemMarkdown(result);
  const nextState = {
    ...result.state,
    lastTriagedAt: new Date().toISOString(),
    pages: [
      { pageId: page.pageId, title: page.title, url: page.url, spaceKey: page.spaceKey, publishedAt: new Date().toISOString() },
      ...(result.state.pages || []),
    ].slice(0, 10),
  };
  await saveIncidentState(issueKey, nextState);
  return { ...result, markdown, page, state: nextState };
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
