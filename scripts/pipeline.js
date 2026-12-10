#!/usr/bin/env node
// Offline pipeline over JSON files in a run directory. No network, no external actions.
// Usage: node scripts/pipeline.js <normalize|dedup|evaluate|all|report> <run_dir> [--now=ISO] [--report=path.md]
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPermissions, isAllowed, EXTERNAL_ACTIONS } from './permissions.js';
import { normalizeProfile } from './profile.js';
import { normalizeBatch } from './normalize.js';
import { dedupVacancies, historyFromProfile } from './dedup.js';
import { evaluate } from './filter.js';
import { assertValid, validate, loadSchema } from './validate.js';
import { generateReport } from './report.js';

export const FILES = Object.freeze({
  profile: 'profile.snapshot.json',
  raw: 'raw_vacancies.json',
  normalized: 'normalized_vacancies.json',
  opportunities: 'opportunities.json',
  evidence: 'semantic_evidence.json',
  filtered: 'filtered_vacancies.json',
  ledger: 'sources_ledger.json',
  applyResults: 'apply_results.json',
  report: 'report.md',
});

export class PolicyError extends Error {
  constructor(message) { super(message); this.name = 'PolicyError'; }
}

const readJson = (dir, name) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
function writeText(dir, name, text) {
  const target = join(dir, name), tmp = `${target}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, target);
}
const writeJson = (dir, name, data) => writeText(dir, name, JSON.stringify(data, null, 2) + '\n');

// Stage 1 supports only search_only. Permissions come from config/permissions.json, never from run data.
export function policyOf(permissions = loadPermissions()) {
  if (permissions.execution_mode !== 'search_only') throw new PolicyError(`execution_mode "${permissions.execution_mode}" is not supported in Stage 1 (only "search_only")`);
  return { execution_mode: permissions.execution_mode, external_actions_allowed: EXTERNAL_ACTIONS.filter(a => isAllowed(a, permissions)), sent: 0 };
}

export function loadProfile(dir) {
  return normalizeProfile(readJson(dir, FILES.profile));
}

export function stepNormalize(dir, { now, policy }) {
  const { vacancies, rejected } = normalizeBatch(readJson(dir, FILES.raw), { now });
  writeJson(dir, FILES.normalized, { schema_version: 1, generated_at: now.toISOString(), policy, vacancies, rejected });
  return { input: vacancies.length + rejected.length, normalized: vacancies.length, rejected: rejected.length };
}

export function stepDedup(dir, { now, policy, profile }) {
  const { vacancies } = readJson(dir, FILES.normalized);
  vacancies.forEach(v => assertValid('vacancy', v));
  const { opportunities, stats } = dedupVacancies(vacancies, historyFromProfile(profile));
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
  const evidence = existsSync(join(dir, FILES.evidence)) ? readJson(dir, FILES.evidence) : {};
  const evidenceErrors = Object.values(evidence).flat().flatMap(e => validate(loadSchema('vacancy').$defs.evidence, e, loadSchema('vacancy')));
  if (evidenceErrors.length) throw new Error(`${FILES.evidence}: ${evidenceErrors.map(e => `${e.path} ${e.message}`).join('; ')}`);

  const results = opportunities.map(o => {
    const opp = attachEvidence(o, evidence);
    return { ...opp, evaluation: evaluate(opp, profile, now) };
  });
  const decisions = results.map(r => r.evaluation);
  const summary = {
    total: results.length,
    pass: 0, needs_review: 0, block: 0, ...countBy(decisions.map(d => d.decision)),
    blocked_reasons: countBy(decisions.filter(d => d.blocked_reason).map(d => d.blocked_reason)),
    review_reasons: countBy(decisions.flatMap(d => d.review_reasons)),
  };
  writeJson(dir, FILES.filtered, { schema_version: 1, generated_at: now.toISOString(), policy, summary, results });
  return summary;
}

// sources_ledger.json is required; apply_results.json (drafts) is optional. Writes report.md (+ copy to reportPath).
export function stepReport(dir, { now, profile, reportPath }) {
  const { markdown, stats } = generateReport({
    filtered: readJson(dir, FILES.filtered),
    ledger: readJson(dir, FILES.ledger),
    applyResults: existsSync(join(dir, FILES.applyResults)) ? readJson(dir, FILES.applyResults) : [],
    profile, now,
  });
  writeText(dir, FILES.report, markdown);
  if (reportPath) { mkdirSync(dirname(reportPath), { recursive: true }); writeText(dirname(reportPath), basename(reportPath), markdown); }
  return { ...stats, path: reportPath || join(dir, FILES.report) };
}

const STEPS = { normalize: [stepNormalize], dedup: [stepDedup], evaluate: [stepEvaluate], report: [stepReport], all: [stepNormalize, stepDedup, stepEvaluate] };

export function runPipeline(command, dir, { now = new Date(), permissions, reportPath } = {}) {
  if (!STEPS[command]) throw new Error(`unknown command "${command}" (expected ${Object.keys(STEPS).join(' | ')})`);
  const policy = policyOf(permissions);
  const { profile, warnings } = loadProfile(dir);
  const out = { command, run_dir: dir, now: now.toISOString(), policy, profile_warnings: warnings };
  for (const step of STEPS[command]) out[step.name.replace(/^step/, '').toLowerCase()] = step(dir, { now, policy, profile, reportPath });
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, dir, ...rest] = process.argv.slice(2);
  const arg = name => rest.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (!command || !dir) {
    console.error('usage: node scripts/pipeline.js <normalize|dedup|evaluate|all|report> <run_dir> [--now=ISO] [--report=path.md]');
    process.exit(1);
  }
  try {
    const now = arg('now') ? new Date(arg('now')) : new Date();
    console.log(JSON.stringify(runPipeline(command, resolve(dir), { now, reportPath: arg('report') && resolve(arg('report')) }), null, 2));
  } catch (e) {
    console.error(`${e.name}: ${e.message}`);
    process.exit(e.name === 'PolicyError' ? 3 : 2);
  }
}
