// Hand-labelled, synthetic roles. The agent's answers are replayed offline.
// Each case has an independent expected outcome and the text used as evidence.
const cases = [];
function add(group, expected, text, raw = {}, assessment = {}, profile = {}) {
  cases.push({ group, expected, text, raw, assessment, profile });
}
for (const task of ['REST', 'BPMN', 'SQL', 'API', 'UML', 'Kafka', 'ERP', 'ETL', 'XML', 'JSON']) {
  add('match', 'pass', 'Ищем системного аналитика для работы с ' + task);
}
for (const title of ['Integration specialist', 'Data specialist', 'Менеджер интеграций', 'Analyst', 'Solution consultant']) {
  add('role', 'pass', 'Ищем системного аналитика для проектирования API', { title });
}
for (const title of ['Business Analyst', 'Консультант', 'Solution Architect']) {
  add('role', 'needs_review', 'Смежные задачи проектирования и консультирования', { title }, { role: 'adjacent' });
}
for (const title of ['Повар', 'Тренер']) add('role', 'block', 'Ищем специалиста на должность ' + title, { title }, { role: 'mismatch' });
for (const text of ['Опыт с SAP обязателен', 'Требования: SAP', 'Нужно знание SAP', 'Must have: SAP', 'SAP is required. SAP is optional for another team.']) {
  add('tech', 'block', text);
}
for (const text of ['SAP будет плюсом', 'Не используем SAP', 'SAP not required', 'Без SAP', 'Желательно знание SAP']) {
  add('tech', 'pass', text);
}
add('location', 'pass', 'Удалённо не только в России');
add('location', 'block', 'Удалённо только по РФ');
add('location', 'block', 'Только офис', { work_format: 'office' });
add('location', 'needs_review', 'Можно работать в офисе или удалённо', { work_format: 'unknown' });
add('location', 'needs_review', 'Нужен English C1', {}, {}, { english_level: 'A2' });
add('location', 'needs_review', 'Требуется разрешение', { work_permit_countries_required: ['DE'] }, {}, { work_permit_countries: ['AM'] });
add('location', 'block', 'Only native German speakers', {}, { language: 'de' }, { vacancy_languages: ['ru', 'en'] });
add('location', 'needs_review', 'География не указана', {}, {}, { geo_inclusions: ['AM'] });
const text = 'Мы ищем системного аналитика для развития нашей большой платформы интеграций и проектирования интерфейсов вместе с командой инженеров в распределённой среде';
const origin = { url: 'https://example.org/1', page_status: 'ok' };
for (const mirror of [{ is_aggregator: true }, { is_repost: true }]) {
  add('origin', 'pass', text, { ...mirror, origin });
  add('origin', 'block', text, { ...mirror, origin: { ...origin, closed: true } });
  add('origin', 'needs_review', text, mirror);
  add('origin', 'needs_review', text, { ...mirror, origin: { ...origin, page_status: 'error' } });
}
add('missing', 'needs_review', null);
add('missing', 'needs_review', '  ');
add('missing', 'needs_review', text, { published_at: null });
add('missing', 'needs_review', text, { published_at: 'invalid' });
add('missing', 'needs_review', text, { page_status: 'not_found' });
add('missing', 'needs_review', text, { response_route: null });
add('missing', 'needs_review', text, {}, { requirements: 'partial' });
for (const state of ['applied', 'dismissed', 'reviewed', 'seen']) {
  add('history', ['seen', 'reviewed'].includes(state) ? 'pass' : 'block', text, {}, {}, { history: [{ id: 'hh_1', state }] });
}
add('history', 'block', text, { company: 'Excluded' }, {}, { employer_exclusions: ['Excluded'] });
add('history', 'block', text, { published_at: '2020-01-01' });
add('history', 'block', text, { closed: true });
export const SEARCH_CASES = cases;
