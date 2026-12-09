# Status Strip for Claude Code

**Know your limits.** Usage · Context · Capacity

Part of a pair of tools for **Human-Centric Agent Observability**: making AI agents easier to understand, navigate and work with. Status Strip covers resource awareness: the capacity and limits of your agent. Its sibling, Chat Ribbon for Claude Code, covers navigating a chat.

An independent, open-source add-on for VS Code. It is **not made by, endorsed by or affiliated with Anthropic**. "Claude" and "Claude Code" name only the product this works with and belong to Anthropic. This extension uses no Anthropic logo or icon.

It shows how much of your Claude usage windows you have used, in a thin strip next to the Claude Code chat and in the VS Code status bar:

- 5-hour usage and weekly usage, as a percent **used**,
- a countdown to each reset,
- a warning mark when, at your recent pace, you would hit the 5-hour limit before it resets (in the text, bars and rings styles),
- the usage numbers come first in the status bar, then the Context chip (`5h 23% (resets 3h 0m) · WK 14% (resets 4d 0h) · <Model> 86% left, 860K`),
- **colours**, two rules. Bars and rings go by pace: green while the share used is at or under the share of the window that has passed, amber up to 10 points over, red beyond. Example: 61% used with 40% of the week gone is ahead of pace, so the ring is red. The text style goes by the amount used: amber from 85%, orange from 90%, red from 95%. The status-bar item turns amber at 85% used or when the reading is stale, red at 90% used, and follows the chip (amber under 25% left, red under 10%),
- a **Context** chip: how full the active Claude Code session's context window is (new in 0.4.0),
- "waiting for a terminal Claude Code reply" instead of an old number once a window has reset.

![The strip below the chat, with synthetic numbers](images/strip.png)

_The screenshot uses made-up numbers._

## Where the strip appears

With Claude Code installed, the strip is a **Claude Status** section in Claude Code's side bar. Without the Claude Code extension, that section appears at the bottom of the Explorer instead (VS Code also logs two "View container ... does not exist" lines, which are expected there). The thin pane above or below the editor opens only from the **Show Strip** commands; when it is narrow it shortens its text to stay on one line, and the hovers keep the full text.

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

## The Context chip (0.4.0)

The chip shows how much context is **left** in the Claude chat of **this VS Code window**, for whatever model that chat runs, in one line (made-up numbers): `<Model> 86% left, 858K`. It follows `/model`: after you switch model in that chat, the next reply changes the chip to the new model and its window size.

- **Which chat**: Claude Code writes one small file per running session in `~/.claude/sessions/<process id>.json`. A chat opened in this window runs under this window's extension host, so the chip uses only the sessions whose process chain reaches that host. A chat in another VS Code window is never shown here. With several chats in one window the chip shows the one whose transcript was written last, and the hover lists the others, one line each.
- **No chat in this window**: the chip is hidden. A chat that closes (its session file goes, or its process is gone) disappears from the chip; an old number is never kept.
- **Window unknown**: if the system will not say which window a chat belongs to (the process list cannot be read), the chip says `window unknown` instead of guessing.
- **Tokens**: those of the newest assistant turn in that chat's local transcript file: `input_tokens + cache_read_input_tokens + cache_creation_input_tokens`. Turns from sub-agents are skipped. The model is the one recorded in that same reply.
- **Colour**: amber under 25% left, red under 10% left. Set `claudeStatusStrip.contextShowUsed` to show the share used (`<Model> 14% used, 142K`) instead; the colour still goes by what is left.
- **Window size**, in this order: the setting `claudeStatusStrip.contextWindowOverride` if you set it above 0; else the model of the chat's newest reply (a model marked `[1m]` or `-1m`, or a model in the built-in list in `src/context.ts`, is 1,000,000 tokens). Nothing else is guessed: for any other model the chip shows the tokens used and the words *window size unknown*, with no percent, until you set the override. The hover says where the size came from. If the tokens are more than an inferred size, the size is treated as unknown too.
- **How fresh**: the chip repaints every 30 seconds from the transcript's last 512 KB; it does not need the status line.
- Turn it off with `claudeStatusStrip.contextChipEnabled`.

## Privacy: what is read, written and sent

| | |
|---|---|
| Read, always | `~/.claude-status-strip/usage.json` (written by the status-line script), `~/.claude/sessions/*.json` (small session files; only the session id and folder are used), the process ids of running programs (the parent of each chat's process, never names or command lines; see the paragraph below the table for the one short command this needs), and the last 512 KB of the transcript (`.jsonl`) of each chat in this window, to count the Context chip's tokens. Only token counts, the model name and folder names are used; no message text is shown, stored or sent. |
| Written, always | `~/.claude-status-strip/usage.json` and a copy of the status-line script in the same folder (by the script and the Set up command). The `claudeStatusStrip.gaugeStyle` setting when you run "Cycle Gauge Style". The last 3 hours of 5-hour readings (time and percent only), in the extension's own VS Code state, so the warning mark survives a window reload. |
| Written, never | Your Claude settings, your login file. |
| Sent | Nothing. |
| Network, other | The "Open claude.ai Usage Page" command asks VS Code to open that page in your browser. The strip's own page is locked down so it cannot load remote content. |
| Layout | In pane mode the strip runs VS Code commands that shrink its editor group and refocus the chat (`workbench.action.decreaseViewHeight` and the focus-group commands). Show Strip Above / Below closes an open pane and opens it again on that side. |

**The one child process.** To tell which VS Code window a chat belongs to, the strip runs one short system command that lists process ids and their parents (on Windows `powershell.exe` with `Get-CimInstance Win32_Process`, on macOS `ps -A -o pid=,ppid=`; on Linux nothing is started, `/proc` is read). It runs when a new chat appears, never more than once every 20 seconds, and the answer for each chat is kept, so a window with no new chat starts nothing. After 3 failed tries for one chat the chip says `window unknown`. To turn it off, set `claudeStatusStrip.contextMatchWindow` to `false`: the strip then starts nothing, and the chip shows the newest chat in the workspace folder and says `newest chat in this folder`.

The extension reads only the usage file written by the status-line script and the local transcripts of the chats in this window. It reads no login token and sends nothing over the network.

**File safety.** The strip reads and writes only inside `~/.claude-status-strip/` and, for the transcript, inside `~/.claude/projects/`. A symbolic link or Windows junction anywhere on those paths (the folder itself, a folder above it, or the file) is refused: nothing is read or written through it, so a relocated `~/.claude` or `~/.claude/projects` is not supported. The transcript and the usage file are judged after they are opened, not by name beforehand. Paths that start with two slashes (network shares) are refused before any file call. Files are size-capped (usage file 64 KB, transcript tail 512 KB), and the status-line script stops reading its input at 1 MiB. The one exception is a folder you pick yourself with `--out` or `CLAUDE_STATUS_STRIP_FILE`: that is your own choice and is used as given.

The status-line script reads only the JSON Claude Code sends on its standard input. It also saves the transcript path, model id, context-window size and percent, token count, Claude Code version, session id and title, and the folder name (not the full path) from that input in `usage.json`. If an input has no usage window (for example the first call of a new session), it keeps the usage numbers already in the file and changes only that context part. It writes the file atomically (a temporary file in the same folder, then a rename). The folder is created readable by you only (on Linux and macOS).

## Commands

| Command | What it does |
|---|---|
| Claude Status Strip: Set up status line | Shows the JSON to add to your Claude settings and offers to copy it. |
| Claude Status Strip: Menu | Quick menu. |
| Claude Status Strip: Open claude.ai Usage Page | Opens `https://claude.ai/settings/usage` in your browser. |
| Claude Status Strip: Show Strip Above / Below the Chat | Opens the strip as an editor pane in a new group above or below the one you are in. An open pane moves there. |
| Claude Status Strip: Cycle Gauge Style | text, bars, rings. |

## Settings

| Setting | Default | What it does |
|---|---|---|
| `claudeStatusStrip.statusBarEnabled` | `true` | Show the usage summary in the VS Code status bar. |
| `claudeStatusStrip.gaugeStyle` | `text` | `text`, `bars` or `rings`. |
| `claudeStatusStrip.staleAfterMinutes` | `30` | Age after which a reading is marked STALE. |
| `claudeStatusStrip.contextChipEnabled` | `true` | Show the Context chip. |
| `claudeStatusStrip.contextWindowOverride` | `0` | Window size in tokens for the Context chip; 0 = automatic. |
| `claudeStatusStrip.contextShowUsed` | `false` | The Context chip shows the share used instead of the share left. |

## Tested on

- Windows 11 with Node.js 26: `npm test` compiles, runs 17 test files (status-line script, file reader and freshness rules, setup helper, gauges, rate hover, layout guard, strip layout, warning mark after a reload, reset times that name the day, Context chip, a scan that fails the build if the compiled code contains a network call, an http module or a login-token read, file rules for links, junctions and network paths) and a credit check. The Context chip tests include the case that caused this feature: 436,854 tokens is 44% of a 1,000,000 window, and 169% of a 258,000 window (shown as above 100%, never clamped).
- 0.4.0 in desktop VS Code 1.149.0 on Windows 11, with made-up data and no real Claude Code session: the editor pane stayed on one line with Menu showing at 1100, 800, 600 and 400 px wide; the warning mark was looked at in a dark, a light and two high-contrast themes, in bars and rings in both the pane and the side bar section; the side bar section wrapped and showed everything in text, bars and rings, dark and light, at 220, 290 and 400 px wide; Show Strip Above and Below moved an open pane to that side at the same thin height; the warning mark was there after a window reload.
- Not re-run for 0.4.0: the Linux/code-server install and strip screenshot check (done on 0.2.0). The Context chip screenshot above was drawn by loading the strip's own page in headless Chrome with made-up data.

## Not tested

- A real Claude Code session running the status-line script. The input format follows the documentation; a real session was not used.
- macOS, and VS Code desktop on Linux (the Linux check used code-server in a browser).
- The strip in Claude Code's own side bar with a signed-in account (it was seen there with Claude Code signed out). The older primary side bar container (`claude-sidebar`) was not tested. A Claude Code update can change those containers.
- Chaining on Windows: a `--then` command runs under cmd.exe there, so a bash-only command (for example a `.sh` script) may not run. The script then prints its own line instead. The chaining test used a Node command, which works in both shells.
- Several Claude Code windows at once. They all write the same file, and the last write wins.

## Build from source

```
npm install
npm test          # compiles, runs the tests, runs the credit check
npx @vscode/vsce package
```

### Maintainer notes

Before every push run `npm run prepush`. It checks that every commit on the current branch has the maintainer as author and committer and no co-author trailer (`scripts/check-authors.js`), then runs all tests. One test (`tests/internalNames.test.js`) fails if any tracked file carries a tool-credit line or an internal work-tracking name.

## Licence

Apache License 2.0. See `LICENSE` and `NOTICE`.
