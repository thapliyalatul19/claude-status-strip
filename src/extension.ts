import * as vscode from 'vscode';
import { COMMANDS, Core, start } from './core';
import { Host } from './stripView';
import { ApiRegistry, StatusStripApi } from './api';

let core: Core | null = null;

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
  core = start(host, context, statusItem, registry);
  context.subscriptions.push({ dispose: () => core?.dispose() });
  return registry.api();
}

export function deactivate(): void {
  core?.dispose();
  core = null;
}
