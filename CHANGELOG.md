# Changelog

## 0.2.0 (2026-12-07)

- Themes: `default`, `solid`, `smooth`, `bare`, `mono`, `ascii`, `light`, `catppuccin`, `dracula`, `gruvbox` and `tokyo-night`, applied with `/usage-line theme <name>`.
- Settings over a theme with `/usage-line set key=value`: bar style (7 kinds), bar width, separator, labels, numbers, where the reset countdown goes, ASCII glyphs, colors on or off, warn and alert levels, every palette color and the bar labels' text.
- A Look row in the `/usage-line` checklist: one key per setting, and the row redraws as you press them.
- A bar with any use now fills at least one cell.
- `/usage-line reset` resets the look as well as the items.
- Tests for the commands, the store and the drawn row (`claude plugin test`).

## 0.1.0 (2026-12-01)

First public release.

- One colored row under the prompt with model, effort, context, 5-hour and weekly usage.
- 22 items and 4 presets (`default`, `minimal`, `dev`, `full`).
- `/usage-line` checklist above the prompt, and commands to show, hide, order and reset items.
- Settings kept in the mod's store, so they survive updates.
