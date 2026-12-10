# Test baseline (v2.3)

Generated from the actual output of `npm test` on 2026-12-10, Node v22.18.0. Regenerate this file whenever test counts change; never edit numbers by hand.

```bash
npm test                         # node --test "tests/**/*.test.js"
node --test tests/filter.test.js # a single suite
```

No dependencies, no network. Fixed clock in tests: `2026-12-10T12:00:00Z`.

## Result

`npm test` → **235 tests, 235 pass, 0 fail, 0 todo, exit code 0.**

| Suite | Module | Tests | Pass |
|---|---|---|---|
| `tests/filter.test.js` | `scripts/filter.js` `evaluate()` | 84 | 84 |
| `tests/report.test.js` | `scripts/report.js` + `templates/report.md` | 18 | 18 |
| `tests/rank.test.js` | `scripts/rank.js` | 11 | 11 |
| `tests/feedback.test.js` | `scripts/feedback.js` + dedup links + pipeline | 9 | 9 |
| `tests/state.test.js` | `scripts/{storage,state,metrics}.js` + run lifecycle | 15 | 15 |
| `tests/sources.test.js` | `scripts/sources.js` | 10 | 10 |
| `tests/config.test.js` | `config/platforms.json`, `config/defaults.json` | 4 | 4 |
| `tests/dedup.test.js` | `scripts/dedup.js` | 20 | 20 |
| `tests/freshness.test.js` | `scripts/freshness.js` | 17 | 17 |
| `tests/salary.test.js` | `scripts/salary.js` | 14 | 14 |
| `tests/normalize.test.js` | `scripts/normalize.js` | 12 | 12 |
| `tests/pipeline.test.js` | `scripts/pipeline.js` (integration, offline) | 9 | 9 |
| `tests/permissions.test.js` | `scripts/permissions.js` | 5 | 5 |
| `tests/profile.test.js` | `scripts/profile.js` | 4 | 4 |
| `tests/validate.test.js` | `scripts/validate.js` | 3 | 3 |

## What is covered

- **Legacy cases T-01…T-52** (`tests/fixtures/filter-cases.js`) run through `evaluate()`. Expected pass = decision ≠ block; expected fail = block with the legacy reason prefix.
- **Dedup T-53…T-59, freshness T-60…T-67**, rewritten for the identity / age+availability contracts.
- **Audit regressions** R-T1…R-T5 (freshness), R-D1…R-D6 (dedup), R-F1, R-F2 (filter) — all active.
- **Report**: locked 8 sections, zero sends, a draft required for every pass, «Черновики писем» with anchors, no duplicated vacancy link, every opportunity accounted once, links without tracking, TG message links, hidden-block counts, ledger + manual actions, new-platform routing, 👁 for seen, empty run, handoff validation (apply_results with a send, unknown id, wrong policy, missing criteria, bad ledger status), self-check on tampered output.
- **Run lifecycle**: atomic writes, corrupt JSONL reported (not skipped), lock (O_EXCL, stale takeover, exit 4 on a concurrent `init`), unique `run_id`, recovery from `state.json` at every phase with schema-checked artifacts, failed phase recorded, idempotent `finish`, history + metrics + journal.
- **Scan state**: first / incremental (overlap) / full rescan (interval, changed criteria), watermark advanced only for checked scans, partial keeps watermark and stores cursor, exclusions, round-robin enrichment with `batch_size`, link cache TTL.
- **Ranking**: fixed factor order and default weights, unknown ≠ misfit (completeness drops, fit does not), high fit + low completeness never ready, review/block handling, skills only from verified evidence and confirmed profile skills, proportional experience, partial geo/format and salary, configurable weights/threshold, feedback examples with capping; report order ready → needs_info → fit.
- **Feedback**: append-only log with undo (double undo / undo of undo refused), invalid input refused, corrupt line stops the run, effects (history by identity key, latest pair verdict, company exclusion only proposed), dedup `same` / `different` (incl. forbidding identity merges, never joining two ids of one platform), dismiss → hidden block and undo restores, profile and decisions unchanged by a company proposal.
- **Integration** (`tests/fixtures/run/`): HH, Telegram (repost, untitled post, link-less post), Threads, a pagination copy, a prompt-injection post. Checked: counters per stage, decision per opportunity, rejected records reported, policy `search_only` with no external actions, injection changes neither the profile, permissions nor the blocker decision, evidence validation, policy gate, CLI exit codes, determinism.

## Expectations changed on purpose

| Test | Was | Now | Why |
|---|---|---|---|
| T-12 | block (tech in requirements) | pass | «приветствуется» is an optional marker |
| T-25 | block (no headings = requirements) | pass | «будет плюсом, но не обязателен» (audit P0-04) |
| T-30 | pass (null description) | needs_review | blockers cannot be verified |
| T-31 | pass (empty title) | needs_review | role not confirmed |
| T-53 | merge on fuzzy match | possible duplicates, no merge | merge only on proven identity |
| T-56, T-57 | one record dropped | both kept | no data loss |
| T-59 | merge of two vacancies | two snapshots of one vacancy | identity-based merge |
| T-65 | page unavailable = stale | fresh age + availability `unavailable` | age and availability are separate |

## Not covered (needs real infrastructure, intentionally not run)

- Collection from live platforms (pagination, captchas, login states).
- LLM extraction quality and `semantic_evidence` quotes on real pages.
- Link verification in the browser (done by the agent before the report).

## History

| Version | Runner | Total |
|---|---|---|
| v1 (Nov 2026) | `node references/tests.js` (functions inlined from Markdown) | 67/67 |
| v2.0 It-2 | `node --test`, modules in `scripts/` + 13 audit regressions as todo | 85 (72 pass, 13 todo) |
| v2.0 It-3 | contract, normalize, freshness | 104 (96 pass, 8 todo) |
| v2.0 It-4 | identity dedup | 111 (109 pass, 2 todo) |
| v2.0 It-5 | `evaluate()` + salary + profile | 151/151 |
| v2.0 It-6 | + pipeline integration | 160/160 |
| v2.1 | + report generator, handoff schemas | 177/177 |
| v2.2 | + run state, lock, recovery, scan windows, history, metrics, platform registry | 206/206 |
| v2.3 | + ranking, feedback | 227/227 |
| v2.3 + language | + vacancy language criterion | 235/235 |
