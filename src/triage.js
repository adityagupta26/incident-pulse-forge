/**
 * Pure SRE incident classification, verification command, and post-mortem helpers.
 */

const PATTERNS = [
  {
    id: 'oom_killed',
    category: 'Memory / OOMKilled (Exit 137)',
    severity: 'SEV-1',
    blastRadius: 'Pod eviction & cascading restarts on affected deployment',
    keywords: ['oomkilled', 'exit code 137', 'out of memory', 'memory limit', 'heap'],
    runbookKeywords: ['OOMKilled', 'memory', 'kubernetes'],
    checks: [
      'kubectl get pods -A --field-selector=status.phase!=Running',
      'kubectl describe pod <pod> -n <ns> | grep -A5 "Last State"',
      'kubectl top pods -n <ns> --sort-by=memory',
    ],
    hypothesis: 'Container memory usage exceeded resources.limits.memory or node memory pressure triggered cgroup OOM kill.',
  },
  {
    id: 'crash_loop',
    category: 'CrashLoopBackOff / Startup Failure',
    severity: 'SEV-1',
    blastRadius: 'Service capacity degraded; readiness probes failing',
    keywords: ['crashloopbackoff', 'back-off restarting', 'imagepullbackoff', 'errimagepull', 'panic'],
    runbookKeywords: ['CrashLoopBackOff', 'deployment', 'rollback'],
    checks: [
      'kubectl logs <pod> -n <ns> --previous --tail=100',
      'kubectl get events -n <ns> --sort-by=.lastTimestamp | tail -n 20',
      'kubectl rollout history deployment/<name> -n <ns>',
    ],
    hypothesis: 'Recent config/secret change, bad image tag, or failing startup probe is causing container exits.',
  },
  {
    id: 'db_pool',
    category: 'Database / Connection Pool Saturation',
    severity: 'SEV-1',
    blastRadius: 'Elevated 5xx and checkout/API timeouts across downstream services',
    keywords: ['pgbouncer', 'connection pool', 'too many connections', 'deadlock', 'lock wait', 'cloudsql', 'rds'],
    runbookKeywords: ['PgBouncer', 'database', 'pool'],
    checks: [
      'SELECT state, wait_event_type, count(*) FROM pg_stat_activity GROUP BY 1,2;',
      'SHOW POOLS; -- on PgBouncer admin console',
      'kubectl logs deploy/<service> -n <ns> --tail=100 | grep -i timeout',
    ],
    hypothesis: 'Long-running transactions or idle-in-transaction sessions are exhausting database connection pools.',
  },
  {
    id: 'network_dns',
    category: 'Ingress / Gateway / DNS Latency',
    severity: 'SEV-2',
    blastRadius: 'External 502/504 errors or intermittent CoreDNS resolution timeouts',
    keywords: ['502', '504', 'gateway timeout', 'coredns', 'dns', 'calico', 'envoy', 'ingress', 'tls'],
    runbookKeywords: ['Gateway', 'CoreDNS', 'ingress'],
    checks: [
      'kubectl get pods -n kube-system -l k8s-app=kube-dns',
      'kubectl logs -n kube-system -l k8s-app=kube-dns --tail=50',
      'kubectl get httproute,gateway -A',
    ],
    hypothesis: 'Upstream pod readiness mismatch, CoreDNS ndots amplification, or ingress backend saturation.',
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

function classifyIncident(summary = '', description = '', priorityName = '') {
  const text = `${summary} ${extractPlainText(description)}`.toLowerCase();

  for (const p of PATTERNS) {
    if (p.keywords.some((kw) => text.includes(kw))) {
      return {
        patternId: p.id,
        category: p.category,
        severity: p.severity,
        blastRadius: p.blastRadius,
        hypothesis: p.hypothesis,
        checks: p.checks,
        runbookQuery: p.runbookKeywords.join(' OR '),
      };
    }
  }

  const fallbackSeverity = /highest|critical|blocker/i.test(priorityName) ? 'SEV-1' : 'SEV-2';
  return {
    patternId: 'general_degradation',
    category: 'General Service Degradation',
    severity: fallbackSeverity,
    blastRadius: 'Scoped to reported service; verify error budget and pod health',
    hypothesis: 'Unclassified operational alert; inspect recent deployments, pod events, and error logs.',
    checks: [
      'kubectl get pods -A | grep -v Running',
      'kubectl get events -A --sort-by=.lastTimestamp | tail -n 25',
    ],
    runbookQuery: summary.split(/\s+/).filter((w) => w.length > 3).slice(0, 3).join(' OR ') || 'runbook',
  };
}

function buildPostMortemMarkdown({ issueKey, summary, priority, triage, runbooks = [] }) {
  const rbLines = runbooks.length
    ? runbooks.map((r) => `- [${r.title}](${r.url})`).join('\n')
    : '- _No matching Confluence runbook linked yet_';

  return [
    `# Post-Mortem: ${issueKey} — ${summary}`,
    '',
    `- **Severity:** ${triage.severity} (Jira Priority: ${priority || 'Unspecified'})`,
    `- **Failure Pattern:** ${triage.category}`,
    `- **Estimated Blast Radius:** ${triage.blastRadius}`,
    '',
    '## Initial Root-Cause Hypothesis',
    triage.hypothesis,
    '',
    '## Verification Commands Run',
    '```bash',
    ...triage.checks,
    '```',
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

module.exports = {
  extractPlainText,
  classifyIncident,
  buildPostMortemMarkdown,
};
