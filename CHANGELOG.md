# Changelog

## 0.4.12

- No change in behaviour. The code is the same as 0.4.11; only the store page changed.
- New README in the Marketplace order: what it does, features, what you need before you install, pictures, getting started, privacy, settings, limitations. The terminal requirement for the usage numbers is stated in the first paragraph, and the privacy section lists every file read and written, the one process-list command, the optional update folder, and that the only web action is opening the usage page in your browser.
- New pictures in `images/v3/`, taken at twice the pixel size so the text stays readable on the store page. Ten pictures, all showing the bar gauge style: the strip with bars, a labelled strip, green, yellow and red bars, the strip near the limit, an animation of a limit reached and the reset, three Context chip levels, the whole window, the status bar hover, the menu, and text, bars and rings side by side. The README says how to turn bars on (`claudeStatusStrip.gaugeStyle`). Every caption says "Sample data".
- The settings table lists all 12 settings. The window-size text says which models have a built-in size.
- Store metadata: categories AI, Visualization and Other; 22 keywords; a shorter description; a new banner colour.
- The Chat Ribbon companion link is not on this page yet. It is added in the first version after Chat Ribbon is on the Marketplace, so the page never has a broken link.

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
