# Status Strip for Claude Code

**Know your limits.** Usage · Context · Capacity

Status Strip shows how much of your Claude Code usage you have used, in a thin strip next to the chat and in the VS Code status bar:

- 5-hour usage and weekly usage, as a percent **used**, with a countdown to each reset,
- a warning mark when, at your recent pace, you would hit the 5-hour limit before it resets,
- a **Context** chip: how full the active Claude Code session's context window is,
- "waiting for a terminal Claude Code reply" instead of an old number once a window has reset.

Unofficial: not made by, endorsed by or affiliated with Anthropic. "Claude" and "Claude Code" name only the product this works with. Part of a pair with Chat Ribbon for Claude Code.

![The strip below the chat](images/strip-main.png)

_Sample data._

## Install and set up

1. Install this extension. Install the Claude Code extension too if you want the strip in Claude Code's side bar.
2. Open the Command Palette and run **Claude Status Strip: Set up status line**. It copies a small script to `~/.claude-status-strip/` and shows the JSON to add to `~/.claude/settings.json`. Click **Copy JSON** and paste it in yourself: the extension never edits your settings file.
3. Send a message in a **terminal** Claude Code session (the `claude` command). Usage numbers appear after the first reply.

The JSON looks like this (the path is filled in for you):

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/home/you/.claude-status-strip/status-strip-statusline.js\""
  }
}
```

Already have a `statusLine` command? Keep it: add `--then "<your command>"` inside the command string. The script passes Claude Code's input to your command and prints your command's output; if your command fails or prints nothing, the script prints its own short line.

Claude Code runs the status line in terminal sessions. The Claude Code chat panel in VS Code does not run it, so use the `claude` command in a terminal; any reply there refreshes the numbers. Claude Code sends usage windows for Pro and Max subscribers, after the first reply of a session.

![The menu: set up, show strip above or below, gauge style, usage page](images/strip-menu.png)

## Where the strip appears

With Claude Code installed, the strip is a **Claude Status** section in Claude Code's side bar. Without the Claude Code extension, the section appears at the bottom of the Explorer (VS Code then logs two "View container ... does not exist" lines; that is expected). For a thin pane above or below the editor, run **Show Strip Above the Chat** or **Show Strip Below the Chat**. In the pane, narrow widths shorten the text to stay on one line; the hovers keep the full text.

![The strip as a pane above the editor](images/strip-above.png)

## Read the numbers

- **Percent used** for the 5-hour and weekly windows, with the time to each reset (it names the day when the reset is not today).
- **Colour:** in text, colour shows how much is used; in bars and rings it shows pace (share used against share of the window that has passed).
- **Warning mark** (a `?`): at your recent pace you would reach the 5-hour limit before it resets.
- **Updated ...** says how old the reading is. After `claudeStatusStrip.staleAfterMinutes` (30) it is marked STALE.
- Once a window has reset since the last reading, the strip says "waiting for a terminal Claude Code reply" for that window and never shows the old percent as current. A window Claude Code did not send shows a dash.
- There are no per-model weekly numbers; Claude Code does not send them.

![Bars: fill is percent used, the tick is time passed](images/strip-bars.png)

![Rings](images/strip-rings.png)

![Close to the limit: the status bar turns yellow](images/strip-near-limit.png)

![Limit reached: the status bar turns red](images/strip-limit-reached.png)

Hover the status bar item for the exact numbers, or click it for the menu.

![The status bar hover](images/strip-status-bar-hover.png)

## The Context chip

The chip shows how full the context window of the session the status line last reported is. It takes one of two forms (sample numbers):

- `80% of usable window · 150K`: Claude Code's own figure (Claude Code 2.1.336 or later), measured against the point where Claude Code compacts the chat when auto-compact is on.
- `~44% of full window · 437K / 1M · ~19 msgs headroom`: the strip's own estimate of the full window, used when Claude Code gives no figure. Compaction may happen earlier, so the room left can be smaller.

- **Tokens:** Claude Code's own count when it gives one, else those of the newest reply in the session's local chat file (`input_tokens + cache_read_input_tokens + cache_creation_input_tokens`). Sub-agent turns are skipped.
- **Window size**, in this order: the setting `claudeStatusStrip.contextWindowOverride` if above 0; the size in the status-line data; the model of the session's newest reply (this follows a model you pick with `/model`), then the status line's model id when it names the same model. A model marked `[1m]` or `-1m`, or in the built-in list (`src/context.ts`), is 1,000,000 tokens. For any other model the chip shows the tokens and "window size unknown", with no percent, until you set the override. The hover says where the size came from: set by you, reported by Claude Code, inferred from the model, or unknown. An inferred size shows with a `~` (for example `142K / ~1M`).
- **Headroom** (`~19 msgs headroom`) = (window - tokens) / the average growth per message over the last 8 turns. It is an estimate, not a countdown to compaction, and a `/compact` is ignored. It is hidden when the size is only inferred or fewer than 3 readings exist.
- **Which session:** the hover names the session (title, else a short id) and its folder name. Only the folder name is saved, never the full path. With two sessions open the chip follows the one that replied last.
- **Over 100%** is shown as it is, never cut to 100.
- **At 80% or more** the chip turns orange and the hover suggests a checkpoint, then `/compact` or a new chat.
- Turn it off with `claudeStatusStrip.contextChipEnabled`.

## Commands

| Command | What it does |
|---|---|
| Claude Status Strip: Set up status line | Shows the JSON to add to your Claude settings and offers to copy it. |
| Claude Status Strip: Menu | Quick menu. |
| Claude Status Strip: Open claude.ai Usage Page | Opens `https://claude.ai/settings/usage` in your browser. |
| Claude Status Strip: Show Strip Above / Below the Chat | Opens the strip as an editor pane above or below the one you are in. An open pane moves there. |
| Claude Status Strip: Cycle Gauge Style | text, bars, rings. |

## Settings

| Setting | Default | What it does |
|---|---|---|
| `claudeStatusStrip.statusBarEnabled` | `true` | Show the usage summary in the VS Code status bar. |
| `claudeStatusStrip.gaugeStyle` | `text` | `text`, `bars` or `rings`. |
| `claudeStatusStrip.staleAfterMinutes` | `30` | Age after which a reading is marked STALE. |
| `claudeStatusStrip.contextChipEnabled` | `true` | Show the Context chip. |
| `claudeStatusStrip.contextWindowOverride` | `0` | Window size in tokens for the Context chip; 0 = automatic. |

## Privacy

Everything stays on your computer. The strip makes no network requests and reads no login token.

- **Reads:** `~/.claude-status-strip/usage.json` (written by the status-line script) and the last 512 KB of the one chat file (`.jsonl`) the status line named, to count tokens. Only token counts are used; no message text is shown, stored or sent.
- **Writes:** `usage.json` and a copy of the status-line script in the same folder; the `claudeStatusStrip.gaugeStyle` setting when you cycle the style; the last 3 hours of 5-hour readings (time and percent only) in the extension's own VS Code state, so the warning mark survives a reload. It never writes your Claude settings or login file.
- **Files:** it reads and writes only inside `~/.claude-status-strip/` and, for the chat file, inside `~/.claude/projects/`. A link or Windows junction on those paths is refused, so a relocated `~/.claude` is not supported. Paths that start with two slashes (network shares) are refused. Files are size-capped (usage file 64 KB, chat tail 512 KB) and the script stops reading its input at 1 MiB.
- **Opens a page:** "Open claude.ai Usage Page" asks VS Code to open that page in your browser. The strip's own page cannot load remote content.
- **Layout:** in pane mode the strip runs VS Code commands that shrink its editor group and refocus the chat.

The status-line script reads only the JSON Claude Code sends to it. It saves the usage windows, the chat file path, model id, window size, token count, Claude Code version, session id and title, and the folder name in `usage.json`. If a call has no usage window (the first call of a new session), it keeps the numbers already in the file. It writes atomically, and on Linux and macOS the folder is readable by you only.

## Troubleshooting

- **The strip says "waiting for a terminal Claude Code reply":** send a message in a terminal Claude Code session (the `claude` command). The Claude Code chat panel in VS Code does not run the status line.
- **A window shows a dash:** Claude Code sends usage windows only for Pro and Max subscribers, after the first reply of a session.
- **Numbers marked STALE:** they move only while a session is replying. Raise `claudeStatusStrip.staleAfterMinutes` if you want to.
- **The chip says "window size unknown":** set `claudeStatusStrip.contextWindowOverride` to your window size in tokens.
- **Nothing after an update of Claude Code:** if Claude Code changes its status-line input, the strip can stop working until it is updated.
- **Several Claude Code windows at once:** they write the same file; the last write wins.
- **On Windows, a `--then` command that is a bash script may not run** (the command runs under cmd.exe). The script then prints its own line.
- **Two "View container ... does not exist" lines in the log** without Claude Code installed are expected.

## Build from source

```
npm install
npm test          # compiles, runs the tests, runs the credit check
npx @vscode/vsce package
```

Before a push, `npm run prepush` checks the commit authors and runs all tests.

## Licence

Apache License 2.0. See `LICENSE` and `NOTICE`.
