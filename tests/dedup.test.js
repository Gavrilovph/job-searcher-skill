import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupVacancies, vacancyFingerprint, normCompany } from '../scripts/dedup.js';

const makeRaw = (o = {}) => ({
  id: 'hh_100', platform: 'hh.ru', title: 'Системный аналитик', company: 'Acme Ltd',
  url: 'https://hh.ru/vacancy/100', location: 'Удалённо', posted_date: '2026-11-18T10:00:00Z',
  salary_min: null, source_channel: null, tg_message_link: null, ...o,
});

test('T-53 same vacancy on two platforms merges with seen_in[2]', () => {
  const a = makeRaw({ id: 'hh_200', url: 'https://hh.ru/vacancy/200', company: 'Яндекс' });
  const b = makeRaw({ id: 'gm_200', platform: 'getmatch', url: 'https://getmatch.ru/vacancies/200', company: 'Яндекс', posted_date: '2026-11-18T11:00:00Z' });
  const r = dedupVacancies([a, b], []);
  assert.equal(r.length, 1);
  assert.equal(r[0].seen_in.length, 2);
  assert.equal(r[0].dedup_confidence, 'confident');
});

test('T-54 tracking params do not break URL match', () => {
  const fp = vacancyFingerprint(makeRaw({ id: 'hh_300', url: 'https://hh.ru/vacancy/300' }), makeRaw({ id: 'hh_300b', url: 'https://hh.ru/vacancy/300?from=recommend&hhtmFrom=main' }));
  assert.ok(fp.score >= 80, 'score=' + fp.score);
});

test('T-55 history match marks seen_before and keeps the vacancy', () => {
  const r = dedupVacancies([makeRaw({ id: 'hh_400', url: 'https://hh.ru/vacancy/400', company: 'Mail.ru' })], [{ id: 'hh_400', url: 'https://hh.ru/vacancy/400', company: 'Mail.ru', title: 'Системный аналитик' }]);
  assert.equal(r.length, 1);
  assert.equal(r[0].seen_before, true);
  assert.equal(r[0].seen_before_id, 'hh_400');
});

test('T-56 similar titles at one company are not a confident merge', () => {
  const a = makeRaw({ id: 'hh_500', title: 'Системный аналитик (Финтех)', company: 'Тинькофф', url: 'https://hh.ru/vacancy/500', location: 'Москва' });
  const b = makeRaw({ id: 'hh_501', title: 'Системный аналитик в команду Финтех', company: 'Тинькофф', url: 'https://hh.ru/vacancy/501', location: 'Москва' });
  const r = dedupVacancies([a, b], []);
  if (r.length === 1) assert.equal(r[0].dedup_flag, 'probable');
  else assert.equal(r.length, 2);
});

test('T-57 same title in different cities is not confident', () => {
  const a = makeRaw({ id: 'hh_600', company: 'Сбер', url: 'https://hh.ru/vacancy/600', location: 'Москва' });
  const b = makeRaw({ id: 'hh_601', company: 'Сбер', url: 'https://hh.ru/vacancy/601', location: 'Санкт-Петербург' });
  assert.ok(vacancyFingerprint(a, b).score < 70);
});

test('T-58 same title, different companies stay separate', () => {
  const a = makeRaw({ id: 'hh_700', company: 'Газпром', url: 'https://hh.ru/vacancy/700' });
  const b = makeRaw({ id: 'hh_701', company: 'Лукойл', url: 'https://hh.ru/vacancy/701' });
  assert.ok(vacancyFingerprint(a, b).score < 50);
  assert.equal(dedupVacancies([a, b], []).length, 2);
});

test('T-59 three distinct vacancies all survive', () => {
  const r = dedupVacancies([
    makeRaw({ id: 'hh_800', company: 'Yandex', url: 'https://hh.ru/vacancy/800' }),
    makeRaw({ id: 'hh_801', title: 'Продуктовый аналитик', company: 'VK', url: 'https://hh.ru/vacancy/801' }),
    makeRaw({ id: 'hh_802', title: 'Аналитик данных', company: 'Ozon', url: 'https://hh.ru/vacancy/802' }),
  ], []);
  assert.equal(r.length, 3);
  for (const v of r) assert.ok(v.seen_in.length >= 1);
});

// Audit P0-02 regressions.
const TODO = { todo: 'fixed in It-4' };

test('R-D1 same company/title/date, different HH ids and cities: both records kept', TODO, () => {
  const a = makeRaw({ id: 'hh_1', url: 'https://hh.ru/vacancy/1', location: 'Москва', description: 'A' });
  const b = makeRaw({ id: 'hh_2', url: 'https://hh.ru/vacancy/2', location: 'Казань', description: 'B' });
  assert.equal(dedupVacancies([a, b], []).length, 2);
});

test('R-D2 same company/title/date/city, different HH ids: not merged', TODO, () => {
  const a = makeRaw({ id: 'hh_1', url: 'https://hh.ru/vacancy/1' });
  const b = makeRaw({ id: 'hh_2', url: 'https://hh.ru/vacancy/2' });
  assert.equal(dedupVacancies([a, b], []).length, 2);
});

test('R-D3 meaningful query id is not stripped', TODO, () => {
  const fp = vacancyFingerprint(makeRaw({ id: 'x_1', company: 'A', url: 'https://example.com/jobs?id=1' }), makeRaw({ id: 'x_2', company: 'B', url: 'https://example.com/jobs?id=2' }));
  assert.equal(fp.score, 0);
});

test('R-D4 5000 USD and 5000 RUB are not a salary match', TODO, () => {
  const fp = vacancyFingerprint(makeRaw({ id: 'a', url: 'https://a.example/1', salary_min: 5000, salary_currency: 'USD' }), makeRaw({ id: 'b', url: 'https://b.example/2', salary_min: 5000, salary_currency: 'RUB' }));
  assert.ok(!fp.signals.includes('salary-match'));
});

test('R-D5 Cyrillic legal form is stripped', TODO, () => {
  assert.equal(normCompany('ООО Ромашка'), 'ромашка');
});

test('R-D6 legacy history id 123 matches hh_123 on hh', TODO, () => {
  const r = dedupVacancies([makeRaw({ id: 'hh_123', url: '' })], [{ id: '123', platform: 'hh', url: '', company: '', title: '' }]);
  assert.equal(r[0].seen_before, true);
});
