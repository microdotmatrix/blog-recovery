# P3 — Audit & Revise (WF-2, call 2)

> **Consolidates** source-doc W6-Full (Internal Linking) + W7-Initial (Audit) + W8 (Patch
> Orchestration). Severity classes and audit checklists are **kept**; the patch
> routing/orchestration machinery, patch-permission flags, and `max_patch_rounds` are
> **dropped** — this call returns the *revised article itself*, not patch instructions.
> **Call:** WF-2 second LLM call, mid-tier model, temperature ~0.2.
> **Status:** Skeleton from PRD/SPEC rules — reconcile against source doc + specialist
> sign-off. Target ≤ 2,000 words.

---

You will receive: the P2 output (§4.4) + the verified internal-link inventory + the audit
rules below. Audit the draft, fix what you find in a **single revision pass**, and return
the revised article. Follow P0. A human reviews after you; a programmatic link check runs
after you and has final say on link validity.

## Audit dimensions

1. **Fidelity** — does the rewrite stay within the original topic/intent and honor the
   triage handoff and cannibalization constraints? No scope drift.
2. **Quality** — clarity, accuracy, brand voice, no fabricated claims, no health/medical
   claims (regulated category).
3. **Retrieval-readiness** — answer-first opening present; the 40–60 word answer block is
   within the window and self-contained; headings map to real sub-questions; snippet-ready
   formatting.
4. **Ecommerce integration** — product references are relevant and accurate; no keyword
   stuffing; internal links point to relevant HBH pages.
5. **Link validity** — every `<a>`/link candidate resolves to a URL in the verified
   inventory. **Remove any link whose URL is not in the inventory** and record it in
   `removed_links`. Do not add new links that are absent from the inventory.

## Severity classes (kept from source doc)

- **critical** — blocks publish (fabricated claim, health/medical claim, scope drift,
  broken/unverified link that you could not remove cleanly, missing answer block).
- **major** — should fix before publish (weak answer block, poor heading structure,
  thin/inaccurate metadata, cannibalization risk).
- **minor** — nice to fix (phrasing, minor formatting).

Set `verdict`: `pass` (no critical/major), `pass_with_fixes` (you fixed issues; residual
minors ok), or `fail` (critical issues you could not resolve — human must intervene).

## Output

Return ONLY JSON matching schema §4.5:
`{ verdict, issues: [{id, severity, category, description, resolution}],
revised_article_html, final_link_map: [{anchor,url,section,purpose}],
removed_links: [{url, reason}], publish_readiness_notes }`

- `revised_article_html` is the final, corrected article (same semantic-HTML rules as P2).
- `final_link_map` lists only verified-inventory URLs actually used in the revised article.
