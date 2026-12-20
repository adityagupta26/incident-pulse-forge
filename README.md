# IncidentPulse Forge

**Atlassian Forge + Rovo SRE Incident Triage Agent** built for **Codegeist 2026** (*Apps for Software Teams*).

IncidentPulse turns every Jira Service Management (JSM) incident ticket into a structured, runbook-backed SRE investigation—without leaving Atlassian Cloud.

---

## Architecture

```mermaid
flowchart LR
    JSM["JSM / Jira Incident Ticket"] --> Panel["Native UI Kit Issue Panel\n(jira:issuePanel)"]
    Rovo["Rovo Chat\n(rovo:agent)"] --> Actions["Forge Rovo Actions\ntriage-incident | search-runbooks | draft-postmortem"]
    Panel --> Resolver["Forge Resolver Functions"]
    Actions --> Resolver
    Resolver --> Engine["SRE Signal Classifier\n(8 Cloud-Native Patterns)"]
    Engine --> JiraAPI["Jira REST API v3\n(Fetch Issue + Post ADF Comment)"]
    Engine --> ConfAPI["Confluence REST API\n(CQL Runbook Search + Publish Post-Mortem Page)"]
```

---

## Key Features

- **8 Cloud-Native SRE Failure Patterns with Confidence Scoring**
  - Memory / `OOMKilled` (Exit 137)
  - `CrashLoopBackOff` / `ImagePullBackOff` / Startup Failure
  - Database / `PgBouncer` / Connection Pool Saturation
  - Ingress / Gateway / `CoreDNS` Latency (502/504)
  - Kafka / Pub/Sub Consumer Lag & Rebalance Storms
  - TLS / Certificate Expiry & Handshake Failures (`cert-manager`)
  - Storage / `DiskPressure` / PVC Full
  - API Rate Limit (`429`) & Auth (`401`/`403`) Spikes
- **Native Jira/JSM Issue Panel (`jira:issuePanel`)**
  - Severity badge (`SEV-1` / `SEV-2`), confidence lozenge (`High` / `Medium` / `Low`), and suggested owner team.
  - Matched signal keywords, blast-radius summary, and initial root-cause hypothesis.
  - Safe, read-only verification commands (`kubectl`, `psql`, `openssl`).
  - Actionable escalation checklist and matching Confluence runbook links via CQL search.
  - **One-click "Post Triage Comment"** — posts a native Atlassian Document Format (ADF) brief straight to the ticket.
  - **One-click "Publish Page"** — pick a Confluence space and create a formatted Post-Mortem page (status lozenge, info panel, code macro, timeline table, and task list).
- **Rovo SRE Agent (`rovo:agent`)**
  - `triage-incident` — fetches the issue, classifies the failure mode, and surfaces Confluence runbooks.
  - `search-runbooks` — searches Confluence pages via CQL for any error signature.
  - `draft-postmortem` — generates structured Markdown and optionally publishes a real Confluence page when `spaceKey` is supplied.

---

## Local Verification

```bash
npm install
npm test
forge lint
```

---

## Deploy to Atlassian Cloud

```bash
forge login
forge deploy
forge install
```

*(App ID is already registered in `manifest.yml`: `ari:cloud:ecosystem::app/e3182d68-3eaa-4fcb-a710-c332e03d0560`.)*

---

## Built With
- **Atlassian Forge** (`nodejs22.x`, UI Kit `@forge/react`, `@forge/api`, `@forge/resolver`)
- **Rovo Agent & Actions** (`rovo:agent`, `action`)
- **Jira REST API v3** (ADF issue comments & description parsing)
- **Confluence REST API** (CQL runbook search, space listing, storage-format page publishing)
- **Node.js Built-in Test Runner** (`node --test`)
