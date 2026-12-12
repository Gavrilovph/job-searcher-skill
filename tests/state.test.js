import { spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPipeline, runDataCommand, FILES, STORE, PRUNE_AFTER_FINISH } from '../scripts/pipeline.js';
import { createRun, recover, loadState, lockPath } from '../scripts/state.js';
import { atomicWrite, readJsonl, acquireLock, releaseLock, LockError } from '../scripts/storage.js';
import { aggregateMetrics } from '../scripts/metrics.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/run/', import.meta.url));
const NOW = new Date('2026-12-10T12:00:00Z');
const LATER = new Date('2026-12-10T13:00:00Z');

function newRun(dataDir = mkdtempSync(join(tmpdir(), 'jss-data-')), now = NOW) {
  const { run_dir, run_id } = runDataCommand('init', dataDir, { now });
  for (const f of ['profile.snapshot.json', 'raw_vacancies.json', 'assessments.json', 'sources_ledger.json', 'apply_results.json']) cpSync(join(FIXTURE, f), join(run_dir, f));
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
  assert.equal(recover(r.dataDir).next_phase, 'plan');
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

test('finish prunes intermediate artifacts; small files stay; report.md stays without a copy', () => {
  const r = newRun();
  mkdirSync(join(r.runDir, FILES.parts, 'tmp'), { recursive: true });
  writeFileSync(join(r.runDir, FILES.parts, 'tmp', 'dump.json'), '{}');
  const out = fullRun(r);
  assert.deepEqual(out.finish.pruned, [FILES.parts, FILES.raw, FILES.normalized, FILES.opportunities, FILES.filtered]);
  for (const f of PRUNE_AFTER_FINISH) assert.equal(existsSync(join(r.runDir, f)), false, f);
  for (const f of ['state.json', FILES.ledger, FILES.plan, FILES.profile, FILES.applyResults, FILES.report]) assert.ok(existsSync(join(r.runDir, f)), f);
  assert.deepEqual(loadState(r.runDir).pruned, out.finish.pruned);
  assert.equal(loadState(r.runDir).status, 'partial');
  assert.equal(recover(r.dataDir).next_phase, null, 'a pruned partial run is finished, not re-collected');
  assert.equal(aggregateMetrics(r.dataDir, { now: LATER, days: 7 }).runs, 1);
});

test('finish removes report.md when the report was copied via --report', () => {
  const r = newRun();
  runPipeline('plan', r.runDir, { now: NOW });
  runPipeline('all', r.runDir, { now: NOW });
  const copy = join(r.dataDir, 'reports', '2026-12-10.md');
  runPipeline('report', r.runDir, { now: NOW, reportPath: copy });
  const out = runPipeline('finish', r.runDir, { now: LATER });
  assert.ok(out.finish.pruned.includes(FILES.report));
  assert.equal(existsSync(join(r.runDir, FILES.report)), false);
  assert.ok(existsSync(copy));
});

test('a pruned run refuses re-evaluation and re-report; finish stays a no-op', () => {
  const r = newRun();
  fullRun(r);
  const stateBefore = readFileSync(join(r.runDir, 'state.json'), 'utf8');
  for (const cmd of ['all', 'evaluate', 'report', 'collect']) assert.throws(() => runPipeline(cmd, r.runDir, { now: LATER }), /pruned after finish/);
  assert.equal(readFileSync(join(r.runDir, 'state.json'), 'utf8'), stateBefore, 'state untouched');
  assert.equal(runPipeline('finish', r.runDir, { now: LATER }).finish.already_finished, true);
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

test('edited inputs and missing report copies stop finish before persisting', () => {
  for (const [file, phase] of [[FILES.raw, 'normalize'], [FILES.profile, 'plan'], [FILES.assessments, 'assess'], [FILES.applyResults, 'drafts'], [FILES.ledger, 'report'], [FILES.report, 'report']]) {
    const r = newRun();
    for (const cmd of ['plan', 'all', 'report']) runPipeline(cmd, r.runDir, { now: NOW });
    const path = join(r.runDir, file);
    writeFileSync(path, readFileSync(path, 'utf8') + ' ');
    assert.equal(recover(r.dataDir).next_phase, phase, file);
    assert.throws(() => runPipeline('finish', r.runDir, { now: LATER }), /stale/);
    assert.ok(!existsSync(join(r.dataDir, 'sources.json')));
  }
});

test('missing assessment and required drafts are resumable phases', () => {
  const r = newRun();
  for (const cmd of ['plan', 'normalize', 'dedup']) runPipeline(cmd, r.runDir, { now: NOW });
  writeFileSync(join(r.runDir, FILES.assessments), '{"schema_version":1,"assessments":[]}');
  assert.equal(recover(r.dataDir).next_phase, 'assess');
  cpSync(join(FIXTURE, FILES.assessments), join(r.runDir, FILES.assessments));
  runPipeline('evaluate', r.runDir, { now: NOW });
  writeFileSync(join(r.runDir, FILES.applyResults), '[]');
  assert.equal(recover(r.dataDir).next_phase, 'drafts');
});

test('corrupt history cannot advance scan state and retry uses start time', () => {
  const r = newRun();
  for (const cmd of ['plan', 'all', 'report']) runPipeline(cmd, r.runDir, { now: NOW });
  const apps = join(r.dataDir, STORE.applications);
  writeFileSync(apps, 'invalid');
  assert.throws(() => runPipeline('finish', r.runDir, { now: LATER }), /corrupt/);
  assert.ok(!existsSync(join(r.dataDir, 'sources.json')));
  assert.ok(!existsSync(join(r.dataDir, STORE.vacancies)));
  writeFileSync(apps, '');
  runPipeline('finish', r.runDir, { now: LATER });
  assert.equal(JSON.parse(readFileSync(join(r.dataDir, 'sources.json'))).sources.hh.last_successful_scan_at, NOW.toISOString());
});

test('managed collect → enrich → apply resumes and invalidates older evaluation', () => {
  const r = newRun(), run = (cmd, extra) => runPipeline(cmd, r.runDir, { now: NOW, ...extra });
  run('plan');
  const parts = join(r.runDir, FILES.parts);
  mkdirSync(parts);
  const url = 'https://hh.ru/vacancy/1009';
  writeFileSync(join(parts, 'hh.json'), JSON.stringify([{ title: 'Необычная роль', platform: 'hh', url }]));
  run('collect');
  assert.equal(recover(r.dataDir).next_phase, 'enrich');
  assert.equal(run('enrich').enrich.total, 1);
  assert.throws(() => run('normalize'), /queue/);
  const input = join(r.runDir, 'enriched.json');
  writeFileSync(input, JSON.stringify({ [url]: { page_status: 'ok', text: 'Ищем системного аналитика', response_route: 'page' } }));
  assert.equal(run('enrich-apply', { input }).remaining, 0);
  assert.equal(recover(r.dataDir).next_phase, 'normalize');
  run('normalize');
  run('dedup');
  assert.equal(recover(r.dataDir).next_phase, 'assess');
});

test('same-day export is unique, restricted to reports and checked before cleanup', () => {
  const a = newRun();
  fullRun(a);
  const b = newRun(a.dataDir);
  runPipeline('plan', b.runDir, { now: NOW });
  runPipeline('all', b.runDir, { now: NOW });
  assert.throws(() => runPipeline('report', b.runDir, { now: NOW, reportPath: join(b.dataDir, 'profile.md') }), /reports directory/);
  const out = runPipeline('report', b.runDir, { now: NOW, reportPath: join(b.dataDir, 'reports', '2026-12-10.md') });
  assert.ok(out.report.path.endsWith('2026-12-10-2.md'));
  assert.match(readFileSync(out.report.path, 'utf8'), /уже встречалась/);
  writeFileSync(out.report.path, 'modified');
  assert.equal(recover(b.dataDir).next_phase, 'report');
  assert.throws(() => runPipeline('finish', b.runDir, { now: LATER }), /report copy/);
  assert.ok(existsSync(join(b.runDir, FILES.raw)));
});

test('metrics distinguish coverage, fresh results, missing assessments and known links', () => {
  const a = newRun();
  const metrics = fullRun(a).finish.metrics;
  assert.deepEqual([metrics.planned_tasks, metrics.checked_tasks, metrics.unassessed, metrics.new_opportunities], [13, 8, 0, 7]);
  const next = fullRun(newRun(a.dataDir)).finish.metrics;
  assert.equal(next.new_opportunities, 4);
  assert.ok(Object.hasOwn(next.phase_seconds, 'evaluate'));
});

const cli = fileURLToPath(new URL('../scripts/pipeline.js', import.meta.url));
const interrupt = fileURLToPath(new URL('./fixtures/interrupt-finish.js', import.meta.url));

test('finish recovers after each shared write, unlock and cleanup operation', () => {
  const prepare = () => {
    const r = newRun();
    mkdirSync(join(r.runDir, FILES.parts));
    writeFileSync(join(r.runDir, FILES.enrichment), '{"total":0}');
    const reportPath = join(r.dataDir, 'reports', r.runId + '.md');
    for (const cmd of ['plan', 'all', 'report']) runPipeline(cmd, r.runDir, { now: NOW, reportPath });
    return { ...r, reportPath };
  };
  const baseline = prepare();
  const expected = runPipeline('finish', baseline.runDir, { now: LATER }).finish;
  const files = [STORE.vacancies, STORE.applications, STORE.journal, 'sources.json'];
  for (const stop of ['in_progress', ...files, 'completed', 'run.lock', ...expected.pruned, 'pruned']) {
    const r = prepare();
    const child = spawnSync(process.execPath, [interrupt, r.runDir, stop], { encoding: 'utf8' });
    assert.equal(child.status, 92, stop + ': ' + child.stderr);
    assert.equal(recover(r.dataDir).next_phase, stop === 'pruned' ? null : 'finish', stop);
    const now = new Date('2026-12-11T09:00Z');
    if (stop === 'sources.json') assert.throws(() => createRun(r.dataDir, { now }), LockError);
    const out = runPipeline('finish', r.runDir, { now }).finish;
    for (const k of ['status', 'metrics', 'profile_updates', 'pruned']) assert.deepEqual(structuredClone(out[k]), structuredClone(expected[k]), stop + ' ' + k);
    for (const f of files) assert.equal(readFileSync(join(r.dataDir, f), 'utf8'), readFileSync(join(baseline.dataDir, f), 'utf8'), stop + ' ' + f);
    assert.equal(readFileSync(r.reportPath, 'utf8'), readFileSync(baseline.reportPath, 'utf8'));
    assert.equal(recover(r.dataDir).next_phase, null);
    assert.ok(!existsSync(lockPath(r.dataDir)));
  }
});

test('simultaneous processes compete for a fresh and a stale lock, previous owner cannot persist', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'jss-race-'));
  const init = now => new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [cli, 'init', dataDir, '--now=' + now, '--tz=Asia/Yerevan']);
    proc.on('error', reject);
    proc.on('close', resolve);
  });
  for (const now of ['2026-12-09T20:00Z', '2026-12-10T03:00Z']) {
    const codes = await Promise.all([init(now), init(now)]);
    assert.deepEqual(codes.sort(), [0, 4]);
  }
  const old = join(dataDir, 'runs', '2026-12-10');
  const current = recover(dataDir);
  assert.equal(current.run_id, '2026-12-10-2');
  assert.match(loadState(current.run_dir).errors[0].error, /stale lock/);
  assert.throws(() => runPipeline('finish', old), LockError);
  assert.equal(releaseLock(lockPath(dataDir), '2026-12-10'), false);
  assert.equal(existsSync(join(dataDir, STORE.vacancies)), false);
});

test('local date across midnight is fixed by init, including profile updates and retries', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'jss-date-'));
  const now = new Date('2026-12-09T20:00Z');
  const {run_dir: dir} = createRun(dataDir, {now, timeZone:'Asia/Yerevan'});
  for (const file of [FILES.profile, FILES.ledger, FILES.raw, FILES.assessments, FILES.applyResults]) cpSync(join(FIXTURE, file), join(dir, file));
  for (const step of ['plan', 'all', 'report']) runPipeline(step, dir, { now: NOW });
  for (let i = 0; i < 2; i++) assert.equal(runPipeline('finish', dir, { now: new Date('2026-12-10T22:00Z') }).finish.profile_updates.last_run_date, '2026-12-10');
  assert.match(readFileSync(join(dataDir, STORE.journal), 'utf8'), /Asia\/Yerevan/);
});

test('legacy finished runs with six phases remain readable and untouched', () => {
  const r = newRun();
  fullRun(r);
  const path = join(r.runDir, 'state.json'), state = loadState(r.runDir);
  for (const name of ['enrich', 'assess', 'drafts']) delete state.phases[name];
  for (const name of ['timezone', 'profile_updates', 'pruned']) delete state[name];
  for (const name of ['planned_tasks', 'checked_tasks', 'unassessed']) delete state.metrics[name];
  const before = JSON.stringify(state);
  writeFileSync(path, before);
  assert.equal(recover(r.dataDir).next_phase, null);
  assert.equal(aggregateMetrics(r.dataDir, { now: LATER }).pass, 2);
  assert.equal(runPipeline('finish', r.runDir).finish.already_finished, true);
  assert.equal(readFileSync(path, 'utf8'), before);
});
