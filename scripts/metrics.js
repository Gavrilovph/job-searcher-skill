import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readJson } from './storage.js';
import { runsDir, statePath } from './state.js';

const STATUS_RU = { checked: 'проверен', partial: 'проверен частично', unavailable: 'недоступен', unsupported: 'не поддерживает нужный поиск', not_checked: 'не проверен', not_scheduled: 'не по расписанию' };
const count = (list, key) => list.reduce((acc, x) => ({ ...acc, [key(x)]: (acc[key(x)] || 0) + 1 }), {});

// Attribution: an opportunity counts once, for its representative source; other sources it was
// seen in are reported separately (also_seen), so totals are never inflated.
export function runMetrics({ normalized, opportunities, filtered, ledger, applyResults = [], state, now }) {
  const bySource = {};
  for (const s of ledger.sources) bySource[s.source_id] = { status: s.status, pages: s.pages ?? null, found: s.found ?? null, opportunities: 0, pass: 0, needs_review: 0, block: 0, also_seen: 0 };
  for (const r of filtered.results) {
    const m = bySource[r.source_id] ||= { status: null, pages: null, found: null, opportunities: 0, pass: 0, needs_review: 0, block: 0, also_seen: 0 };
    m.opportunities++;
    m[r.evaluation.decision]++;
    for (const other of new Set((r.seen_in || []).map(x => x.source_id).filter(id => id !== r.source_id))) (bySource[other] ||= { status: null, pages: null, found: null, opportunities: 0, pass: 0, needs_review: 0, block: 0, also_seen: 0 }).also_seen++;
  }
  const raw = normalized.vacancies.length + normalized.rejected.length;
  return {
    raw,
    normalized: normalized.vacancies.length,
    rejected: normalized.rejected.length,
    unique_records: opportunities.stats.unique_records,
    opportunities: filtered.results.length,
    duplicates: normalized.vacancies.length - filtered.results.length,
    possible_duplicate_pairs: opportunities.stats.possible_duplicate_pairs,
    pass: filtered.summary.pass, needs_review: filtered.summary.needs_review, block: filtered.summary.block,
    blocked_reasons: filtered.summary.blocked_reasons || {},
    drafts: applyResults.filter(a => a.cover_letter_draft).length,
    sent: 0,
    sources: bySource,
    sources_incomplete: ledger.sources.filter(s => ['partial', 'unavailable', 'not_checked'].includes(s.status)).map(s => s.source_id),
    elapsed_seconds: Math.round((now - new Date(state.created_at)) / 1000),
  };
}

// Weekly / monthly view over completed and partial runs.
export function aggregateMetrics(dataDir, { now = new Date(), days = 7 } = {}) {
  const dir = runsDir(dataDir);
  const from = new Date(now - days * 864e5);
  const runs = (existsSync(dir) ? readdirSync(dir) : [])
    .filter(id => existsSync(statePath(join(dir, id))))
    .map(id => readJson(statePath(join(dir, id))))
    .filter(s => s.metrics && new Date(s.created_at) >= from && new Date(s.created_at) <= now);
  const sum = key => runs.reduce((n, s) => n + (s.metrics[key] || 0), 0);
  const sources = {};
  const reasons = {};
  for (const s of runs) {
    for (const [id, m] of Object.entries(s.metrics.sources)) {
      const t = sources[id] ||= { runs: 0, opportunities: 0, pass: 0, needs_review: 0, block: 0, incomplete_runs: 0 };
      t.runs++; t.opportunities += m.opportunities; t.pass += m.pass; t.needs_review += m.needs_review; t.block += m.block;
      if (s.metrics.sources_incomplete.includes(id)) t.incomplete_runs++;
    }
    for (const [k, n] of Object.entries(s.metrics.blocked_reasons)) reasons[k] = (reasons[k] || 0) + n;
  }
  const raw = sum('raw');
  return {
    from: from.toISOString(), to: now.toISOString(), runs: runs.length,
    runs_by_status: count(runs, s => s.status),
    raw, opportunities: sum('opportunities'), pass: sum('pass'), needs_review: sum('needs_review'), block: sum('block'),
    duplicate_share: raw ? +(sum('duplicates') / raw).toFixed(3) : null,
    avg_elapsed_seconds: runs.length ? Math.round(sum('elapsed_seconds') / runs.length) : null,
    top_blocked_reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 10),
    sources,
    note: 'opportunities are counted once per run for their representative source; the same vacancy in several runs is counted in each run',
  };
}

// Markdown row for job-searcher-data/run-journal.md, derived only from structured run data.
export function journalEntry({ state, ledger, metrics, profile, timeZone = 'UTC' }) {
  const fmt = iso => new Intl.DateTimeFormat('ru-RU', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
  const nextFull = profile.last_full_discovery_date && profile.discovery_interval_days
    ? new Date(new Date(profile.last_full_discovery_date).getTime() + profile.discovery_interval_days * 864e5).toISOString().slice(0, 10) : '—';
  const rows = [
    ['Запуск', `${state.run_id} (${state.status})`],
    ['Старт – конец', `${fmt(state.created_at)} – ${fmt(state.updated_at)} (${timeZone}), ${Math.round(metrics.elapsed_seconds / 60)} мин`],
    ['Реестр источников', ledger.sources.map(s => `${s.name}: ${STATUS_RU[s.status]}${s.found != null ? `, найдено ${s.found}` : ''}${s.reason ? ` (${s.reason})` : ''}`).join('; ') || '—'],
    ['По площадкам', Object.entries(metrics.sources).map(([id, m]) => `${id}: ${m.opportunities} уник., ${m.pass} подходят, ${m.needs_review} на проверку, ${m.block} блок.`).join('; ') || '—'],
    ['Воронка', `сырых ${metrics.raw} → отклонено ${metrics.rejected} → уникальных ${metrics.opportunities} (дублей ${metrics.duplicates}, возможных дублей ${metrics.possible_duplicate_pairs})`],
    ['Действия', `Stage 1: отправлено 0; черновиков ${metrics.drafts}; ручных ${metrics.pass + metrics.needs_review}`],
    ['Итоги', `подходят ${metrics.pass}; на проверку ${metrics.needs_review}; заблокировано ${metrics.block}`],
    ['Ошибки / блокировки', state.errors.map(e => `${e.phase}: ${e.error}`).join('; ') || '—'],
    ['Неполные источники', metrics.sources_incomplete.join(', ') || '—'],
    ['Следующая полная проверка', nextFull],
  ];
  return [`### ${state.run_id}`, '', '| Поле | Значение |', '|---|---|', ...rows.map(([k, v]) => `| ${k} | ${String(v).replace(/\|/g, '\\|')} |`), ''].join('\n');
}
