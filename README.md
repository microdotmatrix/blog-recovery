# HBH Blog Recovery Pipeline — Build & Go-Live Guide

Implementation of `PRD.md` + `SPEC.md`. Five n8n workflows + prompts + a Data Table, built
on John's n8n instance (`https://n8n.srv1003637.hstgr.cloud`), project **John Polinski**
(`AFDl4CEatUi2FMEA`). **All workflows are created UNPUBLISHED (inactive).** Nothing runs
until the go-live checklist below is completed.

---

## 1. What was built

| Artifact | ID | Notes |
|---|---|---|
| WF-1 Catalog Triage | `zM03ucRtq8nN07I2` | Manual trigger, batch over catalog |
| WF-2 Rewrite | `Y9JbkjqKdi1awNrI` | Webhook: Monday → "Approved for Rewrite" |
| WF-3 Publish | `FH2hUtSsSBtUmQS2` | Webhook: Monday → "Approved to Publish" (only Shopify writer) |
| WF-4 Monitor | `7caf0vYlTqjaj9GZ` | Monthly schedule |
| Error Handler | `AwgPS1WYxmLKEf35` | Shared Error Trigger; logs + Monday comment |
| Data Table `blog_recovery` | `6Mhqj0HAL9Hgxfpn` | Stage artifacts (triage/draft/backup) |
| Data Table `Execution Log` (reused) | `tBjQTa2qRZflhq17` | Run summaries + errors |

SDK source for every workflow is in `workflows/*.sdk.js`; prompts in `prompts/`.
Iterate by editing the `.sdk.js`, re-validating, and applying via the n8n-mcp tools.

The `blog_recovery` table is keyed by (`monday_item_id`, `stage`); `stage` ∈
`triage` | `draft` | `backup`. WF-1 writes `triage` (incl. `baseline_gsc` for WF-4),
WF-2 writes `draft`, WF-3 writes `backup` (pre-publish Shopify body).

---

## 2. Credential binding (REQUIRED — creds do NOT bind via the SDK on this instance)

Open each workflow in the n8n UI and bind the credential on every listed node. OpenRouter
model sub-nodes were auto-bound to **OpenRouter account** (`CQYOoTqkHk6E6XMz`) already.

| Credential | ID | Type | Nodes needing it |
|---|---|---|---|
| **Google Search Console** | **MUST CREATE** | `googleOAuth2Api` (scope `https://www.googleapis.com/auth/webmasters.readonly`) | WF-1 `Fetch GSC Current`, `Fetch GSC Prior`; WF-4 `Fetch GSC Now` |
| Monday.com | `ETbuMZcmVdUiW7Zb` | `mondayComApi` | WF-1 `Find/Create Monday Item`, `Write Monday Columns and Update`; WF-2 `Post Preview and Set Ready`; WF-3 `Set Monday Published`, `Monday Dry-Run Note`; WF-4 `Fetch Published Items`, `Update Monday Recovery Status`; Error Handler `Post Error Comment to Monday` |
| Serper | `Ibu4g49oEhnMyprS` | `serperApi` | WF-1 `Fetch SERP`; WF-2 `Fetch SERP` |
| Shopify (HBH) | `YB4Qj8b45345PuoB` (or `HMqYjcBnt9afrXAa`) | `shopifyAccessTokenApi` | WF-3 `Fetch Shopify Blogs`, `Find Shopify Article`, `Update Shopify Article`, `Verify Published Article` |
| OpenRouter | `CQYOoTqkHk6E6XMz` | `openRouterApi` | model sub-nodes in WF-1/2/4 (auto-bound) |

Public-page HTTP nodes (`Fetch Blog Sitemap`, `Fetch Article HTML`, `Fetch Inventory
Sitemap`) use **no auth** — nothing to bind.

### Google Search Console credential (the one hard blocker)
1. In n8n, create a credential of type **Google OAuth2 API** (`googleOAuth2Api`).
2. Set the scope to `https://www.googleapis.com/auth/webmasters.readonly`.
3. Authorize with the Google account that has GSC access to honeybeeherb.com.
4. Confirm `GSC_SITE_URL` in each Config node matches the **verified GSC property**
   exactly — domain property `sc-domain:honeybeeherb.com` (default) or URL-prefix
   `https://honeybeeherb.com/`.

---

## 3. Monday board (PRD open question #1 — not created automatically)

Create board **"Blog Recovery"**, one item per post, with these columns
(SPEC §1.6). After creating, copy each column's ID into the Config nodes.

| Column | Type | Config key (`COLUMN_IDS_JSON`) |
|---|---|---|
| Post URL | link | `post_url` |
| Action | status: Keep / Light Refresh / Full Rewrite / Merge / Retire | `action` |
| Priority | number (0–100) | `priority` |
| Pipeline Status | status: Triaged / Approved for Rewrite / Ready for Review / Approved to Publish / Published / Error | `pipeline_status` |
| Clicks Δ 90d | number | `clicks_delta` |
| Position Δ | number | `position_delta` |
| Dominant Intent | text | `dominant_intent` |
| Recovery Status | status: Recovering / Flat / Decaying | `recovery_status` |
| Published At | date | `published_at` |
| Published URL | link | `published_url` |

**Config values to fill (all workflows):**
- `MONDAY_BOARD_ID` — the board ID.
- `STATUS_COLUMN_ID` — the **Pipeline Status** column ID (used by WF-2/3/4 webhook filters
  and WF-4 item fetch).
- `COLUMN_IDS_JSON` — a JSON object mapping the keys above to column IDs, e.g.
  `{"post_url":"link_x","action":"status_y","priority":"numbers_z","pipeline_status":"status_a","clicks_delta":"...","position_delta":"...","dominant_intent":"...","recovery_status":"...","published_at":"...","published_url":"..."}`

### Monday → n8n webhooks (WF-2, WF-3)
Create a Monday webhook/integration on the board for **"When a column changes" → Pipeline
Status**, POSTing to:
- WF-2: `https://n8n.srv1003637.hstgr.cloud/webhook/blog-recovery-rewrite`
- WF-3: `https://n8n.srv1003637.hstgr.cloud/webhook/blog-recovery-publish`

The one-time `challenge` handshake is handled automatically. Each workflow filters to its
own status label (`Approved for Rewrite` / `Approved to Publish`) and ignores everything
else. (Use the `/webhook-test/...` URL while the workflow is in manual test mode.)
Poll fallback (SPEC §1.6) is documented but not built; add a 15-min schedule if webhooks
prove unreliable.

---

## 4. Config summary per workflow

All config lives in the top **Config** Set node of each workflow — no magic strings deeper.

- **WF-1:** `GSC_SITE_URL`, `SITEMAP_URL` (point at the blog posts sitemap; the default
  `sitemap.xml` is an index — see §6 note), `POST_URLS_JSON` (optional manual list),
  `MAX_POSTS` (default **5** for dry runs; set `0` for the full catalog),
  `MAX_ARTICLE_WORDS`, `MONDAY_BOARD_ID`, `COLUMN_IDS_JSON`, `TRIAGE_MODEL`,
  `RATE_LIMIT_MS`, `WRITES_ENABLED`.
- **WF-2:** board/status/label config, `COLUMN_IDS_JSON` (needs `pipeline_status`),
  `INVENTORY_SITEMAP_URL` / `INVENTORY_URLS_JSON`, `WRITER_MODEL`, `AUDITOR_MODEL`,
  `TOKEN_CEILING`, `MAX_INVENTORY_IN_PROMPT`.
- **WF-3:** board/status/label config, `COLUMN_IDS_JSON` (`pipeline_status`,
  `published_at`, `published_url`), `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_API_VERSION`
  (default `2025-10` — confirm current stable), `SITE_ORIGIN`, **`WRITES_ENABLED`**
  (keep `false` until validated — gates the live Shopify PUT).
- **WF-4:** board/status/label config, `COLUMN_IDS_JSON` (`recovery_status`,
  `position_delta`), `GSC_SITE_URL`, `MONITOR_MODEL`, `SPECIALIST_NOTE`.

**Model IDs are placeholders** (`anthropic/claude-haiku-4.5` cheap tier;
`anthropic/claude-sonnet-4.5` mid tier). Confirm the exact current OpenRouter IDs before
first run (`prompts/OPEN-ITEMS.md` #7).

**Set the shared Error Handler** on each workflow: Workflow Settings → *Error Workflow* →
"Blog Recovery — Error Handler". (Not settable via the SDK; do it in the UI.)

---

## 5. Test → go-live sequence (SPEC §6)

1. **Prereqs:** create the GSC credential (§2), create the Monday board + fill Config (§3),
   bind all credentials (§2), set the Error Workflow (§4), and have the SEO specialist sign
   off on `prompts/P0–P4` + paste the Brand Tone doc into `prompts/P2-plan-rewrite.md`
   (`prompts/OPEN-ITEMS.md` blocking items).
2. **WF-1 dry run:** with `MAX_POSTS=5` and a **test** Monday board, run manually. Verify
   decisions, per-post cost, and that a re-run is idempotent (updates, no duplicates).
3. **WF-1 full run:** set `MAX_POSTS=0`, point at the real board, run.
4. **WF-2 on 1 post:** set that item's Pipeline Status to "Approved for Rewrite"; review the
   draft quality from the Monday preview before approving more.
5. **WF-3 against a hidden/test article first:** keep `WRITES_ENABLED=false` for a dry run
   (backup + payload assembly, no live write), then flip to `true` and publish one test
   article; verify the backup row and body diff.
6. **Publish** (activate) the workflows in phase order once each is validated.

---

## 6. Deviations from SPEC (deliberate; flag with the specialist)

- **LLM node:** used **Basic LLM Chain** (`chainLlm`) + OpenRouter model + Structured
  Output Parser instead of the AI Agent node (SPEC §1.1 sanctioned this fallback; it is
  cleaner and cheaper for single-shot, no-tools calls). Parse-failure handling is the
  node's `retryOnFail` (2 tries) rather than a bespoke retry message.
- **WF-1 GSC:** 2 calls/post (current + prior, `dimensions:["query"]`); page totals are
  summed from the query rows rather than a separate `dimensions:["page"]` call (halves GSC
  quota; delta direction is preserved). WF-1 needs **no Shopify credential** — it reads the
  public sitemap + public page HTML.
- **WF-1 SERP:** one Serper call per post (primary recovery query, title fallback) instead
  of top-3, to keep the per-post graph linear and costs minimal. Extending to top-3 is a
  noted enhancement (inner loop).
- **WF-2 link backstop:** internal links not in the verified inventory are **stripped**
  from the article (and logged) rather than hard-failing the whole run — guarantees no
  404s reach publish without discarding the expensive rewrite. Human review is the final
  gate. Inventory is built from one configurable sitemap; multi-sitemap aggregation is a
  noted enhancement.
- **WF-3 schema:** JSON-LD (Article + FAQPage) and OG/Twitter tags are written to article
  **metafields** (`custom.structured_data`, `custom.social_meta`) + SEO metafields
  (`global.title_tag`, `global.description_tag`) rather than injected as a body `<script>`
  (Shopify may strip it). The theme should render these; treated as "schema
  recommendations" per the PRD. Uses Admin **REST** articles endpoint per SPEC — note
  Shopify's ongoing REST deprecation; `SHOPIFY_API_VERSION` is a Config value, and a
  GraphQL migration is the fallback.
- **Error Handler:** always logs to the Execution Log table; the Monday status-to-`Error`
  write is best-effort (posts a comment when an item ID is extractable). Per-item
  status→Error can be added once column IDs exist.

See `prompts/OPEN-ITEMS.md` for the full list of blocking items and specialist decisions.
