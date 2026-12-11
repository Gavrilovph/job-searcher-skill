import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadSchema, validate, ValidationError } from './validate.js';
import { readJson, writeJson, sha256 } from './storage.js';
import { setting } from './config.js';
import { sourceIdOf } from './normalize.js';
import { originGap } from './filter.js';

export const sourcesPath = dataDir => join(dataDir, 'sources.json');
const DAY = 864e5;

// Profile fields that define *what* is searched. Changing any of them triggers a full rescan.
const SEARCH_FIELDS = ['job_title', 'keywords', 'role_aliases', 'geo_exclusions', 'geo_inclusions', 'work_format', 'experience_level', 'salary_floor', 'salary_currency', 'platforms', 'telegram_channels', 'threads_queries'];
export const searchFingerprint = profile => sha256(JSON.stringify(SEARCH_FIELDS.map(f => [f, profile[f] ?? null])));

function check(data) {
  const schema = loadSchema('sources');
  const errors = validate(schema, data);
  for (const [id, s] of Object.entries(data.sources || {})) {
    errors.push(...validate(schema.$defs.source, s, schema, `$.sources.${id}`));
    for (const [k, q] of Object.entries(s.queries || {})) errors.push(...validate(schema.$defs.query, q, schema, `$.sources.${id}.queries.${k}`));
  }
  for (const [url, l] of Object.entries(data.links || {})) errors.push(...validate(schema.$defs.link, l, schema, `$.links[${url}]`));
  if (errors.length) throw new ValidationError('sources', errors);
  return data;
}

export const emptySources = () => ({ schema_version: 1, sources: {}, links: {} });
export const loadSources = dataDir => (existsSync(sourcesPath(dataDir)) ? check(readJson(sourcesPath(dataDir))) : emptySources());
export const saveSources = (dataDir, data) => writeJson(sourcesPath(dataDir), check(data));

const emptyEntry = () => ({ last_attempt_at: null, last_successful_scan_at: null, last_full_rescan_at: null, last_status: null, fingerprint: null, queries: {} });

// Sources of this run: Threads + the user's platforms + Telegram (if channels are set), minus exclusions.
export function plannedSources(profile) {
  const excluded = new Set((profile.platform_exclusions || []).map(sourceIdOf));
  const ids = ['threads', ...(profile.platforms || []).map(p => sourceIdOf(typeof p === 'string' ? p : p.domains?.[0] || p.name))];
  if ((profile.telegram_channels || []).length) ids.push('telegram');
  return [...new Set(ids)].filter(id => !excluded.has(id));
}

const kindOf = id => (id === 'threads' ? 'threads' : id === 'telegram' ? 'telegram' : 'platform');

// Scan window of one source: first run / full rescan / incremental with overlap.
export function scanWindow(entry, profile, now, sourceId) {
  const kind = kindOf(sourceId);
  const firstDays = kind === 'threads' ? setting(profile, 'threads_first_run_days') : setting(profile, 'first_run_days');
  const overlapDays = kind === 'threads' ? setting(profile, 'threads_overlap_days') : setting(profile, 'daily_overlap_days');
  const ago = days => new Date(now - days * DAY).toISOString();
  if (!entry?.last_successful_scan_at) return { mode: 'first', since: ago(firstDays), reason: 'no successful scan yet' };
  if (entry.fingerprint !== searchFingerprint(profile)) return { mode: 'full_rescan', since: ago(setting(profile, 'max_vacancy_age_days')), reason: 'search criteria changed' };
  const lastFull = entry.last_full_rescan_at ? new Date(entry.last_full_rescan_at) : null;
  if (!lastFull || now - lastFull >= setting(profile, 'full_rescan_interval_days') * DAY) return { mode: 'full_rescan', since: ago(setting(profile, 'max_vacancy_age_days')), reason: `full rescan every ${setting(profile, 'full_rescan_interval_days')} days` };
  return { mode: 'incremental', since: new Date(new Date(entry.last_successful_scan_at) - overlapDays * DAY).toISOString(), reason: `since last successful scan minus ${overlapDays} days overlap` };
}

// plan.json for the run: what to scan per source and per query/channel, and where partial scans stopped.
export function scanPlan(profile, sources, now) {
  return plannedSources(profile).map(id => {
    const entry = sources.sources[id];
    const w = scanWindow(entry, profile, now, id);
    const keys = id === 'telegram' ? (profile.telegram_channels || []).map(c => (typeof c === 'string' ? c : c.name || c.link))
      : id === 'threads' ? (profile.threads_queries || []) : [];
    const queries = keys.map(key => {
      const q = entry?.queries?.[key];
      return {
        key,
        watermark: w.mode === 'incremental' ? q?.watermark ?? null : null,
        cursor: q?.cursor ?? null,
        ...(id === 'telegram' ? { overlap_posts: setting(profile, 'telegram_overlap_posts') } : {}),
      };
    });
    return { source_id: id, ...w, queries };
  });
}

// Applies the run's ledger to the cross-run state. Watermarks advance only for fully checked scans;
// partial scans keep the old watermark and store the cursor; failures only record the attempt.
export function applyLedger(sources, ledger, plan, profile, now) {
  const at = now.toISOString(), fp = searchFingerprint(profile);
  const next = structuredClone(sources);
  const changes = [];
  for (const s of ledger.sources) {
    const e = next.sources[s.source_id] ||= emptyEntry();
    e.last_attempt_at = at;
    e.last_status = s.status;
    const planned = plan.find(p => p.source_id === s.source_id);
    for (const q of s.queries || []) {
      const cur = e.queries[q.key] ||= { last_successful_scan_at: null, watermark: null, cursor: null };
      if (q.status === 'checked') Object.assign(cur, { last_successful_scan_at: at, watermark: q.watermark ?? cur.watermark, cursor: null });
      else if (q.status === 'partial') cur.cursor = q.cursor ?? cur.cursor;
    }
    const allQueriesChecked = (s.queries || []).every(q => q.status === 'checked');
    if (s.status === 'checked' && allQueriesChecked) {
      e.last_successful_scan_at = at;
      if (planned && planned.mode !== 'incremental') { e.last_full_rescan_at = at; e.fingerprint = fp; }
      changes.push({ source_id: s.source_id, watermark: 'advanced', mode: planned?.mode ?? null });
    } else changes.push({ source_id: s.source_id, watermark: 'kept', reason: s.status });
  }
  return { sources: next, changes };
}

// Link-verification cache from normalized vacancies that the agent actually checked (verified_at set).
export function recordLinks(sources, vacancies) {
  const next = structuredClone(sources);
  for (const v of vacancies) {
    const url = v.url || v.post_url || v.tg_message_link;
    if (!url || !v.verified_at || v.availability.page_status === 'unchecked') continue;
    const status = v.availability.closed_signal ? 'closed' : v.availability.page_status;
    const prev = next.links[url];
    if (!prev || prev.checked_at < v.verified_at) next.links[url] = { status, checked_at: v.verified_at };
  }
  return next;
}

export function cachedLink(sources, url, profile, now) {
  const l = url && sources.links[url];
  return l && now - new Date(l.checked_at) < setting(profile, 'link_check_ttl_hours') * 3600e3 ? l : null;
}

// Round-robin enrichment queue: batches of `batch_size` per source, one batch per source per round,
// so one big source cannot starve the others. Only non-blocked opportunities need work.
export function enrichmentQueue(filtered, sources, profile, now) {
  const size = setting(profile, 'batch_size');
  const groups = new Map();
  for (const r of filtered.results) {
    if (r.evaluation.decision === 'block') continue;
    const url = r.url || r.post_url || r.tg_message_link;
    const needsDescription = r.snapshots.every(s => s.description == null);
    const cached = cachedLink(sources, url, profile, now);
    const needsLinkCheck = r.availability.page_status === 'unchecked' && !cached;
    const gap = originGap(r, profile);
    const needsOrigin = gap === 'origin-unchecked' || (gap === 'origin-not-found' && r.snapshots.every(s => !s.origin));
    if (!needsOrigin && !needsDescription && !needsLinkCheck) continue;
    const needs = needsOrigin ? 'origin' : needsDescription ? 'description' : 'link_check';
    const item = { opportunity_id: r.opportunity_id, url, needs, decision: r.evaluation.decision, cached_link: cached };
    if (!groups.has(r.source_id)) groups.set(r.source_id, []);
    groups.get(r.source_id).push(item);
  }
  const order = { pass: 0, needs_review: 1 };
  const batches = [...groups.keys()].sort().map(id => {
    const items = groups.get(id).sort((a, b) => order[a.decision] - order[b.decision] || a.opportunity_id.localeCompare(b.opportunity_id));
    return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => ({ source_id: id, items: items.slice(i * size, (i + 1) * size) }));
  });
  const rounds = [];
  for (let i = 0; batches.some(b => b[i]); i++) rounds.push({ round: i + 1, batches: batches.map(b => b[i]).filter(Boolean) });
  return { batch_size: size, total: [...groups.values()].reduce((n, g) => n + g.length, 0), rounds };
}
