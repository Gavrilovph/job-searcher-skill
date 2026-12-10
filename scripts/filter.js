const W = s => new RegExp('(^|[^а-яёa-z0-9])(?:' + s + ')([^а-яёa-z0-9]|$)', 'i');
const esc = k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = k => new RegExp('(^|[^а-яёa-z0-9])' + esc(k) + '([^а-яёa-z0-9]|$)', 'i');

export const requirementsBlock = (desc) => {
  const text = (desc || '').replace(/\r/g, '');
  const head = /^\s*(требовани[яй]|ожидани[яй]|обязанности|задачи|чем\s+предстоит\s+заниматься|что\s+нужно\s+делать|requirements|responsibilities|you\s+will|what\s+you.ll\s+do|будет\s+плюсом|желательно|nice\s+to\s+have|условия|мы\s+предлагаем|о\s+компании|бонусы)[^\n]{0,40}:?\s*$/gim;
  const marks = [...text.matchAll(head)].map(m => ({ i: m.index, name: m[1].toLowerCase() }));
  if (!marks.length) return text;
  const counts = /^(требовани|ожидани|обязанност|задачи|чем|что\s+нужно|requirements|responsibilities|you|what)/;
  let out = '';
  marks.forEach((m, k) => { if (counts.test(m.name)) out += text.slice(m.i, marks[k + 1] ? marks[k + 1].i : text.length) + '\n'; });
  return out.trim() || '';
};

export const filterFull = (name, desc, vac, profile) => {
  if (vac && vac.employment?.id === 'probation') return { pass: false, reason: 'probation-hh' };

  const titleOnly = (name || '').replace(/\s+/g, ' ').trim();
  const full = (titleOnly + ' ' + (desc || '')).replace(/\s+/g, ' ');
  const checks = [];

  if (profile.experience_level && profile.experience_level !== 'junior') {
    if (/стажировк|стажер|стажёр|стажёром|ученик|ищем\s+стаж/i.test(titleOnly)) return { pass: false, reason: 'intern' };
    if (W('junior|intern|trainee|apprentice').test(titleOnly)) return { pass: false, reason: 'junior' };
    if (/младший\s+аналитик/i.test(titleOnly)) return { pass: false, reason: 'junior' };
  }
  checks.push('experience-level');
  for (const r of (profile.role_exclusions || [])) if (wordRe(r).test(titleOnly)) return { pass: false, reason: 'role-excluded:' + r };
  checks.push('role-exclusions');

  const roles = (profile.keywords || []).concat(profile.job_title ? [profile.job_title] : []).map(esc).join('|');
  if (roles && !new RegExp(roles, 'i').test(titleOnly)) return { pass: false, reason: 'role-mismatch' };
  checks.push('role-match');

  if ((profile.geo_exclusions || []).some(g => /^ru-only$/i.test(g)) &&
      /удалённо\s+по\s+Росси|удаленно\s+по\s+Росси|удалённо\s+по\s+РФ|удаленно\s+по\s+РФ|на\s+территории\s+РФ|на\s+территории\s+России|работ[а-яё]*\s+в\s+РФ|только\s+в\s+РФ|только\s+в\s+России|резидент[а-яё]*\s+РФ|только\s+для\s+граждан\s+РФ|только\s+граждан[а-яё]*\s+РФ/i.test(full))
    return { pass: false, reason: 'RU-only' };
  checks.push('geo-exclusions');

  const globalB = profile.user_blockers_global || profile.user_blockers || [];
  for (const b of globalB) if (wordRe(b).test(full)) return { pass: false, reason: 'blocker-global:' + b };
  checks.push('blockers-global');

  const req = requirementsBlock(desc);
  const reqFull = titleOnly + (req ? ' ' + req : '');
  for (const b of (profile.user_blockers_tech || [])) if (wordRe(b).test(reqFull)) return { pass: false, reason: 'blocker-tech:' + b };
  checks.push('blockers-tech');

  return { pass: true, checks };
};
