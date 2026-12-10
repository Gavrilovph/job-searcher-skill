import { readFileSync, writeFileSync, renameSync, existsSync, appendFileSync, mkdirSync, unlinkSync, openSync, closeSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';

// Write to a temp file in the same directory, then rename: readers never see a half-written file.
export function atomicWrite(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
export const writeJson = (path, data) => atomicWrite(path, JSON.stringify(data, null, 2) + '\n');
export const sha256 = text => createHash('sha256').update(text).digest('hex');

// Corrupt lines are reported, never silently skipped or "repaired".
export function readJsonl(path) {
  if (!existsSync(path)) return { records: [], errors: [] };
  const records = [], errors = [];
  readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    try { records.push(JSON.parse(line)); } catch (e) { errors.push({ line: i + 1, error: e.message }); }
  });
  return { records, errors };
}

export function appendJsonl(path, records) {
  if (!records.length) return 0;
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, records.map(r => JSON.stringify(r)).join('\n') + '\n');
  return records.length;
}

// Replaces one run's records (keeps the rest in order). A file with corrupt lines is never rewritten.
export function replaceRunRecords(path, runId, records) {
  const { records: all, errors } = readJsonl(path);
  if (errors.length) throw new Error(`${path}: corrupt lines ${errors.map(e => e.line).join(', ')}, not rewriting`);
  const kept = all.filter(r => r.run_id !== runId);
  if (kept.length === all.length) return appendJsonl(path, records);
  atomicWrite(path, [...kept, ...records].map(r => JSON.stringify(r) + '\n').join(''));
  return records.length;
}

export class LockError extends Error {
  constructor(message, holder) { super(message); this.name = 'LockError'; this.holder = holder; }
}

// Exclusive create (O_EXCL). A lock older than staleMs may be taken over; the previous holder is returned.
export function acquireLock(path, owner, { now = new Date(), staleMs }) {
  mkdirSync(dirname(path), { recursive: true });
  const body = JSON.stringify({ ...owner, pid: process.pid, acquired_at: now.toISOString() });
  try {
    const fd = openSync(path, 'wx');
    writeFileSync(fd, body);
    closeSync(fd);
    return { acquired: true, took_over: null };
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  const holder = readJson(path);
  if (holder.run_id === owner.run_id) return { acquired: true, took_over: null };
  if (now - new Date(holder.acquired_at) < staleMs) throw new LockError(`another run holds the lock: ${holder.run_id} since ${holder.acquired_at}`, holder);
  atomicWrite(path, body);
  return { acquired: true, took_over: holder };
}

export function releaseLock(path, runId) {
  if (!existsSync(path)) return false;
  if (readJson(path).run_id !== runId) return false;
  unlinkSync(path);
  return true;
}
