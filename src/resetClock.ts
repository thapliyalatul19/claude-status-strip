/**
 * A reset time as the user reads it: the time alone when it is today, with the day in front when it is not.
 * A week or more away, or on today's own weekday, the weekday alone could read as another day, so the date is added.
 * The webview gets a copy of this function, so it must not use anything outside itself.
 */
export function resetClock(t: number, now: number, locale?: string): string {
  const d = new Date(t), n = new Date(now);
  const lang = locale || [];
  const time = d.toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()) / 86400000);
  if (days === 0) return time;
  const long = Math.abs(days) >= 7 || d.getDay() === n.getDay();
  return d.toLocaleDateString(lang, long ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short' }) + ' ' + time;
}
