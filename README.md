# IncidentPulse Forge

Atlassian Forge + Rovo SRE Incident Triage Agent built for **Codegeist 2026**.

## Features
- **JSM / Jira Issue Panel (`jira:issuePanel`)**: Automatically classifies incidents (`OOMKilled`, `CrashLoopBackOff`, DB pool saturation, Gateway/DNS latency), estimates blast radius, surfaces safe `kubectl`/DB verification commands, and queries Confluence runbooks.
- **Rovo SRE Agent (`rovo:agent`)**: Exposes `triage-incident`, `search-runbooks`, and `draft-postmortem` actions so engineers can triage and draft post-mortems in Rovo Chat.
- **Post-Mortem Draft Generator**: Generates structured Markdown ready for Confluence.

## Run Tests

```bash
npm test
```

## Deploy to Atlassian Cloud

1. Authenticate Forge CLI:
   ```bash
   forge login
   ```
2. Register the app (generates your real `app.id` in `manifest.yml`):
   ```bash
   forge register
   ```
3. Install dependencies & deploy:
   ```bash
   npm install
   forge deploy
   forge install
   ```
