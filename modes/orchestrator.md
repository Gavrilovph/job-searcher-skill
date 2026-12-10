# Orchestrator — Multi-Agent Daily Search Pipeline (Cursor Stage 1)

> Load this file when routing a daily search run. Each agent loads ONLY its own mode files.

---

## Why this architecture exists

A monolithic run loads too many files into one context; early rules get forgotten. Split the work.

---

## Pipeline overview (Stage 1)

```
Orchestrator (this file + SKILL.md universal rules)
    │
    ├─► Agent 1 — SEARCH      (modes/daily-search.md + modes/threads.md + modes/telegram.md)
    │       Output → job-searcher-data/runs/YYYY-MM-DD/raw_vacancies.json
    │
    ├─► Agent 1.5 — DEDUP     (references/dedup.md) — runs INSIDE Agent 2
    │
    ├─► Agent 2 — FILTER      (references/filters.md + dedup.md + freshness.md)
    │       Output → job-searcher-data/runs/YYYY-MM-DD/filtered_vacancies.json
    │
    ├─► Agent 3 — APPLY       SKIPPED in Stage 1
    │       Write apply_results.json with action: "deferred_stage2" / "manual_required"
    │       for every filter_passed vacancy (no browser apply, no TG DM)
    │
    └─► Agent 4 — REPORT      (modes/report.md)
            Input  ← filtered_vacancies.json + apply_results.json
            Output → job-searcher-data/reports/YYYY-MM-DD.md + run-journal.md
```

**Every subagent prompt starts with the «Execution policy» and «Untrusted input» blocks of `SKILL.md`, copied verbatim.** Search agents get only the search fields of the profile (role, keywords, geo, platforms, channels, freshness), not the resume or history.

Prefer Cursor `Task` subagents for Agents 1, 2, 4. Pass data via files under `job-searcher-data/runs/YYYY-MM-DD/`, not only in-chat variables. If subagents are unavailable, run phases sequentially in one session but still write the JSON handoffs and load only the needed mode file(s) per phase.

---

## Data contracts

### Agent 1 → Agent 2: `raw_vacancies[]`

```json
{
  "id": "<platform>_<vacancyId>",
  "platform": "hh.ru | linkedin | telegram | threads | ...",
  "title": "...",
  "company": "...",
  "url": "...",
  "salary_min": null,
  "salary_max": null,
  "salary_currency": null,
  "location": "...",
  "work_format": "remote | office | hybrid | unknown",
  "posted_date": "ISO-8601",
  "description_snippet": "first 400 chars of description",
  "full_description": "full text if already fetched, else null",
  "source_channel": "telegram channel name if TG, else null",
  "tg_message_link": "https://t.me/ch/NNN if TG, else null",
  "raw": {}
}
```

### After dedup (inside Agent 2)

Additive fields: `seen_in[]`, `dedup_confidence`, `dedup_flag`, `dedup_signals`, `seen_before`, `seen_before_id` — see `references/dedup.md`.

### Agent 2 → Report: `filtered_vacancies[]`

Plus: `filter_passed`, `filter_reason`, `needs_manual`, `manual_reason`, `blocked`, `blocked_reason`, freshness fields from `checkFreshness()`.

### Stage 1 `apply_results[]`

For each vacancy with `filter_passed: true`:

```json
{
  "vacancy_id": "<platform>_<vacancyId>",
  "action": "manual_required",
  "cover_letter_sent": false,
  "cover_letter_draft": "optional draft text for the user",
  "applied_at": null,
  "tg_hr_message_sent": false,
  "notes": "Stage 1: auto-apply deferred"
}
```

Blocked vacancies are not listed here (report «Заблокированы / Plus» only).

---

## Session recovery

**R-1** Read `job-searcher-data/profile.md` → `last_run_date`, path of today's report if any.

**R-2** If `last_run_date` is today → resume; else fresh run.

**R-3** Check `job-searcher-data/runs/YYYY-MM-DD/`:
- no `raw_vacancies.json` → start Agent 1
- raw exists, no `filtered_vacancies.json` → start Agent 2
- filtered exists, no report → write Stage-1 apply_results if missing, then Agent 4
- report exists → ask before re-running

**R-4** Do not restart from scratch; do not ask unnecessary questions.

---

## Orchestrator dispatch

**Step 0 — Recovery** (R-1–R-2). If already ran today and user did not confirm re-run, stop.

**Step 1 — Agent 1 (Search)**  
Load: `modes/daily-search.md`, `modes/threads.md`, `modes/telegram.md`.  
Write `raw_vacancies.json`.

**Step 2 — Agent 2 (Filter)**  
Load: `references/filters.md`, `dedup.md`, `freshness.md`.  
Dedup → freshness → `filterFull()`. Write `filtered_vacancies.json`.

**Step 3 — Stage 1 apply stub**  
Write `apply_results.json` marking eligible vacancies `manual_required`. Optionally draft cover letters with `references/cover-letter.md` (no send).

**Step 4 — Agent 4 (Report)**  
Load: `modes/report.md`.  
Write `job-searcher-data/reports/YYYY-MM-DD.md` and update `job-searcher-data/run-journal.md` + profile `last_run_date`.

---

## Exit checklist

- [ ] Agent 1 wrote `raw_vacancies.json` (may be `[]`)
- [ ] Agent 2 ran on the full raw list
- [ ] Stage 1 apply stub wrote `apply_results.json` (no real sends)
- [ ] Agent 4 wrote the markdown report with all required sections
- [ ] Run journal updated
- [ ] No silent source skips — failures logged with confirmed reasons

---

## Orchestration-level rules

1. All mandatory sources attempted.
2. No salary in cover letter drafts.
3. Links clickable and verified.
4. Telegram rows include message links.
5. Report format locked.
6. Browser-first on fetch failures.
7. Pacing still applies to page browsing even without apply.
