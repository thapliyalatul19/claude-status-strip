import * as vscode from 'vscode';
import { COMMANDS, Core, start } from './core';
import { Host } from './stripView';
import { ApiRegistry, StatusStripApi } from './api';
import { createUpdateCheck } from './shared/update-check';

let core: Core | null = null;

const UPDATE_SCAN_MS = 60 * 1000;

export interface UpdateDeps {
  registry: ApiRegistry;
  packageJSON: { name: string; version: string };
  log: (line: string) => void;
  setInterval?: (f: () => void, ms: number) => unknown;
  clearInterval?: (t: unknown) => void;
}

/**
 * The Update chip. With claudeStatusStrip.update.folder empty nothing runs. Otherwise the folder is scanned now, every
 * minute and when the setting changes; a newer build of this extension there shows one chip, and a click installs it
 * into this profile and reloads this window.
 */
export function startUpdates(deps: UpdateDeps): vscode.Disposable {
  const setTimer = deps.setInterval || ((f: () => void, ms: number) => setInterval(f, ms));
  const clearTimer = deps.clearInterval || ((t: unknown) => clearInterval(t as NodeJS.Timeout));
  const api = deps.registry.api();
  let timer: unknown;
  let check: ReturnType<typeof createUpdateCheck> | null = null;
  let chip: vscode.Disposable | undefined;
  let shown: { version: string; file: string } | null = null;

  const stop = (): void => {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    check?.dispose();
    check = null;
    chip?.dispose();
    chip = undefined;
    shown = null;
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
      render: () => shown ? { text: 'Update to ' + shown.version, tooltip: 'Installs ' + shown.file + ' into this VS Code profile and reloads this window.', severity: 'warn' } : null,
      onClick: async () => {
        const r = await check?.apply();
        if (r && !r.ok) void vscode.window.showWarningMessage(r.message);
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
      currentVersion: deps.packageJSON.version,
      folder,
      allowPrerelease,
      log: deps.log,
      install: async (file: string) => { await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file)); },
      reload: async () => { await vscode.commands.executeCommand('workbench.action.reloadWindow'); }
    });
    scan();
    timer = setTimer(scan, UPDATE_SCAN_MS);
  };

  const sub = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('claudeStatusStrip.update')) begin();
  });
  begin();
  return { dispose: () => { sub.dispose(); stop(); } };
}

export function activate(context: vscode.ExtensionContext): StatusStripApi {
  const statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  statusItem.name = 'Claude Status Strip';
  statusItem.command = 'claudeStatusStrip.menu';
  context.subscriptions.push(statusItem);

  const host: Host = {
    views: new Set(),
    panel: undefined,
    attachPanel(p) {
      host.panel = p;
      p.webview.onDidReceiveMessage((m) => core?.onMessage(m));
      p.onDidDispose(() => {
        if (host.panel === p) host.panel = undefined;
      });
    }
  };

  const provider: vscode.WebviewViewProvider = {
    resolveWebviewView(view) {
      host.views.add(view);
      view.onDidDispose(() => host.views.delete(view));
      view.webview.onDidReceiveMessage((m) => core?.onMessage(m));
      core?.viewAdded(view);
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
        core?.panelAdded(panel);
      }
    })
  );
  for (const id of COMMANDS) context.subscriptions.push(vscode.commands.registerCommand(id, () => core?.command(id)));

  // Add-ons (other extensions) get chips, hover sections and menu items through this object; see docs/API.md.
  const out = vscode.window.createOutputChannel('Claude Status Strip');
  context.subscriptions.push(out);
  const registry = new ApiRegistry((line) => out.appendLine(line));
  context.subscriptions.push({ dispose: () => registry.dispose() });
  core = start(host, context, statusItem, registry, (line) => out.appendLine(line));
  context.subscriptions.push({ dispose: () => core?.dispose() });
  const pkg = context.extension?.packageJSON;
  if (pkg && typeof pkg.name === 'string' && typeof pkg.version === 'string') {
    context.subscriptions.push(startUpdates({ registry, packageJSON: pkg, log: (line) => out.appendLine(line) }));
  }
  return registry.api();
}

export function deactivate(): void {
  core?.dispose();
  core = null;
}
