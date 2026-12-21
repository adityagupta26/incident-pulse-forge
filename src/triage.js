/**
 * Pure SRE incident classification, verification command, Jira ADF, and
 * Confluence post-mortem helpers for IncidentPulse Forge.
 */

const PATTERNS = [
  {
    id: 'oom_killed',
    category: 'Memory / OOMKilled (Exit 137)',
    severity: 'SEV-1',
    ownerTeam: 'Platform SRE',
    blastRadius: 'Pod eviction & cascading restarts on affected deployment',
    keywords: ['oomkilled', 'exit code 137', 'exit 137', 'out of memory', 'memory limit', 'heap', 'memory leak'],
    runbookKeywords: ['OOMKilled', 'memory', 'kubernetes'],
    checks: [
      'kubectl get pods -A --field-selector=status.phase!=Running',
      'kubectl describe pod <pod> -n <ns> | grep -A5 "Last State"',
      'kubectl top pods -n <ns> --sort-by=memory',
    ],
    escalation: [
      'Check if container memory usage spiked right after a recent deploy.',
      'Verify HPA/VPA replicas and node allocatable memory before resizing limits.',
      'Page Platform SRE on-call if more than 25% of replicas are restarting.',
    ],
    hypothesis: 'Container memory usage exceeded resources.limits.memory or node memory pressure triggered cgroup OOM kill.',
  },
  {
    id: 'crash_loop',
    category: 'CrashLoopBackOff / Startup Failure',
    severity: 'SEV-1',
    ownerTeam: 'Service Owner + Platform SRE',
    blastRadius: 'Service capacity degraded; readiness probes failing',
    keywords: ['crashloopbackoff', 'back-off restarting', 'imagepullbackoff', 'errimagepull', 'panic', 'segfault', 'startup probe'],
    runbookKeywords: ['CrashLoopBackOff', 'deployment', 'rollback'],
    checks: [
      'kubectl logs <pod> -n <ns> --previous --tail=100',
      'kubectl get events -n <ns> --sort-by=.lastTimestamp | tail -n 20',
      'kubectl rollout history deployment/<name> -n <ns>',
    ],
    escalation: [
      'Inspect previous container exit code and panic stack trace.',
      'Confirm recent ConfigMap/Secret/image tag changes in the last 60 minutes.',
      'Prepare rollback command only after confirming the offending revision.',
    ],
    hypothesis: 'Recent config/secret change, bad image tag, or failing startup probe is causing container exits.',
  },
  {
    id: 'db_pool',
    category: 'Database / Connection Pool Saturation',
    severity: 'SEV-1',
    ownerTeam: 'Data Platform',
    blastRadius: 'Elevated 5xx and checkout/API timeouts across downstream services',
    keywords: ['pgbouncer', 'connection pool', 'too many connections', 'deadlock', 'lock wait', 'cloudsql', 'rds', 'maxclients'],
    runbookKeywords: ['PgBouncer', 'database', 'pool'],
    checks: [
      'SELECT state, wait_event_type, count(*) FROM pg_stat_activity GROUP BY 1,2;',
      'SHOW POOLS; -- on PgBouncer admin console',
      'kubectl logs deploy/<service> -n <ns> --tail=100 | grep -i timeout',
    ],
    escalation: [
      'Identify top blocking PIDs and idle-in-transaction sessions.',
      'Check if a recent migration, cron job, or replica failover triggered lock contention.',
      'Engage Data Platform before restarting poolers or terminating sessions.',
    ],
    hypothesis: 'Long-running transactions or idle-in-transaction sessions are exhausting database connection pools.',
  },
  {
    id: 'network_dns',
    category: 'Ingress / Gateway / DNS Latency',
    severity: 'SEV-2',
    ownerTeam: 'Networking & Edge',
    blastRadius: 'External 502/504 errors or intermittent CoreDNS resolution timeouts',
    keywords: ['502', '504', 'gateway timeout', 'coredns', 'dns', 'calico', 'envoy', 'ingress', 'ndots'],
    runbookKeywords: ['Gateway', 'CoreDNS', 'ingress'],
    checks: [
      'kubectl get pods -n kube-system -l k8s-app=kube-dns',
      'kubectl logs -n kube-system -l k8s-app=kube-dns --tail=50',
      'kubectl get httproute,gateway -A',
    ],
    escalation: [
      'Verify whether timeouts affect all routes or a single backend service.',
      'Check CoreDNS CPU throttling and upstream resolver latency.',
      'Confirm Gateway/Ingress backend endpoint slices are healthy and Ready.',
    ],
    hypothesis: 'Upstream pod readiness mismatch, CoreDNS ndots amplification, or ingress backend saturation.',
  },
  {
    id: 'kafka_lag',
    category: 'Messaging / Kafka Consumer Lag & Rebalance',
    severity: 'SEV-2',
    ownerTeam: 'Messaging & Streaming',
    blastRadius: 'Delayed async workflows, stale notifications, and growing DLQ backlog',
    keywords: ['kafka', 'consumer lag', 'rebalance', 'pub/sub', 'pubsub', 'poison message', 'dlq', 'offset', 'strimzi'],
    runbookKeywords: ['Kafka', 'consumer lag', 'DLQ'],
    checks: [
      'kubectl get pods -n <kafka-ns> -l strimzi.io/cluster',
      'kubectl logs deploy/<consumer> -n <ns> --tail=100 | grep -iE "rebalance|offset|commit"',
      'kubectl get scaledobject -A',
    ],
    escalation: [
      'Check whether lag is growing on one partition (hot key / poison message) or all partitions.',
      'Verify KEDA/HPA consumer scaling headroom and broker disk/CPU pressure.',
      'Alert Messaging team before resetting consumer group offsets.',
    ],
    hypothesis: 'Consumer rebalance storm, poison message retries, or downstream latency is stalling offset commits.',
  },
  {
    id: 'cert_tls',
    category: 'TLS / Certificate Expiry or Handshake Failure',
    severity: 'SEV-1',
    ownerTeam: 'Security & PKI',
    blastRadius: 'Clients fail TLS handshake across affected domains or mTLS workloads',
    keywords: ['tls', 'x509', 'certificate expired', 'cert-manager', 'handshake', 'ssl', 'mtls', 'expired cert'],
    runbookKeywords: ['TLS', 'certificate', 'cert-manager'],
    checks: [
      'kubectl get certificate,certificaterequest -A',
      'kubectl describe certificate <name> -n <ns>',
      'openssl s_client -connect <host>:443 -servername <host> </dev/null 2>/dev/null | openssl x509 -noout -dates -subject',
    ],
    escalation: [
      'Verify cert-manager challenge status and ClusterIssuer rate limits.',
      'Confirm edge load balancer/Gateway picked up the renewed Secret.',
      'Page Security & PKI if production wildcard or root CA is expiring within 24h.',
    ],
    hypothesis: 'Expired TLS certificate, stuck ACME renewal challenge, or stale secret mount is breaking handshakes.',
  },
  {
    id: 'disk_pressure',
    category: 'Storage / DiskPressure or PVC Full',
    severity: 'SEV-2',
    ownerTeam: 'Storage SRE',
    blastRadius: 'Pod evictions, failed writes, and stalled log/WAL flushes',
    keywords: ['diskpressure', 'no space left', 'pvc full', 'ephemeral storage', 'volume full', 'disk full', 'inode'],
    runbookKeywords: ['DiskPressure', 'PVC', 'storage'],
    checks: [
      'kubectl get nodes -o custom-columns=NAME:.metadata.name,DISK:.status.conditions[?(@.type=="DiskPressure")].status',
      'kubectl get pvc -A | grep -v Bound',
      'kubectl describe node <node> | grep -A10 "Allocated resources"',
    ],
    escalation: [
      'Check container logs and emptyDir growth on pressured nodes.',
      'Verify PVC storageClass supports allowVolumeExpansion before resizing.',
      'Coordinate Storage SRE before deleting WAL, snapshot, or stateful data files.',
    ],
    hypothesis: 'Unbounded log growth, large temp files, or undersized PVCs exhausted available disk or inodes.',
  },
  {
    id: 'rate_limit_auth',
    category: 'API / Rate Limit (429) or Auth (401/403) Spike',
    severity: 'SEV-2',
    ownerTeam: 'Identity & API Gateway',
    blastRadius: 'Legitimate traffic throttled or rejected at API edge or service boundary',
    keywords: ['429', 'rate limit', 'quota exceeded', 'too many requests', '401', '403', 'unauthorized', 'forbidden', 'jwt expired'],
    runbookKeywords: ['rate limit', '429', 'auth', 'JWT'],
    checks: [
      'kubectl logs deploy/<gateway> -n <ns> --tail=100 | grep -E " (401|403|429) "',
      'kubectl get configmap -n <ns> | grep -iE "rate|auth|limit"',
      'kubectl top pods -n <ns>',
    ],
    escalation: [
      'Check whether 401/403 began immediately after a key rotation or IAM/RBAC deploy.',
      'Identify top offending client IPs, user agents, or API keys triggering 429s.',
      'Involve Identity & API Gateway before relaxing rate limits or auth checks.',
    ],
    hypothesis: 'Traffic burst exceeded quota, client retry storm amplified 429s, or token/RBAC drift triggered auth rejections.',
  },
];

function extractPlainText(description) {
  if (!description) return '';
  if (typeof description === 'string') return description;
  if (typeof description === 'object') {
    const parts = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (typeof node.text === 'string') parts.push(node.text);
      if (Array.isArray(node.content)) node.content.forEach(walk);
    };
    walk(description);
    return parts.join(' ');
  }
  return String(description);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function classifyIncident(summary = '', description = '', priorityName = '') {
  const text = `${summary} ${extractPlainText(description)}`.toLowerCase();

  let best = null;
  let bestMatches = [];

  for (const p of PATTERNS) {
    const matches = p.keywords.filter((kw) => text.includes(kw));
    if (matches.length > bestMatches.length) {
      best = p;
      bestMatches = matches;
    }
  }

  if (best) {
    const confidence = bestMatches.length >= 2 ? 'High' : 'Medium';
    return {
      patternId: best.id,
      category: best.category,
      severity: best.severity,
      confidence,
      ownerTeam: best.ownerTeam,
      matchedKeywords: bestMatches,
      blastRadius: best.blastRadius,
      hypothesis: best.hypothesis,
      checks: best.checks,
      escalation: best.escalation,
      runbookQuery: best.runbookKeywords.join(' OR '),
    };
  }

  const fallbackSeverity = /highest|critical|blocker/i.test(priorityName) ? 'SEV-1' : 'SEV-2';
  return {
    patternId: 'general_degradation',
    category: 'General Service Degradation',
    severity: fallbackSeverity,
    confidence: 'Low',
    ownerTeam: 'Platform SRE',
    matchedKeywords: [],
    blastRadius: 'Scoped to reported service; verify error budget and pod health',
    hypothesis: 'Unclassified operational alert; inspect recent deployments, pod events, and error logs.',
    checks: [
      'kubectl get pods -A | grep -v Running',
      'kubectl get events -A --sort-by=.lastTimestamp | tail -n 25',
    ],
    escalation: [
      'Confirm blast radius and affected customer journeys in monitoring dashboards.',
      'Check recent deployments across dependent services in the last 2 hours.',
    ],
    runbookQuery: summary.split(/\s+/).filter((w) => w.length > 3).slice(0, 3).join(' OR ') || 'runbook',
  };
}

function buildPostMortemMarkdown({ issueKey, summary, priority, triage, runbooks = [] }) {
  const rbLines = runbooks.length
    ? runbooks.map((r) => `- [${r.title}](${r.url})`).join('\n')
    : '- _No matching Confluence runbook linked yet_';

  const signals = triage.matchedKeywords?.length
    ? triage.matchedKeywords.map((k) => `\`${k}\``).join(', ')
    : '_No specific keyword match_';

  const escalationLines = (triage.escalation || []).map((step) => `- [ ] ${step}`).join('\n');

  return [
    `# Post-Mortem: ${issueKey} — ${summary}`,
    '',
    `- **Severity:** ${triage.severity} (Jira Priority: ${priority || 'Unspecified'})`,
    `- **Failure Pattern:** ${triage.category} (${triage.confidence} confidence)`,
    `- **Suggested Owner:** ${triage.ownerTeam}`,
    `- **Matched Signals:** ${signals}`,
    `- **Estimated Blast Radius:** ${triage.blastRadius}`,
    '',
    '## Initial Root-Cause Hypothesis',
    triage.hypothesis,
    '',
    '## Safe Verification Commands',
    '```bash',
    ...triage.checks,
    '```',
    '',
    '## Escalation Checklist',
    escalationLines || '- [ ] Confirm owner team and mitigate impact',
    '',
    '## Related Runbooks',
    rbLines,
    '',
    '## Timeline (UTC)',
    '- `T+0m`: Incident opened in Jira Service Management',
    '- `T+5m`: Triaged via IncidentPulse Forge',
    '- `T+__m`: Mitigation applied and service recovered',
    '',
    '## Follow-Up Action Items',
    '- [ ] Add regression alert / SLO burn-rate rule',
    '- [ ] Update Confluence runbook with exact mitigation steps',
  ].join('\n');
}

function buildPostMortemStorageHtml({ issueKey, summary, priority, triage, runbooks = [] }) {
  const badgeColor = triage.severity === 'SEV-1' ? 'Red' : 'Yellow';
  const rbItems = runbooks.length
    ? runbooks.map((r) => `<li><a href="${escapeHtml(r.url)}">${escapeHtml(r.title)}</a></li>`).join('')
    : '<li><em>No matching Confluence runbook linked yet</em></li>';
  const escalationItems = (triage.escalation || [])
    .map((step, idx) => `<ac:task><ac:task-id>${idx + 1}</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>${escapeHtml(step)}</ac:task-body></ac:task>`)
    .join('');
  const followUpOffset = (triage.escalation || []).length;
  const commands = triage.checks.join('\n');
  const signalsText = triage.matchedKeywords?.length ? triage.matchedKeywords.join(', ') : 'None (fallback)';

  return [
    `<ac:structured-macro ac:name="info"><ac:rich-text-body>`,
    `<p><strong>Drafted automatically by IncidentPulse Forge</strong> for <strong>${escapeHtml(issueKey)}</strong> — ${escapeHtml(summary)}</p>`,
    `</ac:rich-text-body></ac:structured-macro>`,
    `<table><tbody>`,
    `<tr><th>Severity</th><td><ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${badgeColor}</ac:parameter><ac:parameter ac:name="title">${escapeHtml(triage.severity)}</ac:parameter></ac:structured-macro> (Jira Priority: ${escapeHtml(priority || 'Unspecified')})</td></tr>`,
    `<tr><th>Failure Pattern</th><td>${escapeHtml(triage.category)} (${escapeHtml(triage.confidence)} confidence)</td></tr>`,
    `<tr><th>Suggested Owner</th><td>${escapeHtml(triage.ownerTeam)}</td></tr>`,
    `<tr><th>Matched Signals</th><td>${escapeHtml(signalsText)}</td></tr>`,
    `<tr><th>Estimated Blast Radius</th><td>${escapeHtml(triage.blastRadius)}</td></tr>`,
    `</tbody></table>`,
    `<h2>Initial Root-Cause Hypothesis</h2>`,
    `<p>${escapeHtml(triage.hypothesis)}</p>`,
    `<h2>Safe Read-Only Verification Commands</h2>`,
    `<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">bash</ac:parameter><ac:plain-text-body><![CDATA[${commands}]]></ac:plain-text-body></ac:structured-macro>`,
    `<h2>Escalation Checklist</h2>`,
    `<ac:task-list>${escalationItems}</ac:task-list>`,
    `<h2>Related Runbooks</h2>`,
    `<ul>${rbItems}</ul>`,
    `<h2>Timeline (UTC)</h2>`,
    `<table><tbody>`,
    `<tr><th>Offset</th><th>Event</th></tr>`,
    `<tr><td>T+0m</td><td>Incident opened in Jira Service Management</td></tr>`,
    `<tr><td>T+5m</td><td>Triaged via IncidentPulse Forge</td></tr>`,
    `<tr><td>T+__m</td><td>Mitigation applied and service recovered</td></tr>`,
    `</tbody></table>`,
    `<h2>Follow-Up Action Items</h2>`,
    `<ac:task-list>`,
    `<ac:task><ac:task-id>${followUpOffset + 1}</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>Add regression alert / SLO burn-rate rule</ac:task-body></ac:task>`,
    `<ac:task><ac:task-id>${followUpOffset + 2}</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>Update Confluence runbook with exact mitigation steps</ac:task-body></ac:task>`,
    `</ac:task-list>`,
  ].join('\n');
}

function buildJiraTriageAdf({ issueKey, triage, runbooks = [] }) {
  const rbBulletNodes = runbooks.length
    ? runbooks.map((r) => ({
      type: 'listItem',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'text',
          text: r.title,
          marks: r.url ? [{ type: 'link', attrs: { href: r.url } }] : [],
        }],
      }],
    }))
    : [{
      type: 'listItem',
      content: [{
        type: 'paragraph',
        content: [{ type: 'text', text: 'No matching Confluence runbooks found yet.' }],
      }],
    }];

  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'heading',
        attrs: { level: 3 },
        content: [{ type: 'text', text: `IncidentPulse Triage — ${triage.severity} · ${triage.category}` }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Issue: ', marks: [{ type: 'strong' }] },
          { type: 'text', text: `${issueKey}  |  ` },
          { type: 'text', text: 'Confidence: ', marks: [{ type: 'strong' }] },
          { type: 'text', text: `${triage.confidence}  |  ` },
          { type: 'text', text: 'Owner: ', marks: [{ type: 'strong' }] },
          { type: 'text', text: triage.ownerTeam },
        ],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Blast radius: ', marks: [{ type: 'strong' }] },
          { type: 'text', text: triage.blastRadius },
        ],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Initial hypothesis: ', marks: [{ type: 'strong' }] },
          { type: 'text', text: triage.hypothesis },
        ],
      },
      {
        type: 'heading',
        attrs: { level: 4 },
        content: [{ type: 'text', text: 'Safe Read-Only Verification Commands' }],
      },
      {
        type: 'codeBlock',
        attrs: { language: 'bash' },
        content: [{ type: 'text', text: triage.checks.join('\n') }],
      },
      {
        type: 'heading',
        attrs: { level: 4 },
        content: [{ type: 'text', text: 'Matching Confluence Runbooks' }],
      },
      {
        type: 'bulletList',
        content: rbBulletNodes,
      },
    ],
  };
}

function buildFollowUpIssues({ issueKey, summary, triage }) {
  const shortSummary = String(summary || issueKey).slice(0, 72);
  return [
    {
      summary: `[Post-Incident] Add regression alert / SLO rule for ${issueKey}`,
      description: `Follow-up from IncidentPulse triage of ${issueKey} (${triage.category}).\n\nOriginal incident: ${shortSummary}\nSuggested owner: ${triage.ownerTeam}\n\nGoal: Add an alert or SLO burn-rate rule that detects this failure pattern earlier.`,
      labels: ['incidentpulse', 'post-incident', 'observability'],
    },
    {
      summary: `[Post-Incident] Update runbook for ${triage.category} (${issueKey})`,
      description: `Follow-up from IncidentPulse triage of ${issueKey}.\n\nCapture verified mitigation steps, exact thresholds, and rollback instructions discovered during the incident.\n\nSuggested owner: ${triage.ownerTeam}`,
      labels: ['incidentpulse', 'post-incident', 'runbook'],
    },
  ];
}

module.exports = {
  PATTERNS,
  extractPlainText,
  escapeHtml,
  classifyIncident,
  buildPostMortemMarkdown,
  buildPostMortemStorageHtml,
  buildJiraTriageAdf,
  buildFollowUpIssues,
};
