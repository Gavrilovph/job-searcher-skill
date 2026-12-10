import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFreshness } from '../scripts/freshness.js';

const NOW = new Date('2026-12-10T08:00:00Z');
const daysAgo = n => new Date(NOW.getTime() - n * 86400000).toISOString();
const PROFILE = { max_vacancy_age_days: 45 };

test('T-60 5 days old is fresh', () => {
  assert.equal(checkFreshness({ published_at: daysAgo(5) }, PROFILE, NOW).freshness, 'актуальна');
});

test('T-61 60 days old is stale', () => {
  assert.equal(checkFreshness({ published_at: daysAgo(60) }, PROFILE, NOW).freshness, 'вероятно устарела');
});

test('T-62 only discovered_at is unknown', () => {
  assert.equal(checkFreshness({ discovered_at: daysAgo(3) }, PROFILE, NOW).freshness, 'неизвестно');
});

test('T-63 re-discovery does not freshen an old vacancy', () => {
  const r = checkFreshness({ published_at: daysAgo(60), discovered_at: daysAgo(2) }, PROFILE, NOW);
  assert.equal(r.freshness, 'вероятно устарела');
  assert.ok(r.reason.includes('published_at'));
});

test('T-64 published_at has priority over updated_at', () => {
  const r = checkFreshness({ published_at: daysAgo(50), updated_at: daysAgo(5) }, PROFILE, NOW);
  assert.equal(r.freshness, 'вероятно устарела');
  assert.ok(r.reason.includes('published_at'));
});

test('T-65 unavailable page is not closed', () => {
  assert.notEqual(checkFreshness({ published_at: daysAgo(10), page_available: false }, PROFILE, NOW).freshness, 'закрыта');
});

test('T-66 explicit closed is closed', () => {
  assert.equal(checkFreshness({ published_at: daysAgo(10), closed: true }, PROFILE, NOW).freshness, 'закрыта');
});

test('T-67 discovered_at never substitutes published_at', () => {
  assert.equal(checkFreshness({ discovered_at: daysAgo(2), updated_at: null, verified_at: null }, PROFILE, NOW).freshness, 'неизвестно');
});

// Audit P0-03 regressions.
const TODO = { todo: 'fixed in It-3' };

test('R-T1 future published_at is not fresh', TODO, () => {
  assert.notEqual(checkFreshness({ published_at: daysAgo(-1) }, PROFILE, NOW).freshness, 'актуальна');
});

test('R-T2 only verified_at today is not fresh', TODO, () => {
  assert.notEqual(checkFreshness({ verified_at: NOW.toISOString() }, PROFILE, NOW).freshness, 'актуальна');
});

test('R-T3 Telegram threshold applies (10 days, TG 7, platforms 30)', TODO, () => {
  const r = checkFreshness({ platform: 'telegram', published_at: daysAgo(10) }, { max_vacancy_age_days: 30, telegram_vacancy_max_age_days: 7 }, NOW);
  assert.notEqual(r.freshness, 'актуальна');
});

test('R-T4 temporary unavailability of a 1-day-old vacancy is not "stale"', TODO, () => {
  assert.notEqual(checkFreshness({ published_at: daysAgo(1), page_available: false }, PROFILE, NOW).freshness, 'вероятно устарела');
});

test('R-T5 posted_date 50 days ago is not unknown', TODO, () => {
  assert.notEqual(checkFreshness({ posted_date: daysAgo(50) }, PROFILE, NOW).freshness, 'неизвестно');
});
