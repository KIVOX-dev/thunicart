/**
 * Wall-clock time in a named time zone (the business time zone, e.g. Asia/Kolkata) to and from exact instants.
 * Uses Intl only, so any IANA zone works and daylight-saving zones are handled.
 */
export const DEFAULT_TZ = 'Asia/Kolkata';

export function isValidTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** The calendar date (YYYY-MM-DD), time (HH:mm) and seconds of an instant, as read on a clock in tz. */
export function localParts(d: Date | number | string, tz: string = DEFAULT_TZ) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(d));
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}`, second: Number(g('second')) };
}

/** How far tz is ahead of UTC at that instant, in ms. */
function offsetMs(at: number, tz: string): number {
  const p = localParts(at, tz);
  const wall = Date.parse(`${p.date}T${p.time}:${String(p.second).padStart(2, '0')}Z`);
  return wall - Math.floor(at / 1000) * 1000;
}

/** "2026-12-25" + "18:30" on a clock in tz -> the exact instant. */
export function zonedToUtc(date: string, time: string, tz: string = DEFAULT_TZ): Date {
  const wall = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(wall)) throw new Error(`Bad date or time: ${date} ${time}`);
  const o1 = offsetMs(wall, tz);
  let t = wall - o1;
  const o2 = offsetMs(t, tz);
  if (o2 !== o1) t = wall - o2;
  return new Date(t);
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}

/** The next time the clock in tz shows hh:mm, strictly after `after`. */
export function nextDailyAt(time: string, tz: string, after: Date): Date {
  const { date } = localParts(after, tz);
  const today = zonedToUtc(date, time, tz);
  return today.getTime() > after.getTime() ? today : zonedToUtc(addDays(date, 1), time, tz);
}
