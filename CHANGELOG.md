# Changelog

## 0.4.25

- **The MCP list stays open.** Clicking the MCP chip (or the Menu button) opened the list, and it closed again at once. The strip's own resize moved editor focus right after the click, and a list that loses focus closes. Both lists now ignore focus loss, the strip no longer moves focus while one is open, and a chip acts on the press instead of waiting for a release the webview could miss.
- **Wording that matches what is measured.** The strip counts the Claude Code calls it can see in this computer's chat history, each dated by its own time, so it now says "no observed calls in the last 14 days" rather than implying a server is unused. Token figures say "can consume ... at startup"; every saving figure says "estimated".
- **Listing.** Usage limits come first in the store description; the MCP check is described as secondary. The MCP section has a new picture.

## 0.4.24

- **Accurate 14-day counts.** Each MCP call is now dated by its own time. Before, every call in a chat file touched in the last 14 days was counted, even older ones.
- **Careful wording.** The chip says `MCP: 1 to review` (was "to remove") and `MCP: high overhead` (was "fix needed"); the list says "Consider removing", "no calls in 14 days" and "Estimated saving", because a server with no recent calls can still be needed.
- **Listing.** New banner and opening, a dedicated MCP section with a picture, more search keywords, and an outdated limitation removed.

## 0.4.23

- No change in behaviour. The store description and README describe the MCP check by what it does for you: it finds the MCP servers you never use, so every chat starts lighter.

## 0.4.22

- No change in behaviour. The store description and the top of the README name the MCP chip, and the README has a picture of the chip and its list.

## 0.4.21

- **MCP chip.** The strip shows `MCP: all good`, `MCP: 1 to remove` or `MCP: checking`. A click opens a list that starts with what to do (for example "You can remove playwright: Claude Code has not used it in 14 days", how much that saves per chat, and the command to copy), then each server with how often it was used, where it is set up and what it adds to every chat. The status bar hover leads with the same sentence.
- It never suggests removing a server before the whole 14 days of chat history has been read, and never for a server set up only in another editor.

## 0.4.20

- **Store updates start in place.** When the editor installs a newer version of the strip (a store auto-update or an install by hand), an **Update to x.y.z** chip appears in each open window. A click starts the new version in that window at once, with no reload and no extension restart. If the new version fails to start, the old one keeps running and the chip is not offered again until the window opens anew. This replaces 0.4.19's **Restart for x.y.z** chip. It works from windows that run 0.4.20 or later.

## 0.4.19

- **MCP token cost.** Once a day the strip reads Claude Code's own `/context` (no model call) and the MCP line says what MCP costs: the tokens every chat pays up front (tool names and server instructions), and each server's tool definitions, which load only when one of its tools is used. The menu list shows it per server, and **Measure MCP token cost now** runs it at once. Setting `claudeStatusStrip.mcpMeasure` (`daily` or `manual`).
- **Restart for x.y.z.** When a newer version of the strip is installed but this window still runs the old one, a chip says so; a click opens it in the Extensions view, where the editor's Restart Extensions button starts the new version.

## 0.4.18

- **Add-on buttons work on the first click.** A press on a chip that another extension adds (for example an account button) used to be lost when the strip repainted or resized between the press and the release, which it often does right after a click. The chip is now matched by its id, so the click arrives every time. Keyboard Enter and Space still work.
- **Numbers stay live.** The strip now checks its usage files every 5 seconds and repaints when one changed, repaints when the window gets focus or the strip is shown again, recovers a folder watcher that stopped, and a repaint that fails is logged and no longer stops later repaints.
- **Clearer 5-hour mark.** The pace warning is `!` (it was `?`, which read as "unknown"). At 100% the mark reads `full`, and while a mark is on the reset countdown stays visible at every width, in text, bars and rings.
- **MCP line.** The status bar hover shows `MCP: <configured> configured / <seen> seen`, and the menu lists each server with where it is configured and how often Claude Code called it in the last 14 days. Settings `claudeStatusStrip.mcpLine` and `claudeStatusStrip.mcpSeenDays`. No server is started and nothing goes over the network.

## 0.4.17

- **Works right after install, nothing to paste.** The first time the extension runs, it adds its status line entry to your Claude Code settings file (`~/.claude/settings.json`) by itself. Only the `statusLine` key changes. A status line of your own is kept and still prints. A backup is written first, the notice has an **Undo** button, and it runs once. A settings file that is not plain JSON, or a status line of your own whose command holds a double quote, is left alone, and the manual **Set up status line** command is still there. Turn it off with `claudeStatusStrip.autoSetup`.
- This replaces the earlier rule that the extension never edits that file: it now edits that one key, once, and says so.
- The strip already opens below the chat with bar gauges by default; that is unchanged.

## 0.4.16

- No change in behaviour. The extension has a website, https://extensions.flowmarshal.ai/claude-status-strip/, with the install links for every store; the listing's homepage link points to it.

## 0.4.15

- No change in behaviour. The store page: the install steps cover Cursor, the banner lists the VS Code Marketplace, Cursor (Open VSX) and GitHub together, and wording that named only VS Code now names both editors. The getting-started steps now say the strip opens by itself below the chat.

## 0.4.14

- No change in behaviour. The store page now says the extension works in VS Code and Cursor, and has an install link for Cursor (the Open VSX Registry).
- The description and a new keyword name Cursor.

## 0.4.13

- The strip now opens by itself as a thin row below the chat. The first time a Claude Code chat tab is in front in a window, the strip pane opens under it; nothing has to be picked from the menu. A strip you close stays closed until the next window. New setting `claudeStatusStrip.autoOpen`: `below` (the default), `above` or `off`.
- Bars are the default gauge style (`claudeStatusStrip.gaugeStyle`). A style you already picked is kept.
- Works in Cursor. "Show strip above the chat" and "Show strip below the chat" now leave the strip as one thin row. In Cursor the strip came out filling the window and the chat was squeezed to a sliver, because the shrink steps act on whichever editor group has the focus and the chat had taken it back. The strip now sets its own size directly when it is still large after those steps.
- In Cursor the docked strip is in the Explorer side bar, under "Claude Status", next to Claude Code's own section. Cursor has no right-hand side bar slot for extensions, so both land there. The status bar item and the menu work as in VS Code.
- Tested in Cursor 3.35 with Claude Code 2.1.351.

## 0.4.12

- No change in behaviour. The code is the same as 0.4.11; only the store page changed.
- New README top: a banner with a real capture of the strip under a Claude Code chat, the same words as text, a Marketplace link, three badges, and a close-up of the strip with bars. Then features, what you need before you install (the terminal requirement), getting started with the `code --install-extension` line, privacy and the companion extension; the full reference follows.
- New pictures in `images/v4/`, all real captures with sample data and all showing the bar gauge style: the strip close up, four states (normal, near the limit, limit reached, after the reset), a labelled strip, the three pace colours, three Context chip levels, text, bars and rings, the side bar placement, the status bar hover, the menu, and an animation of a limit reached and the reset. Every caption says "Sample data".
- The settings table lists all 12 settings. The window-size text says which models have a built-in size.
- New icon in the same blue family as Chat Ribbon: two bars of different length, each with a tick for the time passed. 256 px.
- Store metadata: categories AI, Visualization and Other; 22 keywords; a shorter description; a dark blue banner colour.
- A Companion extension section links to Chat Ribbon for Claude Code, now on the Marketplace.

## 0.4.11

- The Update chip answers the click at once: it reads "Updating to x.y.z..." as soon as it is clicked, then "Updating to x.y.z: starting..." once VS Code has installed the build. A second click while it works does nothing.
- Each update step is written to the "Claude Status Strip" output channel with the time: click, install command sent and returned, swap start, installed folder found, new version started.
- A faster start of the new version, measured in a test window: from the end of the install command to the new version running took 71 to 75 ms (3 runs), and 650 to 710 ms from the click. If VS Code's install command returns a moment before its folder is complete, the strip looks again, up to 10 times, 500 ms apart, before it says the new version starts at the next open.
- A strip pane above or below the chat that VS Code brings back after a window start with its editor group large is made small once, without taking focus from the chat. Before, it stayed large until it was clicked.
- New setting `claudeStatusStrip.heartbeatFolder` (empty = off, nothing is written). With a folder named, each window writes `<process id>-claude-status-strip.json` there every 30 seconds (extension name, shell and core versions, process id, session id, time) and removes it when the strip stops.
- Note: the click feedback is in the part of the strip that starts with the window. A window that updates in place to 0.4.11 gets it at its next start; the other changes are in the part that an in-place update swaps and work at once.

## 0.4.10

- No change in behaviour: a build to check that an update loads in place while a chat is running.

## 0.4.9

- Add-on chips can be drawn as buttons: filled when on, outlined when off, dashed when empty.
- The editor tab title shows the running version.

## Unreleased

- Docs: a window that still runs 0.4.7 or older reloads when its Update chip is clicked, because the running code is the old one. Restart extensions once in each window after the first move to 0.4.8 or later.
- The repository keeps LF line endings in every checkout (`.gitattributes`), so a build is the same on every machine.

## 0.4.8

- The Update chip installs a newer build and starts it at once, with no window reload, so chats in the window keep running.

## 0.4.7

- With the strip above or below the chat, a click no longer flashes it over the chat, and a size you drag the strip to is kept.

## 0.4.6

- An "Update to x.y.z" chip. Set `claudeStatusStrip.update.folder` to a folder that holds newer builds of this extension (`claude-status-strip-x.y.z.vsix`); when one is newer, one click installs it into this VS Code profile and reloads this window. The setting is empty by default, and then nothing is scanned.
- A look file (`claudeStatusStrip.lookFile`): chip colours and a few labels come from a JSON file that is read again whenever it changes, with no reload (docs/look-file.md). Empty by default: the built-in look.

## 0.4.5

- With the strip above or below the chat, a click no longer makes it jump over the chat for a moment: it returns to its size in one step.

## 0.4.4

- Fixed: with the strip shown above or below the chat, clicking chips quickly could leave the strip stretched over the chat. A click inside the strip now always shrinks it back.

## 0.4.3

- Add-on chips can ask to sit at the start of the strip, before 5h (`placement: 'start'`). Nothing changes for add-ons that do not set it.

## 0.4.2

- Other extensions can add chips, hover sections and menu items through a public API, version 1 (docs/API.md).
- Another tool can feed usage numbers through a file (`claudeStatusStrip.usageFeedFile`). The strip shows whichever reading is newer, with no network call.

## 0.4.1

- The context chip hover lists the shown chat's recent sub-agents.
- A new chat with no reply yet says so (`no reply yet in this chat`) instead of showing another chat's model.

## 0.4.0

Status Strip shows your Claude Code usage next to the chat and in the VS Code status bar: 5-hour and weekly usage as a percent used, a countdown to each reset, a warning when your recent pace would reach the 5-hour limit before it resets, and the context left in your chat.

- **Context chip for the chat you are in.** The context left, for that chat's own model (`<Model> 86% left, 858K`). It follows the chat tab in front and `/model`; the hover lists the other chats and helper processes of the window. When no chat tab matches exactly one chat, it shows the chat written last and says `last active chat`. New setting `claudeStatusStrip.contextShowUsed`.
- **Window sizes.** Current Claude models and models marked `[1m]` or `-1m` are known. For an unknown model id the chip shows the tokens only instead of guessing a percent; set `claudeStatusStrip.contextWindowOverride` for it.
- **Status-bar colour.** The item follows the usage numbers and the chip (yellow below 25% left, red below 10%). Usage numbers come first, then the chip.
- **Window matching.** Chats are matched to their VS Code window as they appear, without continuous polling. `claudeStatusStrip.contextMatchWindow` turns it off.
- **Safer local file handling.** Symbolic links, junctions, network-share paths and oversized files are refused.
- **Clearer gauges.** Hover over bars and rings to see how your usage compares with the time passed.
- **Clearer usage warnings.** All three gauge styles mark a pace that may use up the 5-hour allowance before it resets, with a hover that explains it. Reset times name the day when the reset is not today.
- **Steadier readings.** A new Claude Code session no longer clears your usage numbers before it has new ones.
- **Narrow panes.** The pane stays on one line with Menu visible; the sidebar section wraps down to 220 px. Show Strip Above and Below move an open pane.
- **Light themes** use the theme's colours.
- New icon and name: "Status Strip for Claude Code".

Privacy: no network requests and no access to your Claude login token. It reads local usage, session and chat data to show usage, token counts and chat titles, and never edits your Claude settings file.

## 0.2.0

- The source is now TypeScript in `src/`; `out/` is built, not committed.
- Default data route: Claude Code's documented status-line input, via `bin/status-strip-statusline.js`. New command "Set up status line" shows the settings JSON and never edits your settings file.
- No network access and no login token: the strip reads only the status-line data.
- A window that has reset since the last reading shows "waiting for a terminal Claude Code reply" instead of the old percent.
- Removed: account buttons and account switching, the cache warning, the usage-file format from 0.1.0, and the history-based hovers.
- Settings and commands now use the `claudeStatusStrip.` prefix (they were `claudeStatus.`). Re-set any setting you had changed.

## 0.1.0

First public release. Usage strip and status bar item for Claude Code, reading a usage file you supply. Unofficial and not affiliated with Anthropic.
