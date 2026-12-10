import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPipeline, runDataCommand, FILES, STORE } from '../scripts/pipeline.js';
import { createRun, recover, loadState, lockPath } from '../scripts/state.js';
import { atomicWrite, readJsonl, acquireLock, releaseLock, LockError } from '../scripts/storage.js';
import { aggregateMetrics } from '../scripts/metrics.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/run/', import.meta.url));
const NOW = new Date('2026-12-10T12:00:00Z');
const LATER = new Date('2026-12-10T13:00:00Z');

function newRun(dataDir = mkdtempSync(join(tmpdir(), 'jss-data-')), now = NOW) {
  const { run_dir, run_id } = runDataCommand('init', dataDir, { now });
  for (const f of ['profile.snapshot.json', 'raw_vacancies.json', 'sources_ledger.json', 'apply_results.json']) cpSync(join(FIXTURE, f), join(run_dir, f));
  return { dataDir, runDir: run_dir, runId: run_id };
}
const fullRun = (r, now = NOW) => {
  runPipeline('plan', r.runDir, { now });
  runPipeline('all', r.runDir, { now });
  runPipeline('report', r.runDir, { now });
  return runPipeline('finish', r.runDir, { now: LATER });
};

// ---------- storage ----------

test('atomicWrite leaves no temp files and replaces content whole', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jss-'));
  atomicWrite(join(dir, 'a.json'), '1');
  atomicWrite(join(dir, 'a.json'), '2');
  assert.deepEqual(readdirSync(dir), ['a.json']);
  assert.equal(readFileSync(join(dir, 'a.json'), 'utf8'), '2');
});

test('readJsonl reports corrupt lines instead of dropping them silently', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jss-'));
  writeFileSync(join(dir, 'x.jsonl'), '{"a":1}\n{broken\n{"a":2}\n');
  const { records, errors } = readJsonl(join(dir, 'x.jsonl'));
  assert.equal(records.length, 2);
  assert.deepEqual(errors.map(e => e.line), [2]);
});

test('lock: second run is refused, stale lock is taken over, foreign release is ignored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jss-'));
  const p = join(dir, 'run.lock');
  acquireLock(p, { run_id: 'A' }, { now: NOW, staleMs: 3600e3 });
  assert.throws(() => acquireLock(p, { run_id: 'B' }, { now: NOW, staleMs: 3600e3 }), LockError);
  assert.equal(releaseLock(p, 'B'), false);
  const later = acquireLock(p, { run_id: 'B' }, { now: new Date(NOW.getTime() + 2 * 3600e3), staleMs: 3600e3 });
  assert.equal(later.took_over.run_id, 'A');
  assert.equal(releaseLock(p, 'B'), true);
});

// ---------- run manifest ----------

test('two runs on one day get unique ids; the first is never overwritten', () => {
  const a = newRun();
  fullRun(a);
  const b = runDataCommand('init', a.dataDir, { now: NOW });
  assert.equal(a.runId, '2026-12-10');
  assert.equal(b.run_id, '2026-12-10-2');
  assert.ok(existsSync(join(a.runDir, FILES.report)));
});

test('concurrent init while a run is in progress -> LockError', () => {
  const a = newRun();
  assert.throws(() => runDataCommand('init', a.dataDir, { now: NOW }), LockError);
});

test('recovery: next phase after an interruption at every stage', () => {
  const r = newRun();
  assert.equal(recover(r.dataDir).next_phase, 'collect');
  runPipeline('plan', r.runDir, { now: NOW });
  assert.equal(recover(r.dataDir).next_phase, 'collect', 'collect in progress until normalize');
  runPipeline('normalize', r.runDir, { now: NOW });
  assert.equal(recover(r.dataDir).next_phase, 'dedup');
  runPipeline('dedup', r.runDir, { now: NOW });
  assert.equal(recover(r.dataDir).next_phase, 'evaluate');
  runPipeline('evaluate', r.runDir, { now: NOW });
  assert.equal(recover(r.dataDir).next_phase, 'report');
  runPipeline('report', r.runDir, { now: NOW });
  assert.equal(recover(r.dataDir).next_phase, 'finish');
  runPipeline('finish', r.runDir, { now: LATER });
  assert.equal(recover(r.dataDir).next_phase, null);
});

test('recovery: a corrupt artifact is not accepted as completed', () => {
  const r = newRun();
  runPipeline('all', r.runDir, { now: NOW });
  writeFileSync(join(r.runDir, FILES.filtered), '{"schema_version":1, "results": [');
  const s = recover(r.dataDir);
  assert.equal(s.next_phase, 'evaluate');
  assert.match(s.problems[0], /filtered_vacancies\.json corrupt/);
});

test('recovery: an artifact that fails its schema is not accepted', () => {
  const r = newRun();
  runPipeline('all', r.runDir, { now: NOW });
  const f = JSON.parse(readFileSync(join(r.runDir, FILES.filtered), 'utf8'));
  f.policy.sent = 1;
  writeFileSync(join(r.runDir, FILES.filtered), JSON.stringify(f));
  assert.equal(recover(r.dataDir).next_phase, 'evaluate');
});

test('recovery: a corrupt state.json is never trusted', () => {
  const r = newRun();
  writeFileSync(join(r.runDir, 'state.json'), '{"run_id": "x"}');
  const s = recover(r.dataDir);
  assert.equal(s.next_phase, 'init');
  assert.match(s.problems[0], /state\.json unusable/);
});

test('failed step is recorded in the manifest with the error', () => {
  const r = newRun();
  writeFileSync(join(r.runDir, FILES.profile), JSON.stringify({ schema_version: 1 }));
  runPipeline('normalize', r.runDir, { now: NOW });
  writeFileSync(join(r.runDir, FILES.normalized), JSON.stringify({ vacancies: [{ id: 'broken' }], rejected: [] }));
  assert.throws(() => runPipeline('dedup', r.runDir, { now: NOW }));
  const st = loadState(r.runDir);
  assert.equal(st.phases.dedup.status, 'failed');
  assert.equal(st.errors.at(-1).phase, 'dedup');
});

test('collect phase without a ledger is partial, not completed', () => {
  const r = newRun();
  writeFileSync(join(r.runDir, FILES.ledger), '{}');
  runPipeline('normalize', r.runDir, { now: NOW });
  assert.equal(loadState(r.runDir).phases.collect.status, 'partial');
});

test('finish requires a report and is idempotent (no duplicate history or journal rows)', () => {
  const r = newRun();
  runPipeline('all', r.runDir, { now: NOW });
  assert.throws(() => runPipeline('finish', r.runDir, { now: NOW }), /completed report/);
  runPipeline('report', r.runDir, { now: NOW });
  runPipeline('finish', r.runDir, { now: LATER });
  const lines = () => readFileSync(join(r.dataDir, STORE.vacancies), 'utf8').trim().split('\n').length;
  const before = lines();
  const again = runPipeline('finish', r.runDir, { now: LATER });
  assert.equal(again.finish.already_finished, true);
  assert.equal(lines(), before);
  assert.equal(readFileSync(join(r.dataDir, STORE.journal), 'utf8').split('### 2026-12-10\n').length, 2);
  assert.equal(existsSync(lockPath(r.dataDir)), false, 'lock released');
});

test('re-running report after finish reopens finish; re-finish replaces this run history, keeps scan windows', () => {
  const r = newRun();
  fullRun(r);
  const sourcesBefore = readFileSync(join(r.dataDir, 'sources.json'), 'utf8');
  const apply = JSON.parse(readFileSync(join(r.runDir, FILES.applyResults), 'utf8'));
  apply[1].cover_letter_draft = 'Updated draft';
  writeFileSync(join(r.runDir, FILES.applyResults), JSON.stringify(apply));
  writeFileSync(join(r.dataDir, STORE.journal), '# Run journal\n\n### 2026-12-09\n\nold entry\n' + readFileSync(join(r.dataDir, STORE.journal), 'utf8') + '\n### 2026-12-11\n\nnext entry\n');

  const LATEST = new Date('2026-12-10T15:00:00Z');
  runPipeline('report', r.runDir, { now: LATEST });
  assert.equal(loadState(r.runDir).phases.finish.status, 'pending');
  assert.equal(recover(r.dataDir).next_phase, 'finish');

  const out = runPipeline('finish', r.runDir, { now: LATEST });
  assert.equal(out.finish.already_finished, undefined);
  assert.equal(readFileSync(join(r.dataDir, 'sources.json'), 'utf8').includes(LATEST.toISOString()), false, 'scan windows not moved');
  assert.equal(JSON.parse(sourcesBefore).sources.hh.last_successful_scan_at, JSON.parse(readFileSync(join(r.dataDir, 'sources.json'), 'utf8')).sources.hh.last_successful_scan_at);
  const apps = readJsonl(join(r.dataDir, STORE.applications)).records;
  assert.equal(apps.length, 2);
  assert.ok(apps.every(a => a.at === LATEST.toISOString()));
  assert.equal(readJsonl(join(r.dataDir, STORE.vacancies)).records.filter(x => x.type === 'decision').length, 8);
  const journal = readFileSync(join(r.dataDir, STORE.journal), 'utf8');
  assert.equal(journal.split('### 2026-12-10\n').length, 2);
  assert.match(journal, /### 2026-12-09\n\nold entry\n/);
  assert.match(journal, /### 2026-12-11\n\nnext entry\n$/);
  assert.equal(loadState(r.runDir).phases.finish.status, 'completed');
  assert.equal(runPipeline('finish', r.runDir, { now: LATEST }).finish.already_finished, true);
});

test('finish: history files, metrics and run status', () => {
  const r = newRun();
  const out = fullRun(r);
  assert.equal(out.finish.status, 'partial', 'telegram partial + linkedin not checked');
  const { records } = readJsonl(join(r.dataDir, STORE.vacancies));
  assert.equal(records.filter(x => x.type === 'observation').length, 10);
  assert.equal(records.filter(x => x.type === 'decision').length, 8);
  const apps = readJsonl(join(r.dataDir, STORE.applications)).records;
  assert.deepEqual(apps.map(a => [a.type, a.sent]), [['draft', false], ['draft', false]]);
  const m = loadState(r.runDir).metrics;
  assert.deepEqual([m.raw, m.rejected, m.opportunities, m.pass, m.needs_review, m.block, m.sent], [11, 1, 8, 2, 1, 5, 0]);
  assert.equal(m.sources.hh.opportunities, 5);
  assert.equal(m.sources.telegram.also_seen, 1, 'TG repost of hh/1001 is attributed to hh, counted as also_seen for telegram');
  assert.deepEqual(m.sources_incomplete, ['telegram', 'linkedin']);
});

test('aggregate metrics over the window', () => {
  const r = newRun();
  fullRun(r);
  const r2 = newRun(r.dataDir);
  fullRun(r2);
  const agg = aggregateMetrics(r.dataDir, { now: LATER, days: 7 });
  assert.equal(agg.runs, 2);
  assert.equal(agg.opportunities, 16);
  assert.equal(agg.sources.hh.runs, 2);
  assert.equal(agg.sources.telegram.incomplete_runs, 2);
  assert.equal(aggregateMetrics(r.dataDir, { now: new Date('2027-01-30T00:00:00Z'), days: 7 }).runs, 0);
});

test('status/init via data-dir commands refuse a non-search_only policy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jss-'));
  assert.throws(() => runDataCommand('init', dir, { now: NOW, permissions: { execution_mode: 'auto_apply', permissions: {} } }), /search_only/);
  assert.equal(createRun(dir, { now: NOW }).run_id, '2026-12-10');
});
