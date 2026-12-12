# Changelog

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
