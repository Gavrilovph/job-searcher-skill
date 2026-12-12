# Letters and daily report

Use the final `filtered_vacancies.json`. For every pass write exactly one nonempty draft in `apply_results.json` following `schemas/apply-results.schema.json` and `references/cover-letter.md`. Copy opportunity_id and draft_hash from the latest result. Set action to manual_required, both sent flags to false and applied_at to null. Review drafts are optional. Exclude blocked results. With no drafts use an empty array.

From the workspace with P, D and R defined by `modes/orchestrator.md` run

```sh
node "$P" report "$R" --report="$D/reports/$(basename "$R").md"
node "$P" finish "$R"
```

Stop on failure and use status for recovery. Return the actual exported path. Copy profile_updates from finish into the working profile. No messages or applications are sent.

The template `templates/report.md` locks eight sections, column names and order. The CLI validates counts, unique results, anchors, direct HTTPS links, Telegram permalinks and drafts. Do not edit the rendered file. Fix inputs in the responsible phase, then regenerate downstream outputs.

Verify pages and response routes read-only during enrichment. A Telegram row retains its message link and may also link the original. Unsupported sources and manual actions belong in the ledger. Include verified pending invitations within pending_item_max_age_days in manual_actions. Keep unverified dates explicit. Mark a source added_to_profile only after user confirmation.
