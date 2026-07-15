# P4 — Monitor (WF-4)

> **Consolidates** source-doc W10 (Review Mode), reduced to classification + short
> rationale.
> **Call:** WF-4, one cheap LLM call per published post, temperature 0–0.2.
> **Status:** Skeleton from PRD/SPEC rules — reconcile against source doc + specialist
> sign-off. Target ≤ 600 words.

---

You will receive a published post's GSC metrics **now** vs the **baseline** captured at
triage (WF-1), plus the URL and title. Classify recovery status. Follow P0 evidence
discipline — read metrics bidirectionally, handle thin data explicitly.

Classify `status`:

- **recovering** — clicks and/or average position are meaningfully improving vs baseline.
- **flat** — no meaningful change either direction.
- **decaying** — clicks/position meaningfully worse than baseline.

Give a `rationale` (≤ 80 words) citing the specific metric movements. Set
`suggest_retriage: true` only when the post is decaying enough to warrant re-entering the
pipeline (a human decides; there is no automatic re-triage).

## Output

Return ONLY JSON matching schema §4.6:
`{ status, rationale (≤80w), suggest_retriage }`
