# Status Strip for Claude Code

**Stay ahead of your Claude Code usage limits.**

Status Strip shows how much of your Claude Code 5-hour and weekly limits you have used, the time to each reset, and how much context is left in the chat you are in. It sits in a thin strip below or above the chat and in the VS Code status bar. It runs on your computer: no network requests, no login token, no telemetry.

![The strip and the status bar item: 5-hour use 23%, weekly use 61%, reset countdowns and the context left in the chat](images/v2/hero.png)

## Features

- **5-hour and weekly use, with a countdown.** The share of each limit you have used, and the time until it resets.
- **A warning before the limit.** The number turns yellow from 85% used and red from 95%; the status bar item turns yellow and then red too.
- **Your pace.** Bars and rings compare your use with the time passed. A `?` mark shows when, at your recent pace, you would reach the 5-hour limit before it resets.
- **Context left.** The Context chip shows how much context is left in the chat you are in, as a percent and in tokens.
- **Hover for detail.** The status bar hover lists each limit with its exact reset time.
- **Stays on your computer.** It reads local files only.

## Before you install

The 5-hour and weekly numbers come from Claude Code's **status line**. Claude Code runs the status line in a terminal session (the `claude` command), not in the VS Code chat panel. If you only use the chat panel, the strip shows the Context chip but waits for a terminal reply before it shows usage numbers. Claude Code sends these numbers for Claude Pro and Max subscriptions.

## What it shows

![The strip with numbered labels: 5-hour use, time to the 5-hour reset, weekly use, time to the weekly reset, context left, age of the reading](images/v2/annotated.png)

![The strip in four states: normal at 23%, near the limit at 88% in yellow, limit reached at 100% in red with a mark, and back to 2% after the reset](images/v2/states.png)

![The Context chip at 86% left in green, 20% left in yellow and 7% left in red](images/v2/context.png)

![Bars and rings: the weekly gauge is red because 61% is used when 40% of the week has passed](images/v2/pace.png)

## Getting started

1. Install **Status Strip for Claude Code** (`thapliyalatul19.claude-status-strip`) from the Extensions view.
2. Press `F1` and run **Claude Status Strip: Set up status line**, then click **Copy JSON**.
3. Open `~/.claude/settings.json` (on Windows `%USERPROFILE%\.claude\settings.json`) and add the copied `statusLine` entry inside the outer `{ }`. Keep your other settings. The extension never edits this file for you.
4. Open a terminal, run `claude` and send a message. The usage numbers appear after the first reply.

The setup needs [Node.js](https://nodejs.org) with `node` on your PATH. The copied JSON has the right script path for your computer. It looks like this (use yours, not this example path):

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/home/you/.claude-status-strip/status-strip-statusline.js\""
  }
}
```

<details>
<summary>Already using a custom status line?</summary>

The setup command does not merge it for you. Add `--then` and your command inside the command string. The script passes Claude Code's input to your command and prints its output. For a custom command `node /home/you/my-statusline.js`:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/home/you/.claude-status-strip/status-strip-statusline.js\" --then \"node /home/you/my-statusline.js\""
  }
}
```

</details>

## Understanding the strip

### Where it appears

- **Below the editor:** run **Claude Status Strip: Show Strip Below the Chat**.
- **Above the editor:** run **Claude Status Strip: Show Strip Above the Chat**.
- **Side bar:** the **Claude Status** section in Claude Code's side bar. Without the Claude Code extension, the section is at the bottom of the Explorer.
- **Status bar:** a short summary, on by default.

![A VS Code window with the strip below the chat and the summary in the status bar](images/v2/window.png)

### Colours and marks

Every colour comes with the number itself, so you can read the state without the colour.

| Display | Green or normal | Yellow | Orange | Red |
|---|---|---|---|---|
| Text gauges (default) | below 85% used | from 85% used | from 90% used | from 95% used |
| Bars and rings | at or below pace | up to 10 points ahead of pace | not used | more than 10 points ahead |
| Status bar item | below 85% used | from 85% used | not used | from 90% used |
| Context chip | 25% or more left | below 25% left | not used | below 10% left |

- Bars and rings compare use with the time passed: 61% of the week used when 40% of the week has gone is ahead of pace, so the gauge is red. When the reset time is not known, they use the text-gauge thresholds instead.
- The `?` mark shows when your use over the last 3 hours would reach the 5-hour limit before it resets (it needs at least two readings 15 minutes apart). It also shows at 100%.
- The status bar item takes the more severe of the usage and chip colours. It is also yellow when the reading is stale.

### How fresh the numbers are

- The 5-hour and weekly numbers are the ones Claude Code sent with its last terminal reply. They are not live between replies. The age of the reading is shown at the end of the strip.
- A reading older than 30 minutes is marked **STALE** (`claudeStatusStrip.staleAfterMinutes`). With no reading yet, the gauges show a dash.
- After a usage window resets, the strip keeps the old numbers until a new terminal reply brings the new ones.

### The Context chip

- **Measured, not guessed:** the token count is Claude Code's own count for the latest reply in the chat file.
- **Which chat:** the chip follows the Claude Code chat tab in front, and keeps it while you are on a code file. When no chat tab matches exactly one chat (for example a chat in the side bar), it shows the chat written last and the text ends `· last active chat`.
- **Window unknown:** if the chip cannot tell which VS Code window a chat belongs to, it says `window unknown` instead of guessing. With `claudeStatusStrip.contextMatchWindow` off, it shows the newest chat in the workspace folder and says so.
- **Window size:** the chip uses your setting first, then the size Claude Code reports, then a built-in size of 1,000,000 tokens for `claude-fable-5`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` and ids ending `[1m]` or `-1m`. For any other model it shows the tokens only, with `window size unknown`; set `claudeStatusStrip.contextWindowOverride`.
- The hover lists the other Claude chats and the helper processes of this window.

![Hovering the status bar item: a table with 5-hour 23% and weekly 61%, each with its reset time](images/v2/tooltip.png)

![The quick menu: set up the status line, move the strip, cycle the gauge style, open the usage page](images/v2/menu.png)

## Privacy and security

- **Network:** none. The extension makes no network requests. The one web action is opening `https://claude.ai/settings/usage` in your browser when you pick it in the menu.
- **Login token:** it does not read your Claude login token, your keychain or any credentials file, and it calls no Anthropic API.
- **Files it reads:** its usage file `~/.claude-status-strip/usage.json` (written by the status-line script) and the optional feed file; Claude Code's small session files in `~/.claude/sessions`; only the `model` value of `~/.claude/settings.json`; and, for the chats of this window, the last 512 KiB of each chat file (for token counts) and its first 256 KiB and last 2 MiB (for the title). It keeps only numbers, model ids and titles. No message text is shown, stored or sent.
- **Files it writes:** only its own folder `~/.claude-status-strip/`, VS Code's storage for this extension (recent 5-hour readings, for the pace mark), and the gauge style when you change it. It never writes your Claude settings. The optional heartbeat file is off by default.
- **Programs it starts:** to match chats to windows, a short process-list command when a new chat appears, at most once every 20 seconds: PowerShell `Get-CimInstance Win32_Process` on Windows, `ps` on macOS; on Linux it reads `/proc` and starts nothing. `claudeStatusStrip.contextMatchWindow` turns this off.
- **Telemetry:** none. The "Claude Status Strip" output channel logs errors and update steps, which can include file paths. It never logs prompt text.

## Requirements

- VS Code 1.90 or later, on Windows, macOS or Linux.
- Claude Code in a terminal for the usage numbers, and Node.js for the status-line script.
- The Claude Code extension for VS Code is optional. With it, the strip can sit in its side bar and the chip follows its chat tabs.
- After a Claude Code update the strip can stop working until it is updated.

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
| `claudeStatusStrip.usageFeedFile` | empty | A usage file another tool writes. Empty = `~/.claude-status-strip/external-usage.json`. The strip shows the newer of this file and the status-line file. |
| `claudeStatusStrip.update.folder` | empty (off) | A folder with newer builds named `claude-status-strip-x.y.z.vsix`. When one is newer, an **Update to x.y.z** chip installs it and starts it at once, with no window reload. |
| `claudeStatusStrip.update.allowPrerelease` | `false` | Also offer builds with a tag, such as `0.5.0-beta.1`. |
| `claudeStatusStrip.heartbeatFolder` | empty (off) | A folder where each window writes `<process id>-claude-status-strip.json` every 30 seconds, so another tool can see that the strip runs and which version. Removed when the strip stops. |
| `claudeStatusStrip.lookFile` | empty (off) | A JSON file with chip colours and a few labels, read again when it changes. Format: [docs/look-file.md](docs/look-file.md). |

The last four settings apply to this machine only. A window still running 0.4.7 or older uses that version's Update chip, which reloads the window; after the first move to 0.4.8 or later, run **Developer: Restart Extensions** once in each window before you click Update.

## Commands

| Command | What it does |
|---|---|
| Claude Status Strip: Set up status line | Shows the JSON to add to your Claude settings and offers to copy it. |
| Claude Status Strip: Menu | Quick menu. |
| Claude Status Strip: Open claude.ai Usage Page | Opens `https://claude.ai/settings/usage` in your browser. |
| Claude Status Strip: Show Strip Above the Chat | Opens or moves the strip above the editor you are in. |
| Claude Status Strip: Show Strip Below the Chat | Opens or moves the strip below the editor you are in. |
| Claude Status Strip: Cycle Gauge Style | text, bars, rings. |

## Known limitations

- The usage numbers need a terminal Claude Code session; the VS Code chat panel does not run the status line.
- Several Claude Code sessions write the same usage file; the last write wins.
- The built-in window sizes cover the model ids listed above. Other models need `claudeStatusStrip.contextWindowOverride` for a percent.
- On an operating system other than Windows, macOS or Linux, chats cannot be matched to windows.

## Troubleshooting

- **"waiting for a terminal Claude Code reply":** send a message in a terminal Claude Code session (the `claude` command).
- **Usage numbers show a dash:** check that the status-line setup is done and that a terminal session has replied.
- **Numbers marked STALE:** no new reading arrived in the set time. Send a message in a terminal session.
- **The chip says "window unknown":** the process list could not be read. Set `claudeStatusStrip.contextMatchWindow` to `false`.
- **The chip says "window size unknown":** set `claudeStatusStrip.contextWindowOverride` to your window size in tokens.

## For other extensions

Another extension can add its own chip, hover section or menu items to the strip ([docs/API.md](docs/API.md)). Another tool can also write usage numbers to the feed file above; the strip makes no network call for either file.

## Support

Questions and bug reports: [GitHub Issues](https://github.com/thapliyalatul19/claude-status-strip/issues). To report a security problem privately, see `SECURITY.md`.

To build from source: `npm install`, `npm test`, `npx @vscode/vsce package`.

## Licence

Apache License 2.0. See `LICENSE` and `NOTICE`.

This is an independent, community-developed extension. It is not affiliated with or endorsed by Anthropic. Claude Code is named to describe compatibility.
