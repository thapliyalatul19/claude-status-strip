import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { sharedGuard, InputToken } from './shrinkGuard';
import { GAUGE_CSS, GAUGE_JS } from './gauges';
import { FIT_JS } from './fit';
import { resetClock } from './resetClock';
import type { AddonChipState } from './api';
import { stripLeaf, leafSize, sameShape, isSmall, growLeaf, siblingSum, type EditorLayout } from './layoutMath';

/**
 * After the shrink steps the strip is given this many pixels more than its minimum. VS Code expands an editor group that
 * sits exactly at its minimum size when the group is clicked, so the strip must never rest at the minimum.
 */
const ABOVE_MIN_PX = 6;

/**
 * A restored pane that came back large is set to this share of its split, but never under RESTORE_MIN_PX (so it is above
 * the group minimum, where a click does not expand it) and never over RESTORE_MAX_PX.
 */
const RESTORE_SHARE = 0.08;
const RESTORE_MIN_PX = 60;
const RESTORE_MAX_PX = 90;
/** A strip group taller than this is not a thin row (twice the restore height). */
const THIN_MAX_PX = RESTORE_MAX_PX * 2;
/** The first look at a restored pane after this many ms, then up to RESTORE_TRIES more, RESTORE_GAP_MS apart. */
const RESTORE_FIRST_MS = 1000;
const RESTORE_GAP_MS = 2100; // longer than the 2 s quiet time of the shrink guard
const RESTORE_TRIES = 6;

/**
 * Which add-on chips are drawn, and where. `list` is sorted highest priority first; the last `hidden` are dropped whatever
 * their place, then the rest split into the box before 5h ('start') and the box after the last chip (everything else).
 * The page gets a copy of this function as source, so it must not use any other name from this file.
 */
export function splitAddons<T extends { placement?: string }>(list: T[], hidden: number): { start: T[]; end: T[] } {
  const kept = list.slice(0, Math.max(0, list.length - hidden));
  return { start: kept.filter((a) => a.placement === 'start'), end: kept.filter((a) => a.placement !== 'start') };
}

/** The views and panel the strip is drawn into. */
export interface Host {
  views: Set<vscode.WebviewView>;
  panel: vscode.WebviewPanel | undefined;
  attachPanel(p: vscode.WebviewPanel): void;
}

export interface WindowState {
  pct: number | null;
  resetsAt: string | null;
  /** ok: show the number. waiting: the window reset since the last reading. absent: not reported. */
  state: 'ok' | 'waiting' | 'absent';
}

/** Everything the strip draws. Built by core.ts from the usage file. */
export interface StripState {
  fiveHour: WindowState;
  weekly: WindowState;
  /** ISO time the reading was written; '' when there is none */
  writtenAt: string;
  source: 'statusline' | 'external' | null;
  stale: boolean;
  /** claudeStatusStrip.staleAfterMinutes */
  staleMin: number;
  /** 5h hover card + warn/exhausted state (quotaHover.ts) */
  five: { state: 'ok' | 'warn' | 'exhausted'; badge: string; badgeTitle: string; title: string } | null;
  freshTitle: string;
  /** no usage file at all: setup is the next step */
  missing?: boolean;
  /** Context chip for the active session (context.ts), or null */
  context?: { text: string; tooltip: string; level: 'ok' | 'warn' | 'over' } | null;
  /** gauge style: text (default) | bars | rings (gauges.ts) */
  gaugeStyle?: string;
  /** chips added by other extensions (api.ts), highest priority first */
  addons?: AddonChipState[];
}

/**
 * The strip renders on two surfaces:
 *  - a WebviewView docked in Claude Code's own sidebar containers;
 *  - an optional WebviewPanel that can live in an editor group above or below the chat tab.
 *
 * The panel is opened ONLY by an explicit user command. Nothing here creates a group or moves
 * focus at activation.
 */
/** The editor tab title: the name and the running version, so an in-place update shows at once. */
export function panelTitle(): string {
  let v = '';
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) as { version?: unknown };
    if (typeof j.version === 'string') v = ' ' + j.version;
  } catch {
    /* no version: the plain name */
  }
  return 'Claude Status Strip' + v;
}

export class StripViewProvider {
  private lastState: StripState | null = null;
  private opening: Promise<void> = Promise.resolve();
  private readonly token = new InputToken();
  /** Clock and timer, replaceable in tests. */
  clock: () => number = () => Date.now();
  schedule: (f: () => void, ms: number) => void = (f, ms) => void setTimeout(f, ms);
  /** Start work with no delay. Replaceable in tests. */
  runNow: (f: () => void) => void = (f) => f();
  /** The last editor layout seen with the strip's group small. */
  private goodLayout: EditorLayout | null = null;
  /** The size the strip's group had at the end of the shrink steps (its minimum), once known. */
  private minPx: number | undefined;
  /** Panels VS Code brought back after a window start whose group has not been looked at yet. */
  private readonly restorePending = new WeakSet<object>();

  /** A list (quick pick) the strip opened is showing: the shrink must not move editor focus, or the list loses it (0.4.25). */
  private pickOpen = 0;

  constructor(private readonly host: Host) {}

  /** Hold the shrink's focus moves while a list is open. Returns the release. */
  holdFocus(): () => void {
    this.pickOpen++;
    let done = false;
    return () => { if (!done) { done = true; this.pickOpen--; } };
  }

  /** Take over every view and panel that already exists. */
  adoptAll(): void {
    for (const v of this.host.views) this.adoptView(v);
    if (this.host.panel) this.adoptPanel(this.host.panel);
  }

  /** The webview reported a real click or touch inside the strip. */
  noteInput(): void {
    this.token.note(this.clock());
    // The click has already made the group active: shrink at once. A shrink already running refuses a second one.
    if (this.host.panel?.active) this.runNow(() => void this.restoreLayout());
  }

  private async readLayout(): Promise<EditorLayout | null> {
    try {
      const l = (await vscode.commands.executeCommand('vscode.getEditorLayout')) as EditorLayout | undefined;
      return l && Array.isArray(l.groups) ? l : null;
    } catch {
      return null;
    }
  }

  /**
   * Remember the current layout when the strip's own group is small (under half of its split). A layout with the strip at
   * its minimum is never kept: VS Code expands a group at its minimum when it is clicked, so that layout would not stay small.
   * Never throws.
   */
  private async rememberIfSmall(): Promise<void> {
    try {
      const p = this.host.panel;
      const layout = await this.readLayout();
      if (!p || !layout || p.viewColumn === undefined) return;
      const path = stripLeaf(layout, p.viewColumn);
      if (!path || !isSmall(layout, path)) return;
      const size = leafSize(layout, path);
      // Under half of the split is not enough: a 421 px strip beside a 541 px chat would be kept as "good" and set again later.
      if (size !== undefined && size > THIN_MAX_PX) return;
      if (size !== undefined && (this.minPx === undefined || size > this.minPx)) this.goodLayout = layout;
    } catch {
      /* best-effort */
    }
  }

  /**
   * Called after the shrink steps, when the strip's group is at its minimum: note that size, then give the group a few
   * pixels more. At exactly its minimum VS Code expands a group when it is clicked, a few pixels above it the group stays put.
   * Skipped quietly when the layout cannot be read or set.
   */
  private async liftAboveMinimum(): Promise<void> {
    try {
      const p = this.host.panel;
      const layout = await this.readLayout();
      if (!p || !layout || p.viewColumn === undefined) return;
      const path = stripLeaf(layout, p.viewColumn);
      if (!path) return;
      const size = leafSize(layout, path);
      if (size !== undefined) this.minPx = size;
      const lifted = growLeaf(layout, path, ABOVE_MIN_PX);
      if (lifted) await vscode.commands.executeCommand('vscode.setEditorLayout', lifted);
    } catch {
      /* best-effort */
    }
  }

  /**
   * Clicking inside the strip makes its editor group active and VS Code expands it over the chat. Shrink it back and refocus the chat.
   * The shrink is ONE call that sets the layout last seen with the strip small (so the chat is covered for as short a time
   * as possible). Only when there is no such layout, or the groups have changed since, the old loop of single steps runs.
   * Rule: if the user clicked in the strip in the last 10 s, the shrink always runs (no quiet time, no per-minute cap),
   * and that click is used up once the shrink starts. Without a click, a shrink waits 2 s after our last one and runs at
   * most 3 times a minute, so our own resize can never loop. A click that arrives during a shrink gets one more shrink.
   * A strip that is already small (for example one the user just dragged) is left alone and its size is kept. After the
   * single steps the strip is lifted a few pixels above its minimum, because VS Code expands a group at its minimum when
   * it is clicked. While the minimum is still unknown (a strip pane VS Code brought back after a reload), the stored layout is
   * not used: the single steps run once so the minimum is learned and the strip is lifted.
   */
  async restoreLayout(retry = false): Promise<void> {
    const p = this.host.panel;
    // Not active: keep the click for when the panel is active again.
    if (!p || !p.active) return;
    const guard = sharedGuard();
    const user = this.token.pending(this.clock());
    const d = guard.begin(this.clock(), user);
    if (!d.ok) {
      // Busy: the running shrink's end looks at the click again.
      return;
    }
    if (user) this.token.consume();
    try {
      let done = false;
      const now = await this.readLayout();
      const path = now && p.viewColumn !== undefined ? stripLeaf(now, p.viewColumn) : null;
      if (now && path && isSmall(now, path)) {
        const size = leafSize(now, path);
        if (size !== undefined && (this.minPx === undefined || size > this.minPx)) {
          // Not expanded (or dragged to a new size): keep it as it is.
          this.goodLayout = now;
          done = true;
        }
      }
      const good = this.goodLayout;
      if (!done && this.minPx !== undefined && good && now && sameShape(good, now)) {
        try {
          await vscode.commands.executeCommand('vscode.setEditorLayout', good);
          done = true;
        } catch {
          /* fall back to the steps */
        }
      }
      if (!done) {
        let finished = true;
        for (let i = 0; i < 30; i++) {
          // Stop the moment the strip is no longer the active group: decreaseViewHeight acts on the
          // ACTIVE group, so a step after focus moved would shrink the chat and grow the strip.
          if (!p.active) { finished = false; break; }
          try {
            await vscode.commands.executeCommand('workbench.action.decreaseViewHeight');
          } catch {
            finished = false;
            break;
          }
        }
        if (finished) await this.liftAboveMinimum();
      }
      try {
        // Not while one of our lists is open: moving focus to the editor would take it from the list.
        if (this.pickOpen > 0) throw new Error('list open');
        await vscode.commands.executeCommand('workbench.action.focusPreviousGroup');
        // A pane above the chat has no previous group: go to the next one.
        if (p.active) await vscode.commands.executeCommand('workbench.action.focusNextGroup');
      } catch {
        /* cosmetic */
      }
      await this.rememberIfSmall();
    } finally {
      guard.end(this.clock());
      // A click came in while this shrink ran and the strip is active again: one more shrink, never a chain.
      if (!retry && this.token.pending(this.clock()) && p.active) this.schedule(() => void this.restoreLayout(true), 300);
    }
  }

  /**
   * A pane VS Code brought back after a window start can come back with its group large (it was large when the window
   * closed), and restoreLayout does nothing for a pane that is not active. This looks at the group once: when it is not
   * small it is made small with one setEditorLayout call, which moves no focus, so the chat keeps it. Returns true when the
   * look is finished (done, or nothing to do) and false when it should be tried again (pane not on screen, layout not ready,
   * or another shrink running). Never throws.
   */
  private async shrinkRestored(panel: vscode.WebviewPanel): Promise<boolean> {
    try {
      if (this.host.panel !== panel) return true;
      // An active pane takes the normal click path.
      if (panel.active) { await this.restoreLayout(); return true; }
      // A hidden tab shares its group with other tabs: its group is not the strip's own.
      if (!panel.visible || panel.viewColumn === undefined) return false;
      const guard = sharedGuard();
      const d = guard.begin(this.clock(), false);
      if (!d.ok) return false;
      try {
        const layout = await this.readLayout();
        const path = layout ? stripLeaf(layout, panel.viewColumn) : null;
        if (!layout || !path) return false;
        if (isSmall(layout, path)) return true;
        const good = this.goodLayout;
        let target: EditorLayout | null = null;
        if (this.minPx !== undefined && good && sameShape(good, layout)) target = good;
        if (!target) {
          const size = leafSize(layout, path);
          const others = siblingSum(layout, path);
          if (size === undefined || others === undefined) return true;
          const want = Math.min(RESTORE_MAX_PX, Math.max(RESTORE_MIN_PX, Math.round((size + others) * RESTORE_SHARE)));
          target = size > want ? growLeaf(layout, path, want - size) : null;
        }
        if (target) await vscode.commands.executeCommand('vscode.setEditorLayout', target);
        return true;
      } finally {
        guard.end(this.clock());
      }
    } catch {
      return false;
    }
  }

  /**
   * Make the strip's own group small with one setEditorLayout call, whichever group is active. Does nothing when the
   * group is already small or the layout cannot be read. Returns true when it changed the layout. Never throws.
   */
  private async forceSmall(panel: vscode.WebviewPanel): Promise<boolean> {
    try {
      if (this.host.panel !== panel || panel.viewColumn === undefined) return false;
      const layout = await this.readLayout();
      const path = layout ? stripLeaf(layout, panel.viewColumn) : null;
      if (!layout || !path) return false;
      const size = leafSize(layout, path);
      const others = siblingSum(layout, path);
      if (size === undefined || others === undefined) return false;
      // "Small" elsewhere means under half of the split, which a strip 421 px tall beside a 541 px chat passes
      // (measured in Cursor). Right after opening, anything over twice the thin-row height is not a thin row.
      if (size <= THIN_MAX_PX) return false;
      const want = Math.min(RESTORE_MAX_PX, Math.max(RESTORE_MIN_PX, Math.round((size + others) * RESTORE_SHARE)));
      const target = size > want ? growLeaf(layout, path, want - size) : null;
      if (!target) return false;
      await vscode.commands.executeCommand('vscode.setEditorLayout', target);
      return true;
    } catch {
      return false;
    }
  }

  /** Look at a restored pane's group: now-ish, then again a few times while the window finishes laying out. */
  private lookAtRestored(panel: vscode.WebviewPanel, attempt: number): void {
    if (!this.restorePending.has(panel)) return;
    this.schedule(() => {
      if (!this.restorePending.has(panel)) return;
      void this.shrinkRestored(panel).then((done) => {
        if (done) this.restorePending.delete(panel);
        else if (attempt < RESTORE_TRIES) this.lookAtRestored(panel, attempt + 1);
      });
    }, attempt === 0 ? RESTORE_FIRST_MS : RESTORE_GAP_MS);
  }

  adoptView(view: vscode.WebviewView): void {
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html(false);
    if (this.lastState) view.webview.postMessage({ type: 'state', data: this.lastState });
    // 0.4.18: a view shown again gets the newest numbers at once, not at the next repaint.
    const vis = (view as { onDidChangeVisibility?: vscode.Event<void> }).onDidChangeVisibility;
    if (typeof vis === 'function') vis.call(view, () => { if (view.visible && this.lastState) view.webview.postMessage({ type: 'state', data: this.lastState }); });
  }

  adoptPanel(panel: vscode.WebviewPanel, restored = false): void {
    panel.title = panelTitle();
    panel.webview.options = { enableScripts: true };
    panel.webview.html = this.html(true);
    if (this.lastState) panel.webview.postMessage({ type: 'state', data: this.lastState });
    // ONE listener per panel. When it becomes active, shrink its group and hand focus back to the chat: at once when a click
    // is waiting (no pause, so the strip does not sit over the chat), after 300 ms otherwise. When it stops being active,
    // remember its layout if the strip is small (this catches a size the user dragged). The strip rests a few pixels above
    // its minimum size, because VS Code expands a group that is exactly at its minimum when it is clicked.
    const tagged = panel as unknown as { __stripShrinkSub?: vscode.Disposable };
    tagged.__stripShrinkSub?.dispose();
    tagged.__stripShrinkSub = panel.onDidChangeViewState((e) => {
      // A restored pane that was not on screen at the window start is looked at when it first shows.
      if (e.webviewPanel.visible && !e.webviewPanel.active && this.restorePending.has(panel)) this.lookAtRestored(panel, RESTORE_TRIES);
      // 0.4.18: a pane shown again gets the newest numbers at once.
      if (e.webviewPanel.visible && this.lastState) panel.webview.postMessage({ type: 'state', data: this.lastState });
      if (e.webviewPanel.active) {
        if (this.token.pending(this.clock())) this.runNow(() => void this.restoreLayout());
        else this.schedule(() => void this.restoreLayout(), 300);
      } else {
        void this.rememberIfSmall();
      }
    });
    if (restored) {
      this.restorePending.add(panel);
      this.lookAtRestored(panel, 0);
    }
  }

  /** Manual only: open the strip as an editor pane in a new group above or below the chat; an open pane is moved there. */
  openPanel(where: 'above' | 'below' = 'above'): Promise<void> {
    // One at a time: two quick commands must not leave two panes.
    this.opening = this.opening.catch(() => undefined).then(() => this.placePanel(where));
    return this.opening;
  }

  /**
   * Close an open pane. It is not revealed or moved: reveal() on a pane on screen makes VS Code restore its small
   * editor group to full height, and the user may have dragged it since it was opened, so its side is not known.
   */
  private async closePanel(p: vscode.WebviewPanel): Promise<void> {
    const column = p.viewColumn;
    this.host.panel = undefined;
    p.dispose();
    // With "close empty groups" turned off, the pane's own group would stay behind, empty.
    if (vscode.workspace.getConfiguration('workbench.editor').get('closeEmptyGroups') === false) {
      // The tab list catches up a moment after dispose(): look for up to a second.
      for (let i = 0; i < 20; i++) {
        const left = vscode.window.tabGroups.all.find((g) => g.viewColumn === column);
        if (!left) break;
        if (left.tabs.length === 0) {
          await vscode.window.tabGroups.close(left);
          break;
        }
        // Another file shares the group: it is not empty and stays.
        if (!left.tabs.some((t) => t.label.startsWith('Claude Status Strip'))) break;
        await new Promise((r) => setTimeout(r, 50));
      }
    }
  }

  private async placePanel(where: 'above' | 'below'): Promise<void> {
    if (this.host.panel) await this.closePanel(this.host.panel);
    try {
      await vscode.commands.executeCommand(
        where === 'below' ? 'workbench.action.newGroupBelow' : 'workbench.action.newGroupAbove'
      );
    } catch {
      /* best-effort */
    }
    const panel = vscode.window.createWebviewPanel(
      'claudeStatusStrip.panel',
      panelTitle(),
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: true },
      { enableScripts: true, retainContextWhenHidden: true }
    );
    this.host.attachPanel(panel);
    this.adoptPanel(panel);
    for (let i = 0; i < 30; i++) {
      try {
        await vscode.commands.executeCommand('workbench.action.decreaseViewHeight');
      } catch {
        break;
      }
    }
    // Leave the strip a few pixels above its minimum: at the minimum, VS Code expands it when it is clicked.
    await this.liftAboveMinimum();
    // The steps above act on the ACTIVE group. When the chat took the focus back first (seen in Cursor, where the
    // strip came out large and the chat was squeezed instead), the strip is still large: set its size directly.
    await this.forceSmall(panel);
    try {
      await vscode.commands.executeCommand(where === 'below' ? 'workbench.action.focusAboveGroup' : 'workbench.action.focusBelowGroup');
    } catch {
      /* cosmetic */
    }
    // The editor can lay the groups out again when the focus moves or the closed pane's group goes away: look twice more.
    for (let i = 0; i < 2; i++) {
      await new Promise((r) => setTimeout(r, 350));
      await this.forceSmall(panel);
    }
    await this.rememberIfSmall();
  }

  update(state: StripState): void {
    this.lastState = state;
    for (const v of this.host.views) v.webview.postMessage({ type: 'state', data: state });
    this.host.panel?.webview.postMessage({ type: 'state', data: state });
  }

  private html(pane: boolean): string {
    const nonce = Math.random().toString(36).slice(2);
    const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';`;
    return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style>
  /* No color-scheme line: with "light dark" the page canvas followed the operating system and stayed black on light themes. */
  body { margin: 0; padding: 4px 8px; font-family: var(--vscode-font-family); font-size: 12px;
         color: var(--vscode-foreground); user-select: none; }
  .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .chip { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
  .lbl { color: var(--vscode-foreground); opacity: 0.85; font-weight: 500; }
  .div { border-left: 1px solid color-mix(in srgb, var(--vscode-foreground) 22%, transparent); padding-left: 10px; }
  .dot { font-size: 9px; color: var(--vscode-charts-green); }
  .dot.old { color: var(--vscode-charts-orange); }
  /* Fill colours belong to the gauge bars only: a bare .warn also painted the warning mark's background. */
  .g-fill.ok   { background: var(--vscode-charts-green); }
  .g-fill.warn { background: var(--vscode-charts-yellow); }
  .g-fill.hot  { background: var(--vscode-charts-orange); }
  .g-fill.crit { background: var(--vscode-charts-red); }
  .pct { font-weight: 600; min-width: 30px; font-variant-numeric: tabular-nums; }
  .pct.ok   { color: var(--vscode-charts-green, #4ade80); }
  .pct.warn { color: var(--vscode-charts-yellow); }
  .pct.hot  { color: var(--vscode-charts-orange); }
  .pct.crit { color: var(--vscode-charts-red); }
  .pct.none { opacity: 0.6; }
  .qbadge { font-weight: 700; margin-left: 2px; cursor: help; }
  .qbadge.warn { color: var(--vscode-charts-yellow); }
  .qbadge.exhausted { color: var(--vscode-charts-red); }
  /* The light theme's own yellow and red are under 4.5 to 1 for a small mark. */
  body.vscode-light .qbadge.warn { color: color-mix(in srgb, var(--vscode-charts-yellow) 60%, var(--vscode-foreground)); }
  body.vscode-light .qbadge.exhausted { color: color-mix(in srgb, var(--vscode-charts-red) 85%, var(--vscode-foreground)); }
  .sub { opacity: 0.8; font-variant-numeric: tabular-nums; }
  .sub.reset:not(:empty)::before { content: '◷ '; opacity: 0.9; }
  .waiting { color: var(--vscode-charts-orange); }
  #fresh { opacity: 0.85; }
  .btn { cursor: pointer; border: none; background: transparent; color: var(--vscode-foreground);
         padding: 2px 6px; border-radius: 4px; font-size: 12px; font-family: inherit; }
  .btn:hover { background: var(--vscode-toolbar-hoverBackground); }
  .spacer { flex: 1; }
  /* Side bar view: the wrapper does not exist for layout, so the chips wrap as before. */
  #chips { display: contents; }
  #addons, #addons-start { display: contents; }
  .addon.ok { color: var(--vscode-charts-green, #4ade80); }
  .addon.warn { color: var(--vscode-charts-yellow); }
  .addon.error { color: var(--vscode-charts-red); }
  body.vscode-light .addon.warn { color: color-mix(in srgb, var(--vscode-charts-yellow) 60%, var(--vscode-foreground)); }
  body.vscode-light .addon.error { color: color-mix(in srgb, var(--vscode-charts-red) 85%, var(--vscode-foreground)); }
  button.addon { cursor: pointer; border: none; background: transparent; font-size: 12px; font-family: inherit; padding: 2px 6px; border-radius: 4px; }
  button.addon:hover { background: var(--vscode-toolbar-hoverBackground); }
${GAUGE_CSS}
  /* Look file (look.ts): each rule below repeats a colour from above with a --css-<token> variable in front of the built-in value. Nothing sets a variable until a look file is read. */
  body { color: var(--css-text, var(--vscode-foreground)); }
  .lbl { color: var(--css-label, var(--vscode-foreground)); }
  .div { border-left-color: var(--css-separator, color-mix(in srgb, var(--vscode-foreground) 22%, transparent)); }
  .dot { color: var(--css-ok, var(--vscode-charts-green)); }
  .dot.old { color: var(--css-stale, var(--vscode-charts-orange)); }
  .waiting { color: var(--css-waiting, var(--vscode-charts-orange)); }
  .g-fill.ok { background: var(--css-ok, var(--vscode-charts-green)); }
  .g-fill.warn { background: var(--css-warn, var(--vscode-charts-yellow)); }
  .g-fill.hot { background: var(--css-hot, var(--vscode-charts-orange)); }
  .g-fill.crit { background: var(--css-crit, var(--vscode-charts-red)); }
  .pct.ok, .addon.ok { color: var(--css-ok, var(--vscode-charts-green, #4ade80)); }
  .pct.warn, .qbadge.warn, .addon.warn { color: var(--css-warn, var(--vscode-charts-yellow)); }
  .pct.hot { color: var(--css-hot, var(--vscode-charts-orange)); }
  .pct.crit, .qbadge.exhausted, .addon.error { color: var(--css-crit, var(--vscode-charts-red)); }
  body.vscode-light .qbadge.warn, body.vscode-light .addon.warn { color: color-mix(in srgb, var(--css-warn, var(--vscode-charts-yellow)) 60%, var(--vscode-foreground)); }
  body.vscode-light .qbadge.exhausted, body.vscode-light .addon.error { color: color-mix(in srgb, var(--css-crit, var(--vscode-charts-red)) 85%, var(--vscode-foreground)); }
  .btn { color: var(--css-menu-text, var(--vscode-foreground)); }
  .btn:hover, button.addon:hover { background: var(--css-menu-hover-bg, var(--vscode-toolbar-hoverBackground)); }
  /* Button chips (an add-on view with kind 'button'): on = filled, off = outlined, empty = dashed. */
  .addon.btn-chip { cursor: pointer; border: 1px solid var(--css-buttonBorder, var(--vscode-button-border, color-mix(in srgb, var(--vscode-foreground) 25%, transparent)));
                    background: transparent; color: var(--css-text, var(--vscode-foreground)); padding: 1px 8px; border-radius: 10px; font-size: 12px; font-family: inherit; }
  .addon.btn-chip:hover { background: var(--css-menu-hover-bg, var(--vscode-toolbar-hoverBackground)); }
  .addon.btn-chip.on { background: var(--css-buttonOnBackground, var(--vscode-button-background)); color: var(--css-buttonOnForeground, var(--vscode-button-foreground)); border-color: transparent; font-weight: 600; }
  .addon.btn-chip.empty { opacity: 0.6; border-style: dashed; padding: 1px 6px; }
  .gauge .g-track { background: var(--css-track, color-mix(in srgb, var(--vscode-foreground) 18%, transparent)); }
  .gauge.ring .g-track { stroke: var(--css-track, color-mix(in srgb, var(--vscode-foreground) 18%, transparent)); }
  .gauge.ring .g-fill.ok { stroke: var(--css-ok, var(--vscode-charts-green)); }
  .gauge.ring .g-fill.warn { stroke: var(--css-warn, var(--vscode-charts-yellow)); }
  .gauge.ring .g-fill.hot { stroke: var(--css-hot, var(--vscode-charts-orange)); }
  .gauge.ring .g-fill.crit { stroke: var(--css-crit, var(--vscode-charts-red)); }
  body.pane { background: var(--css-pane-bg, var(--vscode-editor-background)); }
  /* Side bar view: everything wraps. Each gauge is its own item of the row, and a chip wider than the bar breaks. */
  body:not(.pane) #gauges { display: contents; }
  body:not(.pane) .chip { flex-wrap: wrap; white-space: normal; min-width: 0; }
  body:not(.pane) .lbl, body:not(.pane) .sub { white-space: nowrap; }
  body:not(.pane) .gauge.bar { flex-wrap: nowrap; }
  body:not(.pane) .gauge.bar .g-row { flex-wrap: wrap; }
  /* Editor pane: one line high. The chips shorten (fit.ts) and clip; Menu keeps its place. */
  body.pane { overflow: hidden; background: var(--vscode-editor-background); }
  body.pane .row { flex-wrap: nowrap; }
  body.pane #chips { display: flex; align-items: center; gap: 10px; flex: 1 1 0; min-width: 0; overflow: hidden; }
  body.pane .chip { flex: none; }
  body.pane .spacer { display: none; }
  body.pane .btn { flex: none; }
  body.pane.tight .row, body.pane.tight #chips, body.pane.tight #gauges { gap: 6px !important; }
  body.pane.tight .div { padding-left: 6px; }
  body.pane.tight .gauge, body.pane.tight .gauge .g-row { gap: 3px; }
  body.pane.tight .gauge .pct { min-width: 0; }
  body.pane.tight .gauge.bar .g-track { min-width: 40px; }
</style></head>
<body class="${pane ? 'pane' : ''}">
<div class="row" id="root">
 <div id="chips">
  <span id="addons-start"></span>
  <span class="chip div" id="c5"><span class="lbl" id="l5">5h</span><span class="pct" id="p5">…</span><span class="qbadge" id="q5" style="display:none"></span><span class="sub reset" id="r5"></span></span>
  <span class="chip div" id="cw"><span class="lbl" id="lw">WK</span><span class="pct" id="pw">…</span><span class="sub reset" id="rw"></span></span>
  <span class="chip" id="gauges" style="display:none;gap:10px"></span>
  <span class="chip div" id="cx" style="display:none"><span class="lbl" id="lcx">Context</span><span class="pct" id="pcx"></span></span>
  <span class="chip div waiting" id="wait" style="display:none"></span>
  <span class="chip div" id="fresh"><span class="dot" id="dot">●</span><span id="age">…</span></span>
  <span id="addons"></span>
 </div>
  <span class="spacer"></span>
  <button class="btn" id="gear" title="Full menu">Menu</button>
</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  let st = null, stKey = '';
  const $ = (id) => document.getElementById(id);
  // Any click or touch inside the strip (window, capture phase: sees chips, gear and empty space): tells the extension a person is using it, so the shrink is never held back.
  window.addEventListener('pointerdown', () => vscode.postMessage({ cmd: 'input' }), true);
  // 0.4.18 (owner 12-18: an account button took 5-10 clicks): the click above starts a shrink, and the repaint it causes replaces
  // the chip under the pointer, so a plain 'click' (press and release on the SAME element) was usually never fired.
  // 0.4.25 (owner 12-18: the MCP list flashed and closed): the same shrink also moves editor focus, and a webview that loses focus
  // mid-press never sees the release, so waiting for the release lost clicks. The chip now acts on the press itself.
  function addonAt(t) { const el = t && t.closest ? t.closest('[data-addon]') : null; return el ? el.getAttribute('data-addon') : null; }
  function sendAddon(id) { vscode.postMessage({ cmd: 'addon', id: id }); }
  window.addEventListener('pointerdown', (e) => { const id = e.button === 0 ? addonAt(e.target) : null; if (id) sendAddon(id); }, true);
  $('gear').addEventListener('click', () => vscode.postMessage({ cmd: 'menu' }));

  ${GAUGE_JS}
  ${FIT_JS}
  ${splitAddons.toString()}
  ${resetClock.toString()}
  const PANE = document.body.classList.contains('pane');
  // Look file (look.ts): colours become --css-<token> variables on the page, labels replace a few fixed texts.
  const LABELS = { 'five-hour': '5h', weekly: 'WK', context: 'Context', menu: 'Menu', 'no-reading': 'no reading' };
  let look = { colors: {}, labels: {} };
  function lab(id) { return Object.prototype.hasOwnProperty.call(look.labels, id) ? look.labels[id] : LABELS[id]; }
  function applyLook(m) {
    const root = document.documentElement.style;
    for (const k of Object.keys(look.colors)) root.removeProperty('--css-' + k);
    const colors = {}, labels = {};
    for (const [k, v] of Object.entries(m.colors || {})) {
      if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(k) && typeof v === 'string') { colors[k] = v; root.setProperty('--css-' + k, v); }
    }
    for (const [k, v] of Object.entries(m.labels || {})) if (typeof v === 'string' && Object.prototype.hasOwnProperty.call(LABELS, k)) labels[k] = v;
    look = { colors, labels };
    render();
  }
  function cls(p) { return p == null ? 'none' : p >= 95 ? 'crit' : p >= 90 ? 'hot' : p >= 85 ? 'warn' : 'ok'; }
  function countdown(iso) {
    if (!iso) return '';
    const ms = Date.parse(iso) - Date.now();
    if (isNaN(ms)) return '';
    if (ms <= 0) return 'resets now';
    const min = Math.floor(ms / 60000), d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    return 'resets ' + (d > 0 ? d + 'd ' + h + 'h' : h > 0 ? h + 'h ' + m + 'm' : m + 'm');
  }
  function clock(iso) {
    if (!iso) return 'never';
    const t = Date.parse(iso);
    if (isNaN(t)) return 'unknown';
    return resetClock(t, Date.now());
  }
  function pctText(w) { return w.state === 'ok' && w.pct != null ? Math.round(w.pct) + '%' : '–'; }
  // Text and the bars / rings colour the same number by different rules, so each hover says which.
  const USED_COLOUR = 'Colour shows how much is used: green below 85%, yellow from 85%, orange from 90%, red from 95%.';
  const PACE_EXAMPLE = 'Example: 61% used with 40% of the week gone is ahead of pace, so the gauge is red.';
  const PACE_COLOUR = 'Colour shows pace: green while the share used is no more than the share of time passed, yellow up to 10 points over, red beyond that.';
  function isPace(w) { return normStyle(st.gaugeStyle) !== 'text' && !!w.resetsAt; }
  // The gauges lead with the pace rule and one example, so red at 61% is not read as a bug.
  function withColour(title, w, five) {
    if (w.state === 'ok' && isPace(w)) return PACE_COLOUR + ' ' + PACE_EXAMPLE + '\\n' + title;
    return title + colourNote(w, five);
  }
  function colourNote(w, five) {
    if (w.state !== 'ok') return '';
    // With no reset time there is no pace to compare with: the gauges then use the same rule as text.
    return '\\n' + USED_COLOUR + (five && normStyle(st.gaugeStyle) === 'text' ? ' The 5-hour number is also yellow when the limit is predicted before the reset.' : '');
  }
  function winTitle(w, what) {
    if (w.state === 'waiting' && !w.resetsAt) return 'No reading of the ' + what + ' window yet. It appears after the next reply in a terminal Claude Code session.';
    if (w.state === 'waiting') return 'The ' + what + ' window reset at ' + clock(w.resetsAt) + '. Waiting for the next reply in a terminal Claude Code session to report it.';
    if (w.state === 'absent') return 'Claude Code did not report the ' + what + ' window. Usage windows are sent only for Pro and Max subscribers, after the first reply of a session.';
    return 'Share of the ' + what + ' window already USED (' + Math.round(w.pct) + '%). Resets ' + clock(w.resetsAt) + '.';
  }
  function render() {
    if (!st) return;
    const chips = $('chips');
    // Side bar: always the full text. Pane: the first level whose chips fit on the one line.
    if (!PANE || !chips.clientWidth) { paint(0); return; }
    const fits = () => chips.scrollWidth <= chips.clientWidth;
    const lvl = fitLevel(paint, fits);
    // Still too wide at the tightest level: hide add-on chips, lowest priority first. Menu is outside this box and stays.
    if (lvl === LAST && !fits()) fitAddons(shownAddons(LAST).length, (hidden) => paintAddons(LAST, hidden), fits);
  }
  // Chips added by other extensions: plain text only (textContent), one button when the add-on handles clicks.
  function shownAddons(level) { return (st.addons || []).filter((a) => a.views[level]); }
  function paintAddons(level, hidden) {
    const parts = splitAddons(shownAddons(level), hidden);
    for (const [boxId, list] of [['addons-start', parts.start], ['addons', parts.end]]) {
      const box = $(boxId);
      box.textContent = '';
      for (const a of list) {
        const v = a.views[level];
        const el = document.createElement(a.clickable ? 'button' : 'span');
        el.className = v.kind === 'button'
          ? 'chip addon btn-chip ' + (v.state === 'on' || v.state === 'empty' ? v.state : 'off')
          : 'chip div addon' + (v.severity ? ' ' + v.severity : '');
        el.textContent = v.text;
        if (v.tooltip) el.title = v.tooltip;
        if (a.clickable) {
          el.setAttribute('data-addon', a.id);
          // Mouse and touch go through press/release above; a click with no pointer (Enter or Space on the focused chip) is sent here.
          el.addEventListener('click', (e) => { if (e.detail === 0) sendAddon(a.id); });
        }
        box.appendChild(el);
      }
    }
  }
  function paint(level) {
    paintAddons(level, 0);
    $('l5').textContent = lab('five-hour');
    $('lw').textContent = lab('weekly');
    $('lcx').textContent = lab('context');
    $('gear').textContent = lab('menu');
    document.body.classList.toggle('tight', level >= LAST);
    const f = st.fiveHour, w = st.weekly;
    const p5 = f.state === 'ok' ? f.pct : null, pw = w.state === 'ok' ? w.pct : null;
    $('p5').textContent = pctText(f);
    $('pw').textContent = pctText(w);
    $('p5').className = 'pct ' + cls(p5);
    $('pw').className = 'pct ' + cls(pw);
    $('p5').title = withColour(winTitle(f, '5-hour'), f, true);
    $('pw').title = withColour(winTitle(w, '7-day'), w, false);
    // 0.4.18: while the 5h badge is on, its reset time is never dropped for space (owner 12-18: no reset time was visible).
    const keep5 = !!(st.five && f.state === 'ok' && st.five.badge);
    $('r5').textContent = f.state === 'ok' ? resetText(countdown(f.resetsAt), keep5 ? Math.min(level, 5) : level) : '';
    $('rw').textContent = w.state === 'ok' ? resetText(countdown(w.resetsAt), level) : '';
    // 5h hover card + state badge (warn: limit predicted before the reset; exhausted: 100%).
    if (st.five && f.state === 'ok') {
      $('p5').title = withColour(st.five.title, f, true);
      $('q5').style.display = st.five.badge ? '' : 'none';
      $('q5').textContent = st.five.badge;
      $('q5').className = 'qbadge ' + st.five.state;
      $('q5').title = st.five.badgeTitle;
      $('q5').setAttribute('role', 'img');
      $('q5').setAttribute('aria-label', st.five.badgeTitle);
      if (st.five.state === 'warn') $('p5').className = 'pct warn';
      if (st.five.state === 'exhausted') $('p5').className = 'pct crit';
    } else {
      $('q5').style.display = 'none';
    }
    // Context chip: shown in every gauge style; a level of over means the window size is unknown or wrong.
    const cx = st.context;
    $('cx').style.display = cx ? '' : 'none';
    if (cx) {
      $('pcx').textContent = contextText(cx.text, level);
      $('pcx').className = 'pct ' + (cx.level === 'over' ? 'crit' : cx.level === 'warn' ? 'hot' : 'ok');
      $('cx').title = cx.tooltip;
    }
    // A window that reset since the last reading is never shown as current.
    const waiting = f.state === 'waiting' || w.state === 'waiting';
    $('wait').style.display = waiting ? '' : 'none';
    $('wait').textContent = !waiting ? '' : st.missing ? waitText('set up the status line, then reply in a terminal Claude Code session', level, 'set up') : waitText('waiting for a terminal Claude Code reply', level);
    $('wait').title = !waiting ? '' : st.missing ? st.freshTitle : 'The usage window reset since the last reading, so the old number is hidden. Send a message in a terminal Claude Code session: the strip fills in after its next reply.';
    // Freshness: dot + age; the sentence lives on hover.
    if (st.writtenAt) {
      const ageMin = Math.max(0, Math.floor((Date.now() - Date.parse(st.writtenAt)) / 60000));
      const past = st.stale || ageMin >= st.staleMin;
      const ageTxt = ageMin < 1 ? 'just now' : (ageMin < 60 ? ageMin + 'm ago' : Math.round(ageMin / 60) + 'h ago');
      $('age').textContent = ageText(past, ageTxt, level);
      $('dot').textContent = past ? '\\u26A0' : '\\u25CF';
      $('dot').className = 'dot' + (past ? ' old' : '');
      $('fresh').title = st.freshTitle;
    } else {
      $('age').textContent = lab('no-reading');
      $('dot').textContent = '\\u25CF';
      $('dot').className = 'dot old';
      $('fresh').title = st.freshTitle || 'No usage reading yet. Run Claude Status Strip: Set up status line, then send a message in a terminal Claude Code session.';
    }
    // bars / rings: same numbers, drawn as gauges; text mode is untouched.
    const gs = normStyle(st.gaugeStyle);
    for (const id of ['c5', 'cw']) $(id).style.display = gs === 'text' ? '' : 'none';
    $('gauges').style.display = gs === 'text' ? 'none' : '';
    if (gs !== 'text') {
      const now = Date.now();
      const e5 = elapsedPct(f.resetsAt, FIVE_HOUR_MS, now), ew = elapsedPct(w.resetsAt, WEEK_MS, now);
      const gg = [
        { id: '5h', label: lab('five-hour'), name: '5 hour usage', pct: p5, elapsedPct: f.state === 'ok' ? e5 : null, reset: f.state === 'ok' ? countdown(f.resetsAt) : '', cls: paceClass(p5, f.state === 'ok' ? e5 : null), title: $('p5').title,
          mark: st.five && f.state === 'ok' && st.five.badge ? { text: st.five.badge, state: st.five.state, title: st.five.badgeTitle } : null },
        { id: 'wk', label: lab('weekly'), name: 'Weekly usage', pct: pw, elapsedPct: w.state === 'ok' ? ew : null, reset: w.state === 'ok' ? countdown(w.resetsAt) : '', cls: paceClass(pw, w.state === 'ok' ? ew : null), title: $('pw').title }
      ];
      $('gauges').innerHTML = gg.map((g) => gaugeHtml(gs, g)).join('');
      for (const e of $('gauges').querySelectorAll('.sub.reset')) e.textContent = resetText(e.textContent, keep5 && e.closest('#g-5h') ? Math.min(level, 5) : level);
    }
  }
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'state') {
      // 0.4.18: the same state again (a repaint with nothing new) does not redraw, so chips are not rebuilt for nothing.
      const key = JSON.stringify(e.data.data);
      if (key === stKey && st) return;
      stKey = key; st = e.data.data; render();
    }
    else if (e.data && e.data.type === 'look') applyLook(e.data);
  });
  window.addEventListener('resize', render);
  // relative-age labels only; no data is fetched here
  setInterval(render, 30000);
</script>
</body></html>`;
  }
}
