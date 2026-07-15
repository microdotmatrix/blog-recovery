# OPEN-ITEMS — for the SEO specialist

Per SPEC §3 rule 6 and §7, these items resist mechanical consolidation or require the
specialist's source material / sign-off. **The pipeline must not run live until the
blocking items are resolved.**

## Blocking (pipeline cannot run live without these)

1. **Brand Tone doc text (P2).** The ~3,000-word Brand Tone doc from the source Google Doc
   is not available to the build. `P2-plan-rewrite.md` has a `{{BRAND_TONE_DOC}}`
   placeholder — paste the final text between the markers and confirm it is final
   (PRD open question #4).
2. **Google Search Console credential.** No Google OAuth2 credential with the
   `webmasters.readonly` scope exists on the n8n instance. WF-1 and WF-4 need it, and the
   honeybeeherb.com property must be verified in GSC for John's Google account. Create the
   credential in n8n and bind it to the GSC HTTP nodes (see repo README).
3. **Prompt content sign-off.** P0–P4 here are consolidated *skeletons* built from the
   rules enumerated in the PRD/SPEC, not a verbatim assembly of the source Google Doc
   (which the build could not read). Reconcile each against the source doc's corresponding
   W-prompts and sign off before first live run.

## Confirm / decide

4. **Monday board (PRD open Q#1).** Board "Blog Recovery" and its columns are not created
   yet; the workflows reference a `MONDAY_BOARD_ID` Config placeholder. Confirm the board
   schema in SPEC §1.6 and either create it or approve the build creating it.
5. **Primary-query derivation (PRD open Q#2).** Default is to derive the top-3 primary
   queries per post automatically from GSC top queries. Confirm, or supply a manual list.
6. **Merge/Retire tracking (PRD open Q#3).** Currently the pipeline only *recommends*
   merge/retire (Monday `Action` column); no checklist/subitem tracking is built. Confirm
   whether that is sufficient.
7. **Model IDs.** Config defaults use placeholder OpenRouter model IDs (cheap tier for
   triage/monitor, mid tier for rewrite/audit). Confirm the exact current OpenRouter model
   IDs to use.

## Dropped from source doc (confirm nothing important was lost)

- All GA4 and SEMrush input requirements (data unavailable; GSC is the metrics source,
  Serper replaces manual SERP notes).
- Inter-workflow plumbing: "Recommended Next Workflows," "Execution Order,"
  handoff-interpretation sections, patch-permission flags, `max_patch_rounds`, and the
  section-extractor / stitcher / version-manager surgical-patch loop.

## Flagged for review

- Any source-doc rule not represented in P0–P4 above should be added here by the specialist
  during reconciliation.
