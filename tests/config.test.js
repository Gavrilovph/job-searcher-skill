import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertValid } from '../scripts/validate.js';
import { sourceIdOf } from '../scripts/normalize.js';
import { DEFAULTS } from '../scripts/config.js';

const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

test('platform registry matches its schema', () => {
  assertValid('platforms', json('config/platforms.json'));
});

test('registry source ids agree with normalize.sourceIdOf for every domain', () => {
  for (const p of json('config/platforms.json').platforms) {
    for (const d of p.domains || []) assert.equal(sourceIdOf(d), p.source_id, `${d} -> ${p.source_id}`);
  }
});

test('registry never claims a verification that did not happen', () => {
  for (const p of json('config/platforms.json').platforms) assert.equal(p.last_verified, null, p.source_id);
});

test('defaults: one place, numeric settings positive', () => {
  for (const [k, v] of Object.entries(DEFAULTS)) if (typeof v === 'number') assert.ok(v > 0, k);
  for (const k of ['batch_size', 'first_run_days', 'daily_overlap_days', 'full_rescan_interval_days', 'link_check_ttl_hours', 'lock_stale_hours']) assert.ok(k in DEFAULTS, k);
});
