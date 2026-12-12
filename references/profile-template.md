# Profile template (neutral — no personal values)

Fields the skill reads from the user's personal profile. Working copy: `job-searcher-data/profile.md` in the workspace (see `SKILL.md`). Empty or missing fields mean «no filter». Each run the orchestrator converts it into `runs/<run_id>/profile.snapshot.json` with `schema_version: 1` (contract: `schemas/profile.schema.json`); the CLI reads only the snapshot. Scan state per source is not kept here — it lives in `job-searcher-data/sources.json` (written by `pipeline.js finish`).

```yaml
language:                          # chosen in onboarding; messages and reports (letters use the vacancy language)
name:                              # shown in the report date line; never guessed
timezone:                          # IANA, e.g. Asia/Yerevan; default UTC (config/defaults.json)
security_checked: false

## Search profile
job_title:                         # the user's own name for their profession
role_aliases: []                   # alternative titles to include in search
keywords: []                       # search keywords, any language
geo_preference:                    # where the user works from
geo_exclusions: []                 # e.g. [RU-only]
geo_inclusions: any                # or a list
work_format:                       # remote / office / hybrid
experience_years:
experience_level:                  # junior / mid / senior / lead
english_level:                     # A1–C2
vacancy_languages: []              # ISO 639-1 languages the user can apply in, e.g. [ru, en]; others are blocked
work_permit_countries: []

## Freshness and cadence
max_vacancy_age_days: 30           # platforms
telegram_vacancy_max_age_days: 30
threads_vacancy_max_age_days: 30
batch_size: 20
link_check_ttl_hours: 24
daily_overlap_days: 3
full_rescan_interval_days: 7
telegram_overlap_posts: 20
discovery_interval_days: 7         # full search for new channels/platforms

## Threads (modes/threads.md)
threads_queries: []                # search phrasings built from job_title / keywords
threads_accounts: []               # aggregator / recruiter accounts read in full each run
threads_first_run_days: 30
threads_overlap_days: 3

## Filters (personal)
user_blockers_tech: []             # block only if required / part of duties
user_blockers_global: []           # block anywhere in the text
role_exclusions: []                # block by title
employer_exclusions: []            # block by company (legal forms ignored)
semantic_rules: []                 # free-text rules applied by the LLM by meaning, e.g. «Angular as the main stack»; requires a verbatim quote in assessments.json
show_no_salary: yes
salary_floor:                      # the skill asks per run if empty
salary_currency:                   # ISO code, e.g. RUB
salary_period: month               # month / year
salary_gross:                      # yes = floor is before tax, no = after; empty = not compared
fx_rates:                          # optional manual override: {date, source, base: RUB, rates: {USD: 90.5}}; empty = the run snapshot takes today's CBR rate (modes/orchestrator.md)
cover_letter_title_exclusions: []

## Ranking (references/filters.md «Ranking»)
skills: []                         # skills the user confirmed (not guessed from the resume)
rank_weights:                      # optional {role, mandatory_skills, experience, geo_format, salary, desirable_skills}; default 25/30/15/15/10/5
rank_min_completeness:             # optional, default 0.6

## Resume
resume_url:                        # link; inserted into letter / message drafts (never sent by the skill)
resume_hash:

## Platforms and channels
platforms: []                      # the user's selection (authoritative): name, domains, login_confirmed: yes/no; kind: aggregator + upstream: [domains / channels] for platforms that mirror other sources (their vacancies need an open origin); hh.ru: area_ids: {<country code>: <hh area id>}
platform_exclusions: []            # never searched or suggested
hh_contact_email:                  # for the HH-User-Agent header (references/hh-api-setup.md)
telegram_channels: []              # name, link, specialization, last relevant vacancy, checked on

## Run state
last_run_date:
last_full_discovery_date:
run_journal_url: job-searcher-data/run-journal.md
applied_ids: []
manual_reviewed: []                # vacancies the user already handled by hand; never listed for manual review again
```
