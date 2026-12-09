/**
 * One-line fit for the editor pane. The pane is only one text line high, so when it gets narrow the strip
 * must shorten instead of wrapping. Each level gives up a little more than the one before; the first level
 * that fits is used. The full text stays in the hovers, and the Menu button is never touched.
 *
 *   1 messages-left estimate   2 the word "resets"      3 the word "Updated"   4 context token counts
 *   5 long waiting sentence    6 reset countdowns       7 reading age          8 tighter spacing
 *
 * Pure functions, unit-tested in tests/layout.test.js. The webview gets the SAME code through FIT_JS.
 */

// The webview gets a copy of the functions below, so they must not use an exported name (`exports` is not there).
const LAST = 8;
export const FIT_MAX = LAST;

export function contextText(text: string, level: number): string {
  let s = level >= 1 ? text.replace(/ · ~\d+ msgs headroom$/, '').replace(/, window size unknown or wrong$/, '').replace(/ · window size unknown$/, '') : text;
  if (level >= 4) s = />100%/.test(s) ? '>100%' : s.split(' · ')[0];
  return s;
}

export function resetText(countdown: string, level: number): string {
  if (level >= 6) return '';
  return level >= 2 ? countdown.replace(/^resets /, '') : countdown;
}

export function ageText(past: boolean, age: string, level: number): string {
  // A stale reading always keeps the word "stale".
  if (level >= 7) return past ? 'stale' : '';
  if (past) return 'stale ' + age;
  return level >= 3 ? age : 'Updated ' + age;
}

export function waitText(full: string, level: number, short?: string): string {
  return level >= 5 ? short || 'waiting' : full;
}

export function fitLevel(apply: (level: number) => void, fits: () => boolean): number {
  for (let level = 0; level < LAST; level++) {
    apply(level);
    if (fits()) return level;
  }
  apply(LAST);
  return LAST;
}

/**
 * After level 8 still does not fit: hide add-on chips one at a time, lowest priority first (the chips are listed highest
 * priority first, so the hidden ones are the last `hidden` of the list). Returns how many are hidden; `apply(hidden)` draws.
 */
export function fitAddons(count: number, apply: (hidden: number) => void, fits: () => boolean): number {
  for (let hidden = 0; hidden < count; hidden++) {
    apply(hidden);
    if (fits()) return hidden;
  }
  apply(count);
  return count;
}

/** The same functions as source for the webview script. */
export const FIT_JS = `const LAST = ${LAST};\n` +
  [contextText, resetText, ageText, waitText, fitLevel, fitAddons].map((f) => f.toString()).join('\n') + '\n';
