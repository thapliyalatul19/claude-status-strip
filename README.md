# Status Strip for Claude Code

**Know your limits.**

Status Strip shows how much of your Claude Code 5-hour and weekly usage you have used, and how full your context window is, in a thin strip in VS Code and in the status bar.

![Status Strip under the editor: 5-hour use, weekly use, resets and context](images/hero.png)

_Sample data._

## Install

1. Install this extension from the Marketplace, or with **Extensions: Install from VSIX...** and the `.vsix` file from the GitHub release.
2. Run **Claude Status Strip: Set up status line** from the Command Palette. Click **Copy JSON** and paste it into `~/.claude/settings.json` yourself; the extension never edits your settings file.
3. Send a message in a **terminal** Claude Code session (the `claude` command). Numbers appear after the first reply. Claude Code runs the status line only in terminal sessions, not in the VS Code chat panel.

The JSON (the path is filled in for you):

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/home/you/.claude-status-strip/status-strip-statusline.js\""
  }
}
```

Already have a `statusLine` command? Add `--then "<your command>"` inside the command string; the script passes Claude Code's input to your command and prints its output.

## What you get

### Usage with a countdown

5-hour and weekly use as a percent **used**, with the time to each reset. Green when low.

![Low use: 9% of the 5-hour limit and 31% of the week, in green](images/gauges-low.png)

### Colours and warnings before the limit

Two colour rules. **Bars and rings go by pace**: green while the share used is at or under the share of the window that has passed, yellow up to 10 points over, red beyond. For example, 61% used with 40% of the week gone is ahead of pace, so the ring is red. **The text style goes by the amount used**: yellow from 85%, orange from 90%, red from 95%. The status bar item turns yellow at 85% used, red at 90% used, and yellow when the reading is stale; it also follows the Context chip (yellow under 25% left, red under 10%).

 A `?` mark shows when, at your recent pace, you would reach the 5-hour limit before it resets.

![Near the limit: the 5-hour number turns yellow](images/near-limit.png)

### Limit reached, and back again

At 100% the number is red with a mark and the countdown says when you are back. After a reset the strip drops to the new reading.

![Limit reached: 100% in red](images/exhausted.png)

![After a reset: the 5-hour use drops back with a fresh countdown](images/after-reset.png)

![Gauge states changing from low to the limit to after a reset](images/gauges.gif)

### A Context chip

How much context is **left** in the Claude Code chat of **this VS Code window**, for that chat's own model, in one line (made-up numbers): `<Model> 86% left, 858K`. It follows `/model`, turns yellow under 25% left and red under 10% left, and is hidden when the window has no chat. In the status bar the usage numbers come first, then the chip: `5h 23% (resets 3h 0m) · WK 14% (resets 4d 0h) · <Model> 86% left, 860K`.

- **Which chat:** Claude Code writes one small file per running session in `~/.claude/sessions/`. The chip uses only the sessions whose process chain reaches this window's extension host, so a chat in another VS Code window is never shown here. With several chats in one window it shows the one written last and the hover lists the others.
- **Window unknown:** if the system cannot say which window a chat belongs to, the chip says `window unknown` instead of guessing.
- **Tokens:** from the newest assistant reply in that chat's local transcript. No message text is shown, stored or sent.
- **Window size:** the `claudeStatusStrip.contextWindowOverride` setting if above 0, else the model of the newest reply (a model marked `[1m]` or `-1m`, or one in the built-in list, is 1,000,000 tokens). For any other model the chip shows the tokens and *window size unknown* until you set the override.
- **Show the share used instead:** set `claudeStatusStrip.contextShowUsed`; the colour still goes by what is left.
- Turn it off with `claudeStatusStrip.contextChipEnabled`.

![The Context chip](images/chip.png)

![The Context chip changing](images/chip.gif)

### A menu

Set up the status line, move the strip above or below the chat, change the gauge look (text, bars, rings) or open your usage page.

![The Menu](images/menu.png)

## Privacy

- Everything stays on your computer: **no network requests and no login token read**.
- It reads `~/.claude-status-strip/usage.json` (written by the status-line script), the small session files in `~/.claude/sessions/` (only the session id and folder are used), and the last 512 KB of the chat file of each chat in this window, to count tokens for the Context chip. Only token counts, the model name and folder names are used. No message text is shown, stored or sent.
- To tell which VS Code window a chat belongs to, it runs one short system command that lists process ids and their parents (on Windows `powershell.exe` with `Get-CimInstance Win32_Process`, on macOS `ps -A -o pid=,ppid=`; on Linux nothing is started, `/proc` is read). It runs when a new chat appears, at most once every 20 seconds, never on a timer. The process list is used only for the parent of each chat's process, never for names or command lines. Set `claudeStatusStrip.contextMatchWindow` to `false` to start nothing: the chip then shows the newest chat in the workspace folder.
- It writes only inside `~/.claude-status-strip/`, the `claudeStatusStrip.gaugeStyle` setting, and its own VS Code state. It never writes your Claude settings.
- Links and junctions on its paths are refused.

Unofficial, not affiliated with Anthropic. "Claude" and "Claude Code" name only the product this works with.

## Where the strip appears

With the Claude Code extension installed, the strip is a **Claude Status** section in Claude Code's side bar. Without the Claude Code extension, the section appears at the bottom of the Explorer. For a thin pane above or below the editor, run **Show Strip Above the Chat** or **Show Strip Below the Chat**.

## Commands

| Command | What it does |
|---|---|
| Claude Status Strip: Set up status line | Shows the JSON to add to your Claude settings and offers to copy it. |
| Claude Status Strip: Menu | Quick menu. |
| Claude Status Strip: Open claude.ai Usage Page | Opens `https://claude.ai/settings/usage` in your browser. |
| Claude Status Strip: Show Strip Above / Below the Chat | Opens the strip as an editor pane above or below the one you are in. |
| Claude Status Strip: Cycle Gauge Style | text, bars, rings. |

## Settings

| Setting | Default | What it does |
|---|---|---|
| `claudeStatusStrip.statusBarEnabled` | `true` | Show the usage summary in the VS Code status bar. |
| `claudeStatusStrip.gaugeStyle` | `text` | `text`, `bars` or `rings`. |
| `claudeStatusStrip.staleAfterMinutes` | `30` | Age after which a reading is marked STALE. |
| `claudeStatusStrip.contextChipEnabled` | `true` | Show the Context chip. |
| `claudeStatusStrip.contextWindowOverride` | `0` | Window size in tokens for the Context chip; 0 = automatic. |
| `claudeStatusStrip.contextShowUsed` | `false` | Show the share used (`14% used`) instead of the share left. |
| `claudeStatusStrip.contextMatchWindow` | `true` | Match each chat to its VS Code window. Off: nothing is started and the chip shows the newest chat in the workspace folder. |

## Troubleshooting

- **"waiting for a terminal Claude Code reply":** send a message in a terminal Claude Code session (the `claude` command). The chat panel in VS Code does not run the status line.
- **A window shows a dash:** Claude Code sends usage windows for Pro and Max subscribers, after the first reply of a session.
- **Numbers marked STALE:** they move only while a session is replying. Raise `claudeStatusStrip.staleAfterMinutes` if you like.
- **The chip says "window unknown":** the process list could not be read; the chip will not guess. Set `claudeStatusStrip.contextMatchWindow` to `false` to use the newest chat in the folder instead.
- **The chip says "window size unknown":** set `claudeStatusStrip.contextWindowOverride` to your window size in tokens.
- **Several Claude Code windows at once:** they write the same file; the last write wins.
- **After a Claude Code update** the strip can stop working until it is updated.

## Build from source

```
npm install
npm test
npx @vscode/vsce package
```

## Licence

Apache License 2.0. See `LICENSE` and `NOTICE`. To report a problem privately, see `SECURITY.md`.
