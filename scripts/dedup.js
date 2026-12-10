export const normText = s => (s || '').toLowerCase().replace(/[«»""''\-–—\/\\|]/g, ' ').replace(/\s+/g, ' ').trim();

export const normCompany = s => normText(s)
  .replace(/\b(ооо|оао|зао|пао|ао|нко|ип|inc\.?|ltd\.?|llc\.?|gmbh|s\.?a\.?|b\.?v\.?|corp\.?)\b/gi, '')
  .replace(/\s+/g, ' ').trim();

export const normUrl = u => {
  if (!u) return '';
  try {
    const p = new URL(u.startsWith('http') ? u : 'https://' + u);
    return (p.hostname.replace(/^www\./, '') + p.pathname).replace(/\/$/, '').toLowerCase();
  } catch { return (u || '').toLowerCase().trim(); }
};

export const trigramSim = (a, b) => {
  if (!a || !b) return 0;
  const tri = s => { const t = new Set(); for (let i = 0; i < s.length - 2; i++) t.add(s.slice(i, i + 3)); return t; };
  const ta = tri(a), tb = tri(b);
  let inter = 0;
  ta.forEach(g => { if (tb.has(g)) inter++; });
  return (2 * inter) / (ta.size + tb.size || 1);
};

export const vacancyFingerprint = (a, b) => {
  const signals = [];
  let score = 0;
  if (a.id && b.id && a.id === b.id) return { score: 100, signals: ['exact-id'] };

  const normA_url = normUrl(a.url);
  const normB_url = normUrl(b.url);
  if (normA_url && normB_url && normA_url === normB_url) {
    signals.push('exact-url');
    score += 90;
  } else if (normA_url && normB_url) {
    const canon = u => u.split('?')[0];
    if (canon(normA_url) === canon(normB_url)) { signals.push('canonical-url'); score += 80; }
  }

  const compA = normCompany(a.company), compB = normCompany(b.company);
  const titleA = normText(a.title), titleB = normText(b.title);
  if (compA && compB && compA === compB) {
    if (titleA && titleB && titleA === titleB) { signals.push('exact-company-title'); score += 60; }
    else if (titleA && titleB) {
      const sim = trigramSim(titleA, titleB);
      if (sim >= 0.85) { signals.push('company-match+title-sim:' + sim.toFixed(2)); score += 50; }
    }
  }
  if (score === 0) return { score: 0, signals: ['distinct'] };

  if (a.location && b.location) {
    const locA = normText(a.location), locB = normText(b.location);
    if (locA && locB && locA === locB) { signals.push('location-match'); score += 10; }
  }
  if (a.posted_date && b.posted_date) {
    const diff = Math.abs(new Date(a.posted_date) - new Date(b.posted_date)) / 86400000;
    if (diff <= 7) { signals.push('date-within-7d'); score += 5; }
  }
  if (a.salary_min != null && b.salary_min != null && a.salary_min > 0 && b.salary_min > 0) {
    const ratio = Math.abs(a.salary_min - b.salary_min) / Math.max(a.salary_min, b.salary_min);
    if (ratio <= 0.1) { signals.push('salary-match'); score += 5; }
  }
  return { score, signals };
};

const seenEntry = v => ({ platform: v.platform, url: v.url, id: v.id, posted_date: v.posted_date, source_channel: v.source_channel || null, tg_message_link: v.tg_message_link || null });

export const mergeVacancies = (canonical, duplicate) => {
  const seen_in = [...(canonical.seen_in || [seenEntry(canonical)])];
  seen_in.push(seenEntry(duplicate));
  const dates = seen_in.map(s => s.posted_date).filter(Boolean).sort();
  return { ...canonical, seen_in, posted_date: dates[0] || canonical.posted_date, dedup_confidence: 'confident', dedup_flag: null };
};

export const dedupVacancies = (raw, history) => {
  const result = [], usedIdx = new Set();
  for (let i = 0; i < raw.length; i++) {
    if (usedIdx.has(i)) continue;
    let canonical = { ...raw[i] };
    if (!canonical.seen_in) canonical.seen_in = [seenEntry(canonical)];
    for (let j = i + 1; j < raw.length; j++) {
      if (usedIdx.has(j)) continue;
      const fp = vacancyFingerprint(canonical, raw[j]);
      if (fp.score >= 70) { canonical = mergeVacancies(canonical, raw[j]); usedIdx.add(j); }
      else if (fp.score >= 50) {
        canonical = mergeVacancies(canonical, raw[j]);
        canonical.dedup_confidence = 'probable';
        canonical.dedup_flag = 'probable';
        canonical.dedup_signals = fp.signals;
        usedIdx.add(j);
      }
    }
    for (const h of (history || [])) {
      const fp = vacancyFingerprint(canonical, h);
      if (fp.score >= 70) { canonical.seen_before = true; canonical.seen_before_id = h.id; break; }
    }
    result.push(canonical);
  }
  return result;
};
