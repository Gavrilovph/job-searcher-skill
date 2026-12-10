# Run journal

Answers: when was the last run, when was the last full discovery, how long steps took.

## Where it is kept

- **One markdown file:** `job-searcher-data/run-journal.md` (create if missing).
- Newest run at the **bottom**.
- Profile also stores `last_run_date` and `last_full_discovery_date`.
- Field `run_journal_url` in the profile may store the relative path `job-searcher-data/run-journal.md`.
- Not part of the locked daily report.
- If the file cannot be written, keep the row in-session and show statuses in the report summary; tell the user once.

## Row format

Append a section per run:

```markdown
### YYYY-MM-DD HH:MM (local)

| Field | Content |
|---|---|
| Тип | interactive / automation; quick / full discovery |
| Старт – конец | local time with UTC offset |
| Шаги, длительность | journal; platforms; Telegram; discovery; filtering; report |
| Реестр источников | one line per source with status + numbers or reason |
| По площадкам | `[Platform]: N страниц, M проверено, K прошли фильтр` |
| Новые источники | platforms / channels found |
| Действия | Stage 1: applications sent = 0; drafts N; manual N |
| Пропуски | confirmed reasons only |
| Итоги | passed filter; manual; blocked |
| Ошибки / блокировки | platform, kind, time |
| Следующая полная проверка | last_full_discovery_date + discovery_interval_days |
```

## When it is written

Open/create the journal at Step 0; keep a live source ledger; finalize totals at end. Write only observed facts.

## How it is used

1. **Start:** read last rows; decide quick vs full discovery; if captcha/429 in last 7 days on a platform, double pacing for it.
2. **During:** real clock times per step.
3. **End:** update `last_run_date` (and `last_full_discovery_date` after full discovery).
4. **Timing questions:** answer from rows only; if < 3 runs, say sample is small.

## Profile template reminder

If profile structure changed outside a skill update, remind to update `references/profile-template.md` (field names only).
