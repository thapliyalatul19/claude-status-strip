# Look file

A look file changes chip colours and a few labels without a new version and without a reload. Point the setting `claudeStatusStrip.lookFile` at the file (a full path). The strip reads it when the setting changes and again each time the file changes on disk. With the setting empty the built-in look is used.

```json
{
  "version": 1,
  "colors": { "ok": "#3fb950", "crit": "rgb(248, 81, 73)", "separator": "var(--vscode-panel-border)" },
  "labels": { "menu": "More" }
}
```

## Rules

- `version` must be `1`. A file that is not valid JSON, has another version or is over 64 KB is ignored; the last good look stays and one line is written to the **Claude Status Strip** output channel.
- A colour is one of: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`; `rgb(...)` or `rgba(...)` with numbers only; or `var(--vscode-...)` to borrow a theme colour. Anything else is skipped.
- A label is plain text of 1 to 40 characters, with no `<`, `>` or `&`. The page shows it as text, never as markup.
- An unknown key or token, or a value that is not allowed, is skipped with a warning line in the output channel. The rest of the file still applies, so an older strip can read a newer file.
- A token left out of the file keeps its built-in value.

## Colour tokens

The strip has no chip backgrounds: severity shows in the text colour. The built-in value of each token is a theme colour, so the strip follows light and dark themes until a token is set.

| Token | What it colours | Built-in value |
|---|---|---|
| `ok` | Good state: the percent number, the dot beside the age, the green gauge fill, add-on chips marked ok | `var(--vscode-charts-green)` |
| `warn` | Warning: the 85% to 90% number, the limit-ahead mark, the yellow gauge fill | `var(--vscode-charts-yellow)` |
| `hot` | Hot: the 90% to 95% number and gauge fill | `var(--vscode-charts-orange)` |
| `crit` | Critical: from 95%, the exhausted mark, add-on chips marked error | `var(--vscode-charts-red)` |
| `waiting` | The "waiting" text | `var(--vscode-charts-orange)` |
| `stale` | The age mark when the reading is old | `var(--vscode-charts-orange)` |
| `text` | General text in the strip | `var(--vscode-foreground)` |
| `label` | The labels 5h, WK, Context | `var(--vscode-foreground)` |
| `menu-text` | The Menu button text | `var(--vscode-foreground)` |
| `menu-hover-bg` | Background of the Menu button and of clickable add-on chips under the pointer | `var(--vscode-toolbar-hoverBackground)` |
| `separator` | The thin line between chips | `color-mix(in srgb, var(--vscode-foreground) 22%, transparent)` |
| `track` | The empty part of a bar or ring gauge | `color-mix(in srgb, var(--vscode-foreground) 18%, transparent)` |
| `pane-bg` | Background when the strip is an editor pane above or below the chat | `var(--vscode-editor-background)` |
| `buttonOnBackground` | Fill of a button chip that is on (for example the live account) | `var(--vscode-button-background)` |
| `buttonOnForeground` | Text of a button chip that is on | `var(--vscode-button-foreground)` |
| `buttonBorder` | Outline of a button chip that is off or empty | `var(--vscode-button-border)`, or the text colour at 25% when the theme sets none |

## Label ids

Only fixed words the strip draws are listed. Numbers and times are not labels.

| Id | Built-in text |
|---|---|
| `five-hour` | `5h` |
| `weekly` | `WK` |
| `context` | `Context` |
| `menu` | `Menu` |
| `no-reading` | `no reading` |
