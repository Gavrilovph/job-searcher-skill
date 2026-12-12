# Offline verification

Run `npm test` and `npm run benchmark` from the repository root. Tests use Node's built-in runner, synthetic data and temporary directories. No live sessions, external packages or network access are required.

## 2026-12-12 · Node v22.18.0

The starting revision c61e9f4 passed 267 tests. The refactored pipeline passed 346 tests with zero failures or skipped cases. Re-run these commands when changing behavior.

The labelled set in `tests/fixtures/search-cases.js` covers matches, adjacent and unrelated roles, conflicting technology requirements, location and languages, aggregator origins, missing evidence and user history. The starting implementation agreed with 49 of 60 labels. The new CLI agreed with 60 of 60 when replaying the supplied synthetic assessments. This measures decision logic. Live extraction and model consistency still require independent evaluation.

The median deduplication time over three warm runs on 1,000 distinct employers was 377.4 ms before and 10.8 ms after grouping candidates. For 5,000 it was 9,229.9 ms and 56.5 ms. Timing is machine dependent. Large same-employer groups still require pair comparisons.

## Intentional behavior changes

- Legacy T-38 now goes to review for a generic role. Explicit mismatches require quoted evidence.
- A short original description may be valid. A template or missing description cannot pass.
- Overlapping required and optional occurrences are evaluated independently.
- Similar social posts without confirmed shared identity are candidates, not automatic merges.
- Language tests replay the agent's language observations alongside explicit requirement checks.
- Recovery tests cover missing assessments, missing letters, changed inputs, stale copies, retry and corrupt history. Reports retain eight sections and require current drafts for all passes.
