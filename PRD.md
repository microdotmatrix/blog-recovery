# PRD: HBH Blog Recovery Pipeline (n8n)

**Owner:** John (john@honeybeeherb.com)
**Domain input:** SEO specialist's design doc — [HBH Old Blog Prompt Research Final Part](https://docs.google.com/document/d/14zt1mMw9_rh_UKO_wmBDq8y6i4QF_N0Uu9obEW1lOLY/)
**Status:** Draft for implementation handoff
**Date:** 2026-07-12

---

## 1. Problem

honeybeeherb.com (Shopify) has a back catalog of old blog posts with declining search traffic. The SEO specialist designed a 10-stage / 13-prompt LLM pipeline to diagnose, rewrite, and republish these posts. The design's domain logic is sound, but as specified it is too fragile and expensive to build and maintain: 13 interlocking prompts with rigid output formats, a surgical patch loop (section extractor/stitcher/version manager), and cumulative handoffs that re-send the full article and all prior outputs at every stage.

## 2. Solution summary

Implement the same strategy as a **consolidated 4-call pipeline** across five n8n workflows, preserving the domain rules from the source doc while collapsing the container architecture:

| Original (source doc) | Consolidated |
|---|---|
| W1 Diagnosis + W2 Intent/Gap Research + W3 Validation | **Call 1: Triage & Research** (one LLM call) |
| W4 Outline Plan + W5-Full Rewrite | **Call 2: Plan & Rewrite** (one LLM call) |
| W6 Internal Linking + W7 Audit + W8 Patch Orchestration + W5/W6-Patch + W7-Recheck | **Call 3: Link Map + Audit & Revise** (one LLM call, single revision pass) |
| W9 Shopify Assembly | **Deterministic code** (n8n Code/Set nodes, no LLM) |
| W10 Post-Publish Tracking | **Call 4: Scheduled monitor** (one LLM call per review, Phase 3) |

The source doc remains the **source of truth for domain rules** (evidence discipline, answer-first formatting, 40–60-word answer blocks, anti-cannibalization, verified-links-only, brand tone). Consolidation merges prompts; it must not drop rules.

## 3. Goals

1. Triage the entire back catalog and classify every post: Keep / Light Refresh / Full Rewrite / Merge / Retire.
2. For posts routed to Refresh/Rewrite: produce an audited, brand-consistent, answer-first rewrite with a verified internal link map.
3. Human approval before anything touches the live store (Monday.com status gate).
4. Publish approved rewrites to Shopify with correct metadata (title, meta description, OG/Twitter tags, schema recommendations).
5. Keep LLM spend trivial: target < $0.75/post full pipeline at mid-tier OpenRouter pricing; triage-only < $0.05/post.

## 4. Non-goals

- Net-new blog content generation (recovery of existing posts only).
- Faithful reproduction of the 13-prompt architecture, patch loops, or section extractor/stitcher nodes.
- Google Analytics or SEMrush integration (not available; see Data Sources).
- Auto-publishing without human approval.
- Automated redirects/merges/retirement — the pipeline recommends these actions; a human executes them.

## 5. Actors

- **SEO specialist** — reviews triage results, approves/rejects rewrites in Monday.com, executes merge/retire actions manually.
- **John** — owns budget, n8n instance, credentials.
- **Pipeline (n8n)** — everything else.

## 6. Product requirements

### WF-1 Catalog Triage (Phase 1 — build first)
- Batch-run over all blog URLs (from Shopify blog sitemap or exported list).
- For each URL, pull GSC metrics (last 90 days vs prior 90 days: clicks, impressions, CTR, avg position, top queries) and live SERP data via Serper for the post's primary queries.
- One LLM call per post outputs: action decision (Keep / Light Refresh / Full Rewrite / Merge / Retire), confidence, dominant intent class, decline diagnosis, priority score, and a research handoff blob for downstream stages.
- Results land on a Monday.com board, one item per post, sortable by priority.
- **Acceptance:** full catalog triaged in one batch run; each Monday item has decision, rationale, and metrics; total cost for the run reported.

### WF-2 Rewrite (Phase 2)
- Triggered when a Monday item's status is set to **"Approved for Rewrite."**
- Fetches current post HTML from Shopify, the WF-1 handoff, fresh Serper data, verified internal-link inventory (live Shopify sitemaps), and the Brand Tone doc.
- Call 2 produces outline + full rewrite (answer-first, snippet-ready, brand tone, 40–60-word standalone answer block, no scope drift).
- Call 3 audits the draft against the source doc's audit criteria (fidelity, quality, retrieval-readiness, ecommerce integration, link validity) and returns the **revised final article + internal link map + issue log** in one pass. No multi-round patch loop: one audit-revise cycle, then human review catches the rest.
- Draft stored (n8n Data Table or equivalent); preview posted to the Monday item; status set to **"Ready for Review."**
- **Acceptance:** every link in the output resolves against the verified page inventory (no 404s/redirects); article passes the audit checklist; human can read the full draft from the Monday item.

### WF-3 Publish (Phase 2)
- Triggered when Monday status is set to **"Approved to Publish."**
- Deterministic assembly (no LLM): clean semantic HTML, title/meta, OG/Twitter tags, schema JSON-LD.
- Updates the existing Shopify article in place (same URL/handle — preserving the URL is the whole point of recovery).
- Sets Monday status to **"Published"** with timestamp and captures a pre-publish content backup.
- **Acceptance:** live article matches approved draft; original URL unchanged; rollback copy stored.

### WF-4 Monitor (Phase 3 — optional, build last)
- Scheduled (monthly). For published items: pull GSC current vs baseline, one cheap LLM call to classify recovery status (Recovering / Flat / Decaying), update Monday.
- Decaying posts get flagged for a new triage cycle — no automatic re-entry into the pipeline.
- **Acceptance:** monthly status column updates; no LLM call exceeds triage-tier cost.

### Approval gate (hard requirement)
No workflow writes to the live Shopify store except WF-3, and WF-3 fires only on the Monday "Approved to Publish" status transition. There is no auto-publish path.

## 7. Data sources & constraints

| Source | Access | Used for |
|---|---|---|
| Google Search Console | API (OAuth2) | Query/click/impression/position data, current vs prior period |
| Serper API | API key | Live SERP snapshots for primary queries (replaces the doc's "manual SERP notes") |
| Shopify Admin API | Existing store credential | Read articles + sitemaps; write article updates (WF-3 only) |
| Monday.com | API + webhooks | Board of record, triggers, approval gate |
| Brand Tone doc | Static text (from source Google Doc, ~3,000 words) | Rewrite voice |
| GA4, SEMrush | **Not available** | Prompts must not require these inputs; drop those sections when consolidating |

LLM: n8n **AI Agent node → OpenRouter** chat model. Model per stage is a config value (cheap model for triage/monitor, stronger model for rewrite/audit). No hardcoded model IDs in prompts.

## 8. Success metrics

- 100% of catalog triaged with per-post cost visible.
- Rewrite pipeline cost ≤ $0.75/post at configured models.
- Zero unapproved publishes; zero broken internal links in published rewrites.
- (Business, 3–6 months post-publish) recovered clicks/position on rewritten URLs vs their pre-rewrite baseline — measured by WF-4.

## 9. Phasing

1. **Phase 1:** WF-1 triage over full catalog. Cheap, validates the whole approach, and tells us how many posts actually need rewriting before we invest in Phase 2.
2. **Phase 2:** WF-2 + WF-3 for the "Full Rewrite" and "Light Refresh" queue, highest priority first.
3. **Phase 3:** WF-4 monitoring.

## 10. Risks

- **Prompt consolidation loses domain rules** → mitigations: consolidation mapping in the spec §3; SEO specialist reviews the consolidated prompts against the source doc before first run.
- **GSC/Serper data quality varies per post** → prompts must handle missing/thin data explicitly (the source doc's evidence-discipline rules cover this; keep them).
- **Monday webhook reliability** → poll fallback documented in spec.
- **Shopify article update overwrites something unexpected** → pre-publish backup requirement in WF-3.

## 11. Open questions (for the SEO specialist)

1. Which Monday board/columns exist already vs need creating? (Spec proposes a schema — confirm or adjust.)
2. Primary-query list per post: derive from GSC top queries automatically (spec default) or maintained manually?
3. Merge/Retire actions: track as Monday items with checklists, or out of scope entirely?
4. Confirm the Brand Tone doc text to embed is final.
