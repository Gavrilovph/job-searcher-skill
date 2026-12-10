import { readFileSync } from 'node:fs';

const DEFAULTS_URL = new URL('../config/defaults.json', import.meta.url);

export const DEFAULTS = Object.freeze(JSON.parse(readFileSync(DEFAULTS_URL, 'utf8')));

// Profile value if set (not null/undefined/''), otherwise the documented default.
export function setting(profile, key) {
  const v = profile?.[key];
  return v === undefined || v === null || v === '' ? DEFAULTS[key] : v;
}
