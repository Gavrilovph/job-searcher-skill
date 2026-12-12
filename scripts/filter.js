import { norm, termRegex, rolePhraseRegex, sections, quote, closedMarker, OPTIONAL_MARKERS, NEGATION_MARKERS, REQUIRED_MARKERS } from './text.js';
import { assessFreshness } from './freshness.js';
import { checkSalary } from './salary.js';
import { normCompany } from './dedup.js';
import { sourceIdOf } from './normalize.js';

// Every evaluation produces exactly one result per criterion, in this order.
export const MANDATORY_CRITERIA = Object.freeze(['experience', 'role', 'geo', 'work_format', 'salary', 'global_blockers', 'tech_blockers', 'freshness', 'history', 'work_permit', 'english', 'language']);

const res = (criterion, result, reason_code, extra = {}) => ({ criterion, result, reason_code, evidence: null, source_id: null, complete: true, ...extra });

// ---------- helpers ----------

// Aggregator cards may «describe» a vacancy with its card fields only («В вакансии указаны удалённая работа и Москва. Зарплата: …»).
const TEMPLATE_MIN_WORDS = 15;
const wordsOf = s => new Set(norm(s).toLowerCase().match(/\p{L}{3,}/gu) || []);
const isTemplateDescription = s => {
  const known = wordsOf(`${s.title || ''} ${s.company || ''} ${s.location || ''}`);
  return [...wordsOf(s.description)].filter(w => !known.has(w)).length < TEMPLATE_MIN_WORDS;
};

// With a profile, a mirror's template description counts as missing.
export const docsOf = (o, p) => {
  const aggregators = p ? aggregatorSources(p) : new Set();
  const descriptionOf = s => (s.description == null || (p && !s.description_from_origin && isMirror(s, aggregators) && isTemplateDescription(s)) ? null : norm(s.description));
  return (o.snapshots?.length ? o.snapshots : [o]).map(s => ({ id: s.id, title: norm(s.title), description: descriptionOf(s), snippet: s.description_snippet == null ? null : norm(s.description_snippet), evidence: s.semantic_evidence || [] }));
};

const flat = s => norm(s).toLowerCase().replace(/\s+/g, ' ');
export const quoteVerified = (d, e) => {
  const q = flat(e.quote).replace(/^…|…$/g, '');
  return q.length > 0 && flat(`${d.title}\n${d.description || ''}`).includes(q);
};

function findTerm(docs, term, { titles = true, descriptions = true } = {}) {
  const hits = [];
  for (const d of docs) {
    for (const [field, text] of [['title', titles ? d.title : null], ['description', descriptions ? d.description : null]]) {
      if (!text) continue;
      for (const m of text.matchAll(termRegex(term))) hits.push({ doc: d, field, index: m.index, text, match: m[0] });
    }
  }
  return hits;
}

// LLM evidence is accepted only if its quote really occurs in the snapshot text.
function verifiedEvidence(docs, criterion, term) {
  const out = [];
  for (const d of docs) {
    for (const e of d.evidence) {
      if (e.criterion !== criterion || norm(e.term).toLowerCase() !== norm(term).toLowerCase()) continue;
      out.push({ ...e, source_id: d.id, verified: quoteVerified(d, e) });
    }
  }
  return out;
}

function sectionAt(hit) {
  return sections(hit.text).find(s => s.start <= hit.index && hit.index < s.start + s.text.length)
    || { kind: 'unstructured', start: 0, text: hit.text };
}

// Sentence around a match (never crossing its section) and the clause right before the term (for negation).
function context(hit) {
  const t = hit.text;
  const sec = sectionAt(hit);
  const secEnd = sec.start + sec.text.length;
  let start = hit.index;
  while (start > sec.start && !/[.!?;\n]/.test(t[start - 1])) start--;
  let end = hit.index + hit.match.length;
  while (end < secEnd && !/[.!?;\n]/.test(t[end])) end++;
  const sentence = t.slice(start, end);
  const clause = t.slice(start, hit.index).split(/[,:]/).at(-1);
  return { sentence, clause };
}

const sectionKind = hit => sectionAt(hit).kind;

const isNegated = hit => hit.field !== 'title' && NEGATION_MARKERS.test(context(hit).clause);

// Classifies one occurrence of a tech term: required | optional | negated | context | ambiguous.
function classifyOccurrence(hit) {
  if (hit.field === 'title') return 'required';
  const { sentence } = context(hit);
  if (OPTIONAL_MARKERS.test(sentence)) return 'optional';
  if (isNegated(hit)) return 'negated';
  const kind = sectionKind(hit);
  if (kind === 'optional') return 'optional';
  if (kind === 'context') return 'context';
  if (kind === 'requirements') return 'required';
  return REQUIRED_MARKERS.test(sentence) ? 'required' : 'ambiguous';
}

// ---------- criteria ----------

const LEVEL_RANK = { intern: 0, junior: 1, mid: 2, senior: 3, lead: 4 };
const LEAD_TITLE = /(?<![\p{L}\p{N}])(lead|team\s*lead|tech\s*lead|тимлид|техлид|principal|staff\s+engineer|ведущ\p{L}*)(?![\p{L}\p{N}])/iu;
const SENIOR_TITLE = /(?<![\p{L}\p{N}])(senior|sr\.?|сеньор|синьор|старш\p{L}*)(?![\p{L}\p{N}])/iu;
const titleLevel = title => (LEAD_TITLE.test(title) ? 'lead' : SENIOR_TITLE.test(title) ? 'senior' : null);

function experience(o, p, docs) {
  if (o.requirements?.employment_type === 'probation') return res('experience', 'block', 'probation-hh', { source_id: o.id });
  if (p.experience_level && p.experience_level !== 'junior') {
    for (const d of docs) {
      if (/стажировк|стажер|стажером|ученик|ищем\s+стаж/iu.test(d.title)) return res('experience', 'block', 'intern', { evidence: d.title, source_id: d.id });
      if (/(?<![\p{L}\p{N}])(junior|intern|trainee|apprentice|джун|джуниор)(?![\p{L}\p{N}])|младш\p{L}*\s+аналитик/iu.test(d.title)) return res('experience', 'block', 'junior', { evidence: d.title, source_id: d.id });
    }
  }
  // Two or more grades above the profile (junior → senior, mid → lead) is out of reach.
  const profileRank = LEVEL_RANK[p.experience_level];
  if (profileRank != null) {
    for (const s of o.snapshots?.length ? o.snapshots : [o]) {
      const level = s.requirements?.seniority;
      if (LEVEL_RANK[level] - profileRank >= 2) return res('experience', 'block', 'seniority-above-profile', { evidence: `seniority: ${level}`, source_id: s.id });
    }
    for (const d of docs) {
      const level = d.title && titleLevel(d.title);
      if (level && LEVEL_RANK[level] - profileRank >= 2) return res('experience', 'block', 'seniority-above-profile', { evidence: d.title, source_id: d.id });
    }
  }
  if (p.experience_years != null) {
    const required = o.requirements?.experience_years_min;
    if (required != null && required > p.experience_years) return res('experience', 'review', 'experience-above-profile', { evidence: `required ${required}+ years, profile ${p.experience_years}`, source_id: o.id });
  }
  return res('experience', p.experience_level || p.experience_years != null ? 'pass' : 'skip', p.experience_level || p.experience_years != null ? 'experience-ok' : 'experience-not-configured');
}

function role(o, p, docs) {
  for (const r of p.role_exclusions || []) {
    for (const d of docs) if (d.title && termRegex(r).test(d.title)) return res('role', 'block', 'role-excluded:' + r, { evidence: d.title, source_id: d.id });
  }
  const phrases = [...(p.keywords || []), ...(p.job_title ? [p.job_title] : []), ...(p.role_aliases || [])];
  if (!phrases.length) return res('role', 'skip', 'role-not-configured');
  const regs = phrases.map(rolePhraseRegex);
  for (const d of docs) if (d.title && regs.some(r => r.test(d.title))) return res('role', 'pass', 'role-match', { evidence: d.title, source_id: d.id });
  // Posts without a title: the role may be named in the text; this is not proof, so review.
  const untitled = docs.filter(d => !d.title);
  for (const d of untitled) {
    const head = (d.description || '').slice(0, 500);
    const r = regs.find(x => x.test(head));
    if (r) return res('role', 'review', 'role-inferred-from-text', { evidence: quote(head, head.search(r), 30), source_id: d.id });
  }
  if (untitled.length === docs.length) return res('role', 'review', 'role-unknown-no-title', { complete: false });
  return res('role', 'block', 'role-mismatch', { evidence: docs.find(d => d.title)?.title || null });
}

const RU_ONLY = /удал[её]нн?(?:о|ая\s+работа)\s+(?:по|из|в)\s+(?:Росси|РФ)|на\s+территории\s+(?:РФ|России|Российской)|работ\p{L}*\s+в\s+РФ|только\s+(?:в|из|по)\s+(?:РФ|России)|резидент\p{L}*\s+(?:РФ|России)|только\s+для\s+граждан\s+(?:РФ|России)|только\s+граждан\p{L}*\s+(?:РФ|России)|(?<![\p{L}])РФ\s*\/\s*РБ|удал[её]нка\s*[·•|,]\s*Росси/giu;
const NEGATED_BEFORE = /(?:не|not\s+only|не\s+только|кроме|except)\s*$/iu;

const COUNTRY_ALIASES = {
  RU: ['россия', 'россии', 'рф', 'russia', 'russian federation'],
  US: ['сша', 'united states', 'америка', { cs: 'USA' }, { cs: 'US' }, { cs: 'U.S.' }],
  BY: ['беларусь', 'белоруссия', 'рб', 'belarus'],
  KZ: ['казахстан', 'kazakhstan'],
  AM: ['армения', 'armenia'],
  GE: ['грузия', 'georgia'],
  UZ: ['узбекистан', 'uzbekistan'],
  RS: ['сербия', 'serbia'],
  DE: ['германия', 'germany'],
  GB: ['великобритания', 'united kingdom', { cs: 'UK' }],
  CY: ['кипр', 'cyprus'],
  TR: ['турция', 'turkey', 'türkiye'],
  AE: ['оаэ', 'uae', 'united arab emirates', 'дубай', 'dubai'],
};
const countryCode = token => {
  const t = String(token).trim();
  if (COUNTRY_ALIASES[t.toUpperCase()]) return t.toUpperCase();
  const lower = t.toLowerCase();
  return Object.keys(COUNTRY_ALIASES).find(c => COUNTRY_ALIASES[c].some(a => (typeof a === 'string' ? a === lower : a.cs === t))) || t.toUpperCase();
};
const aliasRegexes = code => (COUNTRY_ALIASES[code] || [code]).map(a => (typeof a === 'string'
  ? termRegex(a)
  : new RegExp(`(?<![\\p{L}\\p{N}])${a.cs.replace(/\./g, '\\.')}(?![\\p{L}\\p{N}])`, 'gu')));
const mentions = (text, code) => !!text && aliasRegexes(code).some(r => { r.lastIndex = 0; return r.test(text); });

function geo(o, p, docs) {
  const excl = p.geo_exclusions || [];
  const incl = Array.isArray(p.geo_inclusions) ? p.geo_inclusions : [];
  if (!excl.length && !incl.length) return res('geo', 'skip', 'geo-not-configured');
  const countries = (o.countries || []).map(countryCode);
  const officeLike = o.work_format === 'office' || o.work_format === 'hybrid';

  if (excl.some(g => /^ru-only$/i.test(g))) {
    for (const d of docs) {
      // The listing card often states the geo («удалённо по РФ») that the full page omits.
      const text = `${d.title}\n${d.snippet || ''}\n${d.description || ''}`;
      for (const m of text.matchAll(RU_ONLY)) {
        if (NEGATED_BEFORE.test(text.slice(Math.max(0, m.index - 20), m.index))) continue;
        return res('geo', 'block', 'RU-only', { evidence: quote(text, m.index, m[0].length), source_id: d.id });
      }
    }
  }
  for (const token of excl.filter(g => !/^ru-only$/i.test(g))) {
    const code = countryCode(token);
    if (countries.length && countries.every(c => c === code)) return res('geo', 'block', 'geo-excluded:' + token, { evidence: countries.join(', '), source_id: o.id });
    if (officeLike && (mentions(o.location, code) || docs.some(d => mentions(d.description, code)))) return res('geo', 'block', 'geo-excluded:' + token, { evidence: o.location || `${o.work_format} + ${token}`, source_id: o.id });
  }
  if (incl.length) {
    const codes = incl.map(countryCode);
    if (countries.length) {
      return countries.some(c => codes.includes(c))
        ? res('geo', 'pass', 'geo-included', { evidence: countries.join(', ') })
        : res('geo', 'block', 'geo-not-included', { evidence: countries.join(', '), source_id: o.id });
    }
    const worldwide = docs.find(d => /worldwide|anywhere|из\s+любой\s+(?:точки|страны)|любой\s+стран/iu.test(d.description || ''));
    if (worldwide) return res('geo', 'pass', 'geo-worldwide', { source_id: worldwide.id });
    return res('geo', 'review', 'eligible_countries_unknown', { complete: false, evidence: o.location || null });
  }
  return res('geo', 'pass', 'geo-no-exclusion-found');
}

const detectFormat = text => {
  const remote = /удал[её]нн?|remote|из\s+любой\s+точки|work\s+from\s+anywhere/iu.test(text);
  const office = /(?<![\p{L}])офис|office|on-?site|в\s+офисе/iu.test(text);
  const hybrid = /гибрид|hybrid/iu.test(text);
  if (hybrid) return 'hybrid';
  if (remote && !office) return 'remote';
  if (office && !remote) return 'office';
  return remote && office ? 'mixed' : 'unknown';
};

function workFormat(o, p, docs) {
  const allowed = p.work_format || [];
  if (!allowed.length) return res('work_format', 'skip', 'work-format-not-configured');
  let f = o.work_format, basis = 'field';
  if (f === 'unknown') { f = detectFormat(docs.map(d => `${d.title}\n${d.description || ''}`).join('\n')); basis = 'text'; }
  if (f === 'unknown') return res('work_format', 'review', 'format-not-stated', { complete: false });
  if (f === 'mixed') return res('work_format', 'review', 'format-ambiguous');
  return allowed.includes(f)
    ? res('work_format', 'pass', 'work-format-match', { evidence: `${f} (${basis})` })
    : res('work_format', 'block', 'work-format-mismatch:' + f, { evidence: `${f} (${basis})`, source_id: o.id });
}

function salary(o, p) {
  const s = checkSalary(o.salary, p);
  return res('salary', s.result, s.reason_code, { evidence: s.detail || null, source_id: o.salary ? o.id : null });
}

function globalBlockers(o, p, docs) {
  for (const e of p.employer_exclusions || []) {
    if (o.company && normCompany(o.company) === normCompany(e)) return res('global_blockers', 'block', 'employer-excluded:' + e, { evidence: o.company, source_id: o.id });
  }
  const list = p.user_blockers_global || [];
  if (!list.length && !(p.employer_exclusions || []).length) return res('global_blockers', 'skip', 'global-blockers-not-configured');
  const negatedOnly = [];
  for (const b of list) {
    const hits = findTerm(docs, b);
    const companyHit = o.company && termRegex(b).test(norm(o.company));
    if (!hits.length && !companyHit) continue;
    const real = hits.filter(h => !isNegated(h));
    if (real.length || companyHit) {
      const h = real[0];
      return res('global_blockers', 'block', 'blocker-global:' + b, { evidence: h ? quote(h.text, h.index, h.match.length) : o.company, source_id: h?.doc.id || o.id });
    }
    negatedOnly.push(b);
  }
  const incomplete = docs.every(d => d.description == null);
  if (negatedOnly.length) return res('global_blockers', 'review', 'global-blocker-negated:' + negatedOnly.join(','), { complete: !incomplete });
  return res('global_blockers', 'pass', incomplete ? 'checked-title-only' : 'no-global-blocker', { complete: !incomplete });
}

function techBlockers(o, p, docs) {
  const globals = new Set((p.user_blockers_global || []).map(s => s.toLowerCase()));
  const list = (p.user_blockers_tech || []).filter(t => !globals.has(t.toLowerCase()));
  if (!list.length) return res('tech_blockers', 'skip', 'tech-blockers-not-configured');
  if (docs.every(d => d.description == null)) {
    for (const t of list) for (const d of docs) if (d.title && termRegex(t).test(d.title)) return res('tech_blockers', 'block', 'blocker-tech:' + t, { evidence: d.title, source_id: d.id });
    return res('tech_blockers', 'review', 'description-missing', { complete: false });
  }
  const ambiguous = [];
  for (const t of list) {
    const ev = verifiedEvidence(docs, 'tech_blocker', t);
    const usable = ev.filter(e => e.verified);
    if (ev.some(e => !e.verified)) ambiguous.push({ term: t, reason: 'evidence-quote-not-found' });
    const req = usable.find(e => e.classification === 'required');
    if (req && req.confidence !== 'low') return res('tech_blockers', 'block', 'blocker-tech:' + t, { evidence: req.quote, source_id: req.source_id });
    if (req || usable.some(e => ['ambiguous', 'unknown'].includes(e.classification))) ambiguous.push({ term: t, reason: 'semantic-ambiguous' });

    const hits = findTerm(docs, t);
    const classes = hits.map(h => {
      const c = classifyOccurrence(h);
      // An annotation covers only this occurrence. Explicit requirements always win.
      if (h.field === 'title' || (c === 'required' && REQUIRED_MARKERS.test(context(h).sentence))) return { h, c };
      const note = usable.find(e => {
        if (e.source_id !== h.doc.id || !['negated', 'context', 'optional'].includes(e.classification)) return false;
        const q = norm(e.quote);
        const start = h.text.indexOf(q);
        return start >= 0 && h.text.lastIndexOf(q) === start && start <= h.index && h.index + h.match.length <= start + q.length;
      });
      return { h, c: note ? note.classification : c };
    });
    const required = classes.find(x => x.c === 'required');
    if (required) return res('tech_blockers', 'block', 'blocker-tech:' + t, { evidence: quote(required.h.text, required.h.index, required.h.match.length), source_id: required.h.doc.id });
    const amb = classes.find(x => x.c === 'ambiguous');
    if (amb) ambiguous.push({ term: t, reason: 'position-ambiguous', evidence: quote(amb.h.text, amb.h.index, amb.h.match.length), source_id: amb.h.doc.id });
  }
  if (ambiguous.length) return res('tech_blockers', 'review', 'borderline-blocker:' + ambiguous.map(a => a.term).join(','), { evidence: ambiguous[0].evidence || null, source_id: ambiguous[0].source_id || null });
  return res('tech_blockers', 'pass', 'no-required-tech-blocker');
}

// Mirrors (aggregator cards, reposts) say nothing about the vacancy itself: only an open origin page does.
const aggregatorSources = p => new Set((p.platforms || [])
  .filter(x => typeof x === 'object' && x.kind === 'aggregator')
  .map(x => sourceIdOf(x.domains?.[0] || x.url || x.name)));
const isMirror = (s, aggregators) => s.is_repost || s.is_aggregator === true || aggregators.has(s.source_id);

// null when some snapshot is an original or a mirror with an open origin; otherwise the review reason.
export function originGap(o, p) {
  const snaps = o.snapshots?.length ? o.snapshots : [o];
  const aggregators = aggregatorSources(p);
  if (snaps.some(s => !isMirror(s, aggregators))) return null;
  const found = snaps.filter(s => s.origin?.url);
  if (!found.length) return 'origin-not-found';
  if (found.some(s => s.origin.page_status === 'ok')) return null;
  return found.every(s => s.origin.page_status === 'unchecked') ? 'origin-unchecked' : 'origin-unavailable';
}

function freshness(o, p, now) {
  const f = assessFreshness({ ...o, published_at: o.published_at_earliest ?? o.published_at }, p, now);
  const extra = { evidence: f.reasons.join('; '), detail: f };
  if (f.availability_status === 'closed') return res('freshness', 'block', 'freshness-closed', extra);
  for (const s of o.snapshots?.length ? o.snapshots : [o]) {
    const closed = s.availability?.closed_signal || s.origin?.closed_signal
      ? s.origin?.evidence || s.origin?.url || s.url || 'closed' : closedMarker(s.description || '');
    if (closed) return res('freshness', 'block', 'freshness-closed', { ...extra, evidence: closed, source_id: s.id });
  }
  if (f.age_status === 'stale') return res('freshness', 'block', 'freshness-stale', extra);
  const gap = originGap(o, p);
  if (gap) return res('freshness', 'review', gap, { ...extra, complete: false });
  if (f.age_status === 'invalid') return res('freshness', 'review', 'date-invalid', extra);
  if (f.age_status === 'unknown') return res('freshness', 'review', 'publication-date-unknown', { ...extra, complete: false });
  if (f.availability_status === 'unavailable') return res('freshness', 'review', 'page-unavailable', extra);
  return res('freshness', 'pass', 'fresh', extra);
}

function history(o) {
  if (o.user_state === 'applied') return res('history', 'block', 'already-applied', { evidence: (o.seen_before_keys || []).join(', ') });
  if (o.user_state === 'dismissed') return res('history', 'block', 'dismissed-by-user', { evidence: (o.seen_before_keys || []).join(', ') });
  if (o.possible_duplicates?.length) return res('history', 'review', 'possible-duplicate', { evidence: o.possible_duplicates.map(d => d.opportunity_id).join(', ') });
  if (o.seen_before) return res('history', 'pass', 'seen-before');
  return res('history', 'pass', o.history_possible_matches?.length ? 'similar-to-history' : 'new');
}

const PERMIT_PATTERNS = [
  /(?:authori[sz]ed|eligible|right|permit(?:ted)?)\s+to\s+work\s+in\s+(?:the\s+)?([\p{L}][\p{L} .]{1,30})/giu,
  /разрешени\p{L}*\s+на\s+работу\s+в\s+([\p{L}][\p{L} ]{1,30})/giu,
  /(?:must|should)\s+(?:be\s+)?(?:based|located|reside)\s+in\s+(?:the\s+)?([\p{L}][\p{L} .]{1,30})/giu,
];

function workPermit(o, p, docs) {
  const have = (p.work_permit_countries || []).map(countryCode);
  if (!have.length) return res('work_permit', 'skip', 'work-permit-not-configured');
  const required = new Set((o.requirements?.work_permit_countries || []).map(countryCode));
  let evidence = null, source_id = null;
  for (const d of docs) for (const re of PERMIT_PATTERNS) for (const m of (d.description || '').matchAll(re)) {
    const word = m[1].trim().split(/\s+(?:and|or|и|или|,)\s+|[,.]/)[0];
    const code = countryCode(word);
    if (COUNTRY_ALIASES[code]) { required.add(code); evidence ??= quote(d.description, m.index, m[0].length); source_id ??= d.id; }
  }
  const missing = [...required].filter(c => !have.includes(c));
  return missing.length
    ? res('work_permit', 'review', 'work-permit-required:' + missing.join(','), { evidence, source_id })
    : res('work_permit', 'pass', required.size ? 'work-permit-ok' : 'no-permit-requirement-found');
}

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'native'];
const levelRank = l => LEVELS.indexOf(l === 'NATIVE' ? 'native' : l);

function english(o, p, docs) {
  if (!p.english_level) return res('english', 'skip', 'english-not-configured');
  let need = o.requirements?.english_level ? String(o.requirements.english_level).toUpperCase() : null, evidence = null, source_id = null;
  for (const d of docs) {
    const t = d.description || '';
    const m = /(?:english|английск\p{L}*)[^.\n]{0,40}?(?<![\p{L}\p{N}])(A1|A2|B1|B2|C1|C2)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(A1|A2|B1|B2|C1|C2)(?![\p{L}\p{N}])[^.\n]{0,20}?(?:english|английск)/iu.exec(t)
      || /(native|fluent|advanced|upper[\s-]?intermediate|intermediate)\s+(?:level\s+of\s+)?english|english[^.\n]{0,15}(native|fluent|advanced|upper[\s-]?intermediate)|свободн\p{L}*\s+английск/iu.exec(t);
    if (!m) continue;
    const token = (m[1] || m[2] || m[0]).toLowerCase();
    const lvl = /^(a1|a2|b1|b2|c1|c2)$/.test(token) ? token.toUpperCase() : /native/.test(token) ? 'native' : /fluent|advanced|свободн/.test(token) ? 'C1' : /upper/.test(token) ? 'B2' : 'B1';
    if (!need || levelRank(lvl) > levelRank(need)) { need = lvl; evidence = quote(t, m.index, m[0].length); source_id = d.id; }
  }
  if (!need) return res('english', 'pass', 'no-english-requirement-found');
  return levelRank(need) > levelRank(p.english_level)
    ? res('english', 'review', `english-above-profile:${need}`, { evidence, source_id })
    : res('english', 'pass', 'english-ok', { evidence, source_id });
}

// Latin-script languages are told apart by function words; tech terms are never in these lists.
const STOPWORDS = Object.fromEntries(Object.entries({
  en: 'the and with for you we our your are will to of is be this that from have or on',
  de: 'der die das und mit für wir sie ist ein eine zu von auf bei dich deine ihre oder nicht auch über sind werden',
  fr: 'le la les et des une pour avec nous vous est dans sur du au vos votre notre',
  es: 'el los las con para una del que por somos nuestro nuestra como',
  pt: 'os com para uma do da dos das que em você nosso nossa não',
  it: 'il gli della delle con per una che sono nostro nostra di è',
  nl: 'het een met voor wij jij je van op zijn ons onze niet',
  pl: 'się jest oraz dla nie jako przez który będzie na',
  tr: 've bir ile için bu olarak olan çok',
}).map(([lang, words]) => [lang, new Set(words.split(' '))]));

const SCRIPTS = {
  ar: /\p{Script=Arabic}/gu, he: /\p{Script=Hebrew}/gu, zh: /\p{Script=Han}/gu, ja: /[\p{Script=Hiragana}\p{Script=Katakana}]/gu,
  ko: /\p{Script=Hangul}/gu, hy: /\p{Script=Armenian}/gu, ka: /\p{Script=Georgian}/gu, el: /\p{Script=Greek}/gu,
  th: /\p{Script=Thai}/gu, hi: /\p{Script=Devanagari}/gu,
};

// Share of the text per language; 'und' = Latin text without recognisable function words.
function languageShares(text) {
  const letters = (text.match(/\p{L}/gu) || []).length;
  if (letters < 40) return null;
  const count = re => (text.match(re) || []).length;
  const shares = {};
  const cyr = count(/\p{Script=Cyrillic}/gu);
  if (cyr) shares[count(/[іїєґІЇЄҐ]/gu) >= 3 ? 'uk' : 'ru'] = cyr / letters;
  for (const [lang, re] of Object.entries(SCRIPTS)) { const n = count(re); if (n) shares[lang] = n / letters; }
  const latin = count(/\p{Script=Latin}/gu) / letters;
  if (latin) {
    const words = text.toLowerCase().match(/\p{L}+/gu) || [];
    const hits = Object.fromEntries(Object.keys(STOPWORDS).map(l => [l, words.filter(w => STOPWORDS[l].has(w)).length]));
    const total = Object.values(hits).reduce((a, n) => a + n, 0);
    if (total < 3) shares.und = latin;
    else for (const [l, n] of Object.entries(hits)) if (n) shares[l] = (shares[l] || 0) + latin * n / total;
  }
  return shares;
}

const LANGUAGE_NAMES = {
  de: ['German', 'Deutsch', 'немецк'], fr: ['French', 'Français', 'французск'], es: ['Spanish', 'Español', 'испанск'],
  pt: ['Portuguese', 'Português', 'португальск'], it: ['Italian', 'Italiano', 'итальянск'], nl: ['Dutch', 'Nederlands', 'нидерландск', 'голландск'],
  pl: ['Polish', 'Polski', 'польск'], cs: ['Czech', 'чешск'], sv: ['Swedish', 'шведск'], fi: ['Finnish', 'финск'], da: ['Danish', 'датск'],
  no: ['Norwegian', 'норвежск'], tr: ['Turkish', 'турецк'], uk: ['Ukrainian', 'украинск'], he: ['Hebrew', 'иврит'], ar: ['Arabic', 'арабск'],
  zh: ['Chinese', 'Mandarin', 'китайск'], ja: ['Japanese', 'японск'], ko: ['Korean', 'корейск'], hy: ['Armenian', 'армянск'],
  en: ['English', 'английск'], ru: ['Russian', 'русск'],
};
const LEVEL_BEFORE = '(?:fluent|native|business|professional|proficient|excellent|very\\s+good|good|strong|working|full|advanced|conversational|C1|C2|B1|B2)[\\s-]+(?:level\\s+(?:of\\s+)?)?';
const LEVEL_AFTER = '[\\s-]+(?:\\(?(?:C1|C2|B1|B2)\\)?|(?:is\\s+)?(?:required|mandatory|a\\s+must|essential)|speaking|speaker|fluency|proficiency|skills)';
// English names are proper nouns: lowercase «polish» / «german» in prose is not a language.
const nameRegex = name => /^[A-Z]/.test(name) ? `(?<![\\p{L}])${name}(?![\\p{L}])` : `(?<![\\p{L}])${name}\\p{L}*`;
const RU_LEVEL = /обязател|необходим|требуется|знание|владение|свободн|уверенн|разговорн|(?<![\p{L}\p{N}])(?:B1|B2|C1|C2)(?![\p{L}\p{N}])/iu;

function requiredLanguage(text, lang, inTitle) {
  for (const name of LANGUAGE_NAMES[lang]) {
    const n = nameRegex(name);
    if (inTitle) {
      const m = new RegExp(n, 'u').exec(text);
      if (m) return m;
      continue;
    }
    const patterns = /^[A-Z]/.test(name)
      ? [`(?<![\\p{L}])${LEVEL_BEFORE}${n}`, `${n}${LEVEL_AFTER}`, `(?:fluency|proficiency)\\s+in\\s+(?:\\p{L}+\\s+and\\s+)?${n}`, `${n}-speaking`]
      : [`${n}[^.\\n]{0,25}язык|язык\\p{L}*\\s*[:\\-–—]?\\s*${n}`];
    if (lang === 'de') patterns.push('deutschkenntnisse|(?:fließend\\p{L}*|verhandlungssicher\\p{L}*|sehr\\s+gute\\p{L}*)\\s+deutsch|deutsch\\s+(?:fließend|verhandlungssicher|auf\\s+C1)');
    for (const src of patterns) {
      for (const m of text.matchAll(new RegExp(src, /^[A-Z]/.test(name) ? 'gu' : 'giu'))) {
        const hit = { text, index: m.index, match: m[0], field: 'description' };
        const { sentence } = context(hit);
        if (OPTIONAL_MARKERS.test(sentence) || sectionKind(hit) === 'optional') continue;
        if (/^[A-Z]/.test(name) || RU_LEVEL.test(sentence)) return m;
      }
    }
  }
  return null;
}

function language(o, p, docs) {
  const allowed = p.vacancy_languages || [];
  if (!allowed.length) return res('language', 'skip', 'language-not-configured');
  const foreign = Object.keys(LANGUAGE_NAMES).filter(l => !allowed.includes(l));
  for (const d of docs) {
    for (const [field, text] of [['title', d.title], ['description', d.description]]) {
      if (!text) continue;
      for (const l of foreign) {
        const m = requiredLanguage(text, l, field === 'title');
        if (m) return res('language', 'block', 'language-required:' + l, { evidence: quote(text, m.index, m[0].length), source_id: d.id });
      }
    }
  }
  const titleOnly = docs.every(d => d.description == null);
  const shares = languageShares(docs.map(d => `${d.title}\n${d.description || ''}`).join('\n'));
  if (!shares) return res('language', 'pass', titleOnly ? 'checked-title-only' : 'language-not-detected', { complete: !titleOnly });
  const [top, topShare] = Object.entries(shares).sort((a, b) => b[1] - a[1])[0];
  const allowedShare = Math.max(0, ...allowed.map(l => shares[l] || 0));
  if (top === 'und' || allowed.includes(top) || allowedShare >= topShare * 0.3) {
    return res('language', 'pass', top === 'und' && !allowedShare ? 'language-not-detected' : 'vacancy-language-ok', { evidence: top, complete: !titleOnly });
  }
  return res('language', 'block', 'vacancy-language:' + top, { evidence: docs.find(d => d.description)?.description.slice(0, 120) || docs[0].title, source_id: o.id });
}

// ---------- LLM vetoes (downgrade only) ----------

// Profile fields the LLM may apply by meaning, besides the free-text `semantic_rules`.
export const VETO_PROFILE_FIELDS = Object.freeze(['role_exclusions', 'experience_level', 'user_blockers_tech', 'user_blockers_global', 'geo_exclusions', 'work_format']);
const configured = v => (Array.isArray(v) ? v.length > 0 : v != null && v !== '');
const vetoRules = p => new Set([...(p.semantic_rules || []), ...VETO_PROFILE_FIELDS.filter(f => configured(p[f]))]);

// vetoes: [{ rule, action, quote, source_id }]. Accepted only for a profile rule and a quote found verbatim in that snapshot.
function checkVetoes(docs, p, vetoes) {
  const rules = vetoRules(p), applied = [], rejected = [];
  for (const v of vetoes) {
    const d = docs.find(x => x.id === v.source_id);
    const q = flat(v.quote).replace(/^…|…$/g, '');
    if (!rules.has(v.rule)) rejected.push({ ...v, reason: 'rule-not-in-profile' });
    else if (!d || !q || !flat(`${d.title}\n${d.description || ''}\n${d.snippet || ''}`).includes(q)) rejected.push({ ...v, reason: 'quote-not-found' });
    else applied.push(v);
  }
  return { applied, rejected };
}

// ---------- entry point ----------

// o: an opportunity from dedupVacancies() (or a normalized vacancy). p: normalized profile (scripts/profile.js).
// vetoes can only turn pass/needs_review into needs_review/block; they never lift a block.
export function evaluate(o, p, now = new Date(), vetoes = []) {
  const docs = docsOf(o, p);
  const criteria = [
    experience(o, p, docs), role(o, p, docs), geo(o, p, docs), workFormat(o, p, docs), salary(o, p),
    globalBlockers(o, p, docs), techBlockers(o, p, docs), freshness(o, p, now), history(o),
    workPermit(o, p, docs), english(o, p, docs), language(o, p, docs),
  ];
  if (!docs.some(d => d.description?.trim())) {
    const c = criteria.find(x => x.criterion === 'tech_blockers');
    if (c.result !== 'block') Object.assign(c, res('tech_blockers', 'review', 'description-missing', { complete: false }));
  }
  const blocks = criteria.filter(c => c.result === 'block');
  const reviews = criteria.filter(c => c.result === 'review' || !c.complete);
  const { applied, rejected } = checkVetoes(docs, p, vetoes);
  const vetoBlocks = blocks.length ? [] : applied.filter(v => v.action === 'block');
  const vetoReviews = blocks.length || vetoBlocks.length ? [] : applied.filter(v => v.action === 'review');
  const decision = blocks.length || vetoBlocks.length ? 'block' : reviews.length || vetoReviews.length ? 'needs_review' : 'pass';
  return {
    decision,
    blocked_reason: blocks[0]?.reason_code || (vetoBlocks.length ? 'veto:' + vetoBlocks[0].rule : null),
    review_reasons: [...reviews.map(c => c.reason_code), ...vetoReviews.map(v => 'veto:' + v.rule)],
    criteria,
    vetoes_applied: [...vetoBlocks, ...vetoReviews],
    vetoes_rejected: rejected,
    evaluated_at: now.toISOString(),
  };
}

// List-level facts only. Unknown titles, languages, skills and missing salaries
// cannot eliminate a candidate before reading the page.
export function precheck(o, p, now) {
  if (['applied', 'dismissed'].includes(o.user_state)) return true;
  if (freshness(o, p, now).result === 'block') return true;
  if (o.snapshots.some(s => (p.role_exclusions || []).some(t => termRegex(t).test(s.title)))) return true;
  if (o.snapshots.some(s => s.company && (p.employer_exclusions || []).some(e => normCompany(e) === normCompany(s.company)))) return true;
  if (p.work_format?.length && o.snapshots.every(s => s.work_format !== 'unknown' && !p.work_format.includes(s.work_format))) return true;
  return o.snapshots.every(s => s.salary && checkSalary(s.salary, p).result === 'block');
}
