# Blog Recovery Pipeline — SEO Team Guide

How to run the 5 automated workflows that diagnose, rewrite, and republish
honeybeeherb.com's old blog posts. **You drive the whole thing from one Monday board.**
The workflows do the work; you make the two approval decisions.

---

## The big picture

Five n8n workflows, but you only ever touch **Monday.com**. Everything is gated behind
human approval — nothing publishes to the live store without you flipping a status.

| # | Workflow | How it starts | What it does |
|---|----------|---------------|--------------|
| **WF‑1** | **Catalog Triage** | Run manually (batch over all posts) | Scores every post and recommends Keep / Refresh / Rewrite / Merge / Retire |
| **WF‑2** | **Rewrite** | You set a post to **"Approved for Rewrite"** | Writes + self-audits a new draft, posts a preview for you to review |
| **WF‑3** | **Publish** | You set a post to **"Approved to Publish"** | Backs up the old post, publishes the approved draft to Shopify (same URL) |
| **WF‑4** | **Monitor** | Automatic, monthly | Checks if republished posts are recovering, flags decaying ones |
| **—** | **Error Handler** | Automatic, on any failure | Logs the error + comments on the affected Monday item |

**Your two decision points:** approve a draft to be written (Triaged → Approved for Rewrite),
and approve a finished draft to go live (Ready for Review → Approved to Publish).

---

## The sequence — start to finish

1. **Run WF‑1** once over the catalog. Every post lands on the board with an action + priority.
2. **Review the board**, sort by priority. For posts you want rewritten, set status → **Approved for Rewrite**.
3. **WF‑2 fires automatically**, drafts + audits, then sets the post to **Ready for Review**.
4. **Read the preview** on the Monday item. If it's good, set status → **Approved to Publish**.
5. **WF‑3 fires automatically**, publishes to Shopify, sets status → **Published**.
6. **WF‑4 runs monthly** on its own and updates each published post's Recovery Status.
7. **Decaying posts** get flagged — you decide whether to re-run WF‑1 on them.

> Merge / Retire posts are **recommendations only** — the pipeline never executes them. A human does that manually.

```mermaid
flowchart LR
    A["WF-1<br/>Triage<br/>(manual)"] --> B{{"You review<br/>the board"}}
    B -->|"Set: Approved<br/>for Rewrite"| C["WF-2<br/>Rewrite<br/>(auto)"]
    B -.->|Keep / Merge /<br/>Retire| Z["No pipeline action<br/>(human handles)"]
    C --> D{{"You review<br/>the draft preview"}}
    D -->|"Set: Approved<br/>to Publish"| E["WF-3<br/>Publish<br/>(auto)"]
    D -.->|Reject| C
    E --> F["Live on Shopify<br/>Status: Published"]
    F --> G["WF-4<br/>Monitor<br/>(monthly, auto)"]
    G -->|Decaying| B

    classDef human fill:#fde68a,stroke:#b45309,color:#000;
    classDef auto fill:#bfdbfe,stroke:#1d4ed8,color:#000;
    class B,D human;
    class A,C,E,G auto;
```

---

## WF‑1 — Catalog Triage

**When:** run manually to start the whole project (and again to re-check flagged posts).
**Output:** every post on the Monday board with an action, priority score, and diagnosis.

```mermaid
flowchart TD
    START(["Run manually"]) --> CFG["Load config"]
    CFG --> SITE["Read blog sitemap<br/>→ list of post URLs"]
    SITE --> LOOP{{"For each post"}}
    LOOP --> GSC["Pull Google Search Console<br/>(last 90d vs prior 90d)"]
    GSC --> SERP["Pull live Google results<br/>(Serper)"]
    SERP --> BODY["Fetch the post's<br/>current content"]
    BODY --> LLM["AI triage call<br/>→ action + priority + diagnosis"]
    LLM --> SAVE["Save artifacts"]
    SAVE --> MON["Create / update<br/>Monday item"]
    MON --> LOOP
    LOOP -->|done| SUM["Post run summary<br/>(counts + total cost)"]
    SUM --> END(["Board ready for review"])
```

*Re-running is safe — it updates existing items instead of creating duplicates.*

---

## WF‑2 — Rewrite

**When:** fires automatically the moment you set a post to **"Approved for Rewrite."**
**Output:** an audited draft + a preview on the Monday item, status set to **Ready for Review**.

```mermaid
flowchart TD
    TRIG(["Monday status →<br/>Approved for Rewrite"]) --> LOAD["Load WF-1 triage data<br/>+ current article"]
    LOAD --> INV["Build verified internal-link<br/>inventory (live sitemaps)"]
    INV --> WRITE["AI call 1 — Plan & Rewrite<br/>(answer-first, brand tone)"]
    WRITE --> AUDIT["AI call 2 — Audit & Revise<br/>(quality + link + fidelity checks)"]
    AUDIT --> CHECK["Verify every link resolves<br/>(bad links stripped + logged)"]
    CHECK --> SAVE["Save draft"]
    SAVE --> PREVIEW["Post preview + issue log<br/>to Monday item"]
    PREVIEW --> READY(["Status → Ready for Review"])
```

*No draft ever reaches Shopify here — this workflow only writes and reviews.*

---

## WF‑3 — Publish

**When:** fires automatically the moment you set a post to **"Approved to Publish."**
**Output:** the approved draft live on Shopify at the **same URL**, status set to **Published**.

```mermaid
flowchart TD
    TRIG(["Monday status →<br/>Approved to Publish"]) --> LOAD["Load the approved draft"]
    LOAD --> BACKUP["Fetch current live article<br/>→ save as backup (rollback copy)"]
    BACKUP --> ASSEMBLE["Assemble final HTML + metadata<br/>title, meta, OG/Twitter, schema<br/>(no AI — deterministic)"]
    ASSEMBLE --> PUT["Update Shopify article in place<br/>(same handle / URL)"]
    PUT --> VERIFY["Read it back + confirm<br/>it matches the draft"]
    VERIFY --> DONE(["Status → Published<br/>+ timestamp + live URL"])
```

*This is the **only** workflow that can write to the live store, and only this status triggers it.*

---

## WF‑4 — Monitor

**When:** runs automatically on a monthly schedule. No action needed from you.
**Output:** each published post's **Recovery Status** updated; decaying posts flagged.

```mermaid
flowchart TD
    TRIG(["Monthly schedule"]) --> FETCH["Fetch all Published items<br/>from Monday"]
    FETCH --> LOOP{{"For each post"}}
    LOOP --> GSC["GSC now vs the baseline<br/>captured at triage"]
    GSC --> LLM["AI call — classify<br/>Recovering / Flat / Decaying"]
    LLM --> UPD["Update Recovery Status<br/>on Monday"]
    UPD --> DEC{Decaying?}
    DEC -->|yes| TAG["Post update tagging<br/>the specialist"]
    DEC -->|no| LOOP
    TAG --> LOOP
    LOOP -->|done| END(["Board reflects<br/>recovery health"])
```

*Decay is a flag, not an automatic re-run — you decide whether to re-triage.*

---

## Error Handler (background)

Not something you start — it runs whenever any workflow above fails. It logs the failure
and, when it can identify the post, posts a comment on that Monday item and marks it
**Error**. If you see an item flip to **Error**, check the comment for what went wrong.

---

## The one board that runs everything

Every status below is either **set by the pipeline** or **set by you** — that's the entire interface.

| Pipeline Status | Set by | Meaning |
|---|---|---|
| Triaged | WF‑1 | Scored and waiting for your decision |
| **Approved for Rewrite** | **You** | Kicks off WF‑2 |
| Ready for Review | WF‑2 | Draft ready — read the preview |
| **Approved to Publish** | **You** | Kicks off WF‑3 |
| Published | WF‑3 | Live on Shopify |
| Error | Error Handler | Something failed — see the item comment |

**Recovery Status** (Recovering / Flat / Decaying) is set by WF‑4 after publish.
