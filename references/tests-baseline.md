# Search verification

Run `npm test` and `npm run benchmark` from the repository root. Tests use Node's built-in runner, synthetic data and temporary directories. No network access or npm installation is required.

## 2026-12-12 · Node v22.18.0

The starting revision `c61e9f4` passed 267 tests. The handoff revision `5691269` passed 346. Revision `c13f9a6` passed 370. The final suite passed 377 with zero failures or skips. The skill validator passed for the repository and the Cursor symlink.

- The 60 labelled cases in `tests/fixtures/search-cases.js` measure the CLI with supplied synthetic assessments. The original implementation matched 49 labels. The reviewed CLI matched all 60.
- The empty CLI run covers separate commands through finish, including a second day with changed criteria and an added channel. A separate test covers a plan with no scheduled work.
- Recovery tests interrupt a child process at 15 points in finish and compare a retry with a clean run. Other tests exercise concurrent init, stale takeover, midnight, six-phase legacy manifests, changed inputs, missing drafts and corrupt JSONL.
- The original CLI at `c61e9f4` also completed a temporary fixture run. The reviewed CLI read its metrics, left its files intact and recognized four historical matches in the next run.

### Replaying the labelled set

Use `node tests/quality.js` for the current evaluator. To include the historical comparison, export `scripts`, `schemas`, `config`, `templates` and `package.json` from the trusted commit `c61e9f4` into a temporary directory and pass its path as the only argument. Both versions normalize the same raw inputs at the same time. Only the current version receives the supplied semantic assessments.

| Expected | Original pass / review / block | Current pass / review / block |
|---|---|---|
| pass | 20 / 0 / 5 | 25 / 0 / 0 |
| needs_review | 3 / 12 / 3 | 0 / 18 / 0 |
| block | 0 / 0 / 17 | 0 / 0 / 17 |

Original decisions differed from the labels only on cases 11–18 (block) and 48, 52 and 53 (pass). Retention of suitable jobs in pass or review rose from 80% to 100%. Pass precision rose from 20/23 to 25/25. These numbers measure the offline pipeline with supplied assessments.

## Blind assessment exercise

Three independent Codex sessions each received an isolated installation and the same 14 synthetic cards. To repeat the exercise, export only `profile` and `cards` from `tests/fixtures/agent-sample.js` into clean workspaces. Keep the fixture code and `expected` map outside each evaluator's workspace. Use 2026-12-10, one completed HH query and a read-only offline handoff after collect. Compare the decisions in filtered_vacancies.json with `expected` by opportunity_id before cleanup.

| Metric | Each final run |
|---|---:|
| Pass / review / block | 5 / 4 / 5 |
| Expected passes retained in pass or review | 5/5 |
| All expected visible results retained | 9/9 |
| Precision of pass | 5/5 |
| Incorrect blocks | 0 |
| Drafts / sent | 5 / 0 |

All three Codex sessions initially reported two passes. The CLI failed to associate declined Russian phrases with confirmed profile skills. Evaluators corrected the annotations during the same run. Final decisions agreed on all 14 cards. The updated contract lets an agent cite the exact profile spelling separately in `profile_term`. Replaying the final assessments through the revised CLI preserved all 42 decisions. These trials started with collected cards.

### Cursor acceptance on 12 December 2026

Three fresh Cursor Agent chats received separate copies of the same 14 synthetic cards, the synthetic profile and the installed skill, without expected answers. Collection and deduplication ran locally before the handoff. Each agent wrote assessments and later drafts. The local CLI evaluated the results, rendered the reports and finished on isolated copies. Repeating finish preserved each result.

| Trial | Pass / review / block | Validated final quotes | Drafts / sent |
|---|---|---:|---|
| 1 | 5 / 4 / 5 | 72 | 5 / 0 |
| 2 | 5 / 4 / 5 | 70 | 5 / 0 |
| 3 | 5 / 4 / 5 | 73 | 5 / 0 |

Trial 2 initially used an invalid language classification on a mirror without an original. The CLI kept it in review and counted one invalid assessment. After clarifying the instructions the agent corrected the record without seeing its label. No decision changed. All final quotes matched their own snapshots. The five blocking reasons were two unrelated professions, one geographic exclusion, a mandatory language and a required blocked technology. All 42 decisions matched the labels. The original evaluator without the new annotations matched 6/14 on these inputs.

### Read-only field checks

The agent ran three bounded searches with the user's search settings in Cursor. Each stopped at the agreed sample limit and was recorded as partial. A truncated public fetch justified retrying the page in the integrated browser. Two suggestions below a zero-result heading were kept separate from actual query matches. Conflicting visible and structured dates prompted a clarification in the collection guide.

Both evaluators excluded the same six sampled cards using the recorded facts and extracts. This sample contained no suitable jobs, so it cannot measure live recall or precision. The measured improvement comes from the labelled sets. Comparing navigation times with previous full searches would be misleading because the scopes differ.

The old ledger was checked against the current query-level plan locally. Missing evidence now keeps the relevant window open. Replaying three archived observation sets with both deduplicators preserved every observation ID. Median processing times for identical inputs went from 496.8 to 37.9 ms, 158.8 to 19.3 ms and 168.7 to 19.1 ms. No personal profiles, live search files, chat transcripts or browser data are stored in the repository.

## Performance

Median times in milliseconds over three warm deduplication runs, with a different employer per vacancy.

| Records | Starting revision | c13f9a6 | Final review |
|---:|---:|---:|---:|
| 250 | 26.7 | 3.7 | 4.1 |
| 500 | 103.5 | 5.6 | 6.4 |
| 1,000 | 377.4 | 11.3 | 11.9 |
| 5,000 | 9,229.9 | 54.0 | 58.7 |

Run these additional workloads in separate processes.

- `node tests/benchmark-stress.js company` measured 464.8 ms before reusing comparison data and 61.8 ms afterwards for 500 records at one employer. Large groups still require pairwise comparisons.
- `node tests/benchmark-stress.js history` rewrote 25,000 observations (49.7 MiB). Process peak RSS fell from 417.9 to 69.8 MiB and rewrite time from 347.3 to 189.7 ms. The CLI still scans the file and keeps a set of prior visible identity keys during deduplication.

Timings and process memory depend on the machine and data.

## Intentional behavior changes

- Legacy T-38 goes to review for a generic role. A mismatch requires evidence from the body.
- A short original description may be valid. A missing description, uncertain route or unverified contact requires review.
- Required and optional occurrences are checked separately. Conflicting interpretations of a semantic rule require review.
- Similar social posts without confirmed identity remain separate candidates. Distinct snapshot URLs can require separate checks.
- Reports retain eight sections. The summary counts only passes as ready for manual response. The manual table also contains results that need review.
