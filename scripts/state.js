import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { assertValid, validate, loadSchema } from './validate.js';
import { readJson, writeJson, acquireLock, releaseLock } from './storage.js';
import { setting } from './config.js';

export const PHASES = Object.freeze(['collect', 'normalize', 'dedup', 'evaluate', 'report', 'finish']);
const RELEASE = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

// Artifact that proves a phase, and the schema it must satisfy (null = must exist and be non-empty).
const ARTIFACTS = {
  collect: [['raw_vacancies.json', null], ['sources_ledger.json', 'sources-ledger']],
  normalize: [['normalized_vacancies.json', null]],
  dedup: [['opportunities.json', null]],
  evaluate: [['filtered_vacancies.json', 'filtered']],
  report: [['report.md', null]],
  finish: [],
};

export const runsDir = dataDir => join(dataDir, 'runs');
export const lockPath = dataDir => join(dataDir, 'run.lock');
export const statePath = runDir => join(runDir, 'state.json');
export const dataDirOf = runDir => dirname(dirname(runDir));

function localDate(now, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// YYYY-MM-DD, then YYYY-MM-DD-2, -3 … — an existing run directory is never reused or overwritten.
export function newRunId(dataDir, now, timeZone = 'UTC') {
  const base = localDate(now, timeZone);
  const taken = new Set(existsSync(runsDir(dataDir)) ? readdirSync(runsDir(dataDir)) : []);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

const phase = () => ({ status: 'pending', started_at: null, finished_at: null, counts: null, error: null });

export function createRun(dataDir, { now = new Date(), timeZone } = {}) {
  const runId = newRunId(dataDir, now, timeZone);
  const lock = acquireLock(lockPath(dataDir), { run_id: runId }, { now, staleMs: setting({}, 'lock_stale_hours') * 3600e3 });
  const runDir = join(runsDir(dataDir), runId);
  mkdirSync(runDir, { recursive: true });
  const state = {
    schema_version: 1, run_id: runId, release_version: RELEASE,
    created_at: now.toISOString(), updated_at: now.toISOString(), status: 'in_progress', profile_sha256: null,
    phases: Object.fromEntries(PHASES.map(p => [p, phase()])), sources: {}, metrics: null,
    errors: lock.took_over ? [{ phase: 'collect', error: `stale lock of run ${lock.took_over.run_id} taken over`, at: now.toISOString() }] : [],
  };
  writeJson(statePath(runDir), assertValid('run-state', state));
  return { run_id: runId, run_dir: runDir, took_over: lock.took_over };
}

export const hasState = runDir => existsSync(statePath(runDir));
export const loadState = runDir => assertValid('run-state', readJson(statePath(runDir)));

export function updateState(runDir, fn, now = new Date()) {
  const state = loadState(runDir);
  fn(state);
  state.updated_at = now.toISOString();
  writeJson(statePath(runDir), assertValid('run-state', state));
  return state;
}

export function startPhase(runDir, name, now = new Date()) {
  return updateState(runDir, s => { s.phases[name] = { ...s.phases[name], status: 'in_progress', started_at: now.toISOString(), error: null }; }, now);
}

// A step re-run after finish makes the persisted history stale, so finish has to run again.
// sources_applied_at remembers that scan windows were already advanced by this run.
export function reopenFinish(runDir, now = new Date()) {
  if (loadState(runDir).phases.finish.status !== 'completed') return null;
  return updateState(runDir, s => {
    s.status = 'in_progress';
    s.phases.finish = { ...s.phases.finish, status: 'pending', sources_applied_at: s.phases.finish.sources_applied_at ?? s.phases.finish.finished_at };
  }, now);
}

export function finishPhase(runDir, name, { status = 'completed', counts = null, now = new Date() } = {}) {
  return updateState(runDir, s => { s.phases[name] = { ...s.phases[name], status, finished_at: now.toISOString(), counts }; }, now);
}

export function failPhase(runDir, name, error, now = new Date()) {
  return updateState(runDir, s => {
    s.phases[name] = { ...s.phases[name], status: 'failed', finished_at: now.toISOString(), error: String(error) };
    s.errors.push({ phase: name, error: String(error), at: now.toISOString() });
  }, now);
}

export function completeRun(runDir, { status = 'completed', metrics, now = new Date() } = {}) {
  const s = updateState(runDir, st => { st.status = status; st.metrics = metrics ?? st.metrics; }, now);
  releaseLock(lockPath(dataDirOf(runDir)), s.run_id);
  return s;
}

function artifactProblems(runDir, name) {
  const problems = [];
  for (const [file, schema] of ARTIFACTS[name]) {
    const path = join(runDir, file);
    if (!existsSync(path)) { problems.push(`${file} missing`); continue; }
    const text = readFileSync(path, 'utf8');
    if (!text.trim()) { problems.push(`${file} empty`); continue; }
    if (!file.endsWith('.json')) continue;
    let data;
    try { data = JSON.parse(text); } catch (e) { problems.push(`${file} corrupt: ${e.message}`); continue; }
    if (schema) {
      const errs = validate(loadSchema(schema), data);
      if (errs.length) problems.push(`${file} invalid: ${errs.slice(0, 3).map(e => `${e.path} ${e.message}`).join('; ')}`);
    }
  }
  return problems;
}

// Latest run of the data dir, its next phase, and why. A phase counts as done only if the manifest
// says so AND its artifacts exist and validate; a corrupt state.json makes the whole run unusable.
export function recover(dataDir) {
  const dir = runsDir(dataDir);
  const runs = existsSync(dir) ? readdirSync(dir).filter(n => hasState(join(dir, n))).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) : [];
  if (!runs.length) return { run_id: null, next_phase: 'init', problems: [] };
  const runId = runs.at(-1), runDir = join(dir, runId);
  let state;
  try { state = loadState(runDir); } catch (e) { return { run_id: runId, run_dir: runDir, next_phase: 'init', problems: [`state.json unusable: ${e.message}`] }; }
  if (state.phases.finish.status === 'completed') return { run_id: runId, run_dir: runDir, status: state.status, next_phase: null, problems: [] };
  const problems = [];
  for (const name of PHASES) {
    const p = state.phases[name];
    const issues = p.status === 'completed' ? artifactProblems(runDir, name) : [];
    problems.push(...issues.map(i => `${name}: ${i}`));
    if (p.status !== 'completed' || issues.length) return { run_id: runId, run_dir: runDir, status: state.status, next_phase: name, phase_status: p.status, problems };
  }
  return { run_id: runId, run_dir: runDir, status: state.status, next_phase: null, problems };
}
