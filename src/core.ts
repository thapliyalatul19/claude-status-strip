import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  Settled,
  USAGE_DIR,
  USAGE_FILE,
  SOURCE_NAME,
  SETUP_TEXT,
  WAITING_TEXT,
  fmtCountdown,
  fmtPct,
  fmtResetClock,
  feedPath,
  newerReading,
  readFeedFile,
  readUsageFile,
  settle
} from './data';
import { ApiRegistry, RefreshInfo } from './api';
import { normStyle, nextStyle } from './gauges';
import { barText, barTone } from './barText';
import { SystemProcs, WindowResolver, windowChip } from './windowChat';
import { NO_READING, fiveHourCard, freshCard, pushPoint, ratePerHour, savedPoints, sinceWindowStart } from './quotaHover';
import { AutoSetupResult, autoInstallStatusLine, installScript, isInstalledExtensionPath, statusLineSnippet, undoAutoInstall } from './setup';
import { Host, StripState, StripViewProvider } from './stripView';
import { startLook } from './look';
import { startHeartbeat, ownVersion } from './heartbeat';
import { CallScanner, DEFAULT_LIMITS, McpSummary, configuredServers, summarize } from './mcp';
import { McpCost, measure } from './mcpCost';
import { advise } from './mcpAdvice';
import { findNewerInstall } from './restartHint';

/**
 * Reads usage numbers and paints them. The default source is the file bin/status-strip-statusline.js
 * writes from Claude Code's status-line input. It makes no network calls and reads no login token.
 * The extension writes the user's Claude settings in one case only: the automatic set-up on first run (setup.ts), which changes the
 * statusLine key alone, keeps a backup and offers Undo. Everything else only reads them.
 */

export const COMMANDS = [
  'claudeStatusStrip.menu',
  'claudeStatusStrip.setupStatusLine',
  'claudeStatusStrip.openUsagePage',
  'claudeStatusStrip.openStripAbove',
  'claudeStatusStrip.openStripBelow',
  'claudeStatusStrip.cycleGaugeStyle'
];

const NL = String.fromCharCode(10);
const REPAINT_MS = 30 * 1000; // a repaint only re-reads the local file
const POLL_MS = 5 * 1000; // a stat of two small files
const MCP_FIRST_MS = 20 * 1000;
const FAILED_KEY = '__claudeStatusStripFailedInPlace';
const MCP_EVERY_MS = 15 * 60 * 1000;

export interface Core {
  dispose(): void;
  viewAdded(v: vscode.WebviewView): void;
  panelAdded(p: vscode.WebviewPanel): void;
  onMessage(m: any): void;
  command(id: string): void;
}

export function start(host: Host, context: vscode.ExtensionContext, statusItem: vscode.StatusBarItem, registry: ApiRegistry = new ApiRegistry(), log: (line: string) => void = () => undefined): Core {
  const subs: vscode.Disposable[] = [];
  const strip = new StripViewProvider(host);
  const procs = new SystemProcs();
  const resolver = new WindowResolver({ hostPid: process.pid, procs, onChange: () => refresh() });
  const cfg = <T>(key: string, dflt: T): T => vscode.workspace.getConfiguration('claudeStatusStrip').get<T>(key, dflt);
  const staleAfterMinutes = (): number => {
    const v = cfg<number>('staleAfterMinutes', 30);
    return typeof v === 'number' && isFinite(v) && v > 0 ? v : 30;
  };

  const feedFile = (): string => feedPath(cfg<string>('usageFeedFile', ''));
  /** Both usage files are read; the one written later is shown. */
  const readBest = () => newerReading(readUsageFile(), readFeedFile(feedFile()));

  // The 5h readings behind the pace warning, kept in the extension's own state across reloads.
  const SERIES_KEY = 'fiveHourSeries';
  let series = savedPoints(context.globalState.get(SERIES_KEY));
  let lastSeriesKey = '';
  let mcp: McpSummary | null = null;
  const COST_KEY = 'mcpCost.v1';
  const COST_TRIED_KEY = 'mcpCost.triedAt';
  const savedCost = context.globalState.get<McpCost>(COST_KEY);
  let mcpCost: McpCost | null = savedCost && typeof savedCost.at === 'number' && Array.isArray(savedCost.servers) ? savedCost : null;
  /** Size and time of both usage files at the last repaint. */
  const stampOf = (f: string): string => { try { const st = fs.statSync(f); return st.size + ':' + st.mtimeMs; } catch { return '-'; } };
  const usageStamp = (): string => stampOf(USAGE_FILE) + '|' + stampOf(feedFile());
  let lastSeenStamp = '';

  // 0.4.18 (owner 12-18: the strip showed 67% while the window was at 96%): a throw inside one repaint used to leave the
  // numbers frozen until the window was reloaded. Each repaint now catches, logs once per message, and always ends.
  let lastRefreshError = '';
  function refresh(): void {
    try {
      refreshOnce();
      lastRefreshError = '';
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg !== lastRefreshError) log('repaint failed: ' + msg);
      lastRefreshError = msg;
    } finally {
      registry.setBusy(false);
    }
    lastSeenStamp = usageStamp();
  }

  function refreshOnce(): void {
    const now = Date.now();
    registry.setBusy(true);
    const reading = readBest();
    const s: Settled = settle(reading, staleAfterMinutes(), now);
    // Rate series for the 5h hover: one point per distinct reading.
    if (reading && s.fiveHour.state === 'ok' && s.fiveHour.pct !== null) {
      const key = `${reading.writtenAt}|${s.fiveHour.pct}`;
      if (key !== lastSeriesKey) {
        lastSeriesKey = key;
        series = pushPoint(sinceWindowStart(series, s.fiveHour.resetsAt), { t: Date.parse(reading.writtenAt), pct: s.fiveHour.pct }, now);
        void context.globalState.update(SERIES_KEY, series);
      }
    }
    const override = cfg<number>('contextWindowOverride', 0);
    const chip = cfg<boolean>('contextChipEnabled', true)
      ? windowChip({ hostPid: process.pid, procs, resolver, matchWindow: cfg<boolean>('contextMatchWindow', true), folders: (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath), override: typeof override === 'number' ? override : 0, showUsed: cfg<boolean>('contextShowUsed', false) })
      : null;
    const addons = registry.renderChips(now);
    // An add-on chip may add one short text to the status bar item (its full-width view, level 0).
    const addonBar = addons.map((a) => (a.views[0] && a.views[0].statusBar) || '').filter((t) => t);
    paintStatusBar(s, chip ? chip.bar : null, chip ? chip.level : null, registry.renderSections(), addonBar);

    const state: StripState = {
      fiveHour: s.fiveHour,
      weekly: s.weekly,
      writtenAt: s.writtenAt,
      source: s.source,
      stale: s.stale,
      staleMin: staleAfterMinutes(),
      five: s.fiveHour.state === 'ok' ? fiveHourCard(s.fiveHour.pct, s.fiveHour.resetsAt, ratePerHour(sinceWindowStart(series, s.fiveHour.resetsAt), now), now) : null,
      context: chip ? { text: chip.text, tooltip: chip.tooltip, level: chip.level } : null,
      missing: s.missing,
      freshTitle: s.missing ? NO_READING : freshCard(s.writtenAt, s.stale, now, s.source === 'external' ? 'the usage feed file' : undefined),
      gaugeStyle: normStyle(cfg<string>('gaugeStyle', 'bars')),
      addons
    };
    strip.update(state);
    const info: RefreshInfo = {
      five: { pct: s.fiveHour.pct, resetsAt: s.fiveHour.resetsAt, state: s.fiveHour.state },
      week: { pct: s.weekly.pct, resetsAt: s.weekly.resetsAt, state: s.weekly.state },
      context: chip ? { text: chip.text, level: chip.level } : null,
      source: s.source,
      writtenAt: s.writtenAt,
      stale: s.stale,
      missing: s.missing
    };
    registry.fireRefresh(info);
  }

  function paintStatusBar(s: Settled, ctxText: string | null, chipLevel: 'ok' | 'warn' | 'over' | null, sections: string[], addonBar: string[] = []): void {
    if (!cfg<boolean>('statusBarEnabled', true)) {
      statusItem.hide();
      return;
    }
    const body = barText(s, ctxText);
    const staleTag = !s.missing && s.stale ? ' · STALE' : '';
    const extra = addonBar.length ? ' · ' + addonBar.join(' · ') : '';
    statusItem.text = `$(dashboard) ${body}${staleTag}${extra}`;
    const tone = barTone(s, chipLevel);
    statusItem.backgroundColor = tone === 'error' ? new vscode.ThemeColor('statusBarItem.errorBackground')
      : tone === 'warning' ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    const md = new vscode.MarkdownString(undefined, true);
    md.appendMarkdown('**Claude Status Strip**\n\n');
    if (s.missing) {
      md.appendMarkdown('_No usage reading yet._\n\n1. Run **Claude Status Strip: Set up status line** and add the JSON it shows to `~/.claude/settings.json`.\n2. Open a terminal Claude Code session and send a message.\n\n');
    } else {
      const row = (name: string, w: { state: string; pct: number | null; resetsAt: string | null }) =>
        w.state === 'ok' ? `| ${name} | ${fmtPct(w.pct)} | ${fmtCountdown(w.resetsAt)} (${fmtResetClock(w.resetsAt)}) |\n`
          : w.state === 'waiting' ? `| ${name} | ${WAITING_TEXT} | |\n` : `| ${name} | not reported | |\n`;
      md.appendMarkdown(
        `| window | used | resets |\n|---|---|---|\n` + row('5-hour', s.fiveHour) + row('weekly (all models)', s.weekly) + '\n'
      );
      md.appendMarkdown(`_${SOURCE_NAME[s.source ?? 'statusline']}, written ${new Date(s.writtenAt).toLocaleTimeString()}${s.stale ? ' — **STALE**' : ''}_\n\n`);
    }
    for (const text of sections) md.appendMarkdown('---' + NL + NL + text + NL + NL);
    if (mcp && cfg<boolean>('mcpLine', true)) md.appendMarkdown('---' + NL + NL + advise(mcp, mcpCost).hover + NL + NL);
    md.appendMarkdown('$(gear) click for menu');
    statusItem.tooltip = md;
    statusItem.show();
  }

  async function setupStatusLine(): Promise<void> {
    let script = context.asAbsolutePath(path.join('bin', 'status-strip-statusline.js'));
    let copied = false;
    try {
      script = installScript(script);
      copied = true;
    } catch {
      /* fall back to the path inside the extension folder */
    }
    const snippet = statusLineSnippet(script);
    const detail = [
      'Steps. This command does not edit your Claude settings; you paste the entry yourself (the automatic set-up on first run does it for you unless it was turned off or could not run).',
      '1. Click "Copy JSON" (or copy the entry below).',
      '2. Open your Claude settings file: ~/.claude/settings.json (on Windows: C:\\Users\\<you>\\.claude\\settings.json). Paste the entry inside the top-level { }, with a comma between it and its neighbours. Save.',
      '3. Open a terminal and start Claude Code (run: claude). Send a message. The strip fills in after the first reply.',
      '',
      snippet,
      '',
      'Needs Node.js on your PATH (run: node --version).',
      copied
        ? `The script was copied to ${script}, so this entry keeps working after extension updates.`
        : 'The script could not be copied, so this points inside the extension folder. It will break when the extension updates.',
      'Already have a statusLine? Keep it by appending  --then "<your existing command>"  inside the command string.',
      'Chats in the VS Code Claude panel do not run the status line, so the strip fills in from terminal sessions only.'
    ].join('\n');
    watchUsage();
    const pick = await vscode.window.showInformationMessage('Claude Status Strip: set up the status line', { modal: true, detail }, 'Copy JSON');
    if (pick === 'Copy JSON') {
      await vscode.env.clipboard.writeText(snippet);
      void vscode.window.setStatusBarMessage('Status line JSON copied', 3000);
    }
  }

  // Every list the strip opens goes through here: ignoreFocusOut, and the strip's shrink holds its focus moves while it shows.
  async function pickList<T extends vscode.QuickPickItem>(items: T[], opts: vscode.QuickPickOptions): Promise<T | undefined> {
    const release = strip.holdFocus();
    try {
      return await vscode.window.showQuickPick(items, { ...opts, ignoreFocusOut: true });
    } finally {
      release();
    }
  }

  async function menu(): Promise<void> {
    const items: (vscode.QuickPickItem & { cmd?: string; run?: () => void })[] = [
      { label: '$(gear) Set up status line', cmd: 'claudeStatusStrip.setupStatusLine' },
      { label: '$(layout) Show strip below the chat', cmd: 'claudeStatusStrip.openStripBelow' },
      { label: '$(layout) Show strip above the chat', cmd: 'claudeStatusStrip.openStripAbove' },
      { label: '$(symbol-color) Cycle gauge style', cmd: 'claudeStatusStrip.cycleGaugeStyle' },
      { label: '$(globe) Open claude.ai usage page', cmd: 'claudeStatusStrip.openUsagePage' }
    ];
    if (mcp && cfg<boolean>('mcpLine', true)) {
      const a = advise(mcp, mcpCost);
      items.push({ label: (a.action ? '$(warning) ' : '$(check) ') + a.chipText, detail: a.headline, run: () => void showMcp() });
      items.push({ label: '$(refresh) Check MCP servers again now', detail: 'Normally checked once a day. Takes a few seconds and uses none of your Claude allowance.', run: () => void measureCost(true) });
    }
    for (const group of registry.menuGroups()) {
      items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
      for (const it of group) items.push({ label: it.label, detail: it.detail, run: () => registry.runItem(it) });
    }
    const s = settle(readBest(), staleAfterMinutes(), Date.now());
    const sel = await pickList(items, {
      title: s.missing ? `Claude Status Strip — ${SETUP_TEXT}` : `Claude — 5h ${fmtPct(s.fiveHour.pct)} · wk ${fmtPct(s.weekly.pct)}${s.stale ? ' · STALE' : ''}`
    });
    if (sel?.run) sel.run();
    else if (sel?.cmd) await vscode.commands.executeCommand(sel.cmd);
  }

  async function command(id: string): Promise<void> {
    switch (id) {
      case 'claudeStatusStrip.menu': return menu();
      case 'claudeStatusStrip.setupStatusLine': return setupStatusLine();
      case 'claudeStatusStrip.cycleGaugeStyle': {
        const next = nextStyle(cfg<string>('gaugeStyle', 'bars'));
        await vscode.workspace.getConfiguration('claudeStatusStrip').update('gaugeStyle', next, vscode.ConfigurationTarget.Global);
        refresh();
        void vscode.window.setStatusBarMessage('Claude Status Strip gauges: ' + next, 3000);
        return;
      }
      case 'claudeStatusStrip.openUsagePage': void vscode.env.openExternal(vscode.Uri.parse('https://claude.ai/settings/usage')); return;
      case 'claudeStatusStrip.openStripAbove': await strip.openPanel('above'); look.postAll(); return;
      case 'claudeStatusStrip.openStripBelow': await strip.openPanel('below'); look.postAll(); return;
    }
  }

  function onMessage(m: any): void {
    if (m && m.cmd === 'menu') void menu();
    else if (m && m.cmd === 'addon') registry.clickChip(m.id);
    else if (m && m.cmd === 'input') strip.noteInput();
  }

  // Watch the folder of each usage file (the status-line file and the feed file): a write to either means re-read and repaint.
  let t: NodeJS.Timeout | undefined;
  const watchers = new Map<string, fs.FSWatcher>();
  function watchUsage(): void {
    const dirs = [USAGE_DIR, path.dirname(feedFile())];
    for (const dir of dirs) {
      if (watchers.has(dir) || !fs.existsSync(dir)) continue;
      try {
        const w = fs.watch(dir, (_e, f) => {
          // The names are read each time, so a changed setting needs no new watcher in the same folder.
          if (!f || (String(f) !== path.basename(USAGE_FILE) && String(f) !== path.basename(feedFile()))) return;
          if (t) clearTimeout(t);
          t = setTimeout(refresh, 300);
        });
        // 0.4.18: a watcher that errors (folder removed, network drive) is dropped so the next tick makes a new one;
        // without a listener the error was thrown in the extension host and the watcher stayed dead.
        w.on('error', () => { try { w.close(); } catch { /* closed */ } if (watchers.get(dir) === w) watchers.delete(dir); });
        watchers.set(dir, w);
      } catch {
        /* best-effort; the repaint tick still runs */
      }
    }
  }
  subs.push({ dispose: () => { if (t) clearTimeout(t); for (const w of watchers.values()) w.close(); watchers.clear(); } });
  watchUsage();

  // The Context chip follows the chat tab in front.
  const tabs = vscode.window?.tabGroups;
  if (tabs) subs.push(tabs.onDidChangeTabs(() => refresh()), tabs.onDidChangeTabGroups(() => refresh()));

  // Auto-open (claudeStatusStrip.autoOpen, default "below"): the first time in a window that a Claude Code chat tab is
  // the tab in front, the strip pane opens below (or above) it. Once per window: a pane the user closes stays closed
  // until the next window. A pane that already exists, or one VS Code is bringing back, counts as open.
  let autoDone = false;
  const viewTypeOf = (t: vscode.Tab | undefined): string => String((t?.input as { viewType?: unknown } | undefined)?.viewType ?? '');
  const maybeAutoOpen = (): void => {
    if (autoDone || !tabs) return;
    try {
      const where = cfg<string>('autoOpen', 'below');
      if (where !== 'below' && where !== 'above') return;
      const stripTab = (tabs.all ?? []).some((g) => g.tabs.some((t) => /claudeStatusStrip\.panel/.test(viewTypeOf(t))));
      if (host.panel || stripTab) { autoDone = true; return; }
      if (!/claudeVSCodePanel/.test(viewTypeOf(tabs.activeTabGroup?.activeTab))) return;
      autoDone = true;
      void strip.openPanel(where).then(() => look.postAll(), () => undefined);
    } catch {
      /* best-effort: the menu commands still open the pane */
    }
  };
  // Cursor has no side bar slot of Claude Code's for the docked strip, so Cursor puts it in the Explorer. With the strip
  // row open beside the chat that is a second copy of the same numbers: there the docked one is hidden while the row is
  // open. (Done here, not in the shell, so an in-place update carries it.)
  const forkWithoutSlot = /cursor/i.test(String(vscode.env?.appName ?? ''));
  let dockedHidden: boolean | undefined;
  const syncDocked = (): void => {
    const hide = forkWithoutSlot && !!host.panel;
    if (hide === dockedHidden) return;
    dockedHidden = hide;
    try { void vscode.commands.executeCommand('setContext', 'claudeStatusStrip.hideDocked', hide); } catch { /* cosmetic */ }
  };
  if (forkWithoutSlot) {
    syncDocked();
    const dockTick = setInterval(syncDocked, 1000);
    subs.push({ dispose: () => clearInterval(dockTick) });
    if (tabs) subs.push(tabs.onDidChangeTabs(() => syncDocked()));
  }
  if (tabs) {
    subs.push(tabs.onDidChangeTabs(() => maybeAutoOpen()), tabs.onDidChangeTabGroups(() => maybeAutoOpen()));
    const first = setTimeout(maybeAutoOpen, 1500);
    subs.push({ dispose: () => clearTimeout(first) });
  }
  const tick = setInterval(() => { watchUsage(); refresh(); }, REPAINT_MS);
  subs.push({ dispose: () => clearInterval(tick) });
  // 0.4.18: a cheap check every 5 s of the two usage files' size and time. A new reading repaints within 5 s even when
  // the folder watcher missed it (Windows drops watcher events under load), instead of waiting for the 30 s tick.
  const poll = setInterval(() => { if (usageStamp() !== lastSeenStamp) refresh(); }, POLL_MS);
  subs.push({ dispose: () => clearInterval(poll) });
  // Coming back to the window repaints at once.
  const winState = vscode.window?.onDidChangeWindowState;
  if (typeof winState === 'function') subs.push(winState((e) => { if (e.focused) refresh(); }));

  // MCP line (0.4.18): config names are read on each pass; Claude Code's chat files are scanned off the repaint path,
  // the first time 20 s after start, then every 15 minutes, reading only what was added since the last pass.
  const scanner = new CallScanner();
  let mcpRunning = false;
  async function scanMcp(): Promise<void> {
    if (mcpRunning || !cfg<boolean>('mcpLine', true)) return;
    mcpRunning = true;
    try {
      const daysRaw = cfg<number>('mcpSeenDays', 14);
      const days = typeof daysRaw === 'number' && isFinite(daysRaw) && daysRaw >= 1 ? Math.min(90, Math.floor(daysRaw)) : 14;
      const configured = configuredServers({
        home: os.homedir(),
        folders: (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath),
        appData: process.platform === 'win32' ? process.env.APPDATA || null : null
      });
      const r = await scanner.scan({ ...DEFAULT_LIMITS, days });
      mcp = summarize(configured, r.calls, days, r.filesRead, r.partial, Date.now());
      refresh();
      // A first pass cut short by the size limit goes on 30 s later, not in 15 minutes.
      if (r.partial) { const again = setTimeout(() => void scanMcp(), 30 * 1000); subs.push({ dispose: () => clearTimeout(again) }); }
    } catch (e) {
      log('MCP scan failed: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      mcpRunning = false;
    }
  }
  async function showMcp(): Promise<void> {
    if (!mcp) return;
    const a = advise(mcp, mcpCost);
    const picks = a.items.map((i) => i.separator ? { label: i.label, kind: vscode.QuickPickItemKind.Separator } : { label: i.label, description: i.description, detail: i.detail, copy: i.copy });
    const sel = await pickList(picks as (vscode.QuickPickItem & { copy?: string })[], {
      title: a.headline,
      matchOnDescription: true,
      matchOnDetail: true
    });
    if (sel?.copy) {
      await vscode.env.clipboard.writeText(sel.copy);
      void vscode.window.showInformationMessage('Copied: ' + sel.copy + ' (paste it in a terminal and press Enter).');
    }
  }
  // MCP token cost (0.4.19): Claude Code's /context, run headless. No model call (0 turns, cost 0, measured on 2.1.295);
  // it starts the configured MCP servers to list their tools, as opening a chat does. claudeStatusStrip.mcpMeasure:
  // "daily" (default) measures at most once a day, a minute after start; "manual" only from the menu. Windows share
  // the result and the last try, so several windows do not each run it.
  let measuring = false;
  async function measureCost(manual = false): Promise<void> {
    if (measuring) return;
    measuring = true;
    void context.globalState.update(COST_TRIED_KEY, Date.now());
    try {
      const cwd = (vscode.workspace.workspaceFolders || [])[0]?.uri.fsPath || os.homedir();
      const r = await measure(cwd);
      if (r.cost) {
        mcpCost = r.cost;
        await context.globalState.update(COST_KEY, r.cost);
        log('MCP cost measured: ' + r.cost.upfrontTokens + ' up front, ' + r.cost.deferredTokens + ' on use, ' + r.cost.servers.length + ' servers');
        refresh();
        if (manual && mcp) void vscode.window.showInformationMessage(advise(mcp, r.cost).headline);
      } else {
        log('MCP cost not measured: ' + r.reason);
        if (manual) void vscode.window.showWarningMessage('Claude Status Strip could not measure MCP token cost: ' + r.reason + '. It needs the claude command on your PATH.');
      }
    } finally {
      measuring = false;
    }
  }
  const DAY = 24 * 3600 * 1000;
  const maybeMeasure = (): void => {
    if (!cfg<boolean>('mcpLine', true) || cfg<string>('mcpMeasure', 'daily') !== 'daily') return;
    const latest = context.globalState.get<McpCost>(COST_KEY);
    const tried = context.globalState.get<number>(COST_TRIED_KEY) ?? 0;
    if (latest && typeof latest.at === 'number') mcpCost = latest;
    const now = Date.now();
    if ((!mcpCost || now - mcpCost.at > DAY) && now - tried > 6 * 3600 * 1000) void measureCost();
  };
  const costFirst = setTimeout(maybeMeasure, 60 * 1000);
  const costTick = setInterval(maybeMeasure, 3600 * 1000);
  subs.push({ dispose: () => { clearTimeout(costFirst); clearInterval(costTick); } });

  // "Restart for x.y.z" (0.4.19): a newer build of this extension is installed but this window still runs the old one.
  const extPath = (context.extension as { extensionPath?: unknown } | undefined)?.extensionPath;
  const extId = String((context.extension as { id?: unknown } | undefined)?.id ?? 'thapliyalatul19.claude-status-strip');
  const runningVersion = ownVersion(__dirname);
  let newerVersion: string | null = null;
  const checkNewer = (): void => {
    const found = findNewerInstall(typeof extPath === 'string' ? extPath : undefined, extId, runningVersion);
    // A build that failed to start in place in this window is not offered again until the window opens anew.
    const v = found && (globalThis as Record<string, unknown>)[FAILED_KEY] === found ? null : found;
    if (v !== newerVersion) { newerVersion = v; registry.changed(); }
  };
  try {
    subs.push(registry.api().registerChip({
      id: 'update-installed',
      priority: 1000,
      placement: 'start',
      render: () => newerVersion ? {
        text: 'Update to ' + newerVersion,
        tooltip: 'Version ' + newerVersion + ' of Claude Status Strip is installed (the editor updated it), but this window still runs ' + runningVersion + '. Click to start ' + newerVersion + ' in this window now: no reload, no restart.',
        severity: 'warn'
      } : null,
      onClick: () => { if (newerVersion) handOff(newerVersion); }
    }));
  } catch (e) {
    log('restart chip not added: ' + (e instanceof Error ? e.message : String(e)));
  }
  checkNewer();
  const newerTick = setInterval(checkNewer, 30 * 1000);
  subs.push({ dispose: () => clearInterval(newerTick) });

  // The MCP chip (0.4.21): says at a glance whether there is something to do; a click opens the list.
  try {
    subs.push(registry.api().registerChip({
      id: 'mcp',
      priority: 5,
      render: () => {
        if (!mcp || !cfg<boolean>('mcpLine', true)) return null;
        const a = advise(mcp, mcpCost);
        return { text: a.chipText, tooltip: a.headline + ' Click for details.', severity: a.action ? 'warn' : 'ok' };
      },
      onClick: () => { void showMcp(); }
    }));
  } catch (e) {
    log('MCP chip not added: ' + (e instanceof Error ? e.message : String(e)));
  }

  const mcpFirst = setTimeout(() => void scanMcp(), MCP_FIRST_MS);
  const mcpTick = setInterval(() => void scanMcp(), MCP_EVERY_MS);
  subs.push({ dispose: () => { clearTimeout(mcpFirst); clearInterval(mcpTick); } });

  // Automatic set-up (0.4.17, claudeStatusStrip.autoSetup, default on): once per profile, a few seconds after the first start in an
  // installed extension, add the status line entry to Claude Code's settings file so the strip works with nothing to paste. An
  // entry of your own is kept (it runs through --then). It runs only in an installed extension (the editor's own extensions folder), never
  // in a development host or under test, and never again after the first try, so removing the entry by hand sticks. The fixed shell does not
  // pass extensionMode, so the check reads the extension's install path.
  const AUTO_SETUP_KEY = 'claudeStatusStrip.autoSetup.v1';
  const inProduction = isInstalledExtensionPath((context.extension as { extensionPath?: unknown } | undefined)?.extensionPath);
  if (inProduction && cfg<boolean>('autoSetup', true) === true && !context.globalState.get(AUTO_SETUP_KEY)) {
    const auto = setTimeout(() => {
      let result: AutoSetupResult;
      try {
        const script = installScript(context.asAbsolutePath(path.join('bin', 'status-strip-statusline.js')));
        result = autoInstallStatusLine(script);
      } catch (e) {
        result = { action: 'skipped', reason: e instanceof Error ? e.message : String(e) };
      }
      void context.globalState.update(AUTO_SETUP_KEY, result.action);
      log('auto set-up: ' + result.action + (result.reason ? ' (' + result.reason + ')' : ''));
      watchUsage();
      if (result.action === 'added' || result.action === 'wrapped') {
        const text = result.action === 'added'
          ? 'Claude Status Strip added its status line to your Claude Code settings. The strip fills in after the next reply in a terminal session.'
          : 'Claude Status Strip added its status line to your Claude Code settings and kept yours: it still prints, through the strip. The strip fills in after the next reply in a terminal session.';
        void vscode.window.showInformationMessage(text, 'OK', 'Undo').then((pick) => {
          if (pick !== 'Undo') return;
          const ok = undoAutoInstall(undefined, result.created === true);
          void vscode.window.showInformationMessage(ok ? 'Claude Status Strip: your Claude Code settings are back as they were.' : 'Claude Status Strip: no backup was found, nothing was changed.');
        });
      }
    }, 2500);
    subs.push({ dispose: () => clearTimeout(auto) });
  }

  registry.bind({ refresh });
  subs.push({ dispose: () => registry.bind(null) });
  strip.adoptAll();
  const look = startLook(host, log);
  subs.push(look);
  // Registered after the look file's own listener on purpose; the order does not matter to the code, only to tests that keep the last listener.
  subs.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeStatusStrip')) { watchUsage(); refresh(); }
      if (e.affectsConfiguration('claudeStatusStrip.heartbeatFolder')) heartbeat?.beat();
    })
  );
  refresh();
  // Off unless claudeStatusStrip.heartbeatFolder names a folder (heartbeat.ts).
  const shellVersion = (context.extension?.packageJSON as { version?: unknown } | undefined)?.version;
  const heartbeat = startHeartbeat({
    folder: () => { const f = cfg<string>('heartbeatFolder', ''); return typeof f === 'string' ? f : ''; },
    shellVersion: typeof shellVersion === 'string' ? shellVersion : '',
    coreVersion: ownVersion(__dirname),
    sessionId: typeof vscode.env?.sessionId === 'string' ? vscode.env.sessionId : ''
  });
  subs.push(heartbeat);

  // In-place update from the editor's own install (0.4.20). When the editor installs a newer build (store auto-update,
  // or an install by hand), this core starts that build's core in the same window and hands everything to it: the
  // views, the pane, the status bar item and the add-on registry. The fixed shell keeps calling this object, which from
  // then on forwards each call to the new core. If the new core fails to start, a fresh copy of this one starts again.
  let next: Core | null = null;
  let stopped = false;
  const stopSelf = (): void => {
    if (stopped) return;
    stopped = true;
    for (const d of subs) { try { d.dispose(); } catch (e) { log('stop: ' + (e instanceof Error ? e.message : String(e))); } }
  };
  function handOff(version: string): void {
    if (next || stopped || typeof extPath !== 'string') return;
    const root = path.join(path.dirname(extPath), path.basename(extPath).replace(/-\d+\.\d+\.\d+(-[\w-]+)?$/, '') + '-' + version);
    const dirs = fs.existsSync(root) ? [root] : fs.readdirSync(path.dirname(extPath)).filter((n) => n.toLowerCase().startsWith(extId.toLowerCase() + '-' + version)).map((n) => path.join(path.dirname(extPath), n));
    const target = dirs.find((d) => fs.existsSync(path.join(d, 'out', 'core.js')));
    if (!target) { log('update ' + version + ': no core found next to ' + extPath); void vscode.commands.executeCommand('workbench.extensions.search', '@installed ' + extId); return; }
    const outDir = path.join(target, 'out') + path.sep;
    for (const k of Object.keys(require.cache)) if (k.startsWith(outDir)) delete require.cache[k];
    const ctx = { ...context, extensionPath: target, asAbsolutePath: (rel: string) => path.join(target, rel) } as unknown as vscode.ExtensionContext;
    stopSelf();
    try {
      const mod = require(path.join(target, 'out', 'core.js')) as { start: typeof start };
      next = mod.start(host, ctx, statusItem, registry, log);
    } catch (e) {
      log('update ' + version + ' failed to start, ' + runningVersion + ' starts again: ' + (e instanceof Error ? e.message : String(e)));
      (globalThis as Record<string, unknown>)[FAILED_KEY] = version;
      next = start(host, context, statusItem, registry, log);
      try { void vscode.window.showWarningMessage('Claude Status Strip ' + version + ' did not start in place; ' + runningVersion + ' keeps running. It starts the next time the window opens.'); } catch { /* cosmetic */ }
      return;
    }
    // Outside the try: a failing notice must never be taken for a failed start.
    log('updated in place: ' + runningVersion + ' -> ' + version);
    try { void vscode.window.setStatusBarMessage?.('Claude Status Strip updated to ' + version, 5000); } catch { /* cosmetic */ }
  }

  return {
    dispose: () => { if (next) next.dispose(); else stopSelf(); },
    viewAdded: (v) => { if (next) next.viewAdded(v); else { strip.adoptView(v); look.post(v.webview); } },
    // Called for a pane VS Code brought back after a window start: if its group came back large, it is shrunk once.
    panelAdded: (p) => { if (next) next.panelAdded(p); else { strip.adoptPanel(p, true); look.post(p.webview); } },
    onMessage: (m) => { if (next) next.onMessage(m); else onMessage(m); },
    command: (id) => { if (next) next.command(id); else void command(id); }
  };
}
