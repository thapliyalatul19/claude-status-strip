# Changelog

## 0.4.0

- **Status-bar colour.** The status-bar item follows the chip (neutral above 25% left, amber under 25%, red under 10%) and the usage numbers; it is no longer amber just because no usage reading exists yet while a chip is shown. Usage numbers come first, then the chip.
- **Context chip for this window's chat.** The chip shows the context left in the Claude chat of the VS Code window it sits in, for that chat's own model (`<Model> 86% left, 858K`), follows `/model`, goes amber under 25% left and red under 10%, and is hidden when the window has no chat. Chats of other windows are never shown; if the system cannot say which window a chat belongs to, the chip says `window unknown`. New setting `claudeStatusStrip.contextShowUsed`.
- **Window matching starts nothing in steady state.** The system is asked which window a chat belongs to once per chat (when it appears, at most every 20 s, 3 tries), not on a timer. New setting `claudeStatusStrip.contextMatchWindow`: off starts nothing and shows the newest chat in the workspace folder.
- **File safety.** A linked parent folder is refused before the file is opened, not only after. No read or write goes through a symbolic link or junction anywhere on the strip's own paths; a relocated projects folder is refused; the opened file is checked, not just its name; network-share paths, oversized files and a path with shell-sensitive characters in the setup snippet are refused; the status-line script stops reading its input at 1 MiB.

- **Context against the right window.** With Claude Code 2.1.336 or later the chip uses Claude Code's own percent (`80% of usable window`). Without it the chip says `~44% of full window` and the hover says compaction may happen earlier.
- The hover now says where the window size came from (set by you, reported by Claude Code, inferred from the model id, unknown); an inferred size shows a `~`.
- `~19 msgs left` is now `~19 msgs headroom`, described as an estimate. It is hidden when the window size is only inferred or there are too few readings.
- The hover names the session (title or short id) and its folder name.
- The 5-hour warning mark has a plain hover ("At your recent pace you would reach the 5-hour limit before it resets (about 3:20 PM)") and a spoken label.
- Clear next steps when there is no reading ("set up the status line, then reply in a terminal Claude Code session"), when a window has reset, and when the reading is stale (it names the time of the reading).
- The Set up dialog is now three numbered steps and names the Windows settings path.
- The 5-hour warning mark now shows in the bars and rings styles too, with the same trigger and hover as in text. On light themes the yellow and red marks are darker.
- Reset times name the day when the reset is not today (for example "Sat 6:50 PM"), in the strip hovers and the status bar tooltip.
- The side bar section wraps in every gauge style: bars, rings and a long Context chip are no longer cut off in a narrow side bar.
- Hovers: with no reading yet they say so, and they say what the colour means (how much is used in text, pace in bars and rings).
- Menu: "Show strip below the chat" is written like "Show strip above the chat".
- The 5-hour warning mark is readable again: it was drawn as a solid colour block.
- On light themes the strip no longer draws dark text on a black background.
- The thin editor pane stays on one line when narrow: less important text shortens or drops, and Menu stays visible. The side bar still wraps and shows everything.
- Running **Show Strip** while the pane is already on screen no longer makes the pane very tall.
- **Show Strip Above** and **Show Strip Below** now move an open pane to that side; before, it stayed where it was.
- The 5-hour warning mark is back right after a window reload: the recent readings are kept in the extension's own VS Code state, and readings from before the last reset are not used.
- Branding: display name "Status Strip for Claude Code", new icon and gallery banner, new short description, five keywords. README opens with the tagline "Know your limits."
- New **Context** chip: percent of the active session's context window in use, tokens used / window, and about how many more messages at the recent pace. Window size comes from the setting `claudeStatusStrip.contextWindowOverride`, else the status-line data, else the model id (1,000,000 for a `[1m]` model, else 200,000). Above 100% it says the window size is unknown or wrong instead of showing 100%. At 80% the tooltip says to write a checkpoint, then `/compact` or start a new chat.
- The status-line script now also saves `transcript_path`, `model.id` and `context_window` size and percent, and writes a record even when no usage window is present. In that case it keeps the usage numbers and reading time already on file and replaces only the context, so a new session's first call cannot blank the 5-hour and weekly numbers (tested, with a mutant that fails the test).
- The extension reads the last 512 KB of one local transcript file to count tokens. Still no network call and no login token; a new test scans the compiled code for both.
- `npm run compile` now deletes `out/` first, so a stale compiled file can no longer end up in the package.

## 0.2.0

- The source is now TypeScript in `src/`; `out/` is built, not committed.
- Default data route: Claude Code's documented status-line input, via `bin/status-strip-statusline.js`. New command "Set up status line" shows the settings JSON and never edits your settings file.
- No network access and no login token: the strip reads only the status-line data.
- A window that has reset since the last reading shows "waiting for a terminal Claude Code reply" instead of the old percent.
- Removed: account buttons and account switching, the cache warning, the usage-file format from 0.1.0, and the history-based hovers.
- Settings and commands now use the `claudeStatusStrip.` prefix (they were `claudeStatus.`). Re-set any setting you had changed.

## 0.1.0

First public release. Usage strip and status bar item for Claude Code, reading a usage file you supply. Unofficial and not affiliated with Anthropic.
