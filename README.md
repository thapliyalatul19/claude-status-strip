# Status Strip for Claude Code (unofficial)

An unofficial add-on for VS Code. It is **not made by, endorsed by or affiliated with Anthropic**. "Claude" and "Claude Code" belong to Anthropic. This extension uses no Anthropic logo or icon.

It shows how much of your Claude usage windows you have used, in a thin strip next to the Claude Code chat and in the VS Code status bar:

- 5-hour usage and weekly usage, as a percent **used**,
- a countdown to each reset,
- a warning mark when, at your recent pace, you would hit the 5-hour limit before it resets,
- "waiting for a terminal Claude Code reply" instead of an old number once a window has reset.

![The strip below the chat, with synthetic numbers](images/strip.png)

_The screenshot uses made-up numbers._

## Read this first: the default mode needs a terminal session

Claude Code runs the status-line command only in **terminal sessions** (the `claude` command, or the Claude Code panel set to use the terminal). We tested the Claude Code chat panel in VS Code (extension 2.1.330) with the same setting: it answered, and the status-line script never ran. If you only use the chat panel, the strip stays on "waiting for a terminal Claude Code reply".
Your options: (1) keep one terminal Claude Code session open (any reply in it refreshes the numbers), or (2) set `claudeCode.useTerminal` to `true` so the panel launches the terminal experience.
Not tested: option (2) with this strip.

## Set up in 3 steps

1. Install this extension (and the Claude Code extension, whose sidebar the strip sits in).
2. Run **Claude Status Strip: Set up status line** from the Command Palette. It copies a small script to `~/.claude-status-strip/` and shows you the JSON to add to `~/.claude/settings.json`. It offers to copy it. **It never edits your settings file.** You paste it yourself.
3. Send a message in a **terminal** Claude Code session. The strip fills in after the first reply. (The chat panel does not run the status line; see above.)

The JSON looks like this (the path is filled in for you):

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/home/you/.claude-status-strip/status-strip-statusline.js\""
  }
}
```

If you already have a `statusLine` command, keep it: add `--then "<your command>"` inside the command string. The script passes Claude Code's input to your command and prints your command's output instead of its own. If your command fails or prints nothing, the script prints its own short line.

## Two ways to get the numbers

### Default: Claude Code's documented status-line data

Claude Code sends your usage windows to a status line command ([documentation](https://code.claude.com/docs/en/statusline)). The script saves the 5-hour and 7-day percent used and reset times to `~/.claude-status-strip/usage.json`. The extension watches that file. It makes no network requests in this mode.

Honest limits:

- It updates **only while a Claude Code session is running and replying**. When you are away, the numbers do not move. The strip marks a reading STALE after `claudeStatusStrip.staleAfterMinutes` (30 by default).
- Claude Code sends usage windows only for Pro and Max subscribers, and only after the first reply of a session. A window can be missing. The strip then shows a dash for it.
- If the 5-hour (or weekly) window has reset since the last reading, the strip shows "waiting for a terminal Claude Code reply" for that window. It never shows the old percent as current.
- There are **no per-model weekly buckets**. Claude Code does not send them.
- If Claude Code changes the status-line input, this can stop working.

## Privacy: what is read, written and sent

| | |
|---|---|
| Read, always | `~/.claude-status-strip/usage.json` (written by the status-line script). |
| Written, always | `~/.claude-status-strip/usage.json` and a copy of the status-line script in the same folder (by the script and the Set up command). The `claudeStatusStrip.gaugeStyle` setting when you run "Cycle Gauge Style". |
| Written, never | Your Claude settings, your login file. |
| Sent | Nothing. |
| Network, other | The "Open claude.ai Usage Page" command asks VS Code to open that page in your browser. The strip's own page is locked down so it cannot load remote content. |
| Layout | In pane mode the strip runs VS Code commands that shrink its editor group and refocus the chat (`workbench.action.decreaseViewHeight`, `focusPreviousGroup`). |

The extension reads only the usage file written by the status-line script. It reads no login token and sends nothing over the network.

The status-line script reads only the JSON Claude Code sends on its standard input. It writes the file atomically (a temporary file in the same folder, then a rename). The folder is created readable by you only (on Linux and macOS).

## Commands

| Command | What it does |
|---|---|
| Claude Status Strip: Set up status line | Shows the JSON to add to your Claude settings and offers to copy it. |
| Claude Status Strip: Menu | Quick menu. |
| Claude Status Strip: Open claude.ai Usage Page | Opens `https://claude.ai/settings/usage` in your browser. |
| Claude Status Strip: Show Strip Above / Below the Chat | Opens the strip as an editor pane in a new group. |
| Claude Status Strip: Cycle Gauge Style | text, bars, rings. |

## Settings

| Setting | Default | What it does |
|---|---|---|
| `claudeStatusStrip.statusBarEnabled` | `true` | Show the usage summary in the VS Code status bar. |
| `claudeStatusStrip.gaugeStyle` | `text` | `text`, `bars` or `rings`. |
| `claudeStatusStrip.staleAfterMinutes` | `30` | Age after which a reading is marked STALE. |

## Tested on

- Windows 11 with Node.js 26, and Linux (Debian container) with Node.js 24: the unit tests pass on both (on Linux the compile and the 6 test files; the credit check needs git and ran on Windows only). `npm test` runs 54 unit checks in 6 files (status-line script, file reader and freshness rules, setup helper, gauges, rate hover, layout guard) plus a check that fails the build on a tool-credit line or a wrong licence claim.
- Linux (code-server in Docker, headless Chromium): the packaged `.vsix` installed, activated, and drew the strip and status bar from a synthetic usage file. A reading whose 5-hour window had reset showed "waiting for a terminal Claude Code reply" instead of the old percent.

## Not tested

- A real Claude Code session running the status-line script. The input format follows the documentation; a real session was not used.
- macOS, and VS Code desktop on any system (the Linux check used code-server in a browser).
- The strip in Claude Code's own sidebar containers (`claude-sidebar-secondary`, `claude-sidebar`). The screenshot shows the editor-pane mode, because Claude Code was not installed in the test setup. A Claude Code update can change those containers.
- Chaining on Windows: a `--then` command runs under cmd.exe there, so a bash-only command (for example a `.sh` script) may not run. The script then prints its own line instead. The chaining test used a Node command, which works in both shells.
- Several Claude Code windows at once. They all write the same file, and the last write wins.

## Build from source

```
npm install
npm test          # compiles, runs the tests, runs the credit check
npx @vscode/vsce package
```

## Licence

Apache License 2.0. See `LICENSE` and `NOTICE`.
