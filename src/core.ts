import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import {
  Settled,
  USAGE_DIR,
  USAGE_FILE,
  SETUP_TEXT,
  WAITING_TEXT,
  fmtCountdown,
  fmtPct,
  fmtResetClock,
  readUsageFile,
  settle
} from './data';
import { normStyle, nextStyle } from './gauges';
import { SystemProcs, WindowResolver, windowChip } from './windowChat';
import { NO_READING, fiveHourCard, freshCard, pushPoint, ratePerHour, savedPoints, sinceWindowStart } from './quotaHover';
import { installScript, statusLineSnippet } from './setup';
import { Host, StripState, StripViewProvider } from './stripView';

/**
 * Reads usage numbers and paints them. The default source is the file bin/status-strip-statusline.js
 * writes from Claude Code's status-line input. It makes no network calls and reads no login token.
 * The extension never writes the user's Claude settings.
 */

export const COMMANDS = [
  'claudeStatusStrip.menu',
  'claudeStatusStrip.setupStatusLine',
  'claudeStatusStrip.openUsagePage',
  'claudeStatusStrip.openStripAbove',
  'claudeStatusStrip.openStripBelow',
  'claudeStatusStrip.cycleGaugeStyle'
];

const REPAINT_MS = 30 * 1000; // a repaint only re-reads the local file

export interface Core {
  dispose(): void;
  viewAdded(v: vscode.WebviewView): void;
  panelAdded(p: vscode.WebviewPanel): void;
  onMessage(m: any): void;
  command(id: string): void;
}

export function start(host: Host, context: vscode.ExtensionContext, statusItem: vscode.StatusBarItem): Core {
  const subs: vscode.Disposable[] = [];
  const strip = new StripViewProvider(host);
  const procs = new SystemProcs();
  const resolver = new WindowResolver({ hostPid: process.pid, procs, onChange: () => refresh() });
  const cfg = <T>(key: string, dflt: T): T => vscode.workspace.getConfiguration('claudeStatusStrip').get<T>(key, dflt);
  const staleAfterMinutes = (): number => {
    const v = cfg<number>('staleAfterMinutes', 30);
    return typeof v === 'number' && isFinite(v) && v > 0 ? v : 30;
  };

  // The 5h readings behind the pace warning, kept in the extension's own state across reloads.
  const SERIES_KEY = 'fiveHourSeries';
  let series = savedPoints(context.globalState.get(SERIES_KEY));
  let lastSeriesKey = '';

  function refresh(): void {
    const now = Date.now();
    const reading = readUsageFile();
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
    paintStatusBar(s, chip ? chip.bar : null);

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
      freshTitle: s.missing ? NO_READING : freshCard(s.writtenAt, s.stale, now),
      gaugeStyle: normStyle(cfg<string>('gaugeStyle', 'text'))
    };
    strip.update(state);
  }

  function paintStatusBar(s: Settled, ctxText: string | null): void {
    if (!cfg<boolean>('statusBarEnabled', true)) {
      statusItem.hide();
      return;
    }
    const part = (label: string, w: Settled['fiveHour']): string | null =>
      w.state === 'ok' ? `${label} ${fmtPct(w.pct)} (resets ${fmtCountdown(w.resetsAt)})` : w.state === 'waiting' && !s.missing ? `${label} waiting` : null;
    const parts = [part('5h', s.fiveHour), part('WK', s.weekly), ctxText].filter((x): x is string => x !== null);
    const body = parts.length ? parts.join(' · ') : s.missing ? 'set up status line' : WAITING_TEXT;
    const staleTag = !s.missing && s.stale ? ' · STALE' : '';
    statusItem.text = `$(dashboard) ${body}${staleTag}`;
    const worst = Math.max(s.fiveHour.pct ?? 0, s.weekly.pct ?? 0);
    statusItem.backgroundColor =
      worst >= 90 ? new vscode.ThemeColor('statusBarItem.errorBackground')
        : worst >= 85 || s.missing || s.stale ? new vscode.ThemeColor('statusBarItem.warningBackground')
          : undefined;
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
      md.appendMarkdown(`_Claude Code status line, written ${new Date(s.writtenAt).toLocaleTimeString()}${s.stale ? ' — **STALE**' : ''}_\n\n`);
    }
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
      'Steps. This command does not edit your Claude settings; you paste the entry yourself.',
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

  async function menu(): Promise<void> {
    const items: (vscode.QuickPickItem & { cmd: string })[] = [
      { label: '$(gear) Set up status line', cmd: 'claudeStatusStrip.setupStatusLine' },
      { label: '$(layout) Show strip below the chat', cmd: 'claudeStatusStrip.openStripBelow' },
      { label: '$(layout) Show strip above the chat', cmd: 'claudeStatusStrip.openStripAbove' },
      { label: '$(symbol-color) Cycle gauge style', cmd: 'claudeStatusStrip.cycleGaugeStyle' },
      { label: '$(globe) Open claude.ai usage page', cmd: 'claudeStatusStrip.openUsagePage' }
    ];
    const s = settle(readUsageFile(), staleAfterMinutes(), Date.now());
    const sel = await vscode.window.showQuickPick(items, {
      title: s.missing ? `Claude Status Strip — ${SETUP_TEXT}` : `Claude — 5h ${fmtPct(s.fiveHour.pct)} · wk ${fmtPct(s.weekly.pct)}${s.stale ? ' · STALE' : ''}`
    });
    if (sel) await vscode.commands.executeCommand(sel.cmd);
  }

  async function command(id: string): Promise<void> {
    switch (id) {
      case 'claudeStatusStrip.menu': return menu();
      case 'claudeStatusStrip.setupStatusLine': return setupStatusLine();
      case 'claudeStatusStrip.cycleGaugeStyle': {
        const next = nextStyle(cfg<string>('gaugeStyle', 'text'));
        await vscode.workspace.getConfiguration('claudeStatusStrip').update('gaugeStyle', next, vscode.ConfigurationTarget.Global);
        refresh();
        void vscode.window.setStatusBarMessage('Claude Status Strip gauges: ' + next, 3000);
        return;
      }
      case 'claudeStatusStrip.openUsagePage': void vscode.env.openExternal(vscode.Uri.parse('https://claude.ai/settings/usage')); return;
      case 'claudeStatusStrip.openStripAbove': return strip.openPanel('above');
      case 'claudeStatusStrip.openStripBelow': return strip.openPanel('below');
    }
  }

  function onMessage(m: any): void {
    if (m && m.cmd === 'menu') void menu();
  }

  // Watch the usage file's folder: a write means re-read and repaint.
  let t: NodeJS.Timeout | undefined;
  let watcher: fs.FSWatcher | undefined;
  function watchUsage(): void {
    if (watcher || !fs.existsSync(USAGE_DIR)) return;
    try {
      watcher = fs.watch(USAGE_DIR, (_e, f) => {
        if (f !== path.basename(USAGE_FILE)) return;
        if (t) clearTimeout(t);
        t = setTimeout(refresh, 300);
      });
    } catch {
      /* best-effort; the repaint tick still runs */
    }
  }
  subs.push({ dispose: () => { if (t) clearTimeout(t); watcher?.close(); watcher = undefined; } });
  watchUsage();

  subs.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeStatusStrip')) refresh();
    })
  );
  const tick = setInterval(() => { watchUsage(); refresh(); }, REPAINT_MS);
  subs.push({ dispose: () => clearInterval(tick) });

  strip.adoptAll();
  refresh();

  return {
    dispose: () => { for (const d of subs) d.dispose(); },
    viewAdded: (v) => strip.adoptView(v),
    panelAdded: (p) => strip.adoptPanel(p),
    onMessage,
    command: (id) => void command(id)
  };
}
