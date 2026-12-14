# Status Strip for Claude Code

**Know your limits.**

See your Claude Code usage, reset countdowns and remaining context at a glance, without leaving VS Code. Status Strip shows your 5-hour and weekly usage limits and the context left in your chat, in a thin strip and in the VS Code status bar.

![Status Strip below the editor: 5-hour usage, weekly usage, reset countdowns and remaining context](images/hero.png)

_Sample data._

## Install

Install **Status Strip for Claude Code** from the VS Code Marketplace, or download the `.vsix` from the GitHub release and run **Extensions: Install from VSIX...**.

## One-time setup

The 5-hour and weekly readings are available to Claude Pro and Max subscribers. The setup needs [Node.js](https://nodejs.org) installed, with `node` on your PATH.

1. Open the Command Palette (`F1`).
2. Run **Claude Status Strip: Set up status line**.
3. Click **Copy JSON**.
4. Open `~/.claude/settings.json` (on Windows `%USERPROFILE%\.claude\settings.json`) and add the copied `statusLine` entry. If the file already has other settings, add the entry inside the existing `{ }` and keep the rest.
5. Open a terminal, run `claude` and send a message. Usage numbers appear after the first reply.

Claude Code provides usage data through its terminal status line, not through the VS Code chat panel. The Context chip reads local chat data separately. The extension never edits your Claude settings file.

The copied JSON has the correct script path for your computer. It looks like this (use yours, not this example path):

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

## Where the strip appears

- **Below the editor:** run **Claude Status Strip: Show Strip Below the Chat**, the layout in the pictures.
- **Above the editor:** run **Claude Status Strip: Show Strip Above the Chat**.
- **Sidebar:** the **Claude Status** section in Claude Code's sidebar. Without the Claude Code extension, the section is at the bottom of the Explorer.
- **Status bar:** a compact summary, on by default.

![The strip below the editor in a VS Code window](images/window.png)

## Features

### Usage with a countdown

5-hour and weekly usage as a percent **used**, with the time to each reset.

![Low use: 9% of the 5-hour limit and 31% of the week, in green](images/gauges-low.png)

### Colours and warnings before the limit

| Display | Green or normal | Yellow | Orange | Red |
|---|---|---|---|---|
| Text gauges (default) | below 85% used | from 85% used | from 90% used | from 95% used |
| Bars and rings | at or below pace | up to 10 points ahead | not used | more than 10 points ahead |
| Status bar, usage | below 85% used | from 85% used | not used | from 90% used |
| Context chip | 25% or more left | below 25% left | not used | below 10% left |

Bars and rings compare your usage with the time passed: 61% of the weekly allowance used when 40% of the week has gone is ahead of pace, so the gauge is red. The status bar item shows the more severe of the usage and chip colours, and is also yellow when the reading is stale. A `?` mark shows when, at your recent pace, you would reach the 5-hour limit before it resets.

![Near the limit: the 5-hour number turns yellow at 88%, and so does the status bar item](images/near-limit.png)

### Limit reached, and back again

At 100% the number is red with a mark and the countdown says when you are back. After a usage window resets, the strip waits for a new reply in a terminal Claude Code session before it shows the new usage.

![Limit reached: 100% in red](images/exhausted.png)

![After a reset: the 5-hour usage is back to a low reading with a fresh countdown](images/after-reset.png)

![Gauge states changing from low to the limit to after a reset](images/gauges.gif)

### Context chip

How much context is left in the chat you are in, as a percent and a number of tokens, for example Opus 86% left, 858K: about 858,000 tokens remain. The hover lists the other Claude chats and the helper processes of this VS Code window.

![The Context chip](images/chip.png)

![The Context chip changing](images/chip.gif)

- **Which chat:** the chip follows the Claude Code chat tab in front, and keeps it while you are on a code file. When no chat tab matches exactly one chat (for example a chat in the sidebar), it shows the chat written last and the text ends `· last active chat`. Helper processes never take the chip.
- **Window unknown:** if the system cannot say which VS Code window a chat belongs to, the chip says `window unknown` instead of guessing. With `claudeStatusStrip.contextMatchWindow` off, it shows the newest chat in the workspace folder and says so.
- **Window size:** the chip knows the size of current Claude models (for example `claude-opus-5-5`) and of models marked `[1m]` or `-1m`. For an unknown model id it shows the tokens only, with `window size unknown`. You can set the size with `claudeStatusStrip.contextWindowOverride`.
- It follows `/model`, is hidden when the window has no chat, and can show the share used instead (`claudeStatusStrip.contextShowUsed`).

### Quick menu

Set up the status line, move the strip above or below the chat, change the gauge style (text, bars, rings) or open your usage page.

![The quick menu](images/menu.png)

## Another tool can feed the strip

Another extension can add its own chip, hover section or menu items to the strip. The API is in [docs/API.md](docs/API.md).
Another tool can also write usage numbers to `~/.claude-status-strip/external-usage.json` (or the file named in
`claudeStatusStrip.usageFeedFile`). The strip reads that file and the status-line file and shows the newer reading.
The strip makes no network call for either file.

## Updates and look

Both are off until you set a path. All three settings apply to this machine only.

- `claudeStatusStrip.update.folder`: a folder that holds newer builds named `claude-status-strip-x.y.z.vsix`. When one is newer than the installed version, an **Update to x.y.z** chip appears; one click installs it into this VS Code profile and starts it at once. The window is not reloaded, so chats in it keep running. Empty = no scan. A window still running 0.4.7 or older uses that version's Update chip, which reloads the window; when you first move to 0.4.8 or later, run **Developer: Restart Extensions** once in each window (or restart VS Code) before you click Update.
- `claudeStatusStrip.heartbeatFolder`: a folder where each VS Code window writes `<process id>-claude-status-strip.json` every 30 seconds (extension name, shell and core versions, process id, session id, time) so another tool can tell that the strip runs and which version. Off by default: empty means nothing is written. The file is removed when the strip stops.
- `claudeStatusStrip.update.allowPrerelease`: also offer builds with a tag, such as `0.5.0-beta.1`.
- `claudeStatusStrip.lookFile`: the full path of a JSON file with chip colours and a few labels, read again whenever it changes, with no reload. The file format and the list of tokens are in [docs/look-file.md](docs/look-file.md).

## Privacy

- Runs on your computer, with **no network requests and no access to your Claude login token**.
- Reads its usage file, Claude Code's small session files, the model name in `~/.claude/settings.json`, and parts of the chat files of this window's chats, to count tokens and find chat titles. Titles are shown in the hover. No other message text is shown, and none is stored or sent.
- To match chats to windows it reads the list of process ids and their parents (one short system command on Windows and macOS, `/proc` on Linux) when a new chat appears. `claudeStatusStrip.contextMatchWindow` turns this off.
- Never writes your Claude settings. Its own data is in `~/.claude-status-strip/`.

Unofficial, not affiliated with Anthropic.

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

## Commands

| Command | What it does |
|---|---|
| Claude Status Strip: Set up status line | Shows the JSON to add to your Claude settings and offers to copy it. |
| Claude Status Strip: Menu | Quick menu. |
| Claude Status Strip: Open claude.ai Usage Page | Opens `https://claude.ai/settings/usage` in your browser. |
| Claude Status Strip: Show Strip Above the Chat | Opens or moves the strip above the editor you are in. |
| Claude Status Strip: Show Strip Below the Chat | Opens or moves the strip below the editor you are in. |
| Claude Status Strip: Cycle Gauge Style | text, bars, rings. |

## Troubleshooting

- **"waiting for a terminal Claude Code reply":** send a message in a terminal Claude Code session (the `claude` command). The chat panel in VS Code does not run the status line.
- **Usage numbers show a dash:** check that the status-line setup is done and that a terminal Claude Code session has replied.
- **Numbers marked STALE:** no new usage reading arrived in the set time (30 minutes by default). Send a message in a terminal Claude Code session.
- **The chip says "window unknown":** the process list could not be read. Set `claudeStatusStrip.contextMatchWindow` to `false` to use the newest chat in the folder instead.
- **The chip says "window size unknown":** set `claudeStatusStrip.contextWindowOverride` to your window size in tokens.
- **Several Claude Code windows at once:** they write the same usage file; the last write wins.
- **After a Claude Code update** the strip can stop working until it is updated.

## Build from source

```
npm install
npm test
npx @vscode/vsce package
```

## Licence

Apache License 2.0. See `LICENSE` and `NOTICE`. To report a problem privately, see `SECURITY.md`.
