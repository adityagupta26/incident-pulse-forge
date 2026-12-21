const test = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyIncident,
  extractPlainText,
  escapeHtml,
  buildPostMortemMarkdown,
  buildPostMortemStorageHtml,
  buildJiraTriageAdf,
  buildFollowUpIssues,
} = require('../src/triage');

test('classifies OOMKilled incident as SEV-1 High confidence with kubectl checks', () => {
  const result = classifyIncident(
    'checkout-api pods OOMKilled in prod',
    'Container exited with Exit Code 137 after memory limit spike',
    'Highest'
  );
  assert.equal(result.patternId, 'oom_killed');
  assert.equal(result.severity, 'SEV-1');
  assert.equal(result.confidence, 'High');
  assert.equal(result.ownerTeam, 'Platform SRE');
  assert.ok(result.matchedKeywords.length >= 2);
  assert.ok(result.checks.some((c) => c.includes('kubectl top pods')));
});

test('classifies PgBouncer pool saturation', () => {
  const result = classifyIncident(
    'API timeouts due to PgBouncer connection pool exhaustion',
    '',
    'High'
  );
  assert.equal(result.patternId, 'db_pool');
  assert.equal(result.severity, 'SEV-1');
  assert.equal(result.ownerTeam, 'Data Platform');
});

test('classifies Kafka consumer lag and rebalance storms', () => {
  const result = classifyIncident(
    'Strimzi Kafka consumer lag spiking with rebalance loop',
    'DLQ offset stalled on orders topic',
    'High'
  );
  assert.equal(result.patternId, 'kafka_lag');
  assert.equal(result.confidence, 'High');
  assert.equal(result.ownerTeam, 'Messaging & Streaming');
});

test('classifies TLS / certificate expiry incidents', () => {
  const result = classifyIncident(
    'x509 certificate expired on ingress gateway',
    'cert-manager renewal failed',
    'Highest'
  );
  assert.equal(result.patternId, 'cert_tls');
  assert.equal(result.severity, 'SEV-1');
  assert.equal(result.ownerTeam, 'Security & PKI');
});

test('classifies DiskPressure / PVC full incidents', () => {
  const result = classifyIncident(
    'StatefulSet reports no space left on device',
    'Node condition DiskPressure is True',
    'High'
  );
  assert.equal(result.patternId, 'disk_pressure');
  assert.equal(result.ownerTeam, 'Storage SRE');
});

test('classifies 429 rate limit / auth spikes', () => {
  const result = classifyIncident(
    'Sudden 429 rate limit and 401 unauthorized spike on public API',
    '',
    'High'
  );
  assert.equal(result.patternId, 'rate_limit_auth');
  assert.equal(result.confidence, 'High');
});

test('extracts plain text recursively from Atlassian Document Format (ADF)', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Pod hit' }, { type: 'text', text: 'OOMKilled' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Exit Code 137' }] },
    ],
  };
  assert.equal(extractPlainText(adf), 'Pod hit OOMKilled Exit Code 137');
  const res = classifyIncident('Prod alert', adf, 'High');
  assert.equal(res.patternId, 'oom_killed');
});

test('generates post-mortem markdown with signals, escalation, and runbooks', () => {
  const triage = classifyIncident('CoreDNS 504 gateway timeout', '', 'High');
  const md = buildPostMortemMarkdown({
    issueKey: 'OPS-42',
    summary: 'CoreDNS 504 gateway timeout',
    priority: 'High',
    triage,
    runbooks: [{ title: 'CoreDNS Incident Runbook', url: 'https://example.atlassian.net/wiki/123' }],
  });
  assert.match(md, /# Post-Mortem: OPS-42/);
  assert.match(md, /Networking & Edge/);
  assert.match(md, /CoreDNS Incident Runbook/);
  assert.match(md, /kubectl get pods -n kube-system/);
  assert.match(md, /Escalation Checklist/);
});

test('generates Confluence storage HTML and escapes untrusted text', () => {
  const triage = classifyIncident('CoreDNS 504 gateway timeout', '', 'High');
  const html = buildPostMortemStorageHtml({
    issueKey: 'OPS-99',
    summary: 'Alert <script> & "quotes"',
    priority: 'High',
    triage,
    runbooks: [{ title: 'Runbook & Guide', url: 'https://example.atlassian.net/wiki/99' }],
  });
  assert.match(html, /ac:structured-macro ac:name="info"/);
  assert.match(html, /ac:structured-macro ac:name="code"/);
  assert.match(html, /ac:task-list/);
  assert.match(html, /&lt;script&gt; &amp; &quot;quotes&quot;/);
  assert.equal(escapeHtml('<b>a&b</b>'), '&lt;b&gt;a&amp;b&lt;/b&gt;');
});

test('generates valid Jira ADF triage comment document', () => {
  const triage = classifyIncident('CrashLoopBackOff on auth-api', '', 'Highest');
  const adf = buildJiraTriageAdf({
    issueKey: 'OPS-77',
    triage,
    runbooks: [{ title: 'Rollback Guide', url: 'https://example.atlassian.net/wiki/77' }],
  });
  assert.equal(adf.type, 'doc');
  assert.equal(adf.version, 1);
  assert.ok(adf.content.some((node) => node.type === 'codeBlock'));
  assert.ok(adf.content.some((node) => node.type === 'bulletList'));
});

test('generates structured follow-up Jira task templates', () => {
  const triage = classifyIncident('Strimzi Kafka consumer lag spiking', 'DLQ offset stalled', 'High');
  const tasks = buildFollowUpIssues({
    issueKey: 'KAN-1',
    summary: 'Strimzi Kafka consumer lag spiking',
    triage,
  });
  assert.equal(tasks.length, 2);
  assert.match(tasks[0].summary, /\[Post-Incident\].*KAN-1/);
  assert.ok(tasks[0].labels.includes('incidentpulse'));
  assert.match(tasks[1].summary, /runbook/i);
});
