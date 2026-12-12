# Status Strip public API, version 1, and the usage feed file

The public extension `thapliyalatul19.claude-status-strip` (0.4.2 and later) returns this object from `activate()`.
Another extension (an add-on) uses it to add chips, hover sections and menu items, and to listen to refreshes.
This file is the contract. The public build implements it exactly; an add-on may rely on every line.

## Getting the API
```js
// add-on package.json: "extensionDependencies": ["thapliyalatul19.claude-status-strip"]
const ext = vscode.extensions.getExtension('thapliyalatul19.claude-status-strip');
const api = ext && (ext.isActive ? ext.exports : await ext.activate());
if (!api || api.version !== 1) throw new Error('Status Strip 0.4.2 or later is needed (API version 1).');
```
`api.version` is the number `1`. A later API that removes or changes anything here gets version `2`; additions keep `1`.

## The object
```ts
interface StatusStripApi {
  readonly version: 1;
  registerChip(chip: Chip): vscode.Disposable;
  registerHoverSection(section: HoverSection): vscode.Disposable;
  registerMenuItems(items: MenuItem[]): vscode.Disposable;
  readonly onDidRefresh: vscode.Event<RefreshInfo>;
  requestRefresh(): void;     // repaint soon (debounced 300 ms), e.g. after the add-on's own data changed
}
```
Every `register*` returns a `Disposable`. Disposing it removes what it added and repaints.

## 1. Chips (the strip view: side bar view and the editor pane)
```ts
interface Chip {
  id: string;                 // /^[a-z0-9][a-z0-9-]{0,39}$/, unique among add-on chips
  priority: number;           // higher = kept longer when the pane is narrow
  render(ctx: { level: number; now: number }): ChipView | null;   // null = hide this chip now
  onClick?(): void | Promise<void>;                               // the chip becomes a button when present
  placement?: 'start' | 'end';                                    // 'start' = before the 5h chip; default 'end'
  onDidChange?: vscode.Event<void>;                               // fire to repaint
}
interface ChipView { text: string; tooltip?: string; severity?: 'ok' | 'warn' | 'error'; statusBar?: string; kind?: 'button'; state?: 'on' | 'off' | 'empty' }
```
- Placement: by default after the built-in chips (5h, WK, gauges, Context, waiting, Updated), before the spacer and Menu, in descending `priority`. A chip with `placement: 'start'` is drawn before the 5h chip instead, also in descending `priority`.
- `placement` (optional, added 2026-12-10, still version 1): `'start'` draws the chip before the 5h chip, in descending `priority`. Missing, `'end'` and any other value (another string, a number, `null`, an object) mean `'end'`, today's place; a bad value never throws. Fit hiding counts both groups together, lowest `priority` first. The status bar suffix order (`statusBar`) is not affected: it stays in priority order.
- Text is plain text (HTML is escaped), cut to 60 characters. Tooltip plain text, cut to 2,000. `severity` colours the text like the built-in chips (`warn` yellow, `error` red).
- `kind: 'button'` asks for the chip to be drawn as a button, and `state` picks the look: `on` is filled (the theme's button colours), `off` is outlined, `empty` is dashed and dimmed. Severity colours do not apply to a button chip. Both fields are additive: the API version stays 1, and a strip older than 0.4.9 ignores them and draws the plain text chip.
- Fit (editor pane, one line): `ctx.level` is the current fit level 0-8 of `fit.ts`; a chip may return shorter text at higher levels. If the line still does not fit at level 8, add-on chips are hidden one by one, lowest `priority` first. Menu is never hidden. The side bar view shows every chip and wraps, as today.
- `statusBar` (optional, added 2026-12-09, still version 1): a short text the strip adds to its status bar item after its own text, as ` · <text>`, in chip order, taken from the level-0 view. Plain text, cut to 30 characters; `$(` is broken so it cannot draw an icon. Without it, a chip adds nothing to the status bar item.
- `render` is called on every refresh (30 s tick, usage-file change, tab change, setting change, `onDidChange`, `requestRefresh`).

## 2. Hover sections (the status bar item's hover)
```ts
interface HoverSection { id: string; order?: number /* default 100, ascending */; render(): string | null /* Markdown */ }
```
Appended after the built-in table and before the "click for menu" line, separated by a rule. Markdown is not trusted (no command links); theme icons `$(name)` work. Each section is cut to 4,000 characters.

## 3. Menu items (the Menu quick pick)
```ts
interface MenuItem { label: string; detail?: string; run(): void | Promise<void> }
```
Shown after the built-in items, under a separator. Each `registerMenuItems` call is one group, in call order.

## 4. Refresh event
```ts
interface RefreshInfo {
  five: { pct: number | null; resetsAt: string | null; state: 'ok' | 'waiting' | 'absent' };
  week: { pct: number | null; resetsAt: string | null; state: 'ok' | 'waiting' | 'absent' };
  context: { text: string; level: 'ok' | 'warn' | 'over' } | null;
  source: 'statusline' | 'external' | null;   // which usage file the numbers came from
  writtenAt: string; stale: boolean; missing: boolean;
}
```
Fires after every refresh with what was painted.

## 5. Isolation
A `render`, `onClick`, `run` or listener that throws or rejects is caught. That item is skipped for this refresh and one line goes to the "Claude Status Strip" output channel (at most once a minute per id). The strip still paints everything else.

## 6. The usage feed file (another tool can feed the strip)
- Path: **`~/.claude-status-strip/external-usage.json`** (same folder as the status-line file `usage.json`). Setting `claudeStatusStrip.usageFeedFile` (string, default empty = that path) points elsewhere.
- Schema: the same as `usage.json`, plus `"source": "external"`:
```json
{ "fiveHourPct": 42, "fiveHourResetsAt": "2026-12-09T12:00:00Z", "weeklyPct": 13, "weeklyResetsAt": "2026-12-13T21:00:00Z",
  "writtenAt": "2026-12-09T08:55:00Z", "source": "external" }
```
  `fiveHourResetsAt` / `weeklyResetsAt` may be ISO strings or Unix seconds. `context` is optional and ignored for the Context chip (that chip reads the chats). Max 64 KB. Write it atomically (write a temp file in the same folder, then rename).
- Choice: the strip reads both files and shows the one with the newer `writtenAt`. `RefreshInfo.source` and the hover's last line say which ("Claude Code status line" or "usage feed file").
- The folder watcher repaints on a change to either file.
- The strip makes no network call for either file. A public test proves zero network calls in a full refresh.
