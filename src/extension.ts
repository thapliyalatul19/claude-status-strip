import * as vscode from 'vscode';
import { COMMANDS, Core, start } from './core';
import { Host } from './stripView';

let core: Core | null = null;

export function activate(context: vscode.ExtensionContext): void {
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

  core = start(host, context, statusItem);
  context.subscriptions.push({ dispose: () => core?.dispose() });
}

export function deactivate(): void {
  core?.dispose();
  core = null;
}
