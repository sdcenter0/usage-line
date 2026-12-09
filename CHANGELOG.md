# Changelog

## 0.6.0 (2026-12-09)

- New items: `speed` (the last reply's output tokens a second, timed from its first streamed token), `compactions` (times the conversation was compacted), `behind` (commits to pull) and `conflicts` (files with merge conflicts, in the alert color).
- `branch` is drawn in the warn color on `main` or `master`.
- The `dev` preset adds `behind` and `conflicts` after the other git items.
- Each item draws itself from one table, after one read of what the shown items need.

## 0.5.3 (2026-12-09)

- Each setting is defined once, and `/usage-line set`, its help, the checklist keys and the saved look all read that one definition. `/usage-line set` now lists the settings in the checklist's order.

## 0.5.2 (2026-12-09)

- `/clear` and a resume end the old conversation's tools and todos lines and its `last-turn` and `cache` figures; the effort stays.
- The row's height is measured the way the terminal wraps it, at spaces and with wide characters as two columns, so the activity lines no longer take room a wrapped row needs.
- The checklist measures its title, items and hint the same way, from the same list it draws.

## 0.5.1 (2026-12-09)

- The checklist has a Model row: `m` model, `e` effort, `g` badge and `a` pace, as `/usage-line set` sets them.
- The checklist pages by the rows its parts and items wrap to at the band's width, so a narrow terminal no longer pushes items out of view.
- What another mod draws in the status line now stays, above the row, as a `statusLine` command's output does.
- The activity lines count the rows the row wraps to, so they no longer push past the status line's room.

## 0.5.0 (2026-12-09)

- Activity lines under the row, each its own item and off by default: `tools` (calls running and done this turn, `◐ Edit: register.tsx · ✓ Read ×3`), `agents` (subagents at work, with what they report and for how long) and `todos` (the task in progress and the count done).
- The `dev` preset turns them on; new palette color `color.activity`.

## 0.4.0 (2026-12-09)

- The model shows as a name (`Opus 5.5`), and with the effort as one badge: `[Opus 5.5 ◑ high]`. The effort's circle fills with the level, from `○ low` to `● max`.
- New settings `model=name|id`, `effort=full|symbol|text` and `badge=on|off`. The `bare` theme draws no brackets and effort as text; `glyphs=ascii` draws effort as text.
- Usage pace: a 5-hour or weekly window used faster than it resets turns the warn or alert color early, with the projected use at the reset (`70% used →175%`). New setting `pace=mark|color|off`.

## 0.3.0 (2026-12-08)

- The context bar shows the auto-compact point: the bar spans the whole window, `┃` marks where compaction runs, and the percentage counts up to that point.
- The `tokens` item adds the point (`44k/1M tokens (compact 367k)`), and `left` shows what remains before compaction.
- New setting `context=split|compact|window`, and palette color `color.compact` for the marker.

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
