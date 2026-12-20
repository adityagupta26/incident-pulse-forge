# Codegeist 2026 — Devpost Submission Packet

Submit at: **https://codegeist2026.devpost.com**  
Deadline: **December 22, 2026, 12:00 PM PST** (`December 23, 2026, 1:30 AM IST`)  
Track: **Apps for Software Teams**

---

## Project Title
**IncidentPulse Forge — Rovo SRE Agent & JSM Incident Triage Copilot**

## Tagline / Elevator Pitch
Turns every Jira/JSM incident into a confidence-scored SRE triage brief with safe read-only verification commands, linked Confluence runbooks, one-click Jira ADF comments, and automated Confluence post-mortem publishing.

---

## Inspiration
During production Kubernetes outages, on-call engineers lose the first 15–20 minutes hunting for the same context: *what broke, which team owns it, which Confluence runbook applies, and what safe read-only `kubectl`/DB checks should I run before touching anything?* We wanted that expertise embedded directly inside Jira Service Management, Confluence, and Rovo Chat — running 100% serverless on Atlassian Forge with zero external data exfiltration.

## What It Does
- **Native Jira/JSM Issue Panel (`jira:issuePanel`):** Automatically reads the ticket (including Atlassian Document Format descriptions), scores 8 cloud-native SRE failure patterns (`OOMKilled`, `CrashLoopBackOff`, `PgBouncer` saturation, `CoreDNS`/Gateway 502/504, Kafka consumer lag, TLS expiry, `DiskPressure`/PVC full, and 429/401/403 spikes), assigns severity + confidence + owner team, and surfaces safe read-only verification commands and an escalation checklist.
- **Confluence Runbook Discovery:** Runs live CQL queries against Confluence to link matching runbooks directly in the ticket panel and in Rovo Chat.
- **One-Click Jira ADF Triage Comment:** Posts a formatted Atlassian Document Format triage summary onto the incident ticket so responders share immediate context.
- **Automated Confluence Post-Mortem Publishing:** Both the Issue Panel (via Confluence space selector) and Rovo's `draft-postmortem` action generate **and publish** a real Confluence page using storage-format XHTML (info panel, status lozenge, bash code macro, timeline table, and `<ac:task-list>` follow-ups) with full HTML escaping.
- **Rovo SRE Agent (`rovo:agent`):** Exposes `triage-incident`, `search-runbooks`, and `draft-postmortem` actions directly inside Rovo Chat.

## How We Built It
- **Platform:** Atlassian Forge (`nodejs22.x`) with `jira:issuePanel`, `rovo:agent`, and `action` modules.
- **Frontend:** Native UI Kit (`@forge/react` v11) using `Badge`, `Lozenge`, `CodeBlock`, `Select`, `SectionMessage`, and `@forge/bridge`.
- **Backend:** Pure classification/rendering engine (`src/triage.js`) paired with Forge resolvers and Rovo handlers (`src/index.js`) calling Jira REST API v3 and Confluence REST API via `@forge/api` (`asApp()`).
- **Quality & Safety:** Zero destructive commands suggested, HTML escaping on all Confluence storage output, and comprehensive unit tests via `node --test`.

## Challenges We Ran Into
- Extracting structured text reliably from Jira v3 Atlassian Document Format (ADF) descriptions before running keyword signal scoring.
- Producing valid, XSS-safe Confluence storage-format XHTML macros (`info`, `status`, `code`, `task-list`) alongside clean Markdown drafts from the same triage object.
- Designing safe read-only verification commands across 8 infrastructure domains without ever suggesting risky mutating commands before diagnosis.

## Accomplishments That We're Proud Of
- Zero external servers or LLM API keys required — everything runs natively on Atlassian Forge.
- End-to-end closed loop: **Incident opened → Triaged → Runbook linked → Jira ADF comment posted → Confluence post-mortem page published** (from either JSM or Rovo Chat).
- Passes `forge lint` with zero issues and 10/10 unit tests covering all 8 SRE patterns, ADF extraction, ADF comment building, and Confluence storage HTML escaping.

## What's Next
- Custom tenant-defined failure patterns and owner-team routing rules stored in Forge Storage.
- Linking Bitbucket / GitHub recent deployment diffs into the initial root-cause hypothesis.
- Automated post-incident follow-up Jira ticket creation from unchecked Confluence `<ac:task-list>` action items.

---

## 3-Minute Demo Video Script
1. **0:00–0:25 (Problem):** Show a typical P1 JSM incident ticket (e.g., `checkout-api pods OOMKilled (Exit Code 137)`) and explain the 15-minute triage scramble.
2. **0:25–1:10 (Issue Panel):** Open the **IncidentPulse SRE Triage** panel — highlight `SEV-1`, `High confidence`, `Platform SRE`, matched signals, blast radius, safe `kubectl` commands, escalation checklist, and live Confluence runbook link.
3. **1:10–1:45 (Jira Comment):** Click **Post Triage Comment** → refresh/scroll to show the formatted ADF triage comment live on the ticket.
4. **1:45–2:25 (Confluence Post-Mortem):** Select a Confluence space → click **Publish Page** → click the created page link to show the live Confluence post-mortem with status lozenge, bash macro, timeline table, and action-item checklist.
5. **2:25–2:50 (Rovo Agent):** Open Rovo Chat → select **IncidentPulse SRE Agent** → run *"Triage OPS-42 and find matching runbooks"* to show the exact same actions working conversationally.
6. **2:50–3:00 (Wrap-up):** Mention 100% serverless on Atlassian Forge, zero external data egress, and link the GitHub repo.

---

## Final Devpost Checklist
- [x] `npm test` — 10/10 passing
- [x] `forge lint` — 0 issues
- [x] App registered (`manifest.yml` has live `app.id`)
- [ ] `forge deploy` & `forge install` on your Atlassian dev site
- [ ] Record 2–3 minute demo video (YouTube/Loom/Vimeo)
- [ ] Submit at https://codegeist2026.devpost.com before **Dec 22, 12:00 PM PST (Dec 23, 1:30 AM IST)**
