// A small stand-in for the vscode module, shared by the API and feed tests. Not a test file itself.
'use strict';
const Module = require('module');

function install(settings = {}) {
  const calls = { picks: [], output: [], commands: [] };
  const state = { settings: { contextChipEnabled: false, statusBarEnabled: true, ...settings }, cfgChanged: null, pickLabel: null };
  class MarkdownString {
    constructor(value, themeIcons) { this.value = value || ''; this.supportThemeIcons = !!themeIcons; }
    appendMarkdown(s) { this.value += s; return this; }
  }
  const vscode = {
    workspace: {
      workspaceFolders: [],
      getConfiguration: () => ({ get: (k, d) => (k in state.settings ? state.settings[k] : d) }),
      onDidChangeConfiguration: (f) => { state.cfgChanged = () => f({ affectsConfiguration: () => true }); return { dispose() {} }; }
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
      executeCommand: async (c) => { calls.commands.push(c); },
      registerCommand: () => ({ dispose() {} })
    },
    env: { openExternal: async () => true, clipboard: { writeText: async () => {} } },
    Uri: { parse: (s) => s },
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
