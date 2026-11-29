# Changelog

## 0.2.0

- The source is now TypeScript in `src/`; `out/` is built, not committed.
- Default data route: Claude Code's documented status-line input, via `bin/status-strip-statusline.js`. New command "Set up status line" shows the settings JSON and never edits your settings file.
- No network access and no login token: the strip reads only the status-line data.
- A window that has reset since the last reading shows "waiting for a terminal Claude Code reply" instead of the old percent.
- Removed: account buttons and account switching, the cache warning, the usage-file format from 0.1.0 (`~/.claude/state/quota/latest.json`), and the history-based hovers.
- Settings and commands now use the `claudeStatusStrip.` prefix (they were `claudeStatus.`). Re-set any setting you had changed.

## 0.1.0

First public release. Usage strip and status bar item for Claude Code, reading a usage file you supply. Unofficial and not affiliated with Anthropic.
