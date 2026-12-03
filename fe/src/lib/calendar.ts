// Date helpers for the publication calendar. All math is in the viewer's local time zone;
// the API always receives ISO strings in UTC.

export type CalendarView = 'month' | 'week';

/** Short weekday names, Monday first, in the given locale. */
export function weekdayLabels(locale: string): string[] {
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: 'short' }),
  );
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes(), d.getSeconds());
}

/** Monday of the week that contains `d`. */
export function startOfWeek(d: Date): Date {
  const day = startOfDay(d);
  const offset = (day.getDay() + 6) % 7; // Monday = 0
  return addDays(day, -offset);
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Stable local-date key, e.g. "2026-11-15". */
export function dayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Days shown for a view: 6 full weeks for a month, 7 days for a week. */
export function visibleDays(anchor: Date, view: CalendarView): Date[] {
  const first = view === 'month'
    ? startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
    : startOfWeek(anchor);
  const count = view === 'month' ? 42 : 7;
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

/** Half-open [start, end) range covering the visible days. */
export function visibleRange(anchor: Date, view: CalendarView): { start: Date; end: Date } {
  const days = visibleDays(anchor, view);
  return { start: days[0], end: addDays(days[days.length - 1], 1) };
}

export function shiftAnchor(anchor: Date, view: CalendarView, step: number): Date {
  if (view === 'week') return addDays(anchor, 7 * step);
  return new Date(anchor.getFullYear(), anchor.getMonth() + step, 1);
}

/** Same local time of day as `iso`, moved to `targetDay`. */
export function moveToDay(iso: string, targetDay: Date): Date {
  const src = new Date(iso);
  return new Date(
    targetDay.getFullYear(), targetDay.getMonth(), targetDay.getDate(),
    src.getHours(), src.getMinutes(), src.getSeconds(),
  );
}

export function rangeTitle(anchor: Date, view: CalendarView, locale: string): string {
  if (view === 'month') {
    return anchor.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  }
  const days = visibleDays(anchor, 'week');
  const first = days[0];
  const last = days[6];
  const fmt = (d: Date, withYear: boolean) =>
    d.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}) });
  return `${fmt(first, first.getFullYear() !== last.getFullYear())} – ${fmt(last, true)}`;
}

export function formatTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

/** Distinct, theme-friendly colors to tell accounts apart. */
const ACCOUNT_COLORS = ['#5b8fff', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#22d3ee', '#fb923c', '#a3e635'];

export function accountColor(accountIds: string[], accountId: string): string {
  const i = accountIds.indexOf(accountId);
  return ACCOUNT_COLORS[(i >= 0 ? i : 0) % ACCOUNT_COLORS.length];
}

export function localTimeZoneName(fallback = 'local time'): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return fallback;
  }
}
