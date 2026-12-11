# Filtering — specification

**Implementation:** `scripts/filter.js` → `evaluate(opportunity, profile, now)`. Tests: `tests/filter.test.js`, `tests/salary.test.js`, `tests/profile.test.js`. This file describes behaviour; it contains no executable code. Do not re-implement the logic in the browser or in prompts.

## Division of labour

- **LLM (Agent 1 collector)** extracts fields and, when useful, `semantic_evidence[]` — `{criterion, term, classification: required|optional|negated|ambiguous|unknown|context, quote, confidence}`. The `quote` must be copied verbatim from the page.
- **Code** decides. Evidence is used only if its `quote` is found in the snapshot text; otherwise the criterion goes to review (`evidence-quote-not-found`).
- **LLM (Agent 2c veto)** may only downgrade the code's decision — see «LLM vetoes».

## LLM vetoes

The code catches only patterns it knows; the LLM reads `pass` / `needs_review` results by meaning and may veto them in `runs/<run_id>/semantic_vetoes.json`: `{"<snapshot id>": [{rule, action: "block" | "review", quote}]}` (`schemas/veto.schema.json`).

- `rule` — an exact string from the profile's `semantic_rules` (free-text rules) or the name of a configured profile field applied by meaning: `role_exclusions`, `experience_level`, `user_blockers_tech`, `user_blockers_global`, `geo_exclusions`, `work_format`. Anything else → rejected `rule-not-in-profile`.
- `quote` — verbatim from that snapshot's title, `description_snippet` or description; not found → rejected `quote-not-found`.
- Effect (after the 12 criteria, which stay unchanged): verified `block` turns `pass` / `needs_review` into `block` with `blocked_reason: veto:<rule>`; verified `review` turns `pass` into `needs_review` and adds `veto:<rule>` to `review_reasons`. A code `block` is never changed — a veto cannot lift anything.
- Audit: `evaluation.vetoes_applied[]` (vetoes that changed the decision or added a reason) and `evaluation.vetoes_rejected[]` (with `reason`); `summary.vetoed: {block, review, rejected}`. The report shows the quote next to the reason.

## Input

- `opportunity` — output of `dedupVacancies()` (or a single normalized vacancy, `schemas/vacancy.schema.json`). All `snapshots[]` are checked: a blocker in any snapshot counts.
- `profile` — output of `normalizeProfile()` (`scripts/profile.js`, `schemas/profile.schema.json`).

### Profile field map

| Field | Used by | Legacy names (auto-mapped) |
|---|---|---|
| `experience_level`, `experience_years` | experience | — |
| `keywords`, `job_title`, `role_aliases`, `role_exclusions` | role | `exclude_roles` |
| `geo_exclusions` (`RU-only` + country tokens), `geo_inclusions` | geo | — |
| `work_format` (list) | work_format | string `"remote / hybrid"` |
| `salary_floor`, `salary_currency`, `salary_period`, `salary_gross`, `show_no_salary`, `fx_rates` | salary | — |
| `user_blockers_global`, `employer_exclusions` | global_blockers | `user_blockers`, `exclude_industries`, `exclude_docs`, `exclude_employers` |
| `user_blockers_tech` | tech_blockers | `exclude_tech` |
| `max_vacancy_age_days`, `telegram_/threads_vacancy_max_age_days` | freshness | — |
| `work_permit_countries` | work_permit | — |
| `english_level` | english | — |
| `vacancy_languages` (ISO 639-1, e.g. `[ru, en]`) | language | — |
| `semantic_rules` (free text) | LLM vetoes only | — |

A term present in both global and tech lists acts as global (a warning is emitted).

## Output

```
{ decision: 'pass' | 'needs_review' | 'block',
  blocked_reason,           // reason_code of the first blocking criterion, or null
  review_reasons[],         // reason_code of every review/incomplete criterion
  criteria[{ criterion, result: pass|block|review|skip, reason_code, evidence, source_id, complete }],
  vetoes_applied[], vetoes_rejected[],   // «LLM vetoes»
  evaluated_at }
```

**All 12 criteria are always present, in this order:** experience, role, geo, work_format, salary, global_blockers, tech_blockers, freshness, history, work_permit, english, language. `skip` = not configured in the profile.

**Decision:** any `block` → `block`; else any `review` or `complete: false` → `needs_review`; else `pass`. Missing information is never a silent pass and never a silent block.

## Criteria

| Criterion | Block | Review | Pass / skip |
|---|---|---|---|
| experience | `probation-hh` (hh employment type); `intern` / `junior` in title when `experience_level` ≠ junior; `seniority-above-profile` when `requirements.seniority` (from the listing snippet grade token) or a senior/lead title is ≥ 2 grades above `experience_level` | required years > `experience_years` | otherwise |
| role | `role-excluded:X` (title, list order); `role-mismatch` (title has none of keywords/job_title/aliases, with Russian inflections) | no title: role found in text (`role-inferred-from-text`) or not (`role-unknown-no-title`, incomplete) | match; skip if no keywords |
| geo | `RU-only` (non-negated phrase); `geo-excluded:X` (all `countries` excluded, or office/hybrid in an excluded country); `geo-not-included` | inclusions set but eligibility unknown → `eligible_countries_unknown` | worldwide / included country |
| work_format | `work-format-mismatch:F` | format not stated or remote+office both | match; skip if not configured |
| salary | `salary-below-floor` (max < floor); `no-salary` when `show_no_salary: false` | range overlaps floor; open range; unknown currency/period; net vs gross; FX rate missing; hour/day/project period | min ≥ floor; no salary with `show_no_salary` ≠ false |
| global_blockers | `employer-excluded:X` (normalised company); `blocker-global:X` anywhere in title/company/description | term only in negated sentences | none found (title-only check is incomplete) |
| tech_blockers | `blocker-tech:X` — verified `required` evidence, title, or requirements section without optional/negation markers, or a sentence with required markers | ambiguous position; low-confidence/ambiguous evidence; unverified quote; description missing | only optional / negated / context mentions |
| freshness | `freshness-stale`; `freshness-closed` — closure signal of the page, of a mirror's origin (`origin.closed_signal`), or a closure phrase in any snapshot description («вакансия в архиве», «приём откликов завершён», «position has been filled», …) | mirror without an open origin: `origin-not-found`, `origin-unchecked`, `origin-unavailable` (incomplete); date invalid; date unknown; page unavailable | fresh (availability `unknown` alone is fine) |
| history | `already-applied`, `dismissed-by-user` | `possible-duplicate` | new / seen before |
| work_permit | — | vacancy requires a permit for a country not in profile | no requirement found; skip if not configured |
| english | — | required level above profile | otherwise; skip if not configured |
| language | `language-required:L` — a language outside `vacancy_languages` is required (title mention; level/requirement next to the name: «fluent German», «German (C1)», «fluency in English and German», «Deutschkenntnisse», «знание немецкого языка обязательно»); `vacancy-language:L` — the text is mainly in another language (script share; Latin languages by function words; an allowed language with ≥ 30 % of the dominant share passes) | — | optional mentions («is a plus», «будет плюсом», optional section), nationality («German company»), lowercase words; text too short or undetected → pass (`language-not-detected`); skip if not configured |

### Mirrors (aggregator cards, reposts)

A snapshot is a mirror when its source is a profile platform with `kind: aggregator`, it has `is_aggregator: true`, or `is_repost: true`. An opportunity with at least one non-mirror snapshot is judged as usual. Otherwise it needs a snapshot whose `origin.url` was checked with `page_status: ok`; without one the freshness criterion is `review` with `origin-not-found` / `origin-unchecked` / `origin-unavailable`, so a mirror is never a `pass` on the strength of the card page. A mirror's description that adds fewer than 15 words to its title, company and location (a card generated from its own fields) counts as missing. How the origin is found: `modes/daily-search.md` «Phase B: resolving the origin».

### Tech blocker position rules (deterministic fallback)

Sections are detected by headings (`scripts/text.js`) — on their own line, or inline in a flattened one-line description when capitalised and followed by a colon («… Требования: … Будет плюсом: …»):
- requirements: «Требования», «Ожидания», «Обязанности», «Задачи», «Requirements», «Responsibilities», «Must have», …
- optional: «Будет плюсом», «Желательно», «Приветствуется», «Nice to have», «Preferred»
- context: «Условия», «Мы предлагаем», «О компании», «О проекте», «Benefits», «About us»

Per occurrence (the sentence never crosses its section boundary): the sentence's optional markers («будет плюсом», «приветствуется», «не обязательно», «nice to have», «is a plus») win → optional; negation right before the term («без», «не используем», «no», «without») → negated; else the section decides; in unstructured text a sentence with required markers («обязательно», «требуется», «опыт работы с», «must») → required, otherwise ambiguous → review «пограничный блокер».

### RU-only

Phrases: «удалённо по/из России/РФ», «на территории РФ/России», «работа в РФ», «только в/из/по РФ/России», «резидентов РФ», «только для граждан РФ», «РФ/РБ», «Удалёнка · Россия». A match preceded by «не», «не только», «кроме», «not only» is ignored. Checked in the title, the listing snippet (`description_snippet` — cards often state «удалённо по РФ» that the full page omits) and the full description.

## Ranking (after the hard filters)

**Implementation:** `scripts/rank.js` → `rankResult(result, profile, examples)`; written by `evaluate` into `filtered_vacancies.json` → `results[].ranking` (`null` for blocked). Tests: `tests/rank.test.js`.

```
{ fit_score: 0..100 | null, completeness: 0..1, readiness: ready | needs_info | needs_review,
  unknown[], factors[{ factor, weight, score: 0..1 | null, basis }], feedback{ positive, negative, adjustment } }
```

| Factor | Default weight | Score from |
|---|---|---|
| role | 25 | role criterion: match 1, role only in text 0.5 |
| mandatory_skills | 30 | verified `skill` evidence `required` ∩ profile `skills` |
| experience | 15 | stated requirement ≤ profile → 1, above → profile / required; not stated → unknown |
| geo_format | 15 | mean of known geo / work_format criteria |
| salary | 10 | meets floor 1, overlapping / open range 0.5; no salary or not comparable → unknown |
| desirable_skills | 5 | verified `skill` evidence `optional` ∩ profile `skills` |

- **Unknown is not a misfit.** `fit_score` is computed over known factors only; `completeness` = known weight / total weight.
- **Readiness:** `needs_review` decision → `needs_review`; `pass` with `completeness ≥ rank_min_completeness` (0.6) → `ready`; otherwise `needs_info`. A high score never makes an incomplete vacancy ready.
- Weights (`rank_weights`), threshold and `rank_feedback_points` (5) are in `config/defaults.json`, overridable in the profile.
- Skills are compared only with `skills` the user confirmed; no experience is inferred from the resume or the vacancy.
- Feedback examples (`positive` / `negative`) shift the score of similar vacancies (same id, or title overlap ≥ 0.5 with the same company / ≥ 0.7 otherwise).
- The score orders rows inside the locked report sections; it is not a hiring probability and is not shown as one.

**Skill evidence (Agent 2, optional):** `{criterion: "skill", term: "SQL", classification: "required" | "optional", quote: "<verbatim>"}` for each skill named in requirements / nice-to-have. Without it the skill factors stay unknown.

## Agent 2 (Filter) — exit checklist

- [ ] Every opportunity from Agent 1.5 was passed to `evaluate()`; none skipped or sampled.
- [ ] Every result has `decision`, all 12 `criteria`, `blocked_reason` for blocks and `review_reasons` for reviews.
- [ ] `semantic_evidence[]` quotes are verbatim; nothing was decided by the agent outside `evaluate()`.
- [ ] Counts of pass / needs_review / block and the top blocked reasons are written to the run state for the report.

## History of fixed defects

- Nov 2026 #1: 1С only in description was missed → all blockers check full text of every snapshot.
- Nov 2026 #2, #3–5: RU-only phrasings, filter ordering → criteria are independent and all evaluated.
- Nov 2026 #6: tech blocker in «Будет плюсом» → section + sentence markers.
- Dec 2026: «удалённо по РФ» only in the HireHi card snippet; Angular in an inline «Требования:» of a one-line description read as optional because of a later «Будет плюсом:» → snippet in geo, inline headings, section-bounded sentences.
- Dec 2026: HireHi title without «Senior» (grade only in the «; senior;» snippet token) passed a junior profile; `role_exclusions` and the junior check looked at the title only → `requirements.seniority` + `seniority-above-profile`.
- Dec 2026: a Talnexa card with a generated description («В вакансии указаны удалённая работа и Москва…») was reported as open; its origin on Habr Career was archived → mirrors need an open origin, closure phrases block, template descriptions of mirrors count as missing.
- Dec 2026 (audit P0-04): «будет плюсом, не обязательно» without headings, «не только в России», null description, unchecked salary/format/permit/English → covered by `evaluate()` and tests.
