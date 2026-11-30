# usage-line

A Claude Code mod that adds one colored row under the prompt. It shows the model, the effort level, how full the context window is, and your 5-hour and weekly plan usage with reset countdowns. You pick what the row shows with `/usage-line`.

![The usage row under the Claude Code prompt](screenshots/default.png)

Each bar turns yellow at 70% and red at 90%.

## Install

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

## Configure

`/usage-line` with no arguments opens a checklist above the prompt. Press `ctrl+x tab` (or click) to focus it, then:

![The /usage-line checklist](screenshots/checklist.png)

| Key | Action |
| --- | --- |
| `↑` `↓` | select an item |
| `enter` | show or hide it |
| `ctrl+↑` `ctrl+↓` | move it left or right in the row (see below) |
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

Your choice applies at once and is saved in the mod's own store under your Claude Code configuration, so it holds across sessions and survives updates.

Each command prints the full item list, with ✓ on the items shown:

![Output of a /usage-line command](screenshots/command.png)

That command gives a row with session stats in place of the token count:

![A custom row with duration, turns, last reply and cache](screenshots/custom.png)

### Moving items with ctrl+↑ / ctrl+↓

A mod can't bind keys of its own, so the move buttons use two existing app actions. To enable them, add these bindings to `~/.claude/keybindings.json`:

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

You can also reorder without them by using `/usage-line order ...`.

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

Presets:

- `default`: model, context and plan limits
- `minimal`: context, 5h and weekly only
- `dev`: sandbox and git first, then the default items
- `full`: everything

The `dev` preset adds the git branch, uncommitted files and unpushed commits:

![The dev preset](screenshots/dev.png)

`minimal` keeps just the three bars:

![The minimal preset](screenshots/minimal.png)

`full` shows every item, wrapping onto a second line when the terminal is narrow:

![The full preset](screenshots/full.png)

The 5-hour and weekly items appear only when Claude Code reports plan limits (Pro and Max subscriptions). The git items read `git status` once a minute and after each turn.

## Development

Run it from a clone without installing:

```sh
claude --plugin-dir /path/to/usage-line
claude plugin validate /path/to/usage-line
```

## License

[MIT](LICENSE)
