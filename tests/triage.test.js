const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyIncident, buildPostMortemMarkdown } = require('../src/triage');

test('classifies OOMKilled incident as SEV-1 with kubectl checks', () => {
  const result = classifyIncident(
    'checkout-api pods OOMKilled in prod',
    'Container exited with Exit Code 137 after memory limit spike',
    'Highest'
  );
  assert.equal(result.patternId, 'oom_killed');
  assert.equal(result.severity, 'SEV-1');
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
});

test('generates post-mortem markdown with runbooks', () => {
  const triage = classifyIncident('CoreDNS 504 gateway timeout', '', 'High');
  const md = buildPostMortemMarkdown({
    issueKey: 'OPS-42',
    summary: 'CoreDNS 504 gateway timeout',
    priority: 'High',
    triage,
    runbooks: [{ title: 'CoreDNS Incident Runbook', url: 'https://example.atlassian.net/wiki/123' }],
  });
  assert.match(md, /# Post-Mortem: OPS-42/);
  assert.match(md, /CoreDNS Incident Runbook/);
  assert.match(md, /kubectl get pods -n kube-system/);
});
