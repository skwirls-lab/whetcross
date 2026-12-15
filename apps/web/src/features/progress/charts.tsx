/**
 * Small charts for the progress screen. One series each, so one hue (the accent) and no legend; magnitude in the
 * heat map is a single-hue light-to-dark ramp. Every mark can be hovered or focused to read its value, and each
 * chart carries a screen-reader table of the same numbers.
 */
import { useState } from 'react';
import { addDays, formatDuration, weekdayIndex, type LocalDate } from '@app/shared';
import { cx } from '@/components/ui';

export function StatTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 text-2xl font-semibold tabular-nums text-ink">{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  );
}

const RAMP = ['var(--raised)', 'color-mix(in srgb, var(--accent) 28%, var(--surface))', 'color-mix(in srgb, var(--accent) 52%, var(--surface))', 'color-mix(in srgb, var(--accent) 76%, var(--surface))', 'var(--accent)'];
const step = (seconds: number) => (seconds <= 0 ? 0 : seconds < 300 ? 1 : seconds < 900 ? 2 : seconds < 1800 ? 3 : 4);

/** A calendar of the last `weeks` weeks, Monday at the top. Darker means more time; a ring marks a grace day. */
export function HeatMap({ today, weeks, secondsByDay, activeDays, graceDays }: { today: LocalDate; weeks: number; secondsByDay: Record<string, number>; activeDays: Set<string>; graceDays: Set<string> }) {
  const [focus, setFocus] = useState<string | null>(null);
  const end = addDays(today, 6 - weekdayIndex(today));
  const start = addDays(end, -(weeks * 7 - 1));
  const cols = Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
  const describe = (d: string) => {
    const date = new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const s = secondsByDay[d] ?? 0;
    if (graceDays.has(d)) return `${date}: grace day`;
    if (s > 0) return `${date}: ${formatDuration(s)}`;
    return activeDays.has(d) ? `${date}: logged` : `${date}: nothing logged`;
  };
  const monthLabel = (col: string[], i: number) => {
    const first = col[0]!;
    const prev = i > 0 ? cols[i - 1]![0]! : null;
    return !prev || prev.slice(5, 7) !== first.slice(5, 7) ? new Date(`${first}T12:00:00`).toLocaleDateString(undefined, { month: 'short' }) : '';
  };
  return (
    <figure>
      <div className="overflow-x-auto pb-1" ref={(el) => void (el && (el.scrollLeft = el.scrollWidth))}>
        <div className="inline-flex gap-[3px]" role="img" aria-label={`Calendar of the last ${weeks} weeks. ${activeDays.size} active days in total.`}>
          {cols.map((col, i) => (
            <div key={col[0]} className="flex flex-col gap-[3px]">
              <span className="h-4 text-[10px] leading-4 text-muted">{monthLabel(col, i)}</span>
              {col.map((d) => {
                const future = d > today;
                const s = secondsByDay[d] ?? 0;
                const level = future ? 0 : s > 0 ? step(s) : activeDays.has(d) ? 1 : 0;
                return (
                  <button
                    key={d}
                    type="button"
                    tabIndex={-1}
                    aria-hidden
                    disabled={future}
                    onMouseEnter={() => setFocus(d)}
                    onFocus={() => setFocus(d)}
                    onClick={() => setFocus(d)}
                    className={cx('h-[14px] w-[14px] rounded-[3px]', future && 'opacity-30', graceDays.has(d) && 'ring-2 ring-inset ring-gold', d === today && 'outline outline-1 outline-ink/50')}
                    style={{ background: RAMP[level] }}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span aria-live="polite">{focus ? describe(focus) : 'Tap a day to see it.'}</span>
        <span className="flex items-center gap-1" aria-hidden>
          Less
          {RAMP.map((c) => (
            <span key={c} className="h-3 w-3 rounded-[3px]" style={{ background: c }} />
          ))}
          More
          <span className="ml-2 h-3 w-3 rounded-[3px] ring-2 ring-inset ring-gold" /> grace
        </span>
      </figcaption>
    </figure>
  );
}

/** Horizontal bars for a handful of named amounts, largest first, each labelled with its value. */
export function BarList({ rows, format, caption }: { rows: { label: string; value: number }[]; format: (v: number) => string; caption: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <table className="w-full border-separate border-spacing-y-1.5 text-sm">
      <caption className="sr-only">{caption}</caption>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <th scope="row" className="w-28 pr-2 text-left font-normal text-ink">{r.label}</th>
            <td className="w-full">
              <div className="h-3 rounded-r-[4px] bg-accent" style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%` }} aria-hidden />
            </td>
            <td className="whitespace-nowrap pl-2 text-right tabular-nums text-muted">{format(r.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Time by hour of day: 24 thin columns on one baseline. */
export function HourChart({ secondsByHour }: { secondsByHour: number[] }) {
  const [focus, setFocus] = useState<number | null>(null);
  const hours = Array.from({ length: 24 }, (_, h) => secondsByHour[h] ?? 0);
  const max = Math.max(1, ...hours);
  const best = hours.indexOf(Math.max(...hours));
  const label = (h: number) => new Date(2020, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });
  const total = hours.reduce((a, b) => a + b, 0);
  if (!total) return <p className="text-sm text-muted">Log a few timed entries to see when you usually read.</p>;
  return (
    <figure>
      <div className="flex h-24 items-end gap-[2px] border-b border-line" role="img" aria-label={`Time by hour of day. Most often around ${label(best)}.`}>
        {hours.map((s, h) => (
          <button
            key={h}
            type="button"
            tabIndex={-1}
            aria-hidden
            onMouseEnter={() => setFocus(h)}
            onClick={() => setFocus(h)}
            className="flex h-full flex-1 items-end"
          >
            <span className={cx('w-full rounded-t-[4px]', focus === h ? 'bg-ink' : 'bg-accent')} style={{ height: s ? `${Math.max(4, (s / max) * 100)}%` : 0 }} />
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted" aria-hidden>
        <span>{label(0)}</span>
        <span>{label(6)}</span>
        <span>{label(12)}</span>
        <span>{label(18)}</span>
        <span>{label(23)}</span>
      </div>
      <figcaption className="mt-1 text-xs text-muted" aria-live="polite">
        {focus === null ? `You most often read around ${label(best)}.` : `${label(focus)}: ${hours[focus] ? formatDuration(hours[focus]!) : 'nothing yet'}`}
      </figcaption>
      <table className="sr-only">
        <caption>Time by hour of day</caption>
        <tbody>
          {hours.map((s, h) => (s ? <tr key={h}><th scope="row">{label(h)}</th><td>{formatDuration(s)}</td></tr> : null))}
        </tbody>
      </table>
    </figure>
  );
}
