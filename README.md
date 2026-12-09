<p align="center">
  <img src="assets/banner.png" alt="Usage Line: context, 5-hour and weekly usage under the Claude Code prompt" width="900">
</p>

# Usage Line

A Claude Code mod that adds one colored row under the prompt. It shows the model, the effort level, how full the context window is, and your 5-hour and weekly plan usage with reset countdowns.

![The usage row under the Claude Code prompt](screenshots/default.png)

- **See your limits at a glance.** Context, 5-hour and weekly bars turn yellow at 70% and red at 90%.
- **See trouble coming.** A plan window you are using up faster than it resets turns yellow or red early, with where it is heading: `48% used →112%`.
- **Show what you need.** 25 items, from git branch to cache hit rate, and 4 presets.
- **Watch the work.** Optional lines under the row show the tools running, the subagents at work and the task in progress.
- **Make it look your way.** 11 themes, 7 bar styles, and every color, label and separator can be changed.
- **Configure it in place.** `/usage-line` opens a checklist above the prompt, and every change shows in the row at once.
- **Keep your layout.** Your choice holds across sessions and survives updates of the mod.

## Install

Usage Line is a Claude Code mod, so it needs a Claude Code version with mod support. It is tested on 2.1.337.

At the prompt of a Claude Code terminal session:

```
/plugin install usage-line --marketplace sdcenter0/usage-line
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```sh
claude plugin install usage-line --marketplace sdcenter0/usage-line
```

In the desktop app, click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `sdcenter0/usage-line`, then **Add plugin**.

If you already have a `statusLine` command, its output stays where it is, and the row is drawn under it. So does what another mod draws there.

## Configure

`/usage-line` with no arguments opens a checklist above the prompt. Press `ctrl+x tab` (or click) to focus it.

![The /usage-line checklist](screenshots/checklist.png)

| Key | Action |
| --- | --- |
| `↑` `↓` | select an item |
| `enter` | show or hide it |
| `ctrl+↑` `ctrl+↓` | move it left or right in the row ([needs two key bindings](#moving-items-with-ctrl--ctrl)) |
| `1`–`4` | apply a preset |
| `n` / `p` | next / previous page |
| `t` `b` `w` `s` `u` `c` `l` `o` | next theme, bar, width, separator, numbers, reset style, labels, colors on/off |
| `m` `e` `g` `a` | next model name style, effort style, badge on/off, pace style |
| `r` | reset items and look to the default |
| `d` | close the checklist |

Or set items directly:

```
/usage-line +branch -tokens      show branch, hide tokens
/usage-line cache                 flip one item
/usage-line order 5h weekly       put these items first
/usage-line preset dev            apply a preset
/usage-line theme solid           apply a theme (see Themes)
/usage-line set bar=smooth        change one setting of the look
/usage-line reset                 items and look back to the default
```

Each command prints the full item list, with ✓ on the items shown:

![Output of a /usage-line command](screenshots/command.png)

That command gives a row with session stats in place of the token count:

![A custom row with duration, turns, last reply and cache](screenshots/custom.png)

Your items and look are saved in the mod's own store under your Claude Code configuration folder.

### Moving items with ctrl+↑ / ctrl+↓

A mod can't bind keys of its own, so the move shortcuts use two existing app actions. To enable them, add these bindings to `~/.claude/keybindings.json`:

```json
{
  "bindings": [
    {
      "context": "Global",
      "bindings": {
        "ctrl+up": "app:diffFileListUp",
        "ctrl+down": "app:diffFileListDown"
      }
    }
  ]
}
```

Without them, reorder with `/usage-line order ...`.

## Presets

Apply one with `/usage-line preset <name>`, or press `1`–`4` in the checklist.

**`default`**: model, effort, context and plan limits (shown at the top of this page).

**`minimal`**: just the three bars.

![The minimal preset](screenshots/minimal.png)

**`dev`**: git branch, uncommitted files, unpushed and unpulled commits and conflicts first, then the default items, with the [activity lines](#activity) under the row.

![The dev preset](screenshots/dev.png)

**`full`**: every item, wrapping onto a second line when the terminal is narrow.

![The full preset](screenshots/full.png)

## Themes

![Every theme](screenshots/themes.png)

Apply one with `/usage-line theme <name>`, or press `t` in the checklist to go through them. `/usage-line theme` lists them.

| Theme | Look |
| --- | --- |
| `default` | a hue per item, `▰▱` bars, `·` between items |
| `solid` | solid background bars, grey labels, `49% (1h 9m / 5h)`, `\|` between items |
| `smooth` | bars filled in eighths of a cell, on a dim track |
| `bare` | numbers only, no bars, no brackets, effort as text |
| `mono` | no color, for any terminal theme |
| `ascii` | plain ASCII only, for limited fonts |
| `light` | darker hues for light terminal backgrounds |
| `catppuccin`, `dracula`, `gruvbox`, `tokyo-night` | those palettes |

![The solid theme](screenshots/solid.png)

### Settings

A theme is a set of settings. Change any of them on top of the theme you picked:

```
/usage-line set bar=solid width=12 sep=pipe
/usage-line theme dracula bar=smooth         a theme and settings in one go
/usage-line set width=                       back to the theme's value
/usage-line set                              list every setting and its value
```

| Setting | Values | What it does |
| --- | --- | --- |
| `bar` | `blocks` `solid` `smooth` `full` `dots` `ascii` `none` | bar style: `▰▱`, background cells, eighths, `█░`, `●○`, `[##--]`, or no bar |
| `width` | 1–40 | bar length in cells |
| `sep` | `dot` `pipe` `slash` `bullet` `chevron` `space`, or any text up to 8 characters | what goes between items |
| `labels` | `color` `dim` `bold` `off` | how bar labels (Context, 5h, ...) are drawn |
| `numbers` | `used` `left` `plain` `off` | `49% used`, `51% left`, `49%`, or no number |
| `context` | `split` `compact` `window` | how the context bar counts when auto-compaction runs before the window is full, see [Auto-compact](#auto-compact) |
| `reset` | `item` `inline` `window` | countdowns as their own items (`↻2h13m`), inside the bar item, or as `(1h 9m / 5h)` |
| `glyphs` | `unicode` `ascii` | `ascii` swaps `↻ ± ↑ ↓ ⏱ — →` for plain characters, and draws effort as text |
| `model` | `name` `id` | `Opus 5.5`, or the id as Claude Code gives it (`claude-opus-5-5[1m]`) |
| `effort` | `full` `symbol` `text` | `◑ high`, `◑`, or `high`; the circle fills from `○ low` through `◔ medium`, `◑ high`, `◕ xhigh` to `● max` |
| `badge` | `on` `off` | `on` draws the model in brackets and joins the effort right after it: `[Opus 5.5 ◑ high]` |
| `pace` | `mark` `color` `off` | how a plan window used faster than it resets shows, see [Usage pace](#usage-pace) |
| `colors` | `on` `off` | `off` draws without color, and bolds a number over the alert level |
| `warn`, `alert` | 0–100 | the percentages where a bar turns the warn and alert colors (default 70 and 90) |
| `color.<key>` | `#rgb`, `#rrggbb` or a color name (`red`, `cyanBright`, ...) | one color of the palette, see below |
| `label.<item>` | text up to 20 characters, `_` for a space | rename a bar label: `label.5h=Usage`, `label.weekly=This_week` |

Palette keys for `color.<key>`: `sandbox`, `model` (model and effort), `git` (project, branch, changes, unpushed, behind), `session` (session, duration, turns, compactions), `context`, `5h`, `weekly`, `spend`, `stats` (last-turn, cache, speed, cost), `activity` (the tools, agents and todos lines), `label`, `muted` (tokens, countdowns, version and separators; dim when unset), `track` (the empty part of `solid` and `smooth` bars), `compact` (the auto-compact marker), `warn` and `alert`.

### Auto-compact

When Claude Code compacts the conversation before the context window is full (an auto-compact window, or the buffer it keeps), the context bar shows all three at once: what is used, where compaction runs, and the whole window.

![The context bar with the auto-compact marker](screenshots/compact.png)

- The bar spans the whole window, and `┃` marks the point where auto-compaction runs.
- The percentage counts up to that point, so the warn and alert colors come on before compaction, not before the window fills.
- The `tokens` item adds the point: `44k/1M tokens (compact 367k)`.
- `left` shows what remains before compaction: `88% to auto-compact`.

The point is the token count where compaction actually runs: the auto-compact window minus the buffer Claude Code keeps (a 400k window compacts at 367k). `/context` shows the window and the buffer.

`/usage-line set context=compact` draws the bar only up to that point, and `context=window` counts against the whole window as before. With auto-compaction off, every mode counts against the whole window.

### Usage pace

The 5-hour and weekly bars also watch how fast you use them. The usage so far is projected to the reset at the same rate, and when it would end at the `alert` level or over, the bar turns the warn color early; when it would run out before the reset, the alert color. The projection follows the number:

```
5h ▰▰▰▰▰▰▱▱ 70% used →175% · ↻3h0m
```

70% used with 3 of 5 hours left is 2 hours for 70%, so at this rate the window would reach 175% by the reset. The projection waits until 10% is used, since early on a few minutes say little about the rate. `pace=color` keeps the color and drops the projection, and `pace=off` colors the bars by the level used alone.

Picking a theme clears your own settings. Each command prints the one line that gives your current look, such as `/usage-line theme solid width=14 color.5h=#ff79c6`, so you can keep it or share it.

## Items

| Item | Shows | Default |
| --- | --- | --- |
| `sandbox` | sandbox or host name (`$SANDBOX_VM_ID`, else `$HOSTNAME`) | off |
| `model` | model name, e.g. `Opus 5.5`; with `effort`, one `[Opus 5.5 ◑ high]` badge | on |
| `effort` | effort level, e.g. `◑ high` | on |
| `project` | project folder name | off |
| `branch` | git branch, in the `warn` color on `main` or `master` | off |
| `changes` | uncommitted files, e.g. `±7` | off |
| `unpushed` | commits not pushed, e.g. `↑2` | off |
| `behind` | commits to pull, e.g. `↓3` | off |
| `conflicts` | files with merge conflicts, in the `alert` color; nothing when there are none | off |
| `session` | short session id | off |
| `duration` | how long the session has run | off |
| `turns` | turns so far | off |
| `compactions` | times the conversation was compacted (`/compact` or auto-compaction) since the mod loaded; `/clear` starts over, and a resumed session starts at 0 | off |
| `context` | context used, with a bar | on |
| `left` | context left, or left before auto-compaction | off |
| `tokens` | context tokens, e.g. `192k/1M tokens`, with the auto-compact point when there is one | on |
| `5h` | 5-hour window, with a bar | on |
| `5h-reset` | time until the 5-hour window resets | on |
| `weekly` | weekly window, with a bar | on |
| `weekly-reset` | time until the weekly window resets | on |
| `spend` | spend limit (gateways only; empty on Pro/Max) | off |
| `last-turn` | tokens in/out of the last reply | off |
| `cache` | prompt cache hit rate of the last request | off |
| `speed` | output speed of the last reply, e.g. `62 tok/s`, from its first streamed token to its end; a dash for a reply too short to tell or cut off | off |
| `cost` | session cost estimate | off |
| `version` | Claude Code version | off |
| `tools` | tools running and done this turn, on a line of its own, see [Activity](#activity) | off |
| `agents` | subagents at work, on a line of its own | off |
| `todos` | the task in progress and how many are done, on a line of its own | off |

Notes:

- The 5-hour and weekly items appear only when Claude Code reports plan limits (Pro and Max subscriptions).
- The context items appear after the first reply of a session.
- The git items read `git status` once a minute and after each turn, and show only inside a git repository.

## Activity

`tools`, `agents` and `todos` are drawn on lines of their own under the row, each only while it has something to show:

![The activity lines under the row](screenshots/activity.png)

```
◐ Edit: register.tsx · ✓ Read ×3 · ✓ Grep ×2 · +1 more
◐ Explore: Finding auth code (2m15s)
▸ Fixing the pace test (2/5)
```

- **tools**: the main conversation's tool calls this turn. `◐` marks the calls Claude asked for in its latest step, with the file, command or pattern they work on, until the step's results go back (calls asked for together finish together); `✓` counts the finished ones by tool, most used first. Each new turn starts the line over: your next prompt, or a turn Claude takes on its own when a background command or agent reports back.
- **agents**: each subagent still at work, with its type, what it reports doing, and how long it has run. The line refreshes every few seconds while one runs.
- **todos**: the task in progress (or the next one) and how many of the list are done. It follows Claude's task list, and goes away once every task is done.

Turn them on with `/usage-line +tools +agents +todos`, or the `dev` preset. When the status line has little room, the row comes first and the lines after it in item order. Under `glyphs=ascii` the marks are `*`, `+` and `>`.

## Update and uninstall

```sh
claude plugin marketplace update usage-line
claude plugin update usage-line@usage-line
```

```sh
claude plugin uninstall usage-line@usage-line
```

## Development

Run it from a clone without installing, and check it:

```sh
claude --plugin-dir /path/to/usage-line
claude plugin validate /path/to/usage-line
claude plugin test /path/to/usage-line
```

Once Claude Code has loaded the mod from the clone, it writes the API types to `.claude-plugin/types/`, and `npx tsc -p .` type-checks the mod and its tests.

## License

[MIT](LICENSE)
