import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import type { Host } from './stripView';

/**
 * The look file: colours and a few labels in a JSON file that is read again whenever it changes, so a colour or
 * label fix needs no new version and no reload. Shape (docs/look-file.md):
 *   { "version": 1, "colors": { "<token>": "<css colour>" }, "labels": { "<id>": "<text>" } }
 * The file is untrusted text: only the token names and value shapes below are passed to the page.
 */

export const LOOK_SETTING = 'lookFile';
export const LOOK_MAX_BYTES = 64 * 1024;
export const LABEL_MAX = 40;

/** Colour tokens the page understands, with the value each has when the file does not set it. */
export const COLOR_TOKENS: Record<string, string> = {
  'ok': 'var(--vscode-charts-green)',
  'warn': 'var(--vscode-charts-yellow)',
  'hot': 'var(--vscode-charts-orange)',
  'crit': 'var(--vscode-charts-red)',
  'waiting': 'var(--vscode-charts-orange)',
  'stale': 'var(--vscode-charts-orange)',
  'text': 'var(--vscode-foreground)',
  'label': 'var(--vscode-foreground)',
  'menu-text': 'var(--vscode-foreground)',
  'menu-hover-bg': 'var(--vscode-toolbar-hoverBackground)',
  'separator': 'color-mix(in srgb, var(--vscode-foreground) 22%, transparent)',
  'track': 'color-mix(in srgb, var(--vscode-foreground) 18%, transparent)',
  'pane-bg': 'var(--vscode-editor-background)',
  'buttonOnBackground': 'var(--vscode-button-background)',
  'buttonOnForeground': 'var(--vscode-button-foreground)',
  'buttonBorder': 'var(--vscode-button-border, color-mix(in srgb, var(--vscode-foreground) 25%, transparent))'
};

/** Label ids and the text each draws when the file does not set it. */
export const LABEL_IDS: Record<string, string> = {
  'five-hour': '5h',
  'weekly': 'WK',
  'context': 'Context',
  'menu': 'Menu',
  'no-reading': 'no reading'
};

const COLOR_RULES = [/^#[0-9a-fA-F]{3,8}$/, /^rgba?\([0-9., %]+\)$/, /^var\(--vscode-[a-zA-Z0-9-]+\)$/];
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

export interface Look { colors: Record<string, string>; labels: Record<string, string> }
export interface LookCheck { look: Look | null; lines: string[] }

export function goodColor(v: unknown): v is string {
  return typeof v === 'string' && COLOR_RULES.some((r) => r.test(v));
}

export function goodLabel(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && [...v].length <= LABEL_MAX && !/[<>&\u0000-\u001f\u007f]/.test(v);
}

/** Check the text of a look file. `look` is null when the whole file must be refused; `lines` are log lines. */
export function checkLook(text: string): LookCheck {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { look: null, lines: ['look file ignored: it is not valid JSON; keeping the last good look.'] };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { look: null, lines: ['look file ignored: the top level must be an object; keeping the last good look.'] };
  }
  const o = data as Record<string, unknown>;
  if (o.version !== 1) {
    return { look: null, lines: ['look file ignored: "version" must be 1; keeping the last good look.'] };
  }
  const lines: string[] = [];
  const look: Look = { colors: {}, labels: {} };
  for (const k of Object.keys(o)) {
    if (k !== 'version' && k !== 'colors' && k !== 'labels') lines.push(`look file: unknown key "${k.slice(0, 40)}" skipped.`);
  }
  const section = (name: 'colors' | 'labels', known: Record<string, string>, ok: (v: unknown) => boolean, into: Record<string, string>): void => {
    const s = o[name];
    if (s === undefined) return;
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      lines.push(`look file: "${name}" must be an object; skipped.`);
      return;
    }
    for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
      if (!has(known, k)) lines.push(`look file: unknown ${name === 'colors' ? 'colour token' : 'label'} "${k.slice(0, 40)}" skipped.`);
      else if (!ok(v)) lines.push(`look file: the value of ${name}.${k} is not allowed; skipped.`);
      else into[k] = v as string;
    }
  };
  section('colors', COLOR_TOKENS, goodColor, look.colors);
  section('labels', LABEL_IDS, goodLabel, look.labels);
  return { look, lines };
}

/** What the controller needs from outside; the watcher is created through vscode but the timer-free tests drive it directly. */
export interface LookControl {
  /** Send the current look to one webview (a view or panel that was just adopted). */
  post(webview: vscode.Webview): void;
  /** Send the current look to every view and the panel. */
  postAll(): void;
  dispose(): void;
}

export function startLook(host: Host, log: (line: string) => void): LookControl {
  let watcher: vscode.FileSystemWatcher | undefined;
  let current: Look | null = null;
  let loggedPath = '';

  const message = (l: Look) => ({ type: 'look', colors: l.colors, labels: l.labels });
  const post = (w: vscode.Webview): void => {
    if (current) void w.postMessage(message(current));
  };
  const postAll = (): void => {
    for (const v of host.views) post(v.webview);
    if (host.panel) post(host.panel.webview);
  };

  const read = (file: string): void => {
    try {
      const size = fs.statSync(file).size;
      if (size > LOOK_MAX_BYTES) {
        log(`look file ignored: it is ${size} bytes, over the ${LOOK_MAX_BYTES} limit; keeping the last good look.`);
        return;
      }
      const r = checkLook(fs.readFileSync(file, 'utf8'));
      for (const line of r.lines) log(line);
      if (!r.look) return;
      current = r.look;
      postAll();
    } catch {
      log('look file ignored: it could not be read; keeping the last good look.');
    }
  };

  const stop = (): void => {
    watcher?.dispose();
    watcher = undefined;
  };

  const begin = (): void => {
    stop();
    const file = vscode.workspace.getConfiguration('claudeStatusStrip').get<string>(LOOK_SETTING, '');
    if (typeof file !== 'string' || !file) {
      // Setting cleared: put the built-in look back, but only if a file had been applied.
      if (current) {
        current = { colors: {}, labels: {} };
        postAll();
        current = null;
      }
      return;
    }
    if (!path.isAbsolute(file)) {
      if (loggedPath !== file) log('look file ignored: claudeStatusStrip.lookFile must be a full path.');
      loggedPath = file;
      return;
    }
    loggedPath = file;
    try {
      watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(path.dirname(file), path.basename(file)));
      const again = (): void => read(file);
      watcher.onDidChange(again);
      watcher.onDidCreate(again);
    } catch {
      /* no watcher: a change of the setting still re-reads */
    }
    read(file);
  };

  const sub = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('claudeStatusStrip.' + LOOK_SETTING)) begin();
  });
  begin();
  return { post, postAll, dispose: () => { sub.dispose(); stop(); } };
}
