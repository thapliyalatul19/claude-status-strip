// A small stand-in for the vscode module, shared by the API and feed tests. Not a test file itself.
'use strict';
const Module = require('module');

function install(settings = {}) {
  const calls = { picks: [], output: [], commands: [], args: [] };
  const state = { settings: { contextChipEnabled: false, statusBarEnabled: true, ...settings }, cfgChanged: null, pickLabel: null };
  class MarkdownString {
    constructor(value, themeIcons) { this.value = value || ''; this.supportThemeIcons = !!themeIcons; }
    appendMarkdown(s) { this.value += s; return this; }
  }
  const vscode = {
    workspace: {
      workspaceFolders: [],
      getConfiguration: () => ({ get: (k, d) => (k in state.settings ? state.settings[k] : d) }),
      createFileSystemWatcher: (pattern) => { const w = { pattern, h: [], onDidChange(f) { w.h.push(f); return { dispose() {} }; }, onDidCreate() { return { dispose() {} }; }, onDidDelete() { return { dispose() {} }; }, fire() { for (const f of w.h) f(); }, disposed: false, dispose() { w.disposed = true; } }; (state.watchers = state.watchers || []).push(w); return w; },
      onDidChangeConfiguration: (f) => { (state.cfgHandlers = state.cfgHandlers || []).push(f); state.cfgChanged = () => { for (const h of state.cfgHandlers) h({ affectsConfiguration: () => true }); }; return { dispose() { state.cfgHandlers = state.cfgHandlers.filter((h) => h !== f); } }; }
    },
    window: {
      showQuickPick: async (items, opts) => {
        calls.picks.push({ items, opts });
        return state.pickLabel ? items.find((i) => i.label === state.pickLabel) : undefined;
      },
      createStatusBarItem: () => makeItem(),
      createOutputChannel: () => ({ appendLine: (l) => calls.output.push(l), dispose() {} }),
      registerWebviewViewProvider: () => ({ dispose() {} }),
      registerWebviewPanelSerializer: () => ({ dispose() {} })
    },
    commands: {
      executeCommand: async (c, ...a) => { calls.commands.push(c); calls.args.push(a); },
      registerCommand: () => ({ dispose() {} })
    },
    env: { openExternal: async () => true, clipboard: { writeText: async () => {} } },
    Uri: { parse: (s) => s, file: (p) => ({ fsPath: p }) },
    RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
    MarkdownString,
    ThemeColor: class { constructor(id) { this.id = id; } },
    QuickPickItemKind: { Separator: -1, Default: 0 },
    ConfigurationTarget: { Global: 1 },
    StatusBarAlignment: { Right: 2 }
  };
  const load = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
  return { vscode, state, calls };
}

function makeItem() {
  return { text: '', tooltip: undefined, backgroundColor: undefined, shown: false, show() { this.shown = true; }, hide() { this.shown = false; }, dispose() {} };
}

/** One strip view: `posted` holds every state sent to it, `messages` the handler the strip installs. */
function makeView() {
  const posted = [];
  const view = { webview: { options: {}, html: '', postMessage: (m) => posted.push(m.data), onDidReceiveMessage: () => ({ dispose() {} }) } };
  return { view, posted, last: () => posted[posted.length - 1] };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { install, makeItem, makeView, wait };
