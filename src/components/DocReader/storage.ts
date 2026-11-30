import type {Bookmark} from './document';

const prefix = 'dive-doc-reader:v1:';
const memory = new Map<string, string>();

export function load<T>(key: string): T | undefined {
  let raw = memory.get(key);
  if (raw === undefined) {
    try { raw = window.localStorage.getItem(prefix + key) ?? undefined; } catch { /* Storage may be unavailable. */ }
  }
  if (raw !== undefined) {
    try { return JSON.parse(raw) as T; } catch { /* An invalid entry has no usable state. */ }
  }
}

export function save<T>(key: string, value: T) {
  const raw = JSON.stringify(value);
  try {
    window.localStorage.setItem(prefix + key, raw);
    memory.delete(key);
  } catch {
    memory.set(key, raw);
  }
}

export const rates = [0.75, 1, 1.25, 1.5, 1.75, 2];

export function readRate() {
  const rate = load<number>('rate');
  return typeof rate === 'number' && rates.includes(rate) ? rate : 1;
}

export function readBookmark(key: string) {
  const entry = load<Bookmark>(`bookmark:${key}`);
  if (entry && typeof entry.section === 'string' && typeof entry.fingerprint === 'string' &&
      Number.isInteger(entry.occurrence) && Number.isInteger(entry.offset)) return entry;
}

export function saveBookmark(key: string, bookmark: Bookmark) {
  save(`bookmark:${key}`, bookmark);
}
