export const checkFreshness = (vacancy, profile, now = new Date()) => {
  const maxAge = (profile && profile.max_vacancy_age_days) || 30;
  const daysBetween = (a, b) => {
    const msA = (a instanceof Date) ? a.getTime() : new Date(a).getTime();
    const msB = (b instanceof Date) ? b.getTime() : new Date(b).getTime();
    if (isNaN(msA) || isNaN(msB)) return null;
    return Math.floor(Math.abs(msB - msA) / 86400000);
  };

  if (vacancy.closed === true || vacancy.status === 'closed') {
    return { freshness: 'закрыта', reason: 'vacancy marked closed by employer' };
  }
  if (vacancy.page_available === false) {
    return { freshness: 'вероятно устарела', reason: 'page unavailable (closure unconfirmed)' };
  }
  const refDate = vacancy.published_at || vacancy.updated_at || vacancy.verified_at || null;
  if (!refDate) {
    return { freshness: 'неизвестно', reason: 'no date available (published_at, updated_at and verified_at all absent)' };
  }
  const age = daysBetween(refDate, now);
  if (age === null) {
    return { freshness: 'неизвестно', reason: 'date present but unparseable: ' + String(refDate) };
  }
  const src = vacancy.published_at ? 'published_at' : vacancy.updated_at ? 'updated_at' : 'verified_at';
  if (age <= maxAge) {
    return { freshness: 'актуальна', reason: `${age} days old (threshold ${maxAge}, source: ${src})` };
  }
  return { freshness: 'вероятно устарела', reason: `${age} days old (threshold ${maxAge}, source: ${src})` };
};

export const checkPendingItemFreshness = (item, profile, now = new Date()) => {
  const maxAge = (profile && profile.max_vacancy_age_days) || 45;
  const ref = item.received_date || item.noted_date || null;
  if (!ref) return { freshness: 'неизвестно', reason: 'дата не указана — возможно устарело' };
  const age = Math.floor((now.getTime() - new Date(ref).getTime()) / 86400000);
  if (isNaN(age)) return { freshness: 'неизвестно', reason: 'дата не читается: ' + String(ref) };
  if (age > maxAge) return { freshness: 'вероятно устарело', reason: `${age} дней с момента получения (порог ${maxAge})` };
  return { freshness: 'актуально', reason: `${age} дней` };
};
