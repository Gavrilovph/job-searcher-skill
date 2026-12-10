import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterFull } from '../scripts/filter.js';
import { FILTER_CASES } from './fixtures/filter-cases.js';
import { TEST_PROFILE } from './fixtures/profile.js';

for (const tc of FILTER_CASES) {
  test(`${tc.id} ${tc.scenario}`, () => {
    const r = filterFull(tc.title, tc.desc, { employment: { id: 'full' }, ...tc.vac }, TEST_PROFILE);
    assert.equal(r.pass, tc.expectedPass, tc.notes);
    if (tc.reason) assert.ok((r.reason || '').startsWith(tc.reason), `reason "${r.reason}" !~ "${tc.reason}"`);
    if (tc.extraCheck) assert.ok(tc.extraCheck(r), 'extra check');
  });
}

// Audit P0-04 regressions (synthetic profile from the audit).
const AUDIT_PROFILE = { job_title: 'системный аналитик', user_blockers_tech: ['SAP'], geo_exclusions: ['RU-only', 'US'], work_format: 'remote', salary_floor: 300000, salary_currency: 'RUB' };

test('R-F1 SAP only as "будет плюсом, не обязательно" is not a hard block', { todo: 'fixed in It-5' }, () => {
  const r = filterFull('Системный аналитик', 'Знание SAP будет плюсом, не обязательно.', {}, AUDIT_PROFILE);
  assert.equal(r.pass, true);
});

test('R-F2 "не только в России, можно из Армении" is not RU-only', { todo: 'fixed in It-5' }, () => {
  const r = filterFull('Системный аналитик', 'Работа не только в России, можно работать из Армении.', {}, AUDIT_PROFILE);
  assert.notEqual(r.reason, 'RU-only');
});
