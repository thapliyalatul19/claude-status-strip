# Changelog

## 0.4.0

Status Strip shows how much of your Claude Code usage you have used, next to the chat and in the VS Code status bar: 5-hour and weekly usage as a percent used, a countdown to each reset, and a warning when your recent pace would hit the 5-hour limit before it resets.

- **Status-bar colour.** The status-bar item follows the chip (neutral above 25% left, amber under 25%, red under 10%) and the usage numbers; it is no longer amber just because no usage reading exists yet while a chip is shown. Usage numbers come first, then the chip.
- **Context chip for this window's chat.** The chip shows the context left in the Claude chat of the VS Code window it sits in, for that chat's own model (`<Model> 86% left, 858K`), follows `/model`, goes amber under 25% left and red under 10%, and is hidden when the window has no chat. Chats of other windows are never shown; if the system cannot say which window a chat belongs to, the chip says `window unknown`. New setting `claudeStatusStrip.contextShowUsed`.
- **Window matching starts nothing in steady state.** The system is asked which window a chat belongs to once per chat (when it appears, at most every 20 s, 3 tries), not on a timer. New setting `claudeStatusStrip.contextMatchWindow`: off starts nothing and shows the newest chat in the workspace folder.
- **File safety.** A linked parent folder is refused before the file is opened, not only after. No read or write goes through a symbolic link or junction anywhere on the strip's own paths; a relocated projects folder is refused; the opened file is checked, not just its name; network-share paths, oversized files and a path with shell-sensitive characters in the setup snippet are refused; the status-line script stops reading its input at 1 MiB.
- **Colour rules stated.** The bars and rings hover now leads with the pace rule and an example (61% used with 40% of the week gone is ahead of pace, so the gauge is red); the README states both colour rules.
- The 5-hour warning mark has a plain hover ("At your recent pace you would reach the 5-hour limit before it resets") and shows in the text, bars and rings styles. Reset times name the day when the reset is not today.
- The status-line script keeps your earlier usage numbers when a call carries no usage window, so a new session's first call cannot blank them.
- The thin pane stays on one line when narrow, with Menu always visible; the side bar section wraps and shows everything down to 220 px wide. Show Strip Above and Below move an open pane to that side.
- Light themes draw the strip in the theme's colours; the warning mark is readable and is back right after a window reload.
- New icon and name: "Status Strip for Claude Code".

Privacy: no network request and no login token read. The strip reads the small session files in `~/.claude/sessions` and the chat files of this window's chats, only from inside `~/.claude`, never through a link, and refuses network-share paths and oversized files. To tell which VS Code window a chat belongs to it runs one short system command that lists process ids and their parents, once per new chat; the setting `claudeStatusStrip.contextMatchWindow` turns that off. It never edits your Claude settings file.
## 0.2.0

- The source is now TypeScript in `src/`; `out/` is built, not committed.
- Default data route: Claude Code's documented status-line input, via `bin/status-strip-statusline.js`. New command "Set up status line" shows the settings JSON and never edits your settings file.
- No network access and no login token: the strip reads only the status-line data.
- A window that has reset since the last reading shows "waiting for a terminal Claude Code reply" instead of the old percent.
- Removed: account buttons and account switching, the cache warning, the usage-file format from 0.1.0, and the history-based hovers.
- Settings and commands now use the `claudeStatusStrip.` prefix (they were `claudeStatus.`). Re-set any setting you had changed.

## 0.1.0

First public release. Usage strip and status bar item for Claude Code, reading a usage file you supply. Unofficial and not affiliated with Anthropic.
