import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVacancy } from '../scripts/normalize.js';
import { dedupVacancies } from '../scripts/dedup.js';
import { evaluate, precheck } from '../scripts/filter.js';
import { assessmentHash, indexAssessments } from '../scripts/assessment.js';
import { SEARCH_CASES } from './fixtures/search-cases.js';

const now = new Date('2026-12-10T12:00Z');
function sample({ raw, text, profile, assessment }) {
  const p = { job_title: 'Системный аналитик', work_format: ['remote'], geo_exclusions: ['RU-only'], user_blockers_tech: ['SAP'], ...profile };
  const v = normalizeVacancy({ platform: 'hh', url: 'https://hh.ru/vacancy/1', title: p.job_title, page_status: 'ok',
    response_route: 'page', work_format: 'remote', published_at: '2026-12-09', full_description: text, ...raw }, { now });
  const o = dedupVacancies([v], p.history).opportunities[0];
  const role = assessment.role || 'match';
  const a = { opportunity_id: o.opportunity_id, input_hash: assessmentHash(o,p), role,
    requirements: assessment.requirements || 'match', summary: 'Оценка требований',
    evidence: [{ snapshot_id: v.id, criterion: 'role', classification: role, quote: text?.trim() || v.title },
      { snapshot_id: v.id, criterion: 'requirements', classification: assessment.requirements || 'match', quote: text?.trim() || v.title }] };
  if (assessment.language) a.evidence.push({ snapshot_id: v.id, criterion: 'language', classification: 'primary', term: assessment.language, quote: text });
  const index = indexAssessments({ schema_version: 1, assessments: [a] }, [o]);
  return { o, p, a: index.get(o.opportunity_id) };
}

for (const [i, tc] of SEARCH_CASES.entries()) {
  test('label ' + (i+1) + ' ' + tc.group + ' → ' + tc.expected, () => {
    const { o, p, a } = sample(tc);
    if (tc.expected !== 'block') assert.equal(precheck(o, p, now), false);
    const result = evaluate(o, p, now, a);
    assert.equal(result.decision, tc.expected, JSON.stringify(result));
  });
}

test('changing profile or contents invalidates an assessment', () => {
  const { o, p, a } = sample(SEARCH_CASES[0]);
  assert.equal(evaluate(o, p, now).decision, 'needs_review');
  assert.equal(evaluate(o, { ...p, skills: ['Scala'] }, now, a).decision, 'needs_review');
  o.snapshots[0].description += ' new requirement';
  assert.ok(evaluate(o, p, now, a).review_reasons.includes('assessment-stale'));
});

test('missing and unrelated evidence does not block an opportunity', () => {
  const { o, p, a } = sample(SEARCH_CASES[0]);
  for (const quote of ['', 'not present']) {
    const evidence = [{ ...a.evidence[0], classification: 'mismatch', quote }];
    assert.equal(evaluate(o, p, now, { ...a, role: 'mismatch', evidence }).decision, 'needs_review');
  }
});

test('a second snapshot can close a vacancy', () => {
  const { o, p } = sample(SEARCH_CASES[0]);
  o.snapshots.push({ ...o.snapshots[0], availability: { closed_signal: true, page_status: 'ok' } });
  assert.equal(evaluate(o, p, now).blocked_reason, 'freshness-closed');
});

test('role and requirements each need body evidence, required skills need confirmation', () => {
  const { o, p, a } = sample({ text: 'Ищем аналитика со знанием Kafka', assessment: {} });
  const [role, requirements] = a.evidence;
  for (const evidence of [[role], [{ ...role, classification: 'mismatch', quote: o.title }, requirements],
    [role, { ...requirements, quote: 'а' }]]) {
    assert.equal(evaluate(o, p, now, { ...a, role: evidence[0].classification, evidence }).decision, 'needs_review');
  }
  a.evidence.push({ ...role, criterion: 'skill', term: 'Kafka', classification: 'required' });
  assert.ok(evaluate(o, p, now, a).review_reasons.includes('skill-unconfirmed:Kafka'));
  p.skills = ['Kafka'];
  assert.equal(evaluate(o, p, now, { ...a, input_hash: assessmentHash(o, p) }).decision, 'pass');
});

test('a skill phrase can cite its exact profile form without changing the body quote', () => {
  const { o, p, a } = sample({ text: 'Опыт сбора требований и проектирования API', assessment: {},
    profile: { skills: ['сбор требований', 'проектирование API', 'SQL'] } });
  for (const [term, profile_term] of [['сбора требований', 'сбор требований'], ['проектирования API', 'проектирование API']]) {
    a.evidence.push({ ...a.evidence[0], criterion: 'skill', classification: 'required', term, profile_term });
  }
  indexAssessments({ schema_version: 1, assessments: [a] }, [o]);
  assert.equal(evaluate(o, p, now, a).decision, 'pass');
  for (const bad of ['SQL', 'придуманный навык']) {
    a.evidence.at(-1).profile_term = bad;
    assert.equal(evaluate(o, p, now, a).decision, 'needs_review');
  }
});

test('a repeated origin check with unchanged facts does not invalidate the assessment', () => {
  const { o, p, a } = sample({ text: 'Системный анализ и SQL', raw: { origin: { url: 'https://example.org/job', page_status: 'ok' } }, assessment: {} });
  o.snapshots[0].origin.verified_at = now.toISOString();
  assert.equal(assessmentHash(o, p), a.input_hash);
  o.snapshots[0].origin.closed_signal = true;
  assert.notEqual(assessmentHash(o, p), a.input_hash);
});
