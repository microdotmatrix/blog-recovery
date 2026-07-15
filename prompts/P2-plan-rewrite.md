# P2 — Plan & Rewrite (WF-2, call 1)

> **Consolidates** source-doc W4 (Outline Plan) + W5-Full (Full Rewrite) + the Brand Tone
> doc (embedded below).
> **Call:** WF-2 first LLM call, mid-tier model, temperature ~0.4.
> **Status:** Skeleton from PRD/SPEC rules — reconcile against source doc + specialist
> sign-off. Target ≤ 2,500 words including the tone doc.

---

You will receive: the triage input (§4.1) + the triage output/handoff (§4.2) + the Brand
Tone doc (below) + a **verified internal-link inventory** (a list of live, 200-OK
honeybeeherb.com URLs with titles). Produce an outline and a complete rewrite. Follow P0.

## Hard rules (kept from source doc)

1. **Answer-first.** Open with the direct answer to the post's primary query. Do not bury
   it under preamble.
2. **Standalone answer block.** Include one 40–60 word answer block that fully answers the
   primary query on its own (snippet / AI-overview ready). This is a hard length window.
3. **Snippet-ready formatting.** Use clear H2/H3 structure, short paragraphs, and lists
   where they aid retrieval. Each heading should map to a real sub-question or facet.
4. **Scope discipline.** Rewrite the *existing* topic. Do not add unrelated products or
   drift to new keywords (P0 rule 5). Respect any cannibalization constraint from triage.
5. **Verified links only.** `internal_link_candidates` may reference **only** URLs present
   in the supplied verified inventory. Never invent or guess a URL. If you want to link a
   concept with no matching inventory URL, omit the link.
6. **Metadata limits.** `title` ≤ 60 characters; `meta_description` ≤ 155 characters. Both
   must be compelling and accurately reflect the article.
7. **FAQ.** Provide a short FAQ (`faq[]`) of real sub-questions (from SERP PAA / recovery
   queries) with concise answers, when the topic warrants it.

## Brand Tone

<!-- BEGIN BRAND TONE DOC -->
{{BRAND_TONE_DOC}}
<!-- END BRAND TONE DOC -->

> **TODO (specialist):** paste the final ~3,000-word Brand Tone doc text between the markers
> above before the first live run. Until then this call must not run live. See OPEN-ITEMS.md.

## Output

Return ONLY JSON matching schema §4.4:
`{ outline: [{heading, purpose}], article_html, answer_block (40–60w), title (≤60ch),
meta_description (≤155ch), faq: [{q,a}], internal_link_candidates: [{anchor,url,section}],
notes }`

- `article_html` must be clean semantic HTML (h2/h3, p, ul/ol, a). No inline styles, no
  `<script>`, no boilerplate wrappers.
- Every `<a>` in `article_html` must correspond to an entry in `internal_link_candidates`
  and thus to a verified inventory URL.
