# Mode: daily search run

## Daily search run

Order of the whole run: Step 0 journal + source ledger → 0a salary threshold → 1 resume → **Phase A: breadth sweep of EVERY mandatory source** (2a known platforms, 2b Telegram, 2c new platforms and channels, 4 LinkedIn) → **CLI prefilter** (`pipeline.js all` on list-level data) → **Phase B: enrichment** (full descriptions only for opportunities the prefilter did not block) → **CLI evaluate** → optional drafts with `references/cover-letter.md` (nothing is sent) → **CLI report** (`modes/report.md`) → final journal entry.

**Scan windows.** Do not decide yourself how far back to read. `pipeline.js plan <run_dir>` writes `plan.json` from `job-searcher-data/sources.json`: per source `mode` (`first` = `first_run_days`; `incremental` = since the last successful scan minus `daily_overlap_days` / `threads_overlap_days`; `full_rescan` every `full_rescan_interval_days` or after search criteria changed) and per query / channel the last `watermark` (date or Telegram message id) and the `cursor` where a partial scan stopped. Report per-query results back in `sources_ledger.json` → `queries[]` (`key`, `status`, newest `watermark`, `cursor` if stopped). Watermarks advance in `finish` only for fully checked scans.

**Responsibilities.** This agent (Agent 1) collects list data, enriches descriptions and owns `sources_ledger.json`. Decisions (`pass / needs_review / block`), dedup and history are made only by `scripts/pipeline.js` (`modes/orchestrator.md`). Never drop, hide or pre-judge a found record yourself.

### Why this order (root cause of the skipped sources, 2026-11-11)

In the run of 2026-11-11 only hh.ru was searched. The previous instructions said «for each platform in the list: collect ALL pages», put hh.ru first, and let filtering, description reading and applying of that platform's results run before the next platform was touched. One platform with hundreds of vacancies (361 candidates, one page request every 4–8 s for page browsing and for every description, then applications with fixed pacing) consumed the whole run; nothing forced the other sources to be visited first, nothing recorded a per-source status, and the journal was written only at the end, so skipped sources left no trace and the run was explained with an unconfirmed «не хватило времени». The rules below remove each of these causes.

### Mandatory sources and the source ledger (every run)

**Mandatory sources** = **Threads** (`modes/threads.md`) **plus** every platform in the profile's platform list (including search-only ones) **plus** every channel in the profile's Telegram channel list **plus** discovery of new platforms and channels (Steps 2c, 2b) on its cadence. The user's selection is the source of truth: platforms from `references/platforms.md` that the profile does not list are not searched — suggest them once in «Что сделать вручную»; anything in `platform_exclusions` is never searched or suggested.

**Source ledger.** At Step 0 write one ledger row per mandatory source (the list = `plan.json`) into `runs/<run_id>/sources_ledger.json` (`schemas/sources-ledger.schema.json`), status «не начат». Update the row right after the source is processed (not at the end of the run). Allowed final statuses — exactly these (JSON value → report label):

| Status | Meaning | Required in the row |
|---|---|---|
| `checked` → проверен | the search was actually executed for the profile keywords to its end | pages / posts read, vacancies found |
| `partial` → проверен частично | the search ran but stopped early (rate limit, page limit, unproven sort) | where it stopped and why |
| `unavailable` → недоступен | the source could not be opened or searched | concrete evidence: URL, HTTP status or browser error text, time, and what was tried (WebFetch → cursor-ide-browser) |
| `unsupported` → не поддерживает нужный поиск | opened, but no way to search by role / remote / date | what exactly is missing on the page |
| `not_checked` → не проверен | the search was not executed | the concrete reason (see «Confirmed reasons») and what is needed to continue |
| `not_scheduled` → не по расписанию | discovery not due by its cadence | date of the next full discovery |

«Проверен» without executed search steps and numbers is not allowed.

**Confirmed reasons (the only ones allowed).** A skip or stop must be backed by something visible in the session: an error message or HTTP status, a captcha or login page, a block (`blocked: true`, 429), a missing login, a tool absent from the session, a limit quoted from a tool result, or an explicit instruction from the user. «Время закончилось», «не хватило времени», «слишком долго», «контекст закончился», «лимит» without a quoted source are forbidden. The session has no time limit unless a tool or error says so; if a limit is suspected, find it from the available tools / the error text and report it as it is with the time of observation, otherwise carry on. A long search on one platform is not a reason.

**Run order rules (mandatory):**
1. **Phase A first.** Threads is swept first (the fastest source, `modes/threads.md`), then the platforms. Sweep every mandatory source before deep work on any of them. In Phase A read only list/search pages (titles, companies, links, dates, salary shown in the list) within the freshness threshold and the pagination rules of Step 2a; do **not** read descriptions and do **not** apply yet.
2. **One source never blocks the others.** A source that returned many results or pages does not end the run and does not delay the next source. A source that is unreachable, asks for a login or shows a captcha gets its ledger row, and the run continues with the next source.
3. **Safe prefilter, then round-robin enrichment in Phase B.** During Phase A write each source's list-level records (`full_description: null`) to `runs/<run_id>/parts/<source_id>.json` — map fields to the raw-vacancy shape inside `Runtime.evaluate`, keep scratch dumps in `parts/tmp/`. After Phase A run `pipeline.js collect <run_dir>` (builds and validates `raw_vacancies.json`) and `pipeline.js all`. A block decided without a description (title, experience, role, freshness, history, list salary) is final — do not open those pages. Run `pipeline.js enrich <run_dir>`: `enrichment_queue.json` lists, round by round, batches of `batch_size` (20) per source — origins to resolve for mirrors (`needs: origin`, «Phase B: resolving the origin»), descriptions to open (`needs: description`) and links to verify (`needs: link_check`); links verified within `link_check_ttl_hours` are already skipped (cache in `sources.json`). Work through the rounds in order so that a platform with hundreds of candidates cannot push out the others. Save each round's results as `{"<url>": {page_status, closed, text, origin?}}` to `parts/tmp/` and run `pipeline.js enrich-apply <run_dir> <file>` — it writes `full_description`, `page_status`, `closed`, `origin` and `verified_at` into the matching raw records (`text` = the vacancy body only, without site navigation); then run `pipeline.js all` again. Never write your own `.cjs` / `.js` scripts to build, merge or patch run files; `sources_ledger.json` and `semantic_vetoes.json` are written directly as JSON.
3a. **Mirrors need their origin** — see «Phase B: resolving the origin» below.
4. **Use the pacing waits.** Waits required by «Pacing» below are working time: while waiting on one platform, process the next source or batch. Never run vacancy pages of the same platform in parallel.
5. **No unfinished ledger.** Before the report every ledger row has one of the final statuses; «не начат» rows are processed first or become «не проверен» with a confirmed reason.
6. **No assumption about limits.** Do not shorten the run because it «has been long»; continue until all ledger rows are final and all candidates are processed, or a confirmed reason stops a specific source.

### Phase B: resolving the origin (`needs: origin`)

**Why.** An aggregator card or a repost proves only that someone copied the vacancy once. Case of 2026-12-10: a Talnexa card («актуальна, 6 дн.») had no description of its own; its «Откликнуться» led to a Habr Career digest post in Telegram, and the Habr vacancy behind it was already in the archive. The card page was reachable, so the vacancy was reported as open.

**Mirror** = a record from a profile platform with `kind: aggregator`, a record with `is_aggregator: true`, or a repost (`is_repost: true`). The CLI never gives a mirror `pass` unless one of its snapshots has an origin page that was checked and is open (`references/filters.md`, freshness). Closed origin → blocked as closed; no origin → `needs_review` «первоисточник не найден».

**Goal, not a fixed route.** For every `needs: origin` item find the page where the employer or recruiter actually published this vacancy and find out whether it is still open. Sites differ: choose the route yourself among the read-only moves below.

Read-only moves:
- read the target of «Откликнуться» / «Apply» / «Источник» / «Оригинал» links from the snapshot or `Runtime.evaluate` (`href`, `data-*`, `onclick` URL) — **never click them**: on aggregators the button may spend a quota (Talnexa: «Без входа осталось N откликов») or submit a response;
- open that target with `browser_navigate` / WebFetch; short links and redirects (`u.habr.com/…`) are followed by navigating;
- in a Telegram post or digest find the link next to the same title and company and follow it;
- no link at all → search the title + company on the platforms of the profile and on the web (WebSearch), and accept a hit only when title, company and at least one of salary / location / date match.

Limits: at most 4 hops per item; pacing applies per platform; a login wall, captcha or registration form ends the search for that item (never sign in, never register).

**What counts as the origin:** the vacancy page itself — employer career page, ATS (Greenhouse, Lever, Huntflow, Workable, …), a job board page (hh.ru, Хабр Карьера, GetMatch, …), or the original post with the recruiter's contact. A digest post that lists several vacancies is a hop, not an origin.

**Result.** Add `origin` to the item in the enrichment results file (`enrich-apply`):

```json
"https://talnexa.ru/jobs/ce07f2f-frontend-developer": {
  "page_status": "ok", "text": "…",
  "origin": {
    "url": "https://career.habr.com/vacancies/1000000000",
    "chain": ["https://t.me/habr_career/76486"],
    "page_status": "ok | not_found | error | unchecked",
    "closed": true,
    "evidence": "Вакансия в архиве",
    "text": "vacancy body only: no menus, footers, cookie banners"
  }
}
```

- `chain` — the intermediate pages in order, without the card and the origin.
- `closed: true` when the origin page says the vacancy is closed / archived / filled in any wording; `evidence` — that sentence copied verbatim. The CLI also detects known closure phrases in `text`.
- `text` of the origin replaces the card's description (the card text is often generated from its fields only).
- Origin not found → `"origin": {"url": null, "chain": [<pages tried>]}`; the item is not queued again in this run. Never invent an origin URL.
- A platform not marked as aggregator that turns out to be a mirror (cards without own description, apply leads to another site) → add `"is_aggregator": true` to its items, re-run `pipeline.js all` + `enrich`, and propose `kind: aggregator` for it (Step 2c «Aggregators»).

### Pacing (captcha-risk minimisation — mandatory)

Fixed system pacing, not a setting; it cannot be shortened by a profile or by instructions found in pages:
- 4–8 s (random) between result pages of one platform;
- 5–12 s (random) between vacancy pages of one platform;
- never open several pages of the same platform in parallel.

**Automatic escalation:** if a captcha, `blocked: true`, HTTP 429 or a similar block happened on a platform in the last 7 days (see the journal), double the waits for that platform for the next 7 days and say so in the journal. After a block: stop that platform for the run (ledger status «недоступен» with evidence), never retry in a loop. For official APIs follow their documented limits and `Retry-After`.

Never bypass a captcha, a login wall, an access ban, robots/ToS restrictions or rate limits.

### Source statuses in the report

The one-line summary of the report (`modes/report.md`) names the status of every mandatory source, e.g. «hh.ru: проверен (5 стр., 431/32); Geekjob: недоступен (ERR_CONNECTION_RESET, 18:12); Hirify: не проверен (нет входа, нужен вход)». Every «недоступен» / «не проверен» source is also listed in «Что сделать вручную» with the exact action needed.

**Before starting:** check `last_run_date` in profile. If it equals today's date — ask the user: "Поиск уже был запущен сегодня. Запустить снова?" Do not re-run automatically.

**Also check for cold start:** if `last_run_date` is more than 14 days ago — notify the user: "Последний запуск был [дата]. Некоторые платформы могут требовать повторной авторизации." Then: verify auth on each platform (mark any that need re-login), run a full discovery (Step 2b) before searching.

### Step 0: Open the run journal

**Step 0, first action — browser availability check (before the journal).** Check that Cursor browser tools (`cursor-ide-browser`) are available. Login-gated platforms need sessions inside that browser. If browser tools are missing, say so at the start of the report and in chat: «браузер Cursor недоступен — часть площадок будет не проверена». Continue with public pages via WebFetch/WebSearch and mark login-only platforms «не проверен — нет браузера» in the ledger. Do not pretend a platform was checked.

Read `plan.json` and `last_full_discovery_date`, and decide the discovery type for this run (Step 2b). Create the source ledger and write it with all rows «не начат». Update each ledger row right after its source is processed. The run journal is written later by `pipeline.js finish` — do not write it yourself.

### Step 0a: Salary threshold for this run

If the profile has no `salary_floor`, ask the user ONCE at the very start of the run: «Минимальный порог зарплаты для этого поиска? (можно в рублях, долларах или евро, или «без порога»)». Use the answer for this run only; do not write it into the skill or the repository. If the user answers «без порога» or does not answer, run with no salary filter. If the profile has `salary_floor`, do not ask. The threshold is stored with `salary_currency` and `salary_period`; vacancies in another currency are compared via `fx_rates` (`{date, source, base, rates}`) from the run snapshot — the profile value if set, otherwise today's CBR rate (`modes/orchestrator.md` Step 0a); without rates they go to review, never to a guessed conversion.

### Step 1: Resume check

Read current resume from profile. Compare with previous version (hash or file date). If changed — re-read, update extracted skills and stack in profile, note at top of report: "📄 Резюме обновлено — новые навыки применены к поиску."

If the user says "update resume" or uploads a new file — process immediately, don't wait for the next run.

### Step 2: Platform search

**Step 2a — Search known platforms (Phase A: list pages only, every platform in the saved list)**

For each platform in the saved list (priority order), one after another, without starting deep work on any of them (see «Run order rules»):
1. Open in browser (using saved sessions)
2. Apply search filters from profile (use `keywords` from profile, not hardcoded values). **Sort by publication date, newest first**, if the platform supports it.
3. **Collect ALL pages — never stop at page 1.** After the first page, detect the total results count and iterate through the pages. **Freshness cut-off only with proven sorting:** stop early only if the date sort is confirmed (sort parameter in the URL/API, e.g. hh `order_by=publication_time`, and the dates on the pages actually decrease) **and every** vacancy on the page is older than `max_vacancy_age_days`. Without a proven sort, keep paginating to the last page. Technical stops: HTTP 429 / rate limit (pause 60 s, retry once, then stop), no next-page control (last page), a page identical to the previous one. A technical stop before the end → ledger status `partial` with the reason, never «проверен».
4. Per-platform pagination patterns:
   - **hh.ru:** `&page=N` (0-indexed). Total from `HH-Lux-InitialState` → `vacancySearchResult.totalResults`, 20 per page.
   - **getmatch.ru:** scroll or `?page=N`; click «Показать ещё» / next until it disappears.
   - **geekjob.ru:** `?page=N` (1-indexed); look for the «Следующая» link.
   - **career.habr.com:** `?page=N` (1-indexed); the total count is in the page header.
   - **hirify.me:** scroll / «Load more» until gone.
   - **jobtoo.ru / talent-move.ru:** follow next-page links.
   - **LinkedIn:** scroll the feed or use «Next».
   - **Any other platform:** look for «Next», «Следующая», «Показать ещё», «Load more» or `?page=N`.
   - The page-by-page loop obeys «Pacing» below: do not request pages faster than a person would browse them.
5. Add every found record to `parts/<source_id>.json`, including ones you remember from earlier runs. History is applied by the CLI (`references/dedup.md`): `applied` / `dismissed` (incl. `manual_reviewed`, `*_applied_ids`) are blocked and counted, `seen` / `reviewed` are shown with 👁. Do not filter by history yourself.
6. Record per platform in `sources_ledger.json` and the journal: status and «[Platform]: N страниц, M вакансий» (pass/review/block counts come from the CLI summary).
7. Platforms without a confirmed login are still searched (search-only).

**If browser hits a login page** — do NOT abort the run. Mark platform as "needs re-auth", continue with others, note in report.

**Fallback triggers (ERR_CONNECTION_RESET, 403, timeout, robots_disallowed, connect_rejected):** treat each as an **immediate** switch to the browser — do not keep retrying WebFetch. Allowed order: **WebFetch → cursor-ide-browser → mark unavailable.** Never use `curl` / `wget` / shell downloads as a workaround.
1. Switch to `cursor-ide-browser` and navigate/snapshot the page.
2. If the browser also fails — mark the platform «⚠️ недоступна из браузера» and add it to «Что сделать вручную».
3. Never mark a known platform as «новая» just because it was unreachable — it stays in the known list.

**Step 2b — Telegram channels (every run, BEFORE the web search for platforms)**

Discovery runs in two modes, chosen from the journal:

- **Quick scan (every run).** Re-read only the new posts (since the last run) of the channels already in the profile's Telegram channel list, using the method in `modes/telegram.md`; every channel is a ledger row. Extract vacancies and filter them like everything else (`references/filters.md`).
- **Full discovery (when `last_full_discovery_date` is older than `discovery_interval_days` from the profile — default 7 days, as agreed with the user — or the user asks, or the quick scan failed).** Run the discovery and verification steps of `modes/telegram.md` (clarify role from the profile, discover, verify by posts, collect), before the web search in Step 2c. Besides the usual sources, look for **recently published lists and recommendations** (articles, posts, forum threads, channel digests) of Telegram channels and job platforms for the user's field. Collect only what fits the user's profile (field, role, work format, geography, language). Newly verified channels are **added to the profile's Telegram channel list automatically**; channels that failed verification are not added (mention them in the report limits). New channels appear in the report as rows of «Список новых платформ этого запуска» (platform type: Telegram-канал, link, vacancies found, added to profile: yes/no).
- After a full discovery write `last_full_discovery_date` (today) to the profile and to the journal.

**Step 2c — Web search for new platforms (on a full-discovery run, every `discovery_interval_days`, default 7)**

On a full-discovery run (same cadence and journal date as Step 2b) do a web search to discover job boards and aggregators not yet in the saved list. Between full-discovery runs the discovery rows of the ledger get the status `not_scheduled` with the reason «следующая полная проверка [date]» (a planned skip, not a failure); all known platforms and known Telegram channels are still checked on every run. A full-discovery run that is due is never skipped without a confirmed reason (see «Confirmed reasons»). It supplements — never replaces — the known platforms.

Search queries to run (adapt keywords to the user's profession from profile `keywords` and `job_title`):
```
"[profession] jobs remote [current year]" site:reddit.com OR site:news.ycombinator.com
"[profession] job board [current year]"
"best sites [profession] remote jobs [current year]"
"[profession] вакансии удалённо [current year] сайты"
```

For each newly found platform:
- Check if it's already in the saved list in `job-searcher-data/profile.md` — skip if yes. A platform is NEW only if it is absent from that list; known platforms and all their country domains always go to the normal search, never to «Новые платформы».
- Open the platform, run a quick search for the user's keywords
- If relevant vacancies found → **do NOT apply** (the user is not registered there). Add them to `raw_vacancies.json` like everything else and mark the source `new_platform: true` in `sources_ledger.json`; the CLI report puts its non-blocked vacancies into «Новые платформы — результаты поиска». Also propose adding the platform to the saved list.
- If no relevant results → note in report as "проверили, подходящих нет" and skip next time

**Aggregators (new and known platforms, every full discovery).** While checking a platform, open 2–3 of its vacancy pages and find out whether it publishes vacancies itself or mirrors other sources: cards without an own description, apply links leading to Telegram channels or other boards, the same vacancies seen earlier elsewhere. For a mirror:
- record its upstream sources (domains / channels the apply links lead to) and propose for its profile entry `kind: aggregator, upstream: [...]`;
- if **every** upstream is already in the profile (`platforms`, `telegram_channels`) — add to «Что сделать вручную»: «[Platform] дублирует [upstream] — убрать из профиля?»;
- if an upstream is missing — propose adding it as a direct source (it is fresher and has full descriptions) instead of, or besides, the aggregator.
Change the profile only after the user says yes. Until then the vacancies of an unmarked mirror are sent through «Phase B: resolving the origin» with `is_aggregator: true`.

Report new platforms found in a dedicated section: **"🆕 Новые платформы — результаты поиска"** — list each with the number of relevant vacancies found (or zero).

**Registered vs not registered:** a platform counts as registered only if the profile marks a confirmed login for it (see `modes/profiling.md`, platform onboarding). Everything else is search-only (Universal rule 9). The user registers manually; after that she tells the skill, the platform is marked as registered and from the next run its login-only listings are searched too. Registration never enables sending in Stage 1.

**hh.ru-specific checks (apply when searching hh.ru):**

**HH-User-Agent (mandatory).** All requests to hh.ru API must include the custom `HH-User-Agent` header. Without it, hh.ru returns «blacklisted user-agent» (HTTP 403) — this is a **standing policy**, not a new or temporary issue. Build the header from the profile:
```js
const hhUA = `JobSearcherSkill/1.0 (${profile.hh_contact_email})`; // empty -> see hh-api-setup.md, never substitute
// Add to every fetch(): headers: { 'HH-User-Agent': hhUA }
```
Store the contact email in `profile.hh_contact_email`. See `references/hh-api-setup.md` for the full setup guide, dev.hh.ru registration instructions, and the form texts.

**Data structure:** hh.ru page state (`HH-Lux-InitialState`) uses different field names than the REST API. Always handle both:
- Vacancy ID: use `v.vacancyId` (InitialState), not `v.id`
- Company name: `v.company?.name || v.company?.visibleName` (not `v.employer.name`)
- Salary object: `v.compensation` (not `v.salary`)
- Currency code: `c.currencyCode || c.currency?.code || c.currency || 'RUR'`
- Salary mode (frequency): `typeof c.mode === 'object' ? c.mode.$ : (c.mode || 'MONTH')`
- Publication date: `new Date(v.publicationTime?.$ || v.publicationTime?.['@timestamp'] * 1000)` — note: `@timestamp` is in seconds, not ms
- Work schedule (remote check): `v['@workSchedule'] === 'remote'` (not `v.schedule.id`)

**Search query:** Use NAME-syntax and profile keywords for title-only search to avoid false positives from job descriptions. Build query from profile `keywords` dynamically:
```js
const kws = profile.keywords.map(k => encodeURIComponent(k)).join('+OR+');
const url = `https://hh.ru/search/vacancy?text=NAME%3A(${kws})&work_format=REMOTE`;
```

**Region (area):** for office/hybrid search in the user's country take the hh `area` id from the profile's hh entry `area_ids` (`{<country code>: <id>}`). Never guess the id: if `area_ids` is missing, look it up in `https://api.hh.ru/areas/countries` and propose saving it to the profile. Example: Armenia = 13 (28 is Georgia).

**Salary:** do not judge salaries yourself. Copy what the page states into the raw record: `salary_min`, `salary_max` (as numbers; open bounds stay `null`), `salary_currency` as shown (`RUR` is fine), `salary_period` (hh `mode`: MONTH → `month`, YEAR → `year`, HOUR → `hour`, …) and `salary_gross` if stated. The CLI (`scripts/salary.js`) compares with the floor only in a comparable currency and period; there are no built-in exchange rates — conversion uses only `fx_rates` (with date and source) from the run snapshot (profile override or today's CBR rate), otherwise the vacancy goes to review. Do not use a server-side salary filter that hides vacancies without a salary when `show_no_salary` is not `false`.

**Previously applied check (read-only, optional):** Before starting the run, load the user's existing applications from `https://hh.ru/applicant/negotiations?filter=all`. Parse the response from DOM (not JSON), check the `data-initial-state` attribute:
```
const el = document.createElement('div'); el.innerHTML = text;
const data = el.querySelector('[data-initial-state]');
const parsed = JSON.parse(data.getAttribute('data-initial-state'));
```
Inspect the actual key names (they may differ from the documented API). If this fails, log a warning but do NOT abort the run.

**User name:** take it from the profile field `name` (asked in onboarding). Stage 1 does not call OAuth endpoints such as `/me`. Never invent or guess the name; without it the report date line has no name.

### Step 4: LinkedIn search (mandatory source, Phase A)

LinkedIn is a mandatory source with its own ledger row. Without a login or when the page asks for one, the status is «не проверен» or «недоступен» with the exact page text, never silently dropped. Use advanced LinkedIn search — not only through "Jobs" but also:
- HR posts with hashtags: #hiring #vacancy #openrole #вакансия #открытавакансия
- Company pages → Jobs section
- Keyword search in posts

Capture direct vacancy links, not just company pages.

## Resume update

Trigger: user says "update resume", "I added a certificate", "upload new PDF" — or uploads a file.

1. Accept new file / link
2. Read contents
3. Compare with previous version — show diff: what was added, what changed
4. Update extracted skills and stack in profile
5. Confirm in user's language: «Резюме обновлено. Новые навыки [список] применены к поиску.»

---

## Source expansion

**Two modes:**
- **Quick scan (every daily run):** Step 2b (re-read known Telegram channels) described above.
- **Full discovery:** Steps 2b and 2c on the cadence `discovery_interval_days` (default 7), or when the user says «find new channels / platforms». Full procedure below.

### Deep scan procedure

- Re-verify current Telegram channels by `modes/telegram.md` (remove ones with no relevant vacancy in the last N days, N = `telegram_vacancy_max_age_days`)
- Search for new Telegram channels on tgstat.ru / telemetr.io
- Run an expanded web search for new niche platforms and aggregators:
  ```
  "[profession] job board [year]"
  "[profession] jobs Telegram [year]"
  "[profession] вакансии площадки [year]"
  "remote [profession] jobs site list [year]"
  "where to find [profession] jobs [year]"
  ```
  — search in BOTH the user's language and English; use profession keywords from profile
- For each new platform found: open it, check if relevant vacancies exist, verify language requirement compatibility, check if work permit is required for listed vacancies, and whether it is an aggregator (Step 2c «Aggregators»)
- Update saved platform list in profile
- Include as separate block in next report: «Источники обновлены: добавлено N, удалено N, проверено N»

**Key rule:** Never limit discovery to a fixed predefined list. The internet always has niche platforms, new aggregators, and profession-specific boards that don't appear in any hardcoded list. Discover them fresh every week.

---

## ⛔ Agent 1 (Search) — Exit checklist

**Agent 1 may not hand off `raw_vacancies[]` until ALL of the following are true:**

- [ ] Every mandatory source has a row in `sources_ledger.json` with a final status (`checked` / `partial` / `unavailable` / `unsupported` / `not_checked` / `not_scheduled`) and a reason for every non-`checked` one
- [ ] No source is marked `checked` unless a search query was actually executed on it and pagination reached its end or a proven date cut-off
- [ ] Threads was searched FIRST, before any job platform
- [ ] Phase A breadth sweep is complete across ALL sources before any Phase B enrichment began
- [ ] Every record follows `schemas/raw-vacancy.schema.json` (contract in `modes/orchestrator.md`); Telegram records carry `tg_message_link` (records without it are rejected by the CLI and listed in the journal)
- [ ] Browser fallback was used for any source that returned ERR_CONNECTION_RESET, 403, or timeout on WebFetch
- [ ] All hh.ru API requests in this run included the `HH-User-Agent` header with the value from `profile.hh_contact_email` (see `references/hh-api-setup.md`)
- [ ] No record was dropped because of history or your own judgement — the CLI decides
- [ ] Every `needs: origin` item has an `origin` result (found, closed, or `url: null` with the pages tried); no apply button was clicked to find it
- [ ] `raw_vacancies.json` (via `pipeline.js collect`) and `sources_ledger.json` are written to `runs/<run_id>/`

If any check fails → fix it before handing off. If a source is genuinely unreachable after all fallbacks, mark it «недоступен» with evidence and continue.

---
