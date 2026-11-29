/**
 * Shrink-loop guard. When the strip is open as an editor pane, clicking it makes its editor group active and
 * VS Code expands that group over the chat. We shrink it back, but our own resize re-activates the group, so
 * without a guard the shrink can loop.
 *
 * Rules (pure, unit-tested in tests/shrinkGuard.test.js):
 *   - one shrink at a time (busy -> skip)
 *   - ignore activations within quietMs of our own shrink ending (our resize re-activates the group)
 *   - at most maxPerMinute shrinks in any 60 s; past that, stop and say so once
 */

export interface Decision {
  ok: boolean;
  reason: string;
}

export class ShrinkGuard {
  private busy = false;
  private lastEnd = -Infinity;
  private starts: number[] = [];
  private cappedLogged = false;

  constructor(private readonly quietMs = 2000, private readonly maxPerMinute = 3) {}

  begin(now: number): Decision {
    if (this.busy) return { ok: false, reason: 'busy: a shrink is already running' };
    if (now - this.lastEnd < this.quietMs) return { ok: false, reason: `quiet: ${now - this.lastEnd} ms after our own shrink` };
    this.starts = this.starts.filter((t) => now - t < 60000);
    if (this.starts.length >= this.maxPerMinute) {
      const first = !this.cappedLogged;
      this.cappedLogged = true;
      return { ok: false, reason: first ? `capped: ${this.maxPerMinute} shrinks in the last minute, stopping` : 'capped' };
    }
    this.cappedLogged = false;
    this.busy = true;
    this.starts.push(now);
    return { ok: true, reason: 'shrink' };
  }

  end(now: number): void {
    this.busy = false;
    this.lastEnd = now;
  }
}

const KEY = '__claudeStatusShrinkGuard';
/** The one guard for this VS Code window, shared by every module instance. */
export function sharedGuard(): ShrinkGuard {
  const g = globalThis as unknown as Record<string, ShrinkGuard | undefined>;
  if (!g[KEY]) g[KEY] = new ShrinkGuard();
  return g[KEY] as ShrinkGuard;
}
