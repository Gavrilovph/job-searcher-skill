import { sha256 } from './storage.js';
import { assertValid } from './validate.js';
import { norm, termRegex } from './text.js';

// Generated timestamps and feedback history do not change the meaning of a job.
export function assessmentHash(o, profile) {
  const { history, last_run_date, last_full_discovery_date, ...settings } = profile;
  const snapshots = (o.snapshots || [o]).map(({ discovered_at, verified_at, link_cache_hit, raw, ...s }) => s);
  return sha256(JSON.stringify({ settings, snapshots }));
}

export function indexAssessments(data, opportunities) {
  const ids = new Set(opportunities.map(o => o.opportunity_id));
  const index = new Map();
  for (const a of assertValid('assessments', data).assessments) {
    if (!ids.has(a.opportunity_id) || index.has(a.opportunity_id)) throw new Error('unknown or duplicate assessment: ' + a.opportunity_id);
    index.set(a.opportunity_id, a);
  }
  return index;
}

const flat = s => norm(s).replace(/\s+/g, ' ').trim();
export function quoteVerified(d, e) {
  const q = flat(e.quote);
  if (!q || ![d.title, d.description, d.snippet].some(text => flat(text).includes(q))) return false;
  return !['tech_blocker', 'skill'].includes(e.criterion) || (!!e.term?.trim() && termRegex(e.term).test(q));
}

function allowed(e, a, p) {
  switch (e.criterion) {
    case 'role': case 'requirements': return a[e.criterion] === e.classification;
    case 'semantic_rule': return p.semantic_rules?.includes(e.term) && ['violation', 'ambiguous'].includes(e.classification);
    case 'tech_blocker': return p.user_blockers_tech?.some(t => t.toLowerCase() === e.term?.toLowerCase())
      && ['required', 'optional', 'context', 'negated', 'ambiguous'].includes(e.classification);
    case 'skill': return ['required', 'optional'].includes(e.classification);
    case 'language': return /^[a-z]{2}$/.test(e.term || '') && ['primary', 'required'].includes(e.classification);
    default: return false;
  }
}

// Bad or conflicting evidence cannot turn an uncertain assessment into a block.
export function verifyAssessment(o, profile, docs, a) {
  const invalid = reason => ({ reason, evidence: [] });
  if (!a) return invalid('assessment-missing');
  if (a.opportunity_id !== (o.opportunity_id || o.id) || a.input_hash !== assessmentHash(o, profile)) return invalid('assessment-stale');
  for (const e of a.evidence) {
    const d = docs.find(x => x.id === e.snapshot_id);
    if (!d || !allowed(e, a, profile) || !quoteVerified(d, e)) return invalid('assessment-invalid');
  }
  const role = a.evidence.find(e => e.criterion === 'role');
  if (!a.summary.trim() || (a.role !== 'unknown' && (!role || flat(role.quote).length < 2))) return invalid('assessment-invalid');
  if (a.requirements === 'match' && !a.evidence.some(e => docs.some(d =>
    d.id === e.snapshot_id && d.description && flat(d.description).includes(flat(e.quote))))) return invalid('assessment-unsubstantiated');
  return { ...a, reason: null };
}
