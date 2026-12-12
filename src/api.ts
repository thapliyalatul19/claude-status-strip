import type * as vscode from 'vscode';

/**
 * The public add-on API, version 1 (docs/API.md). Other extensions add chips, hover sections and menu
 * items and listen to refreshes. Everything an add-on supplies is untrusted: text is plain, sizes are
 * capped, and a throw or a rejection only skips that one item for that one refresh.
 */

/**
 * `kind: 'button'` asks for the chip to be drawn as a button and `state` says which look: filled when 'on', outlined
 * when 'off', dashed when 'empty'. A strip that does not draw buttons yet still shows the text.
 */
export interface ChipView { text: string; tooltip?: string; severity?: 'ok' | 'warn' | 'error'; statusBar?: string; kind?: 'button'; state?: 'on' | 'off' | 'empty' }
export interface Chip {
  id: string;
  priority: number;
  render(ctx: { level: number; now: number }): ChipView | null;
  onClick?(): void | Promise<void>;
  /** 'start' draws the chip before the 5h chip; anything else (or nothing) draws it at the end, as before. */
  placement?: 'start' | 'end';
  onDidChange?: vscode.Event<void>;
}
export interface HoverSection { id: string; order?: number; render(): string | null }
export interface MenuItem { label: string; detail?: string; run(): void | Promise<void> }
export interface WindowInfo { pct: number | null; resetsAt: string | null; state: 'ok' | 'waiting' | 'absent' }
export interface RefreshInfo {
  five: WindowInfo;
  week: WindowInfo;
  context: { text: string; level: 'ok' | 'warn' | 'over' } | null;
  source: 'statusline' | 'external' | null;
  writtenAt: string;
  stale: boolean;
  missing: boolean;
}
export interface StatusStripApi {
  readonly version: 1;
  registerChip(chip: Chip): vscode.Disposable;
  registerHoverSection(section: HoverSection): vscode.Disposable;
  registerMenuItems(items: MenuItem[]): vscode.Disposable;
  readonly onDidRefresh: vscode.Event<RefreshInfo>;
  requestRefresh(): void;
}

export const ID_RULE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const CHIP_TEXT_MAX = 60;
/** Optional short text an add-on chip adds to the status bar item. Plain text: '$(' is broken so it cannot draw an icon. */
export const CHIP_STATUSBAR_MAX = 30;
export const CHIP_TOOLTIP_MAX = 2000;
export const SECTION_MAX = 4000;
export const DEFAULT_ORDER = 100;
export const REQUEST_DEBOUNCE_MS = 300;
export const LOG_EVERY_MS = 60 * 1000;
/** Fit levels 0..8 (fit.ts): a chip is rendered once per level, because the pane picks its level in the browser. */
export const LEVELS = 9;

/** What the strip view gets for one add-on chip. `views[level]` is null when the chip is hidden at that level. */
export interface AddonChipState {
  id: string;
  priority: number;
  clickable: boolean;
  placement: 'start' | 'end';
  views: (ChipView | null)[];
}

export interface Sink {
  /** repaint now (called when an add-on says its data changed) */
  refresh(): void;
}

const isFn = (v: unknown): v is (...a: any[]) => any => typeof v === 'function';
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);

function reason(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return cut(m.replace(/\s+/g, ' '), 200);
}

interface ChipEntry { chip: Chip; seq: number }
interface SectionEntry { section: HoverSection; order: number; seq: number }
interface GroupEntry { items: MenuItem[]; seq: number }

export class ApiRegistry {
  private chips = new Map<string, ChipEntry>();
  private sections = new Set<SectionEntry>();
  private groups = new Set<GroupEntry>();
  private listeners = new Set<(i: RefreshInfo) => void>();
  private seq = 0;
  private logged = new Map<string, number>();
  private sink: Sink | null = null;
  private timer: NodeJS.Timeout | undefined;
  private deferred: NodeJS.Timeout | undefined;
  private busy = false;
  private dead = false;

  constructor(private readonly log: (line: string) => void = () => undefined, private readonly clock: () => number = Date.now) {}

  bind(sink: Sink | null): void {
    this.sink = sink;
  }

  dispose(): void {
    this.dead = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.deferred) clearTimeout(this.deferred);
    this.timer = this.deferred = undefined;
    this.chips.clear();
    this.sections.clear();
    this.groups.clear();
    this.listeners.clear();
    this.sink = null;
  }

  /** The refresh in progress sets this, so a change made by a listener or a renderer repaints once, a moment later. */
  setBusy(b: boolean): void {
    this.busy = b;
  }

  /** The add-on's data changed: repaint. */
  changed(): void {
    if (this.dead || !this.sink) return;
    if (!this.busy) {
      this.sink.refresh();
      return;
    }
    if (this.deferred) return;
    this.deferred = setTimeout(() => {
      this.deferred = undefined;
      this.sink?.refresh();
    }, 0);
  }

  private requestRefresh(): void {
    if (this.dead) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.sink?.refresh();
    }, REQUEST_DEBOUNCE_MS);
  }

  /** One line per key per minute, never more. */
  private note(key: string, what: string, e: unknown): void {
    const now = this.clock();
    const last = this.logged.get(key);
    if (last !== undefined && now - last < LOG_EVERY_MS && now >= last) return;
    this.logged.set(key, now);
    try {
      this.log(`${what}: ${reason(e)}`);
    } catch {
      /* the log must never break the strip */
    }
  }

  /** Run a promise-or-value from an add-on; a rejection is logged, never unhandled. */
  private guardAsync(key: string, what: string, f: () => unknown): void {
    try {
      const r = f();
      if (r && isFn((r as any).then)) (r as Promise<unknown>).then(undefined, (e) => this.note(key, what, e));
    } catch (e) {
      this.note(key, what, e);
    }
  }

  api(): StatusStripApi {
    const self = this;
    const api: StatusStripApi = {
      version: 1,
      registerChip: (chip) => self.addChip(chip),
      registerHoverSection: (s) => self.addSection(s),
      registerMenuItems: (items) => self.addItems(items),
      onDidRefresh: (listener: (i: RefreshInfo) => any, thisArgs?: any, disposables?: vscode.Disposable[]) => {
        if (!isFn(listener)) throw new Error('onDidRefresh: the listener must be a function');
        const fn = (i: RefreshInfo): void => listener.call(thisArgs, i);
        self.listeners.add(fn);
        const d = { dispose: () => { self.listeners.delete(fn); } };
        if (Array.isArray(disposables)) disposables.push(d as vscode.Disposable);
        return d as vscode.Disposable;
      },
      requestRefresh: () => self.requestRefresh()
    };
    return Object.freeze(api);
  }

  private addChip(chip: Chip): vscode.Disposable {
    if (!chip || typeof chip !== 'object') throw new Error('registerChip: a chip object is needed');
    if (typeof chip.id !== 'string' || !ID_RULE.test(chip.id)) {
      throw new Error(`registerChip: the id must match ${ID_RULE} (lower-case letters, digits and hyphens, 1-40 characters, starting with a letter or digit); got ${JSON.stringify(chip.id)}`);
    }
    if (this.chips.has(chip.id)) throw new Error(`registerChip: the id "${chip.id}" is already used by another add-on chip (ids must be unique)`);
    if (typeof chip.priority !== 'number' || !isFinite(chip.priority)) throw new Error('registerChip: priority must be a finite number');
    if (!isFn(chip.render)) throw new Error('registerChip: render must be a function');
    if (chip.onClick !== undefined && !isFn(chip.onClick)) throw new Error('registerChip: onClick must be a function when given');
    const entry: ChipEntry = { chip, seq: this.seq++ };
    this.chips.set(chip.id, entry);
    let sub: { dispose(): any } | undefined;
    if (isFn(chip.onDidChange)) {
      try {
        sub = chip.onDidChange(() => this.changed());
      } catch (e) {
        this.note('chip:' + chip.id, `add-on chip ${chip.id} onDidChange`, e);
      }
    }
    this.changed();
    return {
      dispose: () => {
        if (this.chips.get(chip.id) === entry) this.chips.delete(chip.id);
        try { sub?.dispose(); } catch { /* ignore */ }
        sub = undefined;
        this.changed();
      }
    } as vscode.Disposable;
  }

  private addSection(section: HoverSection): vscode.Disposable {
    if (!section || typeof section !== 'object') throw new Error('registerHoverSection: a section object is needed');
    if (typeof section.id !== 'string' || !section.id) throw new Error('registerHoverSection: the id must be a non-empty string');
    if (!isFn(section.render)) throw new Error('registerHoverSection: render must be a function');
    if (section.order !== undefined && (typeof section.order !== 'number' || !isFinite(section.order))) throw new Error('registerHoverSection: order must be a finite number when given');
    const entry: SectionEntry = { section, order: section.order ?? DEFAULT_ORDER, seq: this.seq++ };
    this.sections.add(entry);
    this.changed();
    return { dispose: () => { this.sections.delete(entry); this.changed(); } } as vscode.Disposable;
  }

  private addItems(items: MenuItem[]): vscode.Disposable {
    if (!Array.isArray(items)) throw new Error('registerMenuItems: an array of items is needed');
    for (const it of items) {
      if (!it || typeof it.label !== 'string' || !it.label) throw new Error('registerMenuItems: every item needs a non-empty label');
      if (it.detail !== undefined && typeof it.detail !== 'string') throw new Error('registerMenuItems: detail must be a string when given');
      if (!isFn(it.run)) throw new Error(`registerMenuItems: the item "${it.label}" needs a run function`);
    }
    const entry: GroupEntry = { items: items.slice(), seq: this.seq++ };
    this.groups.add(entry);
    this.changed();
    return { dispose: () => { this.groups.delete(entry); this.changed(); } } as vscode.Disposable;
  }

  /** Add-on chips for the strip view: priority high to low, then in registration order. */
  renderChips(now: number): AddonChipState[] {
    const out: (AddonChipState & { seq: number })[] = [];
    for (const { chip, seq } of this.chips.values()) {
      const views: (ChipView | null)[] = [];
      let any = false;
      let failed = false;
      for (let level = 0; level < LEVELS; level++) {
        let v: unknown;
        try {
          v = chip.render({ level, now });
        } catch (e) {
          this.note('chip:' + chip.id, `add-on chip ${chip.id} render`, e);
          failed = true;
          break;
        }
        if (v && isFn((v as any).then)) {
          (v as Promise<unknown>).then(undefined, () => undefined);
          this.note('chip:' + chip.id, `add-on chip ${chip.id} render`, new Error('render must return the view, not a promise'));
          failed = true;
          break;
        }
        if (v === null || v === undefined) { views.push(null); continue; }
        const view = this.cleanView(chip.id, v);
        if (!view) { failed = true; break; }
        views.push(view);
        any = true;
      }
      if (failed || !any) continue;
      out.push({ id: chip.id, priority: chip.priority, clickable: isFn(chip.onClick), placement: chip.placement === 'start' ? 'start' : 'end', views, seq });
    }
    out.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    return out.map(({ seq: _s, ...rest }) => rest);
  }

  private cleanView(id: string, v: any): ChipView | null {
    if (typeof v !== 'object' || typeof v.text !== 'string') {
      this.note('chip:' + id, `add-on chip ${id} render`, new Error('the view needs a text string'));
      return null;
    }
    const view: ChipView = { text: cut(v.text, CHIP_TEXT_MAX) };
    if (typeof v.tooltip === 'string') view.tooltip = cut(v.tooltip, CHIP_TOOLTIP_MAX);
    if (v.severity === 'ok' || v.severity === 'warn' || v.severity === 'error') view.severity = v.severity;
    if (v.kind === 'button') view.kind = 'button';
    if (v.state === 'on' || v.state === 'off' || v.state === 'empty') view.state = v.state;
    if (typeof v.statusBar === 'string') {
      const sb = cut(v.statusBar.replace(/\s+/g, ' ').replace(/\$\(/g, '('), CHIP_STATUSBAR_MAX).trim();
      if (sb) view.statusBar = sb;
    }
    return view;
  }

  /** A click on an add-on chip in the strip. */
  clickChip(id: unknown): void {
    if (typeof id !== 'string') return;
    const e = this.chips.get(id);
    if (!e || !isFn(e.chip.onClick)) return;
    this.guardAsync('chip:' + id, `add-on chip ${id} onClick`, () => e.chip.onClick!());
  }

  /** The hover sections, ascending `order` then registration order, each cut to 4,000 characters. */
  renderSections(): string[] {
    const list = [...this.sections].sort((a, b) => a.order - b.order || a.seq - b.seq);
    const out: string[] = [];
    for (const { section } of list) {
      try {
        const r: unknown = section.render();
        if (r && isFn((r as any).then)) {
          (r as Promise<unknown>).then(undefined, () => undefined);
          throw new Error('render must return a string, not a promise');
        }
        if (typeof r === 'string' && r) out.push(cut(r, SECTION_MAX));
        else if (r !== null && r !== undefined && typeof r !== 'string') throw new Error('render must return a string or null');
      } catch (e) {
        this.note('section:' + section.id, `add-on hover section ${section.id} render`, e);
      }
    }
    return out;
  }

  /** Menu groups in call order. */
  menuGroups(): MenuItem[][] {
    return [...this.groups].sort((a, b) => a.seq - b.seq).map((g) => g.items).filter((g) => g.length > 0);
  }

  runItem(item: MenuItem): void {
    this.guardAsync('item:' + item.label, `add-on menu item "${item.label}" run`, () => item.run());
  }

  /** Tell every listener what was painted. */
  fireRefresh(info: RefreshInfo): void {
    for (const fn of [...this.listeners]) {
      try {
        const r: unknown = fn(info);
        if (r && isFn((r as any).then)) (r as Promise<unknown>).then(undefined, (e) => this.note('listener', 'add-on refresh listener', e));
      } catch (e) {
        this.note('listener', 'add-on refresh listener', e);
      }
    }
  }
}
