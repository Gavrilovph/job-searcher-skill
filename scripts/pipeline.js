#!/usr/bin/env node
// Offline pipeline over JSON files. No network, no external actions.
// Data-dir commands: init | status | metrics <data_dir>; feedback <data_dir> add|undo|list
// Run-dir commands:  plan | normalize | dedup | evaluate | all | enrich | report | finish <run_dir>
// Options: --now=ISO --report=path.md --days=N
import { existsSync, readFileSync, appendFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPermissions, isAllowed, EXTERNAL_ACTIONS } from './permissions.js';
import { normalizeProfile } from './profile.js';
import { normalizeBatch } from './normalize.js';
import { dedupVacancies, historyFromProfile } from './dedup.js';
import { evaluate } from './filter.js';
import { assertValid, validate, loadSchema } from './validate.js';
import { generateReport } from './report.js';
import { atomicWrite, readJson as readJsonPath, writeJson as writeJsonPath, appendJsonl, readJsonl, replaceRunRecords, sha256 } from './storage.js';
import { createRun, recover, hasState, loadState, updateState, startPhase, reopenFinish, finishPhase, failPhase, completeRun, dataDirOf } from './state.js';
import { loadSources, saveSources, scanPlan, applyLedger, recordLinks, enrichmentQueue } from './sources.js';
import { runMetrics, aggregateMetrics, journalEntry } from './metrics.js';
import { setting } from './config.js';
import { loadFeedback, addFeedback, activeFeedback, feedbackEffects } from './feedback.js';
import { rankResult } from './rank.js';

export const FILES = Object.freeze({
  profile: 'profile.snapshot.json',
  plan: 'plan.json',
  raw: 'raw_vacancies.json',
  normalized: 'normalized_vacancies.json',
  opportunities: 'opportunities.json',
  evidence: 'semantic_evidence.json',
  vetoes: 'semantic_vetoes.json',
  filtered: 'filtered_vacancies.json',
  enrichment: 'enrichment_queue.json',
  ledger: 'sources_ledger.json',
  applyResults: 'apply_results.json',
  report: 'report.md',
});

export const STORE = Object.freeze({ vacancies: 'vacancies.jsonl', applications: 'applications.jsonl', feedback: 'feedback.jsonl', journal: 'run-journal.md' });

export class PolicyError extends Error {
  constructor(message) { super(message); this.name = 'PolicyError'; }
}

const readJson = (dir, name) => readJsonPath(join(dir, name));
const writeJson = (dir, name, data) => writeJsonPath(join(dir, name), data);
const optional = (dir, name, fallback) => (existsSync(join(dir, name)) ? readJson(dir, name) : fallback);

// Stage 1 supports only search_only. Permissions come from config/permissions.json, never from run data.
export function policyOf(permissions = loadPermissions()) {
  if (permissions.execution_mode !== 'search_only') throw new PolicyError(`execution_mode "${permissions.execution_mode}" is not supported in Stage 1 (only "search_only")`);
  return { execution_mode: permissions.execution_mode, external_actions_allowed: EXTERNAL_ACTIONS.filter(a => isAllowed(a, permissions)), sent: 0 };
}

export function loadProfile(dir) {
  return normalizeProfile(readJson(dir, FILES.profile));
}

// ---------- run-dir steps ----------

export function stepPlan(dir, { now, profile }) {
  const plan = { schema_version: 1, generated_at: now.toISOString(), sources: scanPlan(profile, loadSources(dataDirOf(dir)), now) };
  writeJson(dir, FILES.plan, plan);
  return { sources: plan.sources.map(s => `${s.source_id}:${s.mode}`) };
}

export function stepNormalize(dir, { now, policy }) {
  const { vacancies, rejected } = normalizeBatch(readJson(dir, FILES.raw), { now });
  writeJson(dir, FILES.normalized, { schema_version: 1, generated_at: now.toISOString(), policy, vacancies, rejected });
  return { input: vacancies.length + rejected.length, normalized: vacancies.length, rejected: rejected.length };
}

export function stepDedup(dir, { now, policy, profile }) {
  const { vacancies } = readJson(dir, FILES.normalized);
  vacancies.forEach(v => assertValid('vacancy', v));
  const fb = feedbackEffects(loadFeedback(dataDirOf(dir)));
  const { opportunities, stats } = dedupVacancies(vacancies, [...historyFromProfile(profile), ...fb.history], fb.links);
  writeJson(dir, FILES.opportunities, { schema_version: 1, generated_at: now.toISOString(), policy, stats, opportunities });
  return stats;
}

// semantic_evidence.json (optional, written by the LLM): { "<vacancy id>": [evidence, ...] }.
function attachEvidence(opportunity, evidence) {
  const add = s => (evidence[s.id] ? assertValid('vacancy', { ...s, semantic_evidence: [...s.semantic_evidence, ...evidence[s.id]] }) : s);
  return { ...add(opportunity), snapshots: opportunity.snapshots.map(add) };
}

const countBy = list => list.reduce((acc, k) => ({ ...acc, [k]: (acc[k] || 0) + 1 }), {});

export function stepEvaluate(dir, { now, policy, profile }) {
  const { opportunities } = readJson(dir, FILES.opportunities);
  opportunities.forEach(o => o.snapshots.forEach(s => assertValid('vacancy', s)));
  const evidence = optional(dir, FILES.evidence, {});
  const evidenceErrors = Object.values(evidence).flat().flatMap(e => validate(loadSchema('vacancy').$defs.evidence, e, loadSchema('vacancy')));
  if (evidenceErrors.length) throw new Error(`${FILES.evidence}: ${evidenceErrors.map(e => `${e.path} ${e.message}`).join('; ')}`);
  // semantic_vetoes.json (optional, written by the LLM after the first evaluate): { "<snapshot id>": [veto, ...] }.
  const vetoes = optional(dir, FILES.vetoes, {});
  const vetoErrors = Object.entries(vetoes).flatMap(([id, list]) => (Array.isArray(list) ? list : [list]).flatMap((v, i) => validate(loadSchema('veto'), v, loadSchema('veto'), `$["${id}"][${i}]`)));
  if (vetoErrors.length) throw new Error(`${FILES.vetoes}: ${vetoErrors.map(e => `${e.path} ${e.message}`).join('; ')}`);

  const { examples } = feedbackEffects(loadFeedback(dataDirOf(dir)));
  const results = opportunities.map(o => {
    const opp = attachEvidence(o, evidence);
    const oppVetoes = opp.snapshots.flatMap(s => (vetoes[s.id] || []).map(v => ({ ...v, source_id: s.id })));
    const r = { ...opp, evaluation: evaluate(opp, profile, now, oppVetoes) };
    return { ...r, ranking: rankResult(r, profile, examples) };
  });
  const decisions = results.map(r => r.evaluation);
  const applied = decisions.flatMap(d => d.vetoes_applied);
  const summary = {
    total: results.length,
    pass: 0, needs_review: 0, block: 0, ...countBy(decisions.map(d => d.decision)),
    blocked_reasons: countBy(decisions.filter(d => d.blocked_reason).map(d => d.blocked_reason)),
    review_reasons: countBy(decisions.flatMap(d => d.review_reasons)),
    readiness: countBy(results.filter(r => r.ranking).map(r => r.ranking.readiness)),
    vetoed: { block: applied.filter(v => v.action === 'block').length, review: applied.filter(v => v.action === 'review').length, rejected: decisions.flatMap(d => d.vetoes_rejected).length },
  };
  writeJson(dir, FILES.filtered, { schema_version: 1, generated_at: now.toISOString(), policy, summary, results });
  return summary;
}

// Round-robin queue of descriptions to open / links to verify (Phase B).
export function stepEnrich(dir, { now, profile }) {
  const queue = enrichmentQueue(readJson(dir, FILES.filtered), loadSources(dataDirOf(dir)), profile, now);
  writeJson(dir, FILES.enrichment, { schema_version: 1, generated_at: now.toISOString(), ...queue });
  return { total: queue.total, rounds: queue.rounds.length };
}

// sources_ledger.json is required; apply_results.json (drafts) is optional. Writes report.md (+ copy to reportPath).
export function stepReport(dir, { now, profile, reportPath }) {
  const { markdown, stats } = generateReport({
    filtered: readJson(dir, FILES.filtered),
    ledger: readJson(dir, FILES.ledger),
    applyResults: optional(dir, FILES.applyResults, []),
    profile, now,
  });
  atomicWrite(join(dir, FILES.report), markdown);
  if (reportPath) atomicWrite(reportPath, markdown);
  return { ...stats, path: reportPath || join(dir, FILES.report) };
}

// Persists the run: source watermarks + link cache, jsonl history, metrics, journal, lock release.
// Repeating finish is a no-op; after evaluate/report were re-run (finish reopened) it replaces this run's history and journal entry.
export function stepFinish(dir, { now, profile }) {
  const state = loadState(dir);
  if (state.phases.finish.status === 'completed') return { already_finished: true, status: state.status, metrics: state.metrics };
  if (state.phases.report.status !== 'completed') throw new Error('finish requires a completed report phase');
  const dataDir = dataDirOf(dir), runId = state.run_id;
  const normalized = readJson(dir, FILES.normalized), opportunities = readJson(dir, FILES.opportunities), filtered = readJson(dir, FILES.filtered);
  const ledger = assertValid('sources-ledger', readJson(dir, FILES.ledger));
  const applyResults = assertValid('apply-results', optional(dir, FILES.applyResults, []));
  const plan = optional(dir, FILES.plan, { sources: [] }).sources;

  const sourcesAppliedAt = state.phases.finish.sources_applied_at;
  let changes = [];
  if (sourcesAppliedAt) saveSources(dataDir, recordLinks(loadSources(dataDir), normalized.vacancies));
  else {
    const applied = applyLedger(loadSources(dataDir), ledger, plan, profile, now);
    changes = applied.changes;
    saveSources(dataDir, recordLinks(applied.sources, normalized.vacancies));
  }

  replaceRunRecords(join(dataDir, STORE.vacancies), runId, [
    ...normalized.vacancies.map(v => ({ type: 'observation', run_id: runId, observed_at: v.discovered_at, vacancy: v })),
    ...filtered.results.map(r => ({ type: 'decision', run_id: runId, opportunity_id: r.opportunity_id, member_ids: r.member_ids, decision: r.evaluation.decision, blocked_reason: r.evaluation.blocked_reason, review_reasons: r.evaluation.review_reasons, evaluated_at: r.evaluation.evaluated_at })),
  ]);
  replaceRunRecords(join(dataDir, STORE.applications), runId,
    applyResults.map(a => ({ type: 'draft', run_id: runId, opportunity_id: a.opportunity_id, action: a.action, has_draft: !!a.cover_letter_draft, sent: false, at: now.toISOString() })));

  const metrics = runMetrics({ normalized, opportunities, filtered, ledger, applyResults, state, now });
  const status = metrics.sources_incomplete.length ? 'partial' : 'completed';
  const journalPath = join(dataDir, STORE.journal);
  const entry = journalEntry({ state: { ...state, status, updated_at: now.toISOString() }, ledger, metrics, profile, timeZone: setting(profile, 'timezone') });
  const journal = existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : '';
  const at = journal.indexOf(`### ${runId}\n`);
  if (at === -1) appendFileSync(journalPath, '\n' + entry);
  else {
    const next = journal.indexOf('\n### ', at + 1);
    atomicWrite(journalPath, journal.slice(0, at) + entry + (next === -1 ? '' : journal.slice(next)));
  }
  const counts = sourcesAppliedAt ? state.phases.finish.counts : { watermarks: changes.filter(c => c.watermark === 'advanced').length };
  finishPhase(dir, 'finish', { counts, now });
  completeRun(dir, { status, metrics, now });
  return { status, watermarks: changes, metrics, profile_updates: { last_run_date: now.toISOString().slice(0, 10) } };
}

// Run-dir step -> manifest phase.
const PHASE_OF = { stepNormalize: 'normalize', stepDedup: 'dedup', stepEvaluate: 'evaluate', stepReport: 'report' };

function tracked(step, dir, ctx) {
  const phase = PHASE_OF[step.name];
  const track = phase && hasState(dir);
  if (track) {
    reopenFinish(dir, ctx.now);
    startPhase(dir, phase, ctx.now);
  }
  try {
    const result = step(dir, ctx);
    if (track) finishPhase(dir, phase, { counts: result, now: ctx.now });
    return result;
  } catch (e) {
    if (track) failPhase(dir, phase, e.message, ctx.now);
    throw e;
  }
}

// normalize closes the collect phase (completed with a valid ledger, partial without) and records the profile hash.
function closeCollect(dir, now) {
  if (!hasState(dir)) return;
  const ledgerOk = existsSync(join(dir, FILES.ledger)) && validate(loadSchema('sources-ledger'), readJson(dir, FILES.ledger)).length === 0;
  const profileHash = sha256(readFileSync(join(dir, FILES.profile), 'utf8'));
  const raw = readJson(dir, FILES.raw).length;
  updateState(dir, s => {
    s.profile_sha256 = profileHash;
    s.phases.collect = { ...s.phases.collect, status: ledgerOk ? 'completed' : 'partial', finished_at: now.toISOString(), counts: { raw, ledger: ledgerOk } };
  }, now);
}

const RUN_STEPS = {
  plan: [stepPlan], normalize: [stepNormalize], dedup: [stepDedup], evaluate: [stepEvaluate],
  all: [stepNormalize, stepDedup, stepEvaluate], enrich: [stepEnrich], report: [stepReport], finish: [stepFinish],
};

export function runPipeline(command, dir, { now = new Date(), permissions, reportPath } = {}) {
  if (!RUN_STEPS[command]) throw new Error(`unknown command "${command}" (expected ${[...Object.keys(RUN_STEPS), 'init', 'status', 'metrics'].join(' | ')})`);
  const policy = policyOf(permissions);
  const { profile, warnings } = loadProfile(dir);
  if (hasState(dir) && command === 'plan') startPhase(dir, 'collect', now);
  if (RUN_STEPS[command][0] === stepNormalize) closeCollect(dir, now);
  const out = { command, run_dir: dir, now: now.toISOString(), policy, profile_warnings: warnings };
  for (const step of RUN_STEPS[command]) out[step.name.replace(/^step/, '').toLowerCase()] = tracked(step, dir, { now, policy, profile, reportPath });
  return out;
}

// ---------- data-dir commands ----------

// feedback: action add (fields: type, opportunity_id, other_id, company, title, url, note) | undo (ref) | list.
function feedbackCommand(dataDir, action, fields, now) {
  if (action === 'add') return { added: addFeedback(dataDir, fields, now) };
  if (action === 'undo') return { added: addFeedback(dataDir, { type: 'undo', ref: fields.ref }, now) };
  if (action === 'list') {
    const records = loadFeedback(dataDir);
    const { proposals } = feedbackEffects(records);
    return { active: activeFeedback(records), undone: records.filter(r => r.type === 'undo').map(r => r.ref), proposals };
  }
  throw new Error(`unknown feedback action "${action}" (expected add | undo | list)`);
}

export function runDataCommand(command, dataDir, { now = new Date(), permissions, days, timeZone, action, fields = {} } = {}) {
  const policy = policyOf(permissions);
  if (command === 'init') return { command, policy, ...createRun(dataDir, { now, timeZone }) };
  if (command === 'status') return { command, policy, ...recover(dataDir) };
  if (command === 'metrics') return { command, ...aggregateMetrics(dataDir, { now, days: days ?? setting({}, 'metrics_window_days') }) };
  if (command === 'feedback') return { command, action, ...feedbackCommand(dataDir, action, fields, now) };
  throw new Error(`unknown command "${command}"`);
}

const DATA_COMMANDS = new Set(['init', 'status', 'metrics', 'feedback']);
const FEEDBACK_ARGS = { type: 'type', opportunity: 'opportunity_id', other: 'other_id', company: 'company', title: 'title', url: 'url', note: 'note', id: 'ref' };
const EXIT = { PolicyError: 3, LockError: 4, FeedbackError: 2 };

// realpath on both sides: the skill is usually installed as a symlink (~/.cursor/skills/job-searcher).
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [command, dir, ...rest] = process.argv.slice(2);
  const arg = name => rest.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (!command || !dir) {
    console.error('usage: node scripts/pipeline.js <init|status|metrics> <data_dir> | feedback <data_dir> <add|undo|list> [--type= --opportunity= --other= --company= --title= --url= --note= --id=] | <plan|normalize|dedup|evaluate|all|enrich|report|finish> <run_dir> [--now=ISO] [--report=path.md] [--days=N] [--tz=IANA]');
    process.exit(1);
  }
  try {
    const now = arg('now') ? new Date(arg('now')) : new Date();
    const fields = Object.fromEntries(Object.entries(FEEDBACK_ARGS).map(([a, f]) => [f, arg(a)]).filter(([, v]) => v));
    const out = DATA_COMMANDS.has(command)
      ? runDataCommand(command, resolve(dir), { now, days: arg('days') && Number(arg('days')), timeZone: arg('tz'), action: rest[0], fields })
      : runPipeline(command, resolve(dir), { now, reportPath: arg('report') && resolve(arg('report')) });
    console.log(JSON.stringify(out, null, 2));
  } catch (e) {
    console.error(`${e.name}: ${e.message}`);
    process.exit(EXIT[e.name] ?? 2);
  }
}
