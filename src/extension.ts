import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import type { Core } from './core';
import type { Host } from './stripView';
import { ApiRegistry, StatusStripApi } from './api';
import { createUpdateCheck } from './shared/update-check';

/*
 * The shell. It owns every id VS Code holds for this extension and the add-on API object, and it loads the core
 * (out/core.js and everything it imports) with require from a root folder. Updating swaps the core in place.
 * Only types are imported from core files here, so nothing of the core is loaded by this file's own imports.
 */

/** Command ids; must match package.json contributes.commands. */
const COMMANDS = [
  'claudeStatusStrip.menu',
  'claudeStatusStrip.setupStatusLine',
  'claudeStatusStrip.openUsagePage',
  'claudeStatusStrip.openStripAbove',
  'claudeStatusStrip.openStripBelow',
  'claudeStatusStrip.cycleGaugeStyle'
];
const CORE_ENTRY = path.join('out', 'core.js');
const OUT_DIR = 'out';
/** Files the shell is made of, relative to the extension folder. A change in any of them needs a window start to take effect. */
const SHELL_FILES = [path.join('out', 'extension.js'), path.join('out', 'api.js'), path.join('out', 'shared', 'update-check.js')];
const SHELL_PACKAGE_FIELDS = ['contributes', 'activationEvents', 'main', 'extensionDependencies'];
const UPDATE_SCAN_MS = 60 * 1000;
const NOTE_MS = 30 * 1000;

export const SLOW_WAY_HINT = 'To load it the slow way, reload the window.';

interface CoreModule {
  start(host: Host, context: vscode.ExtensionContext, statusItem: vscode.StatusBarItem, registry: ApiRegistry, log: (line: string) => void): Core;
}

export interface CoreLoaderDeps {
  host: Host;
  context: vscode.ExtensionContext;
  statusItem: vscode.StatusBarItem;
  registry: ApiRegistry;
  log: (line: string) => void;
}

export interface CoreLoader {
  /** Swap the running core for the one in `root`. Returns null on success, or the failure text (the old core runs again). */
  load(root: string, version: string): string | null;
  /** Forward a command, message or view to the running core. */
  current(): Core | null;
  root(): string;
  version(): string;
  dispose(): void;
}

function keyUnder(key: string, dir: string): boolean {
  return key === dir || key.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
}

/** The loader behind both the first start and every in-place update. */
export function createCoreLoader(deps: CoreLoaderDeps, firstRoot: string, firstVersion: string): CoreLoader {
  let core: Core | null = null;
  let liveRoot = '';
  let liveVersion = firstVersion;
  const own = new Set(SHELL_FILES.map((f) => path.join(__dirname, '..', f)));

  const forget = (root: string): void => {
    if (!root) return;
    const dir = path.join(root, OUT_DIR);
    for (const key of Object.keys(require.cache)) if (keyUnder(key, dir) && !own.has(key)) delete require.cache[key];
  };
  const contextFor = (root: string): vscode.ExtensionContext => {
    const c = deps.context;
    return {
      globalState: c.globalState,
      workspaceState: c.workspaceState,
      subscriptions: c.subscriptions,
      extension: c.extension,
      extensionPath: root,
      asAbsolutePath: (rel: string) => path.join(root, rel)
    } as unknown as vscode.ExtensionContext;
  };
  const begin = (root: string): Core => {
    const entry = require.resolve(path.join(root, CORE_ENTRY));
    const mod = require(entry) as CoreModule;
    return mod.start(deps.host, contextFor(root), deps.statusItem, deps.registry, deps.log);
  };

  const load = (root: string, version: string): string | null => {
    const oldRoot = liveRoot;
    const old = core;
    forget(root);
    if (oldRoot !== root) forget(oldRoot);
    try { old?.dispose(); } catch (e) { deps.log('old core failed to stop: ' + (e instanceof Error ? e.message : String(e))); }
    core = null;
    try {
      core = begin(root);
      liveRoot = root;
      liveVersion = version;
      return null;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      deps.log('core ' + version + ' failed to start: ' + message);
      forget(root);
      forget(oldRoot);
      try {
        core = begin(oldRoot);
      } catch (e2) {
        core = null;
        deps.log('old core failed to restart: ' + (e2 instanceof Error ? e2.message : String(e2)));
      }
      return 'Update to ' + version + ' failed to start: ' + message + '. The old version keeps running.';
    }
  };

  const first = load(firstRoot, firstVersion);
  if (first) throw new Error(first);
  return {
    load,
    current: () => core,
    root: () => liveRoot,
    version: () => liveVersion,
    dispose: () => { try { core?.dispose(); } catch { /* shutting down */ } core = null; }
  };
}

/** True when a shell file or a shell-owned package.json field differs between two extension folders. */
export function shellChanged(rootA: string, rootB: string): boolean {
  const read = (p: string): string | null => { try { return fs.readFileSync(p).toString('latin1'); } catch { return null; } };
  for (const f of SHELL_FILES) if (read(path.join(rootA, f)) !== read(path.join(rootB, f))) return true;
  const fields = (root: string): string => {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      return JSON.stringify(SHELL_PACKAGE_FIELDS.map((k) => j[k] ?? null));
    } catch { return '?'; }
  };
  return fields(rootA) !== fields(rootB);
}

/** The installed folder of x.y.z: a sibling of the running folder named <publisher>.<name>-<x.y.z>, any letter case. */
export function findInstalled(runningRoot: string, publisher: string, name: string, version: string): string | null {
  const parent = path.dirname(runningRoot);
  const want = (publisher + '.' + name + '-' + version).toLowerCase();
  try {
    for (const entry of fs.readdirSync(parent)) {
      // VS Code may add a platform suffix (-win32-x64) after the version.
      const lower = entry.toLowerCase();
      if (lower === want || lower.startsWith(want + '-')) {
        const full = path.join(parent, entry);
        if (fs.existsSync(path.join(full, CORE_ENTRY))) return full;
      }
    }
  } catch { /* parent unreadable */ }
  return null;
}

export interface UpdateDeps {
  registry: ApiRegistry;
  packageJSON: { name: string; version: string; publisher?: string };
  log: (line: string) => void;
  /** The loader to swap through. Without one the build is only installed and starts the next time VS Code opens. */
  loader?: CoreLoader;
  setInterval?: (f: () => void, ms: number) => unknown;
  clearInterval?: (t: unknown) => void;
  setTimeout?: (f: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
  /** Wait between looks for the installed folder. Replaceable in tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Milliseconds clock for the log lines. Replaceable in tests. */
  now?: () => Date;
}

/** How often and how long the installed folder is looked for after the install command returns. */
const FIND_TRIES = 10;
const FIND_GAP_MS = 500;

/**
 * The Update chip. With claudeStatusStrip.update.folder empty nothing runs. Otherwise the folder is scanned now, every
 * minute and when the setting changes; a newer build of this extension there shows one chip, and a click installs it
 * into this profile and starts its code at once. The window is never reloaded.
 */
export function startUpdates(deps: UpdateDeps): vscode.Disposable {
  const setTimer = deps.setInterval || ((f: () => void, ms: number) => setInterval(f, ms));
  const clearTimer = deps.clearInterval || ((t: unknown) => clearInterval(t as NodeJS.Timeout));
  const later = deps.setTimeout || ((f: () => void, ms: number) => setTimeout(f, ms));
  const unlater = deps.clearTimeout || ((t: unknown) => clearTimeout(t as NodeJS.Timeout));
  const api = deps.registry.api();
  let timer: unknown;
  let check: ReturnType<typeof createUpdateCheck> | null = null;
  let chip: vscode.Disposable | undefined;
  let shown: { version: string; file: string } | null = null;
  let note: { text: string; tooltip: string; timer?: unknown } | null = null;
  let noteChip: vscode.Disposable | undefined;
  let installing: string | null = null;
  /** What the chip says after "Updating to x.y.z": '...' while the install command runs, ': starting...' after it returned. */
  let stage = '...';
  const sleep = deps.sleep || ((ms: number) => new Promise<void>((r) => void setTimeout(r, ms)));
  const stamp = (line: string): void => deps.log((deps.now ? deps.now() : new Date()).toISOString() + ' update: ' + line);
  let liveVersion = deps.packageJSON.version;
  let disposed = false;

  const clearNote = (): void => {
    if (note?.timer !== undefined) unlater(note.timer);
    note = null;
    noteChip?.dispose();
    noteChip = undefined;
    deps.registry.changed();
  };
  /** A short-lived chip (30 s) that carries the result; never a popup when the update worked. */
  const showNote = (text: string, tooltip: string): void => {
    if (disposed) return;
    if (note?.timer !== undefined) unlater(note.timer);
    note = { text, tooltip };
    if (!noteChip) {
      noteChip = api.registerChip({
        id: 'update-note',
        priority: 999,
        placement: 'start',
        render: () => note ? { text: note.text, tooltip: note.tooltip + ' ' + SLOW_WAY_HINT, severity: 'ok' } : null
      });
    } else {
      deps.registry.changed();
    }
    note.timer = later(clearNote, NOTE_MS);
  };

  const stop = (): void => {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    check?.dispose();
    check = null;
    chip?.dispose();
    chip = undefined;
    shown = null;
  };

  const doSwap = async (version: string): Promise<void> => {
    const loader = deps.loader;
    const publisher = deps.packageJSON.publisher || '';
    const startsLater = 'Version ' + version + ' is installed and starts the next time VS Code opens.';
    stamp('swap start ' + version);
    if (!loader) { showNote('Installed ' + version + ', starts next open', startsLater); return; }
    // The install command can return a moment before its folder is complete: look again, 10 times, 500 ms apart.
    let folder: string | null = null;
    for (let i = 0; i < FIND_TRIES && !disposed; i++) {
      folder = findInstalled(loader.root(), publisher, deps.packageJSON.name, version);
      if (folder) break;
      if (i < FIND_TRIES - 1) await sleep(FIND_GAP_MS);
    }
    stamp('installed folder ' + (folder ? 'found: ' + folder : 'not found'));
    if (!folder) { showNote('Installed ' + version + ', starts next open', startsLater); return; }
    const changed = shellChanged(loader.root(), folder);
    const failure = loader.load(folder, version);
    if (failure) { stamp('core ' + version + ' failed to start: ' + failure); showNote('Update to ' + version + ' failed; old one runs', failure); return; }
    stamp('core ' + version + ' started');
    liveVersion = version;
    // The check compares against the new version from now on, so no second chip for it.
    begin();
    const text = changed ? 'Updated to ' + version + '. Some changes start the next time VS Code opens.' : 'Updated to ' + version + '.';
    showNote(changed ? 'Updated to ' + version + '; rest at next open' : text, text);
  };

  const scan = (): void => {
    const found = check ? check.scan() : null;
    if (!found) {
      chip?.dispose();
      chip = undefined;
      shown = null;
      return;
    }
    shown = found;
    if (chip) {
      deps.registry.changed();
      return;
    }
    chip = api.registerChip({
      id: 'update',
      priority: 1000,
      placement: 'start',
      render: () => installing
        ? { text: stage === '...' ? 'Updating to ' + installing + '...' : 'Updating to ' + installing + stage, tooltip: 'Installing, then starting the new version.', severity: 'warn' }
        : shown ? { text: 'Update to ' + shown.version, tooltip: 'Installs ' + shown.file + ' into this VS Code profile and starts it at once, with no window reload. ' + SLOW_WAY_HINT, severity: 'warn' } : null,
      onClick: async () => {
        if (!check || installing || !shown) return;
        // Before anything is awaited: the chip changes on the click itself, and a second click finds `installing` set.
        installing = shown.version;
        stage = '...';
        stamp('click: update to ' + installing);
        deps.registry.changed();
        const r = await check.apply();
        if (r && !r.ok) { stamp('update failed: ' + r.message); installing = null; deps.registry.changed(); void vscode.window.showWarningMessage(r.message); }
      }
    });
  };

  const begin = (): void => {
    stop();
    const folder = vscode.workspace.getConfiguration('claudeStatusStrip').get<string>('update.folder', '');
    if (typeof folder !== 'string' || !folder) return;
    const allowPrerelease = vscode.workspace.getConfiguration('claudeStatusStrip').get<boolean>('update.allowPrerelease', false) === true;
    check = createUpdateCheck({
      name: deps.packageJSON.name,
      currentVersion: liveVersion,
      folder,
      allowPrerelease,
      log: deps.log,
      install: async (file: string) => {
        if (!installing) installing = shown ? shown.version : '';
        deps.registry.changed();
        stamp('install command sent: ' + file);
        await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file));
        stage = ': starting...';
        stamp('install command returned');
        deps.registry.changed();
      },
      // The module's second step. It swaps the core in place; it never reloads the window.
      reload: async () => {
        const version = installing || '';
        try {
          await doSwap(version);
        } finally {
          installing = null;
          stage = '...';
          deps.registry.changed();
        }
      }
    });
    scan();
    timer = setTimer(scan, UPDATE_SCAN_MS);
  };

  const sub = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('claudeStatusStrip.update')) begin();
  });
  begin();
  return {
    dispose: () => {
      disposed = true;
      sub.dispose();
      stop();
      if (note?.timer !== undefined) unlater(note.timer);
      note = null;
      noteChip?.dispose();
      noteChip = undefined;
    }
  };
}

let loader: CoreLoader | null = null;

export function activate(context: vscode.ExtensionContext): StatusStripApi {
  const statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  statusItem.name = 'Claude Status Strip';
  statusItem.command = 'claudeStatusStrip.menu';
  context.subscriptions.push(statusItem);

  const core = (): Core | null => loader?.current() ?? null;
  const host: Host = {
    views: new Set(),
    panel: undefined,
    attachPanel(p) {
      host.panel = p;
      p.webview.onDidReceiveMessage((m) => core()?.onMessage(m));
      p.onDidDispose(() => {
        if (host.panel === p) host.panel = undefined;
      });
    }
  };

  const provider: vscode.WebviewViewProvider = {
    resolveWebviewView(view) {
      host.views.add(view);
      view.onDidDispose(() => host.views.delete(view));
      view.webview.onDidReceiveMessage((m) => core()?.onMessage(m));
      core()?.viewAdded(view);
    }
  };
  for (const id of ['claudeStatusStrip.secondary', 'claudeStatusStrip.primary']) {
    context.subscriptions.push(vscode.window.registerWebviewViewProvider(id, provider));
  }
  // Panels VS Code restored across a reload must be re-adopted, or they come back as empty husks.
  context.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer('claudeStatusStrip.panel', {
      deserializeWebviewPanel: async (panel) => {
        if (host.panel) {
          panel.dispose();
          return;
        }
        host.attachPanel(panel);
        core()?.panelAdded(panel);
      }
    })
  );
  for (const id of COMMANDS) context.subscriptions.push(vscode.commands.registerCommand(id, () => core()?.command(id)));

  // Add-ons (other extensions) get chips, hover sections and menu items through this object; see docs/API.md.
  const out = vscode.window.createOutputChannel('Claude Status Strip');
  context.subscriptions.push(out);
  const registry = new ApiRegistry((line) => out.appendLine(line));
  context.subscriptions.push({ dispose: () => registry.dispose() });
  const pkg = context.extension?.packageJSON;
  // The core adopts every view and panel already in `host` when it starts, so a swapped-in core redraws them too.
  loader = createCoreLoader({ host, context, statusItem, registry, log: (line) => out.appendLine(line) }, context.extensionPath || path.join(__dirname, '..'), pkg && typeof pkg.version === 'string' ? pkg.version : '');
  context.subscriptions.push({ dispose: () => loader?.dispose() });
  if (pkg && typeof pkg.name === 'string' && typeof pkg.version === 'string') {
    context.subscriptions.push(startUpdates({ registry, packageJSON: pkg, log: (line) => out.appendLine(line), loader }));
  }
  return registry.api();
}

export function deactivate(): void {
  loader?.dispose();
  loader = null;
}
