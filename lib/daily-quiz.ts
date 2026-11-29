/**
 * Helpers for daily quiz generation in Asia/Kolkata timezone.
 */

/**
 * Returns date details and exact boundary timestamps for Asia/Kolkata (UTC+5:30).
 */
export function getKolkataDate(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  dateString: string;
  startOfDay: Date;
  endOfDay: Date;
} {
  const KOLKATA_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
  const kolkataTime = new Date(date.getTime() + KOLKATA_OFFSET_MS);

  const year = kolkataTime.getUTCFullYear();
  const month = kolkataTime.getUTCMonth() + 1;
  const day = kolkataTime.getUTCDate();

  const pad = (n: number) => String(n).padStart(2, "0");
  const dateString = `${year}-${pad(month)}-${pad(day)}`;

  const startOfDay = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - KOLKATA_OFFSET_MS);
  const endOfDay = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - KOLKATA_OFFSET_MS);

  return { year, month, day, dateString, startOfDay, endOfDay };
}

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return hash >>> 0;
}

/**
 * Deterministic pseudo-random shuffle seeded by a string (e.g. "YYYY-MM-DD").
 */
export function dateSeededShuffle<T>(items: T[], seedStr: string): T[] {
  let s = hashString(seedStr) || 123456789;
  const nextRandom = () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
