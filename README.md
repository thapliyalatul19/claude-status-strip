<img src="images/v4/banner.png" width="100%" alt="Status Strip for Claude Code. Know your limits. Make more room for your code. Track Claude Code usage, watch the context left, and find MCP servers taking context you could reclaim, in VS Code or Cursor. Available on the VS Code Marketplace, for Cursor on Open VSX, and on GitHub. Local processing, no login token access, open source. Feature band: usage limits, remaining context, pace warnings, MCP optimization. Right: a VS Code window with a Claude Code chat and the strip below it.">

# Status Strip for Claude Code

**Monitor your Claude Code usage. Understand your context. Optimize your MCP setup.**

Status Strip brings your 5-hour and weekly usage limits, reset countdowns, remaining context and MCP server insights into VS Code and Cursor. See which MCP servers Claude Code calls, how much context their tools can consume at startup, and which servers show no recent calls, without leaving your editor. The usage numbers come from a terminal Claude Code session (the `claude` command).

**[Install from VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=thapliyalatul19.claude-status-strip)** · **[Install for Cursor (Open VSX)](https://open-vsx.org/extension/thapliyalatul19/claude-status-strip)** · [Website](https://extensions.flowmarshal.ai/claude-status-strip/) · [View on GitHub](https://github.com/thapliyalatul19/claude-status-strip) · [Features](#features) · [Getting started](#getting-started) · [Privacy](#privacy-and-security)

[![Marketplace version](https://vsmarketplacebadges.dev/version-short/thapliyalatul19.claude-status-strip.png)](https://marketplace.visualstudio.com/items?itemName=thapliyalatul19.claude-status-strip) [![VS Code 1.90 or later](https://img.shields.io/badge/VS%20Code-1.90%2B-1f6feb)](https://code.visualstudio.com/) [![Open VSX version](https://img.shields.io/open-vsx/v/thapliyalatul19/claude-status-strip?label=Open%20VSX&color=1f6feb)](https://open-vsx.org/extension/thapliyalatul19/claude-status-strip) [![Works in Cursor](https://img.shields.io/badge/Cursor-tested%203.35-1f6feb)](https://open-vsx.org/extension/thapliyalatul19/claude-status-strip) [![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-1f6feb)](LICENSE)

Local processing · No login token access · Open source

![The strip close up: 5-hour use 23% in a green bar with 3 hours 18 minutes to the reset, weekly use 46% in an amber bar with 4 days 2 hours to the reset, and the Context chip: 88% left, 882K tokens](images/v4/closeup.png)

*The strip with bars: 5-hour use 23%, resets in 3h 18m; weekly use 46%, resets in 4d 2h; 88% of the context left. The tick on each bar marks how much of that window has passed. Sample data.*

> **Good to know:** the usage numbers come from a terminal Claude Code session (the `claude` command), through a status-line entry the extension adds to your Claude Code settings on its first run. The Claude Code chat panel (in VS Code or Cursor) does not run the status line; with only the chat panel, the strip shows the Context chip and waits. Status Strip runs on your computer: no network requests, no login token, no telemetry. It is unofficial and not affiliated with Anthropic.

## Features

- **5-hour and weekly use, with a countdown.** The share of each limit you have used, and the time until it resets.
- **A warning before the limit.** With bars, the colour shows your pace: green, then amber, then red as you run ahead of the time passed. In text mode, the numbers turn yellow from 85% used and red from 95%.
- **Your pace, as an estimate.** A `!` mark shows when, at your recent pace, you would reach the 5-hour limit before it resets. At 100% the mark reads `full` and the reset countdown stays on screen.
- **Context left.** The Context chip shows how much context is left in the chat you are in, as a percent and in tokens.
- **Old readings are marked.** A reading older than 30 minutes is marked STALE; a limit that is used up shows in red with the countdown to the reset.
- **MCP optimization.** See which MCP servers Claude Code calls and what each one can consume at startup, with a suggestion to review a server when no recent calls to it were observed. [More below](#find-and-reduce-mcp-context-overhead).
- **Your place and style.** Below or above the chat, in the side bar, or as a status bar summary; text, bars or rings.

Bars are the default. For numbers only or rings, set `claudeStatusStrip.gaugeStyle` to `"text"` or `"rings"`, or run **Claude Status Strip: Cycle Gauge Style**.

![Five strips stacked: normal at 9% in green, near the limit at 88% in red, a pace warning at 80% with a ! mark, limit reached at 100% in red with a full mark and 40 minutes to the reset, and after the reset at 2% in green](images/v4/states.png)

*Normal, near the limit, a pace warning, limit reached, and the first reading after the reset. Sample data.*

![The strip with three labels: the tick shows the share of the 5-hour window that has passed, the countdown shows the time to the reset, and the Context chip shows the context left in this chat](images/v4/annotated.png)

*What each part means. Sample data.*

![Three strips: green when use is at or under the time passed, amber up to 10 points ahead, red more than 10 points ahead](images/v4/colours.png)

*Bar colour is pace: your use against the time passed. Sample data.*

![The Context chip at 88% left in green, 20% left in amber and 7% left in red](images/v4/context.png)

*The Context chip as the chat fills up: amber under 25% left, red under 10%. Sample data.*

![The same reading as text, as bars and as rings](images/v4/styles.png)

*Three styles show the same reading. Sample data.*

## Find and reduce MCP context overhead

MCP servers give Claude Code extra tools, but their tool names, instructions and definitions take up context. Status Strip helps you see which servers are worth keeping.

- **Discover configured servers.** See the MCP servers set up in Claude Code, Cursor, Claude Desktop, VS Code, Windsurf and the OpenAI command-line agent, and where each one is set up.
- **See which servers Claude Code uses.** Tool calls are counted from your local Claude Code chat history on this computer over the last 14 days (`claudeStatusStrip.mcpSeenDays`), each call dated by its own time.
- **Understand the token cost.** See what MCP can consume at startup (tool names and server instructions) and what loads only when a tool is used, read from Claude Code's own `/context` once a day with no model call.
- **Spot cleanup candidates.** A Claude Code server with no observed calls in that window is flagged for review, with an estimated saving per chat. A server with no observed calls may still be needed.
- **Take action.** Copy the removal command straight from the list. Nothing is removed automatically, and a server you need now and then can stay.
- **Tool search check.** If tool search is off, every MCP tool definition can consume context at startup, and the strip says so and how to turn it on.

Click the **MCP** chip on the strip (`MCP: all good`, `MCP: 1 to review`, `MCP: high overhead`) to see the recommendation and each server.

![The strip with an amber MCP: 1 to review chip, and its list open above it. It starts with: Consider removing old-notes: no calls to it were observed in the last 14 days. Then Remove old-notes, with an estimated saving of about 240 tokens per chat and the removal command to copy. Then each server with its calls in 14 days, where it is set up, and the tokens it can consume at startup](images/v4/mcp.png)

*See which MCP servers are worth keeping: observed calls, estimated savings, and the command to copy. Sample data.*

*Call counts cover Claude Code only; use in other editors is not tracked. Per-server savings are estimates based on Claude Code's `/context` output.*

## Before you install

- **Usage numbers need a terminal Claude Code session** (the `claude` command). The Claude Code chat panel (in VS Code or Cursor) does not run Claude Code's status line. If you only use the chat panel, the strip shows the Context chip and waits for a terminal reply before it shows usage numbers.
- **No setup.** The first time it runs, the extension adds its `statusLine` entry to `~/.claude/settings.json` for you: only that one key, once, with a backup and an Undo button, and a status line of your own is kept. Turn this off with `claudeStatusStrip.autoSetup` to do it by hand. It needs Node.js. If you already use a custom status line, read "Already using a custom status line?" below before you change anything.

## Getting started

Requirements:

- VS Code 1.90 or later, or Cursor, on Windows, macOS or Linux. Tested in Cursor 3.35. In Cursor, search for **Status Strip for Claude Code** in the Extensions view; Cursor installs it from the Open VSX Registry.
- Claude Code in a terminal, for the usage numbers. The Claude Code extension (for VS Code or Cursor) is optional: with it, the strip can sit in its side bar and the chip follows its chat tabs.
- Claude Pro or Max, for the 5-hour and weekly numbers.
- [Node.js](https://nodejs.org) with `node` on your PATH, for the status-line script.

Steps:

1. Install **Status Strip for Claude Code** from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=thapliyalatul19.claude-status-strip) or the Extensions view, or from a terminal with `code --install-extension thapliyalatul19.claude-status-strip`. In Cursor: open the Extensions view and search for **Status Strip for Claude Code** (or the publisher name `thapliyalatul19`), or run `cursor --install-extension thapliyalatul19.claude-status-strip`; Cursor installs it from the [Open VSX Registry](https://open-vsx.org/extension/thapliyalatul19/claude-status-strip). You can also download the `.vsix` from the [GitHub releases](https://github.com/thapliyalatul19/claude-status-strip/releases) and run **Extensions: Install from VSIX...**.
2. That is the whole set-up: on its first run the extension adds its `statusLine` entry to `~/.claude/settings.json` (on Windows `%USERPROFILE%\.claude\settings.json`) and tells you so, with an **Undo** button. Your other settings and any status line of your own are kept.
3. Only if the notice did not appear (your settings file is not plain JSON, your own status line command holds a double quote so it cannot be wrapped safely, or you turned `claudeStatusStrip.autoSetup` off): press `F1`, run **Claude Status Strip: Set up status line**, click **Copy JSON**, and add the copied `statusLine` entry inside the outer `{ }` of that file.
4. Open a terminal, run `claude` and send a message. The usage numbers appear after the first reply.
5. Open a Claude Code chat in an editor tab. The strip opens by itself as a thin row below the chat. To move it, run **Claude Status Strip: Show Strip Above the Chat** or **Show Strip Below the Chat**; to stop it opening by itself, set `claudeStatusStrip.autoOpen` to `off`.

The copied JSON has the right script path for your computer. It looks like this (use yours, not this example path):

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

The extension keeps a status line of your own when it sets itself up on first run: yours becomes the `--then` command and still prints. The manual **Set up status line** command does not merge for you, so if you paste its entry by hand, add `--then` and your command inside the command string. The script passes Claude Code's input to your command and prints its output. For a custom command `node /home/you/my-statusline.js`:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/home/you/.claude-status-strip/status-strip-statusline.js\" --then \"node /home/you/my-statusline.js\""
  }
}
```

</details>

## Privacy and security

- **Network:** none. The extension makes no network requests. The one web action is opening `https://claude.ai/settings/usage` in your browser when you pick it in the menu.
- **Login token:** it does not read your Claude login token, your keychain or any credentials file, and it calls no Anthropic API.
- **Files it reads:** its usage file `~/.claude-status-strip/usage.json` (written by the status-line script) and the optional feed file; Claude Code's small session files in `~/.claude/sessions`; only the `model` value of `~/.claude/settings.json`; and, for the chats of this window, the last 512 KiB of each chat file (for token counts) and its first 256 KiB and last 2 MiB (for the title). For the MCP line: the server names in the MCP config files listed under Features (only the names; commands, environment values, headers and addresses are not kept), and Claude Code's chat files from the last 14 days in `~/.claude/projects`, of which it keeps only the server part of MCP tool-call names and a count. It keeps only numbers, model ids, titles and server names. No message text is shown, stored or sent.
- **Files it writes:** only its own folder `~/.claude-status-strip/`, the editor's storage for this extension (recent 5-hour readings, for the pace mark), and the gauge style when you change it. It writes your Claude settings file (`~/.claude/settings.json`) once, on first run, to add or wrap the one `statusLine` key (backup `settings.json.bak-claude-status-strip`, Undo button, off with `claudeStatusStrip.autoSetup`); it never writes any other key there. The optional heartbeat file is off by default.
- **Programs it starts:** to match chats to windows, a short process-list command when a new chat appears, at most once every 20 seconds: PowerShell `Get-CimInstance Win32_Process` on Windows, `ps` on macOS; on Linux it reads `/proc` and starts nothing. `claudeStatusStrip.contextMatchWindow` turns this off. For the MCP token cost, once a day, `claude -p /context` in the window's folder: Claude Code makes no model call for it, but it starts your configured MCP servers to list their tools, as opening a chat does (`claudeStatusStrip.mcpMeasure` set to `manual` stops the daily run).
- **Update folder (off by default):** if you set `claudeStatusStrip.update.folder`, a click on the **Update** chip installs a newer `.vsix` from that folder, so point it only at a folder you trust.
- **Telemetry:** none. The "Claude Status Strip" output channel logs errors and update steps, which can include file paths. It never logs prompt text.

## Companion extension

<a href="https://marketplace.visualstudio.com/items?itemName=thapliyalatul19.chat-ribbon"><img src="images/v4/companion-ribbon.png" width="600" alt="Chat Ribbon for Claude Code: search your Claude Code chat and see the questions waiting on you."></a>

[Chat Ribbon for Claude Code](https://marketplace.visualstudio.com/items?itemName=thapliyalatul19.chat-ribbon) ([Open VSX for Cursor](https://open-vsx.org/extension/thapliyalatul19/chat-ribbon), [GitHub](https://github.com/thapliyalatul19/chat-ribbon)) lists the prompts of a long Claude Code chat with their times, lets you search them, and shows the questions that may need your answer. The two work on their own; neither needs the other.

---

## Reference

## Understanding the strip

### Where it appears

- **Below the chat (the default):** the first time a Claude Code chat tab is in front in a window, the strip opens under it by itself. **Claude Status Strip: Show Strip Below the Chat** puts it there by hand.
- **Above the editor:** run **Claude Status Strip: Show Strip Above the Chat**.
- **Side bar:** the **Claude Status** section in Claude Code's side bar. Without the Claude Code extension, and in Cursor, the section is at the bottom of the Explorer.
- **Status bar:** a short summary, on by default.

<img src="images/v4/side-bar.png" width="400" alt="The Claude Status section in the side bar: 5h 23% and WK 46% with bars stacked, the Context chip and the age of the reading">

*The strip in the side bar, as the Claude Status section. Sample data.*

### Colours and marks

Every colour comes with the number itself, so you can read the state without the colour.

| Display | Green or normal | Yellow | Orange | Red |
|---|---|---|---|---|
| Text gauges (default) | below 85% used | from 85% used | from 90% used | from 95% used |
| Bars and rings | at or below pace | up to 10 points ahead of pace | not used | more than 10 points ahead |
| Status bar item | below 85% used | from 85% used | not used | from 90% used |
| Context chip | 25% or more left | below 25% left | not used | below 10% left |

- Bars and rings compare use with the time passed: 61% of the week used when 40% of the week has gone is ahead of pace, so the gauge is red. When the reset time is not known, they use the text-gauge thresholds instead.
- The `!` mark shows when your use over the last 3 hours would reach the 5-hour limit before it resets (it needs at least two readings 15 minutes apart). At 100% the mark reads `full`. While either mark is on, the 5-hour reset countdown is never dropped to save space.
- The status bar item takes the more severe of the usage and chip colours. It is also yellow when the reading is stale.

### How fresh the numbers are

- The 5-hour and weekly numbers are the ones Claude Code sent with its last terminal reply. They are not live between replies. The age of the reading is shown at the end of the strip.
- A reading older than 30 minutes is marked **STALE** (`claudeStatusStrip.staleAfterMinutes`). With no reading yet, the gauges show a dash.
- After a usage window resets, the strip keeps the old numbers until a new terminal reply brings the new ones.

<img src="images/v4/reset.gif" width="550" alt="The strip near the limit at 88%, at the limit at 100% with the countdown to the reset, and after the reset at 2%">

*Near the limit, limit reached, and the first reading after the reset. Sample data.*

### The Context chip

- **Tokens are measured:** the token count is Claude Code's own count for the latest reply in the chat file. The percent left is that count against the window size below.
- **Which chat:** the chip follows the Claude Code chat tab in front, and keeps it while you are on a code file. When no chat tab matches exactly one chat (for example a chat in the side bar), it shows the chat written last and the text ends `· last active chat`.
- **Window unknown:** if the chip cannot tell which editor window a chat belongs to, it says `window unknown` instead of guessing. With `claudeStatusStrip.contextMatchWindow` off, it shows the newest chat in the workspace folder and says so.
- **Window size:** the chip uses your setting first, then the size Claude Code reports, then a built-in size of 1,000,000 tokens for the current Claude 5 model ids and for ids ending `[1m]` or `-1m`. For any other model it shows the tokens only, with `window size unknown`; set `claudeStatusStrip.contextWindowOverride`.
- The hover lists the other Claude chats and the helper processes of this window.

<img src="images/v4/status-bar-hover.png" alt="Hovering the status bar item: a table with 5-hour 23% and weekly 46%, each with its reset time, above the strip with bars">

*Hover the status bar item for the exact reset times. Sample data.*

![The quick menu: set up the status line, show the strip below or above the chat, cycle the gauge style, open the usage page; the strip it opens from below it](images/v4/menu.png)

*The quick menu: set up the status line, move the strip, change the gauge style. Sample data.*

## Settings

| Setting | Default | What it does |
|---|---|---|
| `claudeStatusStrip.statusBarEnabled` | `true` | Show the usage summary in the status bar. |
| `claudeStatusStrip.gaugeStyle` | `bars` | `bars`, `rings` or `text`. |
| `claudeStatusStrip.autoOpen` | `below` | Open the strip by itself as a thin row `below` or `above` the chat tab, once per window. `off`: only the menu opens it. |
| `claudeStatusStrip.staleAfterMinutes` | `30` | Age after which a reading is marked STALE. |
| `claudeStatusStrip.contextChipEnabled` | `true` | Show the Context chip. |
| `claudeStatusStrip.mcpLine` | `true` | Show the MCP chip, its list and the MCP part of the status bar hover. Off: no MCP file is read. |
| `claudeStatusStrip.mcpSeenDays` | `14` | How many days of Claude Code chat history the MCP check counts calls from, 1 to 90. |
| `claudeStatusStrip.mcpMeasure` | `daily` | `daily`: run Claude Code's `/context` once a day for the MCP token cost. `manual`: only from the menu (**Measure MCP token cost now**). |
| `claudeStatusStrip.contextWindowOverride` | `0` | Window size in tokens for the Context chip; 0 = automatic. |
| `claudeStatusStrip.contextShowUsed` | `false` | Show the share used (`14% used`) instead of the share left. |
| `claudeStatusStrip.contextMatchWindow` | `true` | Match each chat to its editor window. Off: nothing is started and the chip shows the newest chat in the workspace folder. |
| `claudeStatusStrip.usageFeedFile` | empty | A usage file another tool writes. Empty = `~/.claude-status-strip/external-usage.json`. The strip shows the newer of this file and the status-line file. |
| `claudeStatusStrip.update.folder` | empty (off) | A folder with newer builds named `claude-status-strip-x.y.z.vsix`. When one is newer, an **Update to x.y.z** chip installs it and starts it at once, with no window reload. |
| `claudeStatusStrip.update.allowPrerelease` | `false` | Also offer builds with a tag, such as `0.5.0-beta.1`. |
| `claudeStatusStrip.heartbeatFolder` | empty (off) | A folder where each window writes `<process id>-claude-status-strip.json` every 30 seconds, so another tool can see that the strip runs and which version. Removed when the strip stops. |
| `claudeStatusStrip.lookFile` | empty (off) | A JSON file with chip colours and a few labels, read again when it changes. Format: [docs/look-file.md](docs/look-file.md). |

The last four settings apply to this machine only. A window still running 0.4.7 or older uses that version's Update chip, which reloads the window; after the first move to 0.4.8 or later, run **Developer: Restart Extensions** once in each window before you click Update.

## Commands

| Command | What it does |
|---|---|
| Claude Status Strip: Set up status line | Shows the JSON to add to your Claude settings and offers to copy it, for when the automatic set-up did not run or you turned it off. |
| Claude Status Strip: Menu | Quick menu. |
| Claude Status Strip: Open claude.ai Usage Page | Opens `https://claude.ai/settings/usage` in your browser. |
| Claude Status Strip: Show Strip Above the Chat | Opens or moves the strip above the editor you are in. |
| Claude Status Strip: Show Strip Below the Chat | Opens or moves the strip below the editor you are in. |
| Claude Status Strip: Cycle Gauge Style | text, bars, rings. |

## Known limitations

- The usage numbers need a terminal Claude Code session; the Claude Code chat panel (in VS Code or Cursor) does not run the status line.
- In Cursor there is no side bar slot beside the chat, so the docked strip is in the Explorer under **Claude Status**; it is hidden while the strip row is open below or above the chat.
- Several Claude Code sessions write the same usage file; the last write wins.
- The built-in window sizes cover only the current Claude 5 model ids and `[1m]` ids. Other models need `claudeStatusStrip.contextWindowOverride` for a percent.
- On an operating system other than Windows, macOS or Linux, chats cannot be matched to windows.
- After a Claude Code update the strip can stop working until it is updated.
- When the editor installs a newer version of the strip (a store update), an **Update to x.y.z** chip appears in each open window; a click starts the new version in that window at once, with no reload or restart. If it cannot start, the old version keeps running and the new one starts the next time the window opens.
- MCP call counts cover Claude Code only. Servers from claude.ai connectors or plugins are in no config file; they are listed as used but not set up. Per-server token savings are estimates: with tool search on, a server's share of the startup MCP tokens is estimated from its number of tools.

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

If Status Strip is useful to you, a star on GitHub or a note in [GitHub Issues](https://github.com/thapliyalatul19/claude-status-strip/issues) helps others find it.

## Licence

Apache License 2.0. See `LICENSE` and `NOTICE`.

This is an independent, community-developed extension. It is not affiliated with or endorsed by Anthropic. Claude Code is named to describe compatibility.
