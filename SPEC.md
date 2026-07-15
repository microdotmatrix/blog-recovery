# Technical Spec: HBH Blog Recovery Pipeline

Companion to `PRD.md`. Audience: Claude Code, building in n8n via the n8n-mcp tools.

---

## 0. Instructions for Claude Code

**Skills to use (in this order per workflow):**

1. `n8n-mcp-tools-expert` — before any n8n-mcp tool call.
2. `n8n-workflow-patterns` — WF-1 is Batch Processing + HTTP API Integration; WF-2/WF-3 are Webhook Processing; WF-4 is Scheduled Tasks.
3. `n8n-node-configuration` — when configuring each node.
4. `n8n-expression-syntax` — for all `{{ }}` expressions (webhook payloads are under `$json.body`).
5. `n8n-code-javascript` — for all Code nodes, especially the SplitInBatches accumulation pattern in WF-1 (`$getWorkflowStaticData('global')`).
6. `n8n-validation-expert` — after building each workflow, run validate_workflow and fix real errors.

**Process requirements:**
- Call `get_sdk_reference` and `get_workflow_best_practices` before writing workflow code; `search_nodes` + `get_node_types` for every node used. Do not guess parameter names.
- Build and validate one workflow at a time, in PRD phase order (WF-1 first).
- Create workflows **unpublished**; test with pinned sample data (`prepare_test_pin_data`) before any live API writes.
- All credentials referenced by name from `list_credentials`; never hardcoded.
- Config values (model IDs, board IDs, site URL, blog ID, thresholds) in a single Set node named `Config` at the top of each workflow — no magic strings deeper in.

**Prompt source of truth:** the consolidated prompts (§4) are assembled from the SEO specialist's Google Doc. Store each prompt as a separate `.md` file in this repo (`/prompts/`), and inject into workflow JSON at build time. Do not bury prompts inline in node parameters where they can't be diffed.

---

## 1. Shared infrastructure

### 1.1 LLM calls
- Node: `@n8n/n8n-nodes-langchain.agent` (AI Agent) with **OpenRouter Chat Model** sub-node (`lmChatOpenRouter`), plus **Structured Output Parser** sub-node with the JSON schemas in §4.
- No agent tools or memory — every call is single-shot with fully assembled input. (If the Agent node fights the no-tools setup, the Basic LLM Chain node with the same model + parser sub-nodes is an acceptable substitute; prefer whichever validates cleanly.)
- Model config (verify current OpenRouter IDs at build time; these are placeholders):
  - `TRIAGE_MODEL` / `MONITOR_MODEL`: cheap tier (e.g. `anthropic/claude-haiku-*` or `google/gemini-*-flash`)
  - `WRITER_MODEL` / `AUDITOR_MODEL`: mid tier (e.g. `anthropic/claude-sonnet-*`)
- On parse failure: one retry with "your previous output failed schema validation" appended. Second failure → error path (§1.4).

### 1.2 Google Search Console
No native n8n node. Use HTTP Request with **Google OAuth2 API** credential (scope `https://www.googleapis.com/auth/webmasters.readonly`).

```
POST https://www.googleapis.com/webmasters/v3/sites/{SITE_URL}/searchAnalytics/query
body: { startDate, endDate, dimensions: ["query"], dimensionFilterGroups:
  [{ filters: [{ dimension: "page", operator: "equals", expression: {PAGE_URL} }] }],
  rowLimit: 50 }
```
Two calls per post: current 90 days, prior 90 days. Also one `dimensions: ["page"]` totals call per window. A Code node computes deltas (clicks, impressions, CTR, position) — check both directions (spikes and crashes).

### 1.3 Serper
HTTP Request, header `X-API-KEY: {cred}`:
```
POST https://google.serper.dev/search
body: { q: {query}, gl: "us", hl: "en", num: 10 }
```
Run for the top 3 GSC queries per post. A Code node compresses each response to: ranked organic results (position, title, snippet, domain), People-Also-Ask, answer box if present. **Compress before the LLM call** — raw Serper JSON wastes tokens.

### 1.4 Error handling
One shared **Error Trigger workflow**: logs workflow name, item context, error; posts an update to the affected Monday item (or a fallback board) and sets its status to `Error`. Per-node `retryOnFail` (2 retries, 5s) on all HTTP nodes.

### 1.5 Artifact storage
n8n **Data Table** `blog_recovery` keyed by `monday_item_id` + `stage`, storing each stage's JSON output and the full draft HTML. Monday holds status + human-readable summaries + preview; the Data Table holds the machine-readable truth WF-3 publishes from. Add a `version` column; WF-3 stores the pre-publish Shopify article body here as `stage = backup`.

### 1.6 Monday.com board schema
Board **"Blog Recovery"** — one item per post:

| Column | Type | Written by |
|---|---|---|
| Post URL | link | WF-1 |
| Action | status: Keep / Light Refresh / Full Rewrite / Merge / Retire | WF-1 |
| Priority | number (0–100) | WF-1 |
| Pipeline Status | status: Triaged / Approved for Rewrite / Ready for Review / Approved to Publish / Published / Error | WF-1..3 (human sets the two Approved states) |
| Clicks Δ 90d, Position Δ | numbers | WF-1, WF-4 |
| Dominant Intent | text | WF-1 |
| Recovery Status | status: Recovering / Flat / Decaying | WF-4 |
| Diagnosis summary / draft preview | item updates | WF-1, WF-2 |

Monday → n8n triggers: **Monday webhook → n8n Webhook node** on `change_column_value` for Pipeline Status. Monday sends a one-time `{ "challenge": ... }` handshake — the webhook flow must echo it back (IF node: body has `challenge` → Respond with challenge; else continue). Payload arrives under `$json.body.event`. Filter to the two Approved statuses; ignore all other transitions. Fallback if webhooks prove unreliable: 15-min schedule polling items whose status changed since last run.

---

## 2. Workflow specs

### WF-1 Catalog Triage
**Pattern:** Manual/Schedule trigger → batch loop → LLM → Monday.

```
Manual Trigger
→ Config (Set)
→ Fetch blog sitemap(s) from Shopify (HTTP) → Code: extract post URLs
→ SplitInBatches (batchSize: 1)
   → GSC current window (HTTP) → GSC prior window (HTTP) → Code: metric deltas
   → Code: top-3 queries → Serper per query (HTTP) → Code: compress SERP
   → Fetch article body from Shopify (HTTP/Shopify node) → Code: strip to text, truncate to ~2,500 words
   → Code: assemble triage input (schema §4.1)
   → AI Agent [TRIAGE_MODEL, prompt P1, output schema §4.2]
   → Data Table upsert (stage: triage)
   → Monday: create item + set columns + post diagnosis update
   → Code: accumulate run stats in workflowStaticData → loop back
→ done[0] → Limit 1 → Code: run summary (posts per action class, token/cost totals) → Monday update on a summary item
```

Notes:
- SplitInBatches: `main[0]` = done, `main[1]` = loop body; accumulate across iterations via `$getWorkflowStaticData('global')`, not `$('node').all()`.
- Rate limit: 1–2s Wait inside the loop (GSC quota).
- Idempotency: before Monday create, search board for existing item by URL; update instead of duplicate, so the run is resumable.

### WF-2 Rewrite
**Pattern:** Webhook (Monday status → "Approved for Rewrite") → 2 LLM calls → Monday.

```
Webhook (Monday) → challenge/filter
→ Config → Data Table: load triage output → Shopify: fetch current article HTML
→ Serper refresh (top queries) → HTTP: fetch live sitemaps → Code: build verified URL inventory (exclude redirects; HEAD-check candidate link targets, drop non-200s)
→ AI Agent [WRITER_MODEL, prompt P2, input §4.3, output §4.4]     # plan + rewrite
→ AI Agent [AUDITOR_MODEL, prompt P3, input: P2 output + link inventory + audit rules, output §4.5]   # audit + revise + link map
→ Code: verify every link in P3 output exists in verified inventory (hard fail → error path; the LLM does not get final say on link validity)
→ Data Table upsert (stage: draft, the P3 revised article + link map + issue log)
→ Monday: post preview update (first ~1,500 chars + issue log + audit verdict), set status "Ready for Review"
```

The P3 call replaces the source doc's W6+W7+W8+patch+recheck machinery: one audit-and-revise pass, with programmatic link verification as the backstop and human review as the final gate.

### WF-3 Publish
**Pattern:** Webhook (Monday status → "Approved to Publish") → deterministic assembly → Shopify.

```
Webhook (Monday) → challenge/filter
→ Config → Data Table: load approved draft
→ Shopify: GET current article → Data Table upsert (stage: backup)
→ Code: assemble publish payload — sanitize HTML, build meta title/description
  (from draft metadata fields), OG/Twitter tags, JSON-LD (Article + FAQPage if
  FAQ block present). NO LLM CALL in this workflow.
→ Shopify: PUT update article — same handle/URL, body_html, title, metafields
  (n8n Shopify node does not cover blog articles; use HTTP Request with Shopify
  Access Token credential against the Admin REST API articles endpoint, current
  stable API version)
→ Verify: GET article back, diff body_html hash vs payload
→ Monday: status "Published" + timestamp + live URL
```

Hard rule: this is the only workflow with Shopify write access, and its only trigger is the Approved to Publish transition.

### WF-4 Monitor (Phase 3)
```
Schedule (monthly)
→ Monday: fetch items with status Published
→ SplitInBatches → GSC current vs stored baseline (baseline = WF-1 metrics from Data Table)
→ AI Agent [MONITOR_MODEL, prompt P4, output §4.6]
→ Monday: update Recovery Status; if Decaying → post update tagging the specialist
```
No automatic re-triage; decay is a human decision to re-queue.

---

## 3. Prompts (`/prompts/`)

| File | Consolidates source-doc prompts | Call |
|---|---|---|
| `P0-shared-rules.md` | Shared System Layer (trimmed: drop pipeline-chain-awareness/routing boilerplate; keep evidence discipline, anti-hallucination, first-party-data-wins, brand context) | Prepended as system message to every call |
| `P1-triage.md` | W1 + W2 + W3 | WF-1 |
| `P2-plan-rewrite.md` | W4 + W5-Full + Brand Tone doc (embedded) | WF-2 call 1 |
| `P3-audit-revise.md` | W6-Full + W7-Initial + W8 (severity classes and audit checklists kept; patch routing/orchestration logic dropped — output the *revised article*, not patch instructions) | WF-2 call 2 |
| `P4-monitor.md` | W10 Review Mode (reduced to classification + short rationale) | WF-4 |

Consolidation rules:
1. Keep every domain rule (answer-first, 40–60-word answer block, snippet formatting, anti-cannibalization checks, verified-links-only, scope-drift bans, tone rules, severity definitions).
2. Drop all inter-workflow plumbing: "Recommended Next Workflows," "Execution Order," handoff-interpretation sections, patch-permission flags, max_patch_rounds.
3. Drop all GA4 and SEMrush input requirements (data unavailable); GSC is the metrics source, Serper replaces manual SERP notes.
4. Replace every output-format section with "Return JSON matching the provided schema."
5. Target lengths: P1 ≤ 2,000 words; P2 ≤ 2,500 (incl. tone doc); P3 ≤ 2,000; P4 ≤ 600.
6. Flag any source-doc rule that resists consolidation in `prompts/OPEN-ITEMS.md` for the SEO specialist instead of silently dropping it.

## 4. Data contracts (Structured Output Parser schemas)

### 4.1 Triage input (assembled by Code node)
`{ url, title, meta_description, body_text, gsc: { current: {clicks, impressions, ctr, position, top_queries[]}, prior: {...}, deltas: {...} }, serp: [{query, organic[], paa[], answer_box}] }`

### 4.2 Triage output
`{ action: "keep"|"light_refresh"|"full_rewrite"|"merge"|"retire", confidence: 0-1, priority: 0-100, dominant_intent: string, decline_diagnosis: string(≤150w), recovery_queries: string[], competitor_gaps: string[], cannibalization_risk: {flag: bool, urls: string[]}, handoff: string(≤300w) }`

### 4.3 Rewrite input (P2)
§4.1 + triage output (§4.2) + brand tone doc + verified URL inventory.

### 4.4 Rewrite output (P2)
`{ outline: [{heading, purpose}], article_html: string, answer_block: string(40-60w), title: string(≤60ch), meta_description: string(≤155ch), faq: [{q, a}], internal_link_candidates: [{anchor, url, section}], notes: string }`

### 4.5 Audit output (P3)
`{ verdict: "pass"|"pass_with_fixes"|"fail", issues: [{id, severity: "critical"|"major"|"minor", category, description, resolution}], revised_article_html: string, final_link_map: [{anchor, url, section, purpose}], removed_links: [{url, reason}], publish_readiness_notes: string }`

### 4.6 Monitor output
`{ status: "recovering"|"flat"|"decaying", rationale: string(≤80w), suggest_retriage: bool }`

## 5. Cost guardrails

- `maxTokens` caps per call: triage 2,000 out; rewrite 6,000; audit 6,000; monitor 500.
- Truncate article body inputs at ~2,500 words; compress Serper (§1.3).
- Log token usage from the model node response into the Data Table per call; WF-1 summary reports total run cost.
- Budget assertion: if a single WF-2 run exceeds a configurable token ceiling (default 60K total), error-path it instead of silently spending.

## 6. Testing & acceptance

1. Unit: pin sample data per node cluster (GSC response fixture, Serper fixture, one real article) via `prepare_test_pin_data`; validate each workflow with `validate_workflow` (use n8n-validation-expert to separate real errors from false positives).
2. Dry run: WF-1 against 5 posts with Monday writes enabled but on a test board; verify decisions and idempotent re-run.
3. WF-2 end-to-end on 1 post; SEO specialist reviews draft quality before batch approval.
4. WF-3 against a hidden/test Shopify blog article first; verify backup + diff check.
5. Only then publish workflows (`publish_workflow`) in phase order.

## 7. Out of scope for Code

- Writing/tuning the consolidated prompt *content* beyond mechanical assembly from the source doc — the SEO specialist signs off on P0–P4 before first live run.
- Executing merges, retirements, or redirects.
- GA4/SEMrush integrations.
