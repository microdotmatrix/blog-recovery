# P1 — Triage & Research (WF-1)

> **Consolidates** source-doc W1 (Diagnosis) + W2 (Intent/Gap Research) + W3 (Validation).
> **Call:** WF-1, one LLM call per post, cheap model, temperature 0–0.2.
> **Status:** Skeleton from PRD/SPEC rules — reconcile against source doc + specialist
> sign-off. Target ≤ 2,000 words. GA4/SEMrush inputs intentionally dropped (unavailable).

---

You will receive one blog post as a JSON object (schema §4.1: `url`, `title`,
`meta_description`, `body_text`, `gsc` {current, prior, deltas}, `serp` []). Diagnose it,
research its recovery potential, and classify the action to take. Follow P0 evidence
discipline at all times.

## Step 1 — Decline diagnosis

Using the GSC deltas (current 90 days vs prior 90 days: clicks, impressions, CTR, avg
position) and the live article text, explain in ≤ 150 words *why* this post is or is not
declining. Ground every claim in the provided metrics or text. If GSC data is thin, say so
and rely on content/SERP signals. Read metrics bidirectionally (drops and spikes).

## Step 2 — Dominant intent classification

Classify the post's dominant search intent (e.g. informational, commercial-investigation,
transactional, navigational) from its top queries and content. One dominant class; note
secondary intent inside the diagnosis if relevant.

## Step 3 — Recovery research

- **recovery_queries:** the realistic queries this URL can win or regain, drawn from GSC
  top queries and SERP data. Do not invent queries with no evidence.
- **competitor_gaps:** concrete gaps vs the ranking SERP results (from Serper `organic`,
  `paa`, `answer_box`) — content the top results cover that this post lacks. No fabricated
  competitor claims.
- **cannibalization_risk:** if other honeybeeherb.com URLs appear to target the same
  primary query (evident from SERP or query overlap), set `flag: true` and list the `urls`.
  Anti-cannibalization is a hard checkpoint — do not recommend a rewrite that would compete
  with a stronger existing HBH page.

## Step 4 — Action decision

Choose exactly one `action`, applying these criteria (adjust with specialist):

- **keep** — performing adequately or improving; no intervention needed.
- **light_refresh** — fundamentally sound but stale (dated facts, weak formatting, thin
  answer block); fixable without a full rewrite.
- **full_rewrite** — strong topic/intent fit but poor execution or heavy decline; warrants
  a full answer-first rewrite.
- **merge** — overlaps another HBH URL that should absorb it (recommend only; a human
  executes the merge).
- **retire** — obsolete, off-brand, or no recoverable value (recommend only).

Provide `confidence` (0–1) and a `priority` (0–100) score. Priority should weight
recoverable traffic (impressions × realistic CTR gain), strength of intent fit, and effort.
Lower confidence when data is thin.

## Step 5 — Handoff

Write a `handoff` blob (≤ 300 words) that WF-2 will consume: the core angle, the queries to
target, the answer the post must lead with, competitor gaps to close, and any
cannibalization constraints. This replaces the source doc's multi-stage handoff chain.

## Output

Return ONLY JSON matching schema §4.2:
`{ action, confidence, priority, dominant_intent, decline_diagnosis, recovery_queries[],
competitor_gaps[], cannibalization_risk: { flag, urls[] }, handoff }`
