<p align="center">
  <img src="assets/banner.png" alt="Usage Line: context, 5-hour and weekly usage under the Claude Code prompt" width="900">
</p>

# Usage Line

A Claude Code mod that adds one colored row under the prompt. It shows the model, the effort level, how full the context window is, and your 5-hour and weekly plan usage with reset countdowns.

![The usage row under the Claude Code prompt](screenshots/default.png)

- **See your limits at a glance.** Context, 5-hour and weekly bars turn yellow at 70% and red at 90%.
- **Show what you need.** 22 items, from git branch to cache hit rate, and 4 presets.
- **Configure it in place.** `/usage-line` opens a checklist above the prompt, and every change shows in the row at once.
- **Keep your layout.** Your choice holds across sessions and survives updates of the mod.

## Install

Usage Line is a Claude Code mod, so it needs a Claude Code version with mod support. It is tested on 2.1.333.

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

If you already have a `statusLine` command, its output stays where it is, and the row is drawn under it.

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
| `r` | reset to the default |
| `d` | close the checklist |

Or set items directly:

```
/usage-line +branch -tokens      show branch, hide tokens
/usage-line cache                 flip one item
/usage-line order 5h weekly       put these items first
/usage-line preset dev            apply a preset
/usage-line reset                 back to the default
```

Each command prints the full item list, with ✓ on the items shown:

![Output of a /usage-line command](screenshots/command.png)

That command gives a row with session stats in place of the token count:

![A custom row with duration, turns, last reply and cache](screenshots/custom.png)

Your choice is saved in the mod's own store under your Claude Code configuration folder.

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

**`dev`**: git branch, uncommitted files and unpushed commits first, then the default items.

![The dev preset](screenshots/dev.png)

**`full`**: every item, wrapping onto a second line when the terminal is narrow.

![The full preset](screenshots/full.png)

## Items

| Item | Shows | Default |
| --- | --- | --- |
| `sandbox` | sandbox or host name (`$SANDBOX_VM_ID`, else `$HOSTNAME`) | off |
| `model` | model name | on |
| `effort` | effort level | on |
| `project` | project folder name | off |
| `branch` | git branch | off |
| `changes` | uncommitted files, e.g. `±7` | off |
| `unpushed` | commits not pushed, e.g. `↑2` | off |
| `session` | short session id | off |
| `duration` | how long the session has run | off |
| `turns` | turns so far | off |
| `context` | context used, with a bar | on |
| `left` | context left | off |
| `tokens` | context tokens, e.g. `192k/1M tokens` | on |
| `5h` | 5-hour window, with a bar | on |
| `5h-reset` | time until the 5-hour window resets | on |
| `weekly` | weekly window, with a bar | on |
| `weekly-reset` | time until the weekly window resets | on |
| `spend` | spend limit (gateways only; empty on Pro/Max) | off |
| `last-turn` | tokens in/out of the last reply | off |
| `cache` | prompt cache hit rate of the last request | off |
| `cost` | session cost estimate | off |
| `version` | Claude Code version | off |

Notes:

- The 5-hour and weekly items appear only when Claude Code reports plan limits (Pro and Max subscriptions).
- The context items appear after the first reply of a session.
- The git items read `git status` once a minute and after each turn, and show only inside a git repository.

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
```

## License

[MIT](LICENSE)
