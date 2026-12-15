/** Calendar-date helpers. A "local date" is a YYYY-MM-DD string in the user's own time zone. */

export type LocalDate = string;

const RE = /^\d{4}-\d{2}-\d{2}$/;

export function isLocalDate(s: unknown): s is LocalDate {
  if (typeof s !== 'string' || !RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** The calendar date at `when` in the given IANA time zone. Falls back to UTC for an unknown zone. */
export function toLocalDate(when: Date, timeZone: string): LocalDate {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(when);
  } catch {
    return when.toISOString().slice(0, 10);
  }
}

/** Minutes after local midnight at `when` in the given time zone. */
export function localMinutes(when: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(when);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    return h * 60 + m;
  } catch {
    return when.getUTCHours() * 60 + when.getUTCMinutes();
  }
}

/**
 * The canonical IANA name for a time zone ("america/chicago" and "US/Central" both give "America/Chicago"), or null
 * when it is not an IANA zone. Fixed-offset strings such as "+05:00" are not zones and are refused. The set of names
 * this can return is the IANA list, so anything keyed by it stays small whatever a client sends.
 */
export function canonicalTimeZone(tz: unknown): string | null {
  if (typeof tz !== 'string' || !tz || tz.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(tz)) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

export function isValidTimeZone(tz: unknown): tz is string {
  return canonicalTimeZone(tz) !== null;
}

/** The UTC calendar date at `when`. Used where a day must not depend on anything the client can set. */
export function utcDate(when: Date = new Date()): LocalDate {
  return when.toISOString().slice(0, 10);
}

const utc = (d: LocalDate) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));

export function addDays(d: LocalDate, n: number): LocalDate {
  return new Date(utc(d) + n * 86_400_000).toISOString().slice(0, 10);
}

/** b - a in whole days. */
export function diffDays(a: LocalDate, b: LocalDate): number {
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(d: LocalDate): number {
  return (new Date(utc(d)).getUTCDay() + 6) % 7;
}

/** The Monday on or before the date. */
export function weekStart(d: LocalDate): LocalDate {
  return addDays(d, -weekdayIndex(d));
}

export function formatDuration(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 1) return '<1 min';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} hr ${r} min` : `${h} hr`;
}
