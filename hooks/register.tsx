import type { ElementConstructor, EngineInterface, Register, SessionRateLimit, TextProps } from 'claude-code'
import { type Activity, type Snapshot, createActivity, oneLine, record, text } from './activity'
import { columnsOf, drawnRows, plainText, rows, wrappedRows } from './measure'

// A colored info row under the prompt, above the hint line: model, context and
// the account's 5-hour and weekly windows, plus optional items. `/usage-line`
// toggles the items and sets the look (a theme plus single settings over it);
// the choice is kept in the mod's own store, so it holds across sessions and
// survives updates of the mod.

const LINE_REFRESH_MS = 60_000
const HOUR_MS = 3_600_000

// Every item the row can show, in drawing order, with its default.
const ITEMS = {
  sandbox: { isOn: false, about: 'sandbox or host name' },
  model: { isOn: true, about: 'model name, e.g. Opus 5.5' },
  effort: { isOn: true, about: 'effort level, e.g. ◑ high' },
  project: { isOn: false, about: 'project folder name' },
  branch: { isOn: false, about: 'git branch, in the warn color on main or master' },
  changes: { isOn: false, about: 'uncommitted files, e.g. ±7 (git repos only)' },
  unpushed: { isOn: false, about: 'commits not pushed, e.g. ↑2 (git repos only)' },
  behind: { isOn: false, about: 'commits to pull, e.g. ↓3 (git repos only)' },
  conflicts: { isOn: false, about: 'files with merge conflicts, while there are any' },
  session: { isOn: false, about: 'short session id' },
  duration: { isOn: false, about: 'how long the session has run' },
  turns: { isOn: false, about: 'turns so far' },
  compactions: { isOn: false, about: 'times the conversation was compacted' },
  context: { isOn: true, about: 'context used, with a bar' },
  left: { isOn: false, about: 'context left' },
  tokens: { isOn: true, about: 'context tokens, e.g. 192k/1M tokens (compact 400k)' },
  '5h': { isOn: true, about: '5-hour window, with a bar' },
  '5h-reset': { isOn: true, about: 'time until the 5-hour window resets, e.g. ↻3h38m' },
  weekly: { isOn: true, about: 'weekly window, with a bar' },
  'weekly-reset': { isOn: true, about: 'time until the weekly window resets, e.g. ↻1d16h' },
  spend: { isOn: false, about: 'spend limit: Claude gateways only, empty on Pro/Max' },
  'last-turn': { isOn: false, about: 'tokens in/out of the last reply' },
  cache: { isOn: false, about: 'prompt cache hit rate of the last request' },
  speed: { isOn: false, about: 'output speed of the last reply, e.g. 62 tok/s' },
  cost: { isOn: false, about: 'session cost estimate' },
  version: { isOn: false, about: 'Claude Code version' },
  tools: { isOn: false, about: 'tools running and done this turn, on a line of its own' },
  agents: { isOn: false, about: 'subagents running, on a line of its own' },
  todos: { isOn: false, about: 'the task in progress and the count done, on a line of its own' },
} as const

type Item = keyof typeof ITEMS

// Ready-made layouts: the items shown, in row order; the rest are hidden and
// follow in their default order.
const PRESETS: Record<string, { about: string; items: readonly Item[] }> = {
  default: { about: 'model, context and plan limits', items: ['model', 'effort', 'context', 'tokens', '5h', '5h-reset', 'weekly', 'weekly-reset'] },
  minimal: { about: 'just the numbers', items: ['context', '5h', 'weekly'] },
  dev: {
    about: 'sandbox and git first, activity under the row',
    items: [
      'sandbox', 'branch', 'changes', 'unpushed', 'behind', 'conflicts', 'model', 'effort', 'context', 'tokens', '5h', '5h-reset', 'weekly', 'weekly-reset',
      'tools', 'agents', 'todos',
    ],
  },
  full: { about: 'everything', items: [] },
}

const PRESET_NAMES = Object.keys(PRESETS)
type Shown = Record<Item, boolean>

const ITEM_NAMES = Object.keys(ITEMS) as Item[]

const isItem = (name: string): name is Item => name in ITEMS

// The items drawn on lines of their own under the row, not in it.
const ACTIVITY_ITEMS: readonly Item[] = ['tools', 'agents', 'todos']

const defaults = (): Shown =>
  Object.fromEntries(ITEM_NAMES.map(name => [name, ITEMS[name].isOn])) as Shown

const pct = (n: number): string => `${Math.round(n)}%`

// ---------------------------------------------------------------------------
// The look: how the row is drawn. A theme is a set of settings over the
// default look; the person's own settings go over the theme. Every setting,
// a theme's or a saved one, goes through `applySetting`, so a value of the
// wrong shape is refused the same way wherever it comes from.

const BARS = ['blocks', 'solid', 'smooth', 'full', 'dots', 'ascii', 'none'] as const
const LABELS = ['color', 'dim', 'bold', 'off'] as const
const NUMBERS = ['used', 'left', 'plain', 'off'] as const
const RESETS = ['item', 'inline', 'window'] as const
const CONTEXTS = ['split', 'compact', 'window'] as const
const GLYPHS = ['unicode', 'ascii'] as const
const MODELS = ['name', 'id'] as const
const EFFORTS = ['full', 'symbol', 'text'] as const
const PACES = ['mark', 'color', 'off'] as const
const WIDTHS = [6, 8, 10, 12, 16, 20] as const

// Named separators; any other text is drawn with a space either side.
const SEPARATORS: Record<string, string> = {
  dot: ' · ',
  pipe: ' | ',
  slash: ' / ',
  bullet: ' • ',
  chevron: ' › ',
  space: '  ',
}
const SEPARATOR_NAMES = Object.keys(SEPARATORS)

// What each color in the palette paints. Items share a hue by kind.
const COLOR_KEYS = {
  sandbox: 'sandbox item',
  model: 'model and effort',
  git: 'project, branch, changes, unpushed, behind',
  session: 'session, duration, turns, compactions',
  context: 'context bar and number',
  '5h': '5-hour bar and number',
  weekly: 'weekly bar and number',
  spend: 'spend bar and number',
  stats: 'last-turn, cache, speed, cost',
  label: 'bar labels (labels=color uses the item hue)',
  muted: 'tokens, countdowns, version, separators (default: dim)',
  track: 'empty part of solid and smooth bars',
  compact: 'auto-compact marker on the context bar',
  activity: 'tools, agents and todos lines',
  warn: `a bar at or over warn=`,
  alert: `a bar at or over alert=`,
} as const
type ColorKey = keyof typeof COLOR_KEYS
const isColorKey = (name: string): name is ColorKey => name in COLOR_KEYS

// The items with a bar, whose label text can be renamed (`label.5h=Usage`).
const LABEL_ITEMS = { context: 'Context', '5h': '5h', weekly: 'weekly', spend: 'spend' } as const
type LabelItem = keyof typeof LABEL_ITEMS
const isLabelItem = (name: string): name is LabelItem => name in LABEL_ITEMS

type Look = {
  bar: (typeof BARS)[number]
  width: number
  sep: string
  labels: (typeof LABELS)[number]
  numbers: (typeof NUMBERS)[number]
  reset: (typeof RESETS)[number]
  context: (typeof CONTEXTS)[number]
  glyphs: (typeof GLYPHS)[number]
  model: (typeof MODELS)[number]
  effort: (typeof EFFORTS)[number]
  badge: boolean
  pace: (typeof PACES)[number]
  colors: boolean
  warn: number
  alert: number
  palette: Partial<Record<ColorKey, string>>
  labelText: Record<LabelItem, string>
}

const baseLook = (): Look => ({
  bar: 'blocks',
  width: 8,
  sep: 'dot',
  labels: 'color',
  numbers: 'used',
  reset: 'item',
  context: 'split',
  glyphs: 'unicode',
  model: 'name',
  effort: 'full',
  badge: true,
  pace: 'mark',
  colors: true,
  warn: 70,
  alert: 90,
  palette: {
    sandbox: '#81a1c1',
    model: '#e5d38f',
    git: '#a3be8c',
    session: '#88c0d0',
    context: '#e8a87c',
    '5h': '#d58fb4',
    weekly: '#b48ead',
    spend: '#d08770',
    stats: '#8fbcbb',
    track: '#3b4252',
    compact: '#eceff4',
    activity: '#b5bfe2',
    warn: 'yellow',
    alert: 'red',
  },
  labelText: { ...LABEL_ITEMS },
})

// Plain colors a terminal names, and #rgb or #rrggbb.
const NAMED_COLORS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'gray', 'grey']
const isColor = (value: string): boolean =>
  /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ||
  NAMED_COLORS.includes(value.replace(/Bright$/, ''))

type Settings = Record<string, string>

const palette = (colors: Partial<Record<ColorKey, string>>): Settings =>
  Object.fromEntries(Object.entries(colors).map(([key, value]) => [`color.${key}`, value as string]))

// Ready-made looks. Each is settings over the default look; picking one
// clears the person's own settings, which then go over it.
const THEMES: Record<string, { about: string; settings: Settings }> = {
  default: { about: 'a hue per item, ▰▱ bars, · between items', settings: {} },
  solid: {
    about: 'solid bars, grey labels, 49% (1h 9m / 5h), | between items',
    settings: {
      bar: 'solid', width: '12', sep: 'pipe', labels: 'dim', numbers: 'plain', reset: 'window',
      'label.5h': 'Usage', 'label.weekly': 'Weekly',
      ...palette({ context: '#6a9fe0', '5h': '#6a9fe0', weekly: '#6a9fe0', spend: '#6a9fe0', track: '#3b4252' }),
    },
  },
  smooth: { about: 'bars filled in eighths of a cell, on a dim track', settings: { bar: 'smooth', width: '10', reset: 'inline' } },
  bare: {
    about: 'numbers only, no bars, grey labels',
    settings: { bar: 'none', sep: 'space', labels: 'dim', numbers: 'plain', reset: 'inline', effort: 'text', badge: 'off' },
  },
  mono: { about: 'no color, for any terminal theme', settings: { colors: 'off' } },
  ascii: { about: 'plain ASCII only, for limited fonts', settings: { bar: 'ascii', width: '10', sep: 'pipe', glyphs: 'ascii' } },
  light: {
    about: 'darker hues for light terminal backgrounds',
    settings: palette({
      sandbox: '#3b6ea5', model: '#8a6d00', git: '#2e7d32', session: '#00838f', context: '#c2410c',
      '5h': '#be185d', weekly: '#7c3aed', spend: '#b45309', stats: '#0f766e', track: '#d8dee9', compact: '#1f2937', activity: '#1d4ed8',
      warn: '#b45309', alert: '#dc2626',
    }),
  },
  catppuccin: {
    about: 'Catppuccin Mocha colors',
    settings: palette({
      sandbox: '#89b4fa', model: '#f9e2af', git: '#a6e3a1', session: '#89dceb', context: '#fab387',
      '5h': '#f5c2e7', weekly: '#cba6f7', spend: '#eba0ac', stats: '#94e2d5', track: '#45475a', activity: '#b4befe',
      warn: '#f9e2af', alert: '#f38ba8',
    }),
  },
  dracula: {
    about: 'Dracula colors',
    settings: palette({
      sandbox: '#6272a4', model: '#f1fa8c', git: '#50fa7b', session: '#8be9fd', context: '#ffb86c',
      '5h': '#ff79c6', weekly: '#bd93f9', spend: '#ffb86c', stats: '#8be9fd', track: '#44475a', activity: '#f8f8f2',
      warn: '#f1fa8c', alert: '#ff5555',
    }),
  },
  gruvbox: {
    about: 'Gruvbox dark colors',
    settings: palette({
      sandbox: '#83a598', model: '#fabd2f', git: '#b8bb26', session: '#8ec07c', context: '#fe8019',
      '5h': '#d3869b', weekly: '#b16286', spend: '#d65d0e', stats: '#8ec07c', track: '#504945', activity: '#ebdbb2',
      warn: '#fabd2f', alert: '#fb4934',
    }),
  },
  'tokyo-night': {
    about: 'Tokyo Night colors',
    settings: palette({
      sandbox: '#7aa2f7', model: '#e0af68', git: '#9ece6a', session: '#7dcfff', context: '#ff9e64',
      '5h': '#bb9af7', weekly: '#9d7cd8', spend: '#ff9e64', stats: '#73daca', track: '#3b4261', activity: '#c0caf5',
      warn: '#e0af68', alert: '#f7768e',
    }),
  },
}
const THEME_NAMES = Object.keys(THEMES)

const SWITCHES: Record<string, boolean> = { on: true, off: false, true: true, false: false, yes: true, no: false }

// The next value after `current` in `list`, wrapping round.
const after = <T,>(list: readonly T[], current: T): T =>
  list[(list.indexOf(current) + 1) % list.length] as T

// One setting of the look: the values `/usage-line set` lists for it, how a
// value is set (the reason it is refused, or undefined), the value the look
// has now, and, for one with a checklist key, its hotkey, the checklist row
// and the value the key steps to.
type Setting = {
  help: string
  set: (look: Look, value: string) => string | undefined
  now: (look: Look) => string
  key?: { hotkey: string; row: 'Look' | 'Model'; next: (look: Look) => string }
}
type Key = { hotkey: string; row: 'Look' | 'Model' }

// The look's fields that hold one of a list of words, and those on or off.
type ChoiceField = { [K in keyof Look]: Look[K] extends string ? K : never }[keyof Look]
type SwitchField = { [K in keyof Look]: Look[K] extends boolean ? K : never }[keyof Look]

const choice = <K extends ChoiceField>(field: K, values: readonly Look[K][], key?: Key): Setting => ({
  help: values.join('|'),
  set: (look, value) => {
    const one = values.find(each => each === value)
    if (one === undefined) return `takes ${values.join(', ')}`
    look[field] = one
    return undefined
  },
  now: look => look[field],
  key: key && { ...key, next: look => after(values, look[field]) },
})

const onOff = (field: SwitchField, key?: Key): Setting => ({
  help: 'on|off',
  set: (look, value) => {
    if (!(value in SWITCHES)) return 'takes on or off'
    look[field] = SWITCHES[value] as boolean
    return undefined
  },
  now: look => (look[field] ? 'on' : 'off'),
  key: key && { ...key, next: look => (look[field] ? 'off' : 'on') },
})

const percent = (field: 'warn' | 'alert'): Setting => ({
  help: '0-100',
  set: (look, value) => {
    const number = Number(value)
    if (value.trim() === '' || !Number.isFinite(number) || number < 0 || number > 100) return 'takes a number from 0 to 100'
    look[field] = number
    return undefined
  },
  now: look => String(look[field]),
})

// Every setting, in the order `/usage-line set` lists them and the checklist
// draws their keys. `color.<name>` and `label.<item>` are families of their
// own, in `applySetting`.
const SETTINGS: Record<string, Setting> = {
  bar: choice('bar', BARS, { hotkey: 'b', row: 'Look' }),
  width: {
    help: '1-40',
    set: (look, value) => {
      const width = Number(value)
      if (!Number.isInteger(width) || width < 1 || width > 40) return 'takes a whole number from 1 to 40'
      look.width = width
      return undefined
    },
    now: look => String(look.width),
    key: { hotkey: 'w', row: 'Look', next: look => String(after(WIDTHS, WIDTHS.find(one => one >= look.width) ?? 20)) },
  },
  sep: {
    help: `${SEPARATOR_NAMES.join('|')}|<text>`,
    set: (look, value) => {
      if (value === '' || value.length > 8) return 'takes a name or up to 8 characters'
      look.sep = value
      return undefined
    },
    now: look => look.sep,
    key: { hotkey: 's', row: 'Look', next: look => after(SEPARATOR_NAMES, SEPARATOR_NAMES.includes(look.sep) ? look.sep : 'space') },
  },
  numbers: choice('numbers', NUMBERS, { hotkey: 'u', row: 'Look' }),
  reset: choice('reset', RESETS, { hotkey: 'c', row: 'Look' }),
  labels: choice('labels', LABELS, { hotkey: 'l', row: 'Look' }),
  colors: onOff('colors', { hotkey: 'o', row: 'Look' }),
  model: choice('model', MODELS, { hotkey: 'm', row: 'Model' }),
  effort: choice('effort', EFFORTS, { hotkey: 'e', row: 'Model' }),
  badge: onOff('badge', { hotkey: 'g', row: 'Model' }),
  pace: choice('pace', PACES, { hotkey: 'a', row: 'Model' }),
  context: choice('context', CONTEXTS),
  glyphs: choice('glyphs', GLYPHS),
  warn: percent('warn'),
  alert: percent('alert'),
}

// The setting named `key`, if there is one (`constructor` is not).
const settingOf = (key: string): Setting | undefined => (Object.hasOwn(SETTINGS, key) ? SETTINGS[key] : undefined)

// The settings `/usage-line set` takes, for its help text.
const SETTING_HELP = [
  ...Object.entries(SETTINGS).map(([key, setting]) => `${key}=${setting.help}`),
  `color.<${Object.keys(COLOR_KEYS).join('|')}>=#hex|name`,
  `label.<${Object.keys(LABEL_ITEMS).join('|')}>=<text> (_ for a space)`,
]

// Sets one setting on `look`; the reason it is refused, or undefined.
function applySetting(look: Look, key: string, value: string): string | undefined {
  const setting = settingOf(key)
  if (setting) {
    const reason = setting.set(look, value)
    return reason && `${key} ${reason}`
  }
  if (key.startsWith('color.')) {
    const name = key.slice(6)
    if (!isColorKey(name)) return `colors: ${Object.keys(COLOR_KEYS).join(', ')}`
    if (!isColor(value)) return `${key} takes #rgb, #rrggbb or a color name (${NAMED_COLORS.join(', ')}, or one with Bright)`
    look.palette[name] = value
    return undefined
  }
  if (key.startsWith('label.')) {
    const name = key.slice(6)
    if (!isLabelItem(name)) return `labels: ${Object.keys(LABEL_ITEMS).join(', ')}`
    if (value.length > 20) return `${key} takes up to 20 characters`
    look.labelText[name] = value.replace(/_/g, ' ')
    return undefined
  }

  return `unknown setting ${key}`
}

// The look a theme and the person's settings come to; settings that no longer
// apply (a key or value an older or newer version wrote) are skipped.
function resolveLook(theme: string, settings: Settings): Look {
  const look = baseLook()
  for (const [key, value] of Object.entries(THEMES[theme]?.settings ?? {})) applySetting(look, key, value)
  for (const [key, value] of Object.entries(settings)) applySetting(look, key, value)

  return look
}

const separator = (look: Look): string => SEPARATORS[look.sep] ?? ` ${look.sep} `

// Eighths of a cell, for smooth bars.
const EIGHTHS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']

const kilo = (tokens: number): string =>
  tokens < 1000
    ? `${tokens}`
    : tokens >= 1_000_000 ? `${+(tokens / 1_000_000).toFixed(1)}M` : `${Math.round(tokens / 1000)}k`

// Time until `resetsAt`: `1d16h`, `3h38m`, `12m`; spaced, `1d 16h`.
const timeLeft = (resetsAt: string, now: number, spaced = false): string => {
  const left = Math.max(0, Date.parse(resetsAt) - now)
  const minutes = Math.floor(left / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60
  const gap = spaced ? ' ' : ''

  return days > 0 ? `${days}d${gap}${hours}h` : hours > 0 ? `${hours}h${gap}${mins}m` : `${mins}m`
}

const findLimit = (limits: readonly SessionRateLimit[], kind: string) =>
  limits.find(one => one.kind === kind)

// A model id as a name: `claude-opus-5-5[1m]` is `Opus 5.5`, and a dated id
// drops the date. An alias or any other id is drawn as given.
const modelName = (id: string): string => {
  const found = /^claude-([a-z]+)((?:-\d{1,2})*)(?:-\d{8})?$/i.exec(id.replace(/\[.*\]$/, ''))
  const family = found?.[1]
  if (!family) return id
  const version = found[2] ? ` ${found[2].slice(1).replace(/-/g, '.')}` : ''

  return `${family[0]?.toUpperCase()}${family.slice(1)}${version}`
}

// A circle that fills with the effort level.
const EFFORT_MARKS: Record<string, string> = { low: '○', medium: '◔', high: '◑', xhigh: '◕', max: '●' }

// The effort by `effort=`: `◑ high`, `◑` or `high`. A level with no mark, or
// ASCII glyphs, is drawn as text.
const effortText = (level: string, look: Look): string => {
  const mark = look.glyphs === 'ascii' ? undefined : EFFORT_MARKS[level]
  if (!mark || look.effort === 'text') return level

  return look.effort === 'symbol' ? mark : `${mark} ${level}`
}

// Below this much use a straight-line projection is noise: 3% in the first
// minutes would read as far over the limit.
const PACE_MIN_PERCENT = 10

// Where a window ends up at the rate used so far, in percent of the limit:
// `percent` used with `resetsAt` still to come in a window `windowMs` long.
// Undefined when there is no rate yet: too little used, no reset time, a
// reset already past, or none of the window gone.
const projectedUse = (percent: number, resetsAt: string | undefined, windowMs: number, now: number): number | undefined => {
  if (!resetsAt || percent < PACE_MIN_PERCENT) return undefined
  const left = Date.parse(resetsAt) - now
  if (!Number.isFinite(left) || left <= 0 || left >= windowMs) return undefined

  return percent / ((windowMs - left) / windowMs)
}

type Config = { shown: Shown; order: Item[]; theme: string; look: Settings }

const CONFIG_KEY = 'config'

// The saved choice and order, over the defaults; nothing saved, or a value of
// the wrong shape, means defaults. Unknown item names are dropped.
async function loadConfig($: EngineInterface): Promise<Config> {
  const shown = defaults()
  let order: Item[] = []
  const saved = (await $.store.get(CONFIG_KEY)) as { items?: unknown; order?: unknown; theme?: unknown; look?: unknown } | undefined
  if (saved?.items && typeof saved.items === 'object') {
    for (const [name, value] of Object.entries(saved.items)) {
      if (isItem(name) && typeof value === 'boolean') shown[name] = value
    }
  }
  if (Array.isArray(saved?.order)) {
    order = saved.order.filter((name): name is Item => typeof name === 'string' && isItem(name))
  }
  const theme = typeof saved?.theme === 'string' && saved.theme in THEMES ? saved.theme : 'default'
  const look: Settings = {}
  if (saved?.look && typeof saved.look === 'object') {
    for (const [key, value] of Object.entries(saved.look)) {
      if (typeof value === 'string' && applySetting(baseLook(), key, value) === undefined) look[key] = value
    }
  }
  order = [...new Set(order)]
  // An item the saved order lacks (one added since) joins right after the
  // item before it in the default list, so it lands near its kin.
  ITEM_NAMES.forEach((name, i) => {
    if (order.includes(name)) return
    const before = ITEM_NAMES[i - 1]
    const at = before === undefined ? -1 : order.indexOf(before)
    order.splice(at + 1, 0, name)
  })

  return { shown, order, theme, look }
}

async function saveConfig($: EngineInterface, config: Config): Promise<void> {
  await $.store.set(CONFIG_KEY, { items: config.shown, order: config.order, theme: config.theme, look: config.look })
  $.ui.invalidate('ui.render')
}

// Before the first request: the effort the settings name for this model, or
// the general one.
async function settingsEffort($: EngineInterface): Promise<string | undefined> {
  const settings = (await $.settings.read()) as {
    effortLevel?: unknown
    modelSettings?: Record<string, { effortLevel?: unknown } | undefined>
  }
  const model = (await $.session.model()).replace(/\[.*\]$/, '')
  const level = settings.modelSettings?.[model]?.effortLevel ?? settings.effortLevel

  return typeof level === 'string' ? level : undefined
}

// Where auto-compaction runs, in tokens, and the model's whole window;
// undefined when auto-compaction is off.
type Compaction = { at: number; window: number }

async function readCompaction($: EngineInterface): Promise<Compaction | undefined> {
  const usage = await $.session.usage({ breakdown: 'summary' }).catch(() => undefined)
  const breakdown = usage?.context.breakdown
  if (!usage || !breakdown?.isAutoCompactEnabled || breakdown.autoCompactThreshold === undefined) return undefined

  return { at: breakdown.autoCompactThreshold, window: usage.context.window }
}

type Git = { branch: string; changes: number; ahead: number; behind: number; conflicts: number }

// The status codes of a file with a merge conflict (`git status` short format).
const CONFLICTS = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

// Branch, uncommitted files, commits ahead and behind and conflicted files in
// one `git status` call; undefined outside a git working copy.
async function readGit($: EngineInterface): Promise<Git | undefined> {
  const root = await $.session.root()
  const run = await $.process
    .run(['git', '-C', root, 'status', '--porcelain=v1', '--branch'], { timeoutMs: 3000 })
    .catch(() => undefined)
  if (!run || run.exitCode !== 0) return undefined
  const [head = '', ...files] = run.stdout.split('\n').filter(Boolean)
  // `## main...origin/main [ahead 2, behind 1]`, or `## HEAD (no branch)`.
  const branch = head.replace(/^## /, '').split('...')[0]?.replace(/^No commits yet on /, '') ?? ''
  const ahead = Number(/ahead (\d+)/.exec(head)?.[1] ?? 0)
  const behind = Number(/behind (\d+)/.exec(head)?.[1] ?? 0)
  const conflicts = files.filter(file => CONFLICTS.has(file.slice(0, 2))).length

  return { branch, changes: files.length, ahead, behind, conflicts }
}

// ---------------------------------------------------------------------------
// Activity lines: the main loop's tools and task list (./activity) and its
// subagents, from `$.agent.list()`.

const AGENT_REFRESH_MS = 5_000
// Shown on the tools line: the running calls, then the most used finished ones.
const MAX_RUNNING = 2
const MAX_DONE = 3
const MAX_AGENTS = 2

// Ids for the tasks the last step created, when it created any: they come
// with the calls' results, in the last messages.
async function readTaskIds($: EngineInterface, activity: Activity): Promise<void> {
  if (!activity.needsTaskIds()) return
  activity.taskIdsRead(await $.session.messages({ as: 'api', last: 4 }).catch(() => []))
}

// Subagents still at work, oldest first.
async function activeAgents($: EngineInterface) {
  const list = await $.agent.list().catch(() => [])

  return list
    .filter(agent => agent.status === 'running' || agent.status === 'pending' || agent.status === 'waiting')
    .sort((a, b) => a.startTime - b.startTime)
}

// `42s`, `2m15s`, `1h3m`.
const elapsed = (ms: number): string => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)

  return hours > 0 ? `${hours}h${minutes % 60}m` : minutes > 0 ? `${minutes}m${seconds % 60}s` : `${seconds}s`
}

const span = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000)
  const hours = Math.floor(minutes / 60)

  return hours > 0 ? `${hours}h${minutes % 60}m` : `${minutes}m`
}

// The layout a preset names over `config`, whose look it keeps; `full` shows
// every item in the default order.
function presetConfig(name: string, config: Config): Config | undefined {
  const preset = PRESETS[name]
  if (!preset) return undefined
  const items = preset.items.length > 0 ? preset.items : ITEM_NAMES
  const shown = Object.fromEntries(ITEM_NAMES.map(item => [item, items.includes(item)])) as Shown

  return { ...config, shown, order: [...new Set([...items, ...ITEM_NAMES])] }
}

async function applyPreset($: EngineInterface, name: string): Promise<void> {
  const config = presetConfig(name, await loadConfig($))
  if (config) await saveConfig($, config)
}

// Back to the default items and the default look.
const resetConfig = (config: Config): Config =>
  ({ ...(presetConfig('default', config) as Config), theme: 'default', look: {} })

// One step of a checklist key on the look: the next theme (which clears the
// person's settings), or the next value of one setting.
async function cycleLook($: EngineInterface, what: string): Promise<void> {
  const config = await loadConfig($)
  const look = resolveLook(config.theme, config.look)
  const next = settingOf(what)?.key?.next
  if (what === 'theme') {
    config.theme = after(THEME_NAMES, config.theme)
    config.look = {}
  } else if (next) config.look[what] = next(look)
  else return
  await saveConfig($, config)
}

// What the terminal draws for a plain Button with a hotkey: `t: theme default`.
const keyWidth = (key: { hotkey?: string; label: string }): number =>
  (key.hotkey ? columnsOf(key.hotkey) + 2 : 0) + columnsOf(key.label)

// The one command that gives this look: for sharing it, or keeping a copy.
const lookCommand = ({ theme, look }: Config): string =>
  ['/usage-line theme', theme, ...Object.entries(look).map(([key, value]) => `${key}=${value}`)].join(' ')

// Flips one item in the saved choice and redraws.
async function toggleItem($: EngineInterface, name: Item): Promise<void> {
  const config = await loadConfig($)
  config.shown[name] = !config.shown[name]
  await saveConfig($, config)
}

// Moves one item a place up (-1) or down (+1) in the saved order.
async function moveItem($: EngineInterface, name: Item, delta: number): Promise<void> {
  const config = await loadConfig($)
  const from = config.order.indexOf(name)
  const to = from + delta
  if (from < 0 || to < 0 || to >= config.order.length) return
  config.order.splice(from, 1)
  config.order.splice(to, 0, name)
  await saveConfig($, config)
}

const listing = (config: Config): string =>
  [
    `Usage line items (✓ shown), in row order. /usage-line +item -item toggles, /usage-line order item ... puts items first, /usage-line preset ${PRESET_NAMES.join('|')} applies a layout, /usage-line reset restores defaults.`,
    '',
    ...config.order.map(name => `${config.shown[name] ? '✓' : ' '} ${name.padEnd(13)} ${ITEMS[name].about}`),
    '',
    `Look: ${lookCommand(config)}`,
    'Change it with /usage-line theme <name> or /usage-line set key=value (/usage-line set lists the settings).',
  ].join('\n')

const themeListing = (config: Config): string =>
  [
    'Themes. /usage-line theme <name> [key=value ...] picks one; your own settings are cleared, then any given apply.',
    '',
    ...THEME_NAMES.map(name => `${name === config.theme ? '✓' : ' '} ${name.padEnd(12)} ${THEMES[name]?.about ?? ''}`),
    '',
    `Look: ${lookCommand(config)}`,
  ].join('\n')

const settingsListing = (config: Config): string => {
  const look = resolveLook(config.theme, config.look)
  const now = Object.fromEntries(Object.entries(SETTINGS).map(([key, setting]) => [key, setting.now(look)]))

  return [
    `Settings, over the theme ${config.theme}. /usage-line set key=value ... sets them; key= (empty) goes back to the theme's value.`,
    '',
    ...SETTING_HELP.map(help => {
      const key = help.split('=')[0] ?? ''
      const value = now[key]

      return `${(value === undefined ? '' : `${key}=${value}`).padEnd(16)} ${config.look[key] === undefined ? ' ' : '*'} ${help}`
    }),
    '',
    `Colors: ${(Object.keys(COLOR_KEYS) as ColorKey[]).map(key => `${key}=${look.palette[key] ?? '(default)'}`).join(' ')}`,
    `Labels: ${(Object.keys(LABEL_ITEMS) as LabelItem[]).map(key => `${key}=${look.labelText[key]}`).join(' ')}`,
    '* set by you, over the theme.',
    '',
    `Look: ${lookCommand(config)}`,
  ].join('\n')
}

// Applies `key=value` words to `config.look`; the refused ones, with reasons.
function applyWords(config: Config, words: readonly string[]): string[] {
  const refused: string[] = []
  for (const word of words) {
    const at = word.indexOf('=')
    if (at < 1) {
      refused.push(`${word}: write key=value`)
      continue
    }
    const key = word.slice(0, at)
    const value = word.slice(at + 1)
    if (value === '') {
      delete config.look[key]
      continue
    }
    const reason = applySetting(baseLook(), key, value)
    if (reason) refused.push(`${word}: ${reason}`)
    else config.look[key] = value
  }

  return refused
}

// ---------------------------------------------------------------------------
// Drawing the row. The render reads what the shown items need (`readFacts`),
// then each item draws itself from those facts (`DRAW`), in the saved order.
// Adding an item is its entry in ITEMS, its draw here, and a read in
// `readFacts` if it needs one.

type Usage = Awaited<ReturnType<EngineInterface['session']['usage']>>
type Agents = Awaited<ReturnType<typeof activeAgents>>

// What the shown items are drawn from: read once per drawing.
type Facts = {
  usage: Usage
  now: number
  activity: Snapshot
  git?: Git
  compaction?: Compaction
  sandbox?: string
  modelId?: string
  effortLevel?: string
  root?: string
  sessionId?: string
  turns?: number
  version?: string
  agents: Agents
}

// Reads what the shown items need, and nothing for hidden ones.
async function readFacts(
  $: EngineInterface, shown: Shown, activity: Snapshot, git: Git | undefined, compaction: Compaction | undefined,
): Promise<Facts> {
  const [usage, now] = await Promise.all([$.session.usage(), $.clock.now()])
  const facts: Facts = { usage, now, activity, git, compaction, agents: [] }
  if (shown.sandbox) facts.sandbox = (await $.env.get('SANDBOX_VM_ID')) ?? (await $.env.get('HOSTNAME'))
  if (shown.model) facts.modelId = await $.session.model()
  if (shown.effort) facts.effortLevel = activity.effort ?? (await settingsEffort($))
  if (shown.project) facts.root = await $.session.root()
  if (shown.session) facts.sessionId = await $.session.id()
  if (shown.turns) facts.turns = await $.session.turns()
  if (shown.version) facts.version = (await $.session.version()).version
  if (shown.agents) facts.agents = await activeAgents($)

  return facts
}

// The look's way of drawing: colors, bars, the bar items, joined pieces.
type Paint = ReturnType<typeof paint>

function paint(Text: ElementConstructor<TextProps>, look: Look, now: number) {
  const ascii = look.glyphs === 'ascii'
  // A palette color, or none when colors are off.
  const hue = (key: ColorKey): string | undefined => (look.colors ? look.palette[key] : undefined)
  const tone = (percent: number, key: ColorKey): string | undefined =>
    percent >= look.alert ? hue('alert') : percent >= look.warn ? hue('warn') : hue(key)
  // Quiet text: the muted color if one is set, else dim.
  const quiet = hue('muted')
  const mutedProps = quiet ? { color: quiet } : { dimColor: true }
  const colored = (key: ColorKey, value: string) => <Text color={hue(key)}>{value}</Text>
  const muted = (value: string) => <Text {...mutedProps}>{value}</Text>
  const between = separator(look)
  const joined = (pieces: JSX.Element[]) => (
    <Text>{pieces.map((piece, i) => <Text>{i > 0 && <Text {...mutedProps}>{between}</Text>}{piece}</Text>)}</Text>
  )

  // A bar: `percent` (0 to 100) of `look.width` cells, in the look's style.
  // `marker`, a second percentage, adds a cell there: the auto-compact
  // point on the context bar.
  type Cell = { ch: string; fg?: string; bg?: string }
  const meter = (percent: number, color: string | undefined, marker?: number): JSX.Element | undefined => {
    if (look.bar === 'none') return undefined
    const width = look.width
    const p = Math.min(100, Math.max(0, percent))
    // Any use at all fills a cell, so 3% never reads as empty.
    const filled = p > 0 ? Math.max(1, Math.round((p / 100) * width)) : 0
    const track = hue('track')
    const painted = Boolean(color && track)
    const glyphs: Record<string, [string, string]> = { blocks: ['▰', '▱'], dots: ['●', '○'], full: ['█', '░'], ascii: ['#', '-'] }
    let cells: Cell[]
    if (look.bar === 'smooth') {
      const eighths = p > 0 ? Math.max(1, Math.round((p / 100) * width * 8)) : 0
      const whole = Math.floor(eighths / 8)
      const part = EIGHTHS[eighths % 8] ?? ''
      cells = Array.from({ length: width }, (_, i): Cell =>
        i < whole ? { ch: '█', fg: color, bg: track }
          : i === whole && part ? { ch: part, fg: color, bg: track }
          : { ch: painted ? ' ' : '░', bg: track })
    } else if (look.bar === 'solid' && painted) {
      cells = Array.from({ length: width }, (_, i): Cell => ({ ch: ' ', bg: i < filled ? color : track }))
    } else {
      // Solid with no colors falls back to full blocks.
      const [fill, blank] = glyphs[look.bar] ?? glyphs.full as [string, string]
      cells = Array.from({ length: width }, (_, i): Cell => ({ ch: i < filled ? fill : blank, fg: color }))
    }
    if (marker !== undefined) {
      const at = Math.min(width - 1, Math.max(1, Math.round((Math.min(100, marker) / 100) * width)))
      const behind = look.bar === 'solid' && painted ? cells[at - 1]?.bg : look.bar === 'smooth' ? track : undefined
      cells.splice(at, 0, { ch: ascii || look.bar === 'ascii' ? '|' : '┃', fg: hue('compact') ?? color, bg: behind })
    }
    // Runs of one style become one Text.
    const runs: Cell[] = []
    for (const cell of cells) {
      const last = runs[runs.length - 1]
      if (last && last.fg === cell.fg && last.bg === cell.bg) last.ch += cell.ch
      else runs.push({ ...cell })
    }
    const drawn = runs.map(run => <Text color={run.fg} backgroundColor={run.bg}>{run.ch}</Text>)

    return look.bar === 'ascii' ? <Text>[{drawn}]</Text> : <Text>{drawn}</Text>
  }

  // How a projection to the window's end colors a bar: the alert color when
  // it runs out before the reset, the warn color when it ends at alert= or
  // over. Undefined when the pace gives no cause for either.
  const paceColor = (projected: number | undefined): ColorKey | undefined =>
    projected === undefined || look.pace === 'off' ? undefined
      : projected > 100 ? 'alert' : projected >= look.alert ? 'warn' : undefined

  // A bar item: label, bar, number and, by `reset=`, the time to reset.
  const gauge = (
    item: LabelItem, key: ColorKey, percent: number, resetsAt: string | undefined, windowName: string | undefined,
    bar?: { percent: number; marker: number }, projected?: number,
  ) => {
    // The more severe of the level used and the pace.
    const level = percent >= look.alert ? 'alert' : percent >= look.warn ? 'warn' : undefined
    const pace = paceColor(projected)
    const severity = level === 'alert' || pace === 'alert' ? 'alert' : level ?? pace
    const color = severity ? hue(severity) : hue(key)
    const pieces: JSX.Element[] = []
    const label = look.labelText[item]
    if (look.labels !== 'off' && label) {
      pieces.push(
        look.labels === 'dim'
          ? <Text {...mutedProps}>{label}</Text>
          : <Text color={hue('label') ?? hue(key)} bold={look.labels === 'bold'}>{label}</Text>,
      )
    }
    const shownBar = bar ? meter(bar.percent, color, bar.marker) : meter(percent, color)
    if (shownBar) pieces.push(shownBar)
    const number = look.numbers === 'used' ? `${pct(percent)} used`
      : look.numbers === 'left' ? `${pct(100 - percent)} left`
      : look.numbers === 'plain' ? pct(percent) : ''
    if (number) pieces.push(<Text color={color} bold={!look.colors && severity === 'alert'}>{number}</Text>)
    // The projection itself, so the color has a reason and shows without color.
    if (pace && look.pace === 'mark' && projected !== undefined && percent < 100) {
      pieces.push(<Text color={color}>{ascii ? '->' : '→'}{pct(Math.min(projected, 999))}</Text>)
    }
    // Spend has no separate reset item, so its countdown always rides along.
    const inline = look.reset !== 'item' || windowName === undefined
    if (resetsAt && inline) {
      const left = timeLeft(resetsAt, now, look.reset === 'window')
      pieces.push(muted(look.reset === 'window' && windowName ? `(${left} / ${windowName})` : ascii ? `reset ${left}` : `↻${left}`))
    }

    return <Text>{pieces.map((piece, i) => <Text>{i > 0 && ' '}{piece}</Text>)}</Text>
  }

  return { Text, look, now, ascii, hue, tone, colored, muted, mutedProps, joined, gauge }
}

// The context window as the context items count it. With auto-compaction
// short of the whole window, `split` draws the bar over the whole window with
// a marker where compaction runs, and counts the percentage up to that point;
// `compact` draws only up to it.
function contextFigures(usage: Usage, compaction: Compaction | undefined, look: Look) {
  const { percent, tokens, window } = usage.context
  if (percent === undefined) return undefined
  const at = compaction && compaction.at < window && look.context !== 'window' ? compaction.at : undefined
  const used = tokens ?? (percent / 100) * window
  const toCompact = at === undefined ? percent : Math.min(100, (used / at) * 100)
  const split = at !== undefined && look.context === 'split'
    ? { percent: (used / window) * 100, marker: (at / window) * 100 }
    : undefined

  return { at, tokens, window, toCompact, split }
}

// The plan windows: their bar item, limit kind, name, reset item and length.
const WINDOWS = {
  '5h': { kind: 'five_hour', span: '5h', ms: 5 * HOUR_MS },
  weekly: { kind: 'seven_day', span: '7d', ms: 7 * 24 * HOUR_MS },
} as const

// What an item draws from: the look's paint, the facts, and what several
// items share.
type Draw = Paint & {
  facts: Facts
  context: ReturnType<typeof contextFigures>
  // The model and effort as text, for the badge to join.
  model?: string
  effort?: string
  // Until the first reply after a start or reload some items have no figure
  // yet: they show a dash, so a checked item is visibly on.
  dash: string
  marks: { running: string; done: string; current: string; times: string; more: string }
}

// A countdown item: the time to a plan window's reset, unless the look draws
// it inside the window's bar item.
const countdown = (c: Draw, window: keyof typeof WINDOWS) => {
  const limit = findLimit(c.facts.usage.rateLimits, WINDOWS[window].kind)
  if (!limit?.resetsAt || c.look.reset !== 'item') return undefined

  return c.muted(`${c.ascii ? 'reset ' : '↻'}${timeLeft(limit.resetsAt, c.now)}`)
}

const windowGauge = (c: Draw, window: keyof typeof WINDOWS) => {
  const { kind, span, ms } = WINDOWS[window]
  const limit = findLimit(c.facts.usage.rateLimits, kind)
  if (!limit) return undefined
  const projected = projectedUse(limit.percentUsed, limit.resetsAt, ms, c.now)

  return c.gauge(window, window, limit.percentUsed, limit.resetsAt, span, undefined, projected)
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

// Each item's drawing; undefined draws nothing. `tools`, `agents` and
// `todos` draw lines of their own under the row.
const DRAW: Record<Item, (c: Draw) => JSX.Element | undefined> = {
  sandbox: c => (c.facts.sandbox ? c.colored('sandbox', c.facts.sandbox) : undefined),
  model: c => (c.model === undefined ? undefined : c.colored('model', c.look.badge ? `[${c.model}]` : c.model)),
  effort: c => (c.effort === undefined ? undefined : c.colored('model', c.effort)),
  project: c => (c.facts.root === undefined ? undefined : c.colored('git', c.facts.root.split('/').filter(Boolean).pop() ?? c.facts.root)),
  branch: c => {
    const git = c.facts.git
    return git && c.colored(PROTECTED_BRANCHES.includes(git.branch) ? 'warn' : 'git', git.branch)
  },
  changes: c => c.facts.git && c.colored('git', `${c.ascii ? '~' : '±'}${c.facts.git.changes}`),
  unpushed: c => c.facts.git && c.colored('git', `${c.ascii ? '^' : '↑'}${c.facts.git.ahead}`),
  behind: c => c.facts.git && c.colored('git', `${c.ascii ? 'v' : '↓'}${c.facts.git.behind}`),
  conflicts: c => (c.facts.git && c.facts.git.conflicts > 0 ? c.colored('alert', plural(c.facts.git.conflicts, 'conflict')) : undefined),
  session: c => (c.facts.sessionId === undefined ? undefined : c.colored('session', c.facts.sessionId.slice(0, 8))),
  duration: c => c.colored('session', `${c.ascii ? '' : '⏱ '}${span(c.now - c.facts.usage.startedAt)}`),
  turns: c => (c.facts.turns === undefined ? undefined : c.colored('session', plural(c.facts.turns, 'turn'))),
  compactions: c => c.colored('session', plural(c.facts.activity.compactions, 'compaction')),
  context: c => c.context && c.gauge('context', 'context', c.context.toCompact, undefined, 'context', c.context.split),
  left: c => {
    const context = c.context
    if (!context) return undefined
    const { Text } = c
    return (
      <Text color={c.tone(context.toCompact, 'context')}>
        {pct(100 - context.toCompact)} {context.at === undefined ? 'context left' : 'to auto-compact'}
      </Text>
    )
  },
  tokens: c => {
    const context = c.context
    if (!context || context.tokens === undefined) return undefined
    const compaction = c.facts.compaction
    const point = compaction && compaction.at < context.window ? ` (compact ${kilo(compaction.at)})` : ''
    return c.muted(`${kilo(context.tokens)}/${kilo(context.window)} tokens${point}`)
  },
  '5h': c => windowGauge(c, '5h'),
  '5h-reset': c => countdown(c, '5h'),
  weekly: c => windowGauge(c, 'weekly'),
  'weekly-reset': c => countdown(c, 'weekly'),
  spend: c => {
    const spend = findLimit(c.facts.usage.rateLimits, 'spend_limit')
    return spend && c.gauge('spend', 'spend', spend.percentUsed, spend.resetsAt, undefined)
  },
  'last-turn': c => {
    const step = c.facts.activity.lastStep
    const stepIn = step ? step.input + step.cacheRead + step.cacheWrite : 0
    return c.colored('stats', `last ${step ? `${kilo(stepIn)} in / ${kilo(step.output)} out` : c.dash}`)
  },
  cache: c => {
    const step = c.facts.activity.lastStep
    const stepIn = step ? step.input + step.cacheRead + step.cacheWrite : 0
    return c.colored('stats', `cache ${step && stepIn > 0 ? pct((step.cacheRead / stepIn) * 100) : c.dash}`)
  },
  speed: c => {
    const speed = c.facts.activity.lastStep?.speed
    return c.colored('stats', speed === undefined ? `${c.dash} tok/s` : `${Math.round(speed)} tok/s`)
  },
  cost: c => (c.facts.usage.cost ? c.colored('stats', `$${c.facts.usage.cost.usd.toFixed(2)}`) : undefined),
  version: c => (c.facts.version === undefined ? undefined : c.muted(`v${c.facts.version}`)),
  tools: c => {
    const { running, finished } = c.facts.activity
    if (running.length === 0 && finished.size === 0) return undefined
    const { Text, marks } = c
    const calls = running.slice(-MAX_RUNNING).map(run => (
      <Text>
        <Text color={c.hue('activity')}>{marks.running} {run.name}</Text>
        {run.target ? <Text {...c.mutedProps}>: {run.target}</Text> : null}
      </Text>
    ))
    const counts = [...finished].sort((a, b) => b[1] - a[1])
    const past = counts.slice(0, MAX_DONE).map(([name, count]) => c.muted(`${marks.done} ${name}${count > 1 ? ` ${marks.times}${count}` : ''}`))
    const hidden = Math.max(0, running.length - MAX_RUNNING) + Math.max(0, counts.length - MAX_DONE)
    if (hidden > 0) past.push(c.muted(`${marks.more}${hidden} more`))
    return c.joined([...calls, ...past])
  },
  agents: c => {
    const agents = c.facts.agents
    if (agents.length === 0) return undefined
    const { Text, marks } = c
    const pieces = agents.slice(0, MAX_AGENTS).map(agent => (
      <Text>
        <Text color={c.hue('activity')}>{marks.running} {oneLine(agent.type, 24)}</Text>
        <Text {...c.mutedProps}>: {oneLine(agent.label.split('\n')[0] ?? '', 40)} ({elapsed(c.now - agent.startTime)})</Text>
      </Text>
    ))
    if (agents.length > MAX_AGENTS) pieces.push(c.muted(`${marks.more}${agents.length - MAX_AGENTS} more`))
    return c.joined(pieces)
  },
  todos: c => {
    const tasks = c.facts.activity.tasks
    const doneCount = tasks.filter(task => task.status === 'completed').length
    const current = tasks.find(task => task.status === 'in_progress') ?? tasks.find(task => task.status === 'pending')
    if (!current || doneCount === tasks.length) return undefined
    const { Text, marks } = c
    return (
      <Text>
        <Text color={c.hue('activity')}>{marks.current} {oneLine(current.status === 'in_progress' ? current.active ?? current.content : current.content, 60)}</Text>
        <Text {...c.mutedProps}> ({doneCount}/{tasks.length})</Text>
      </Text>
    )
  },
}

// Branches the branch item draws in the warn color: work there is usually
// meant for a branch of its own.
const PROTECTED_BRANCHES = ['main', 'master']

export const register: Register = on => {
  // Whether the checklist band above the prompt is showing.
  let isEditing = false
  // The checklist page on show, and the item the band's selection is on.
  let page = 0
  let focused: Item | undefined
  // The main loop's tool calls, task list, last step's tokens and effort.
  const activity = createActivity()
  // Git, read once a minute and after each turn rather than on every redraw.
  let git: Git | undefined
  // The auto-compact point, read with git rather than on every redraw.
  let compaction: Compaction | undefined
  // Whether the agents line is on, as the last drawing found it, and whether
  // the last look found agents at work, so their line clears once.
  let isAgentsShown = false
  let hadAgents = false

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'usage-line',
      description: 'Choose what the usage row under the prompt shows, and how it looks',
      argumentHint: '[+item -item | order item ... | preset name | theme name | set key=value | reset]',
    })
    ;[git, compaction] = await Promise.all([readGit($), readCompaction($)])
    // Once a minute: refresh git and the auto-compact point, and keep the
    // countdowns and duration current.
    $.clock.every(LINE_REFRESH_MS, () => {
      void Promise.all([readGit($), readCompaction($)]).then(found => {
        ;[git, compaction] = found
        $.ui.invalidate('ui.render')
      })
    })
    // While subagents work, redraw every few seconds for their time and progress.
    $.clock.every(AGENT_REFRESH_MS, () => {
      if (!isAgentsShown) return
      void activeAgents($).then(agents => {
        if (agents.length > 0 || hadAgents) $.ui.invalidate('ui.render')
        hadAgents = agents.length > 0
      })
    })

    return next(e)
  })

  // The main loop's steps and turns feed the activity; subagents' are skipped.
  // Every request states the effort it is sent with, `/effort` changes included.
  // A main-loop step is timed from its first streamed piece to its end, for
  // the output speed.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)
    const isChanged = activity.stepStarted(e.effort)
    await readTaskIds($, activity)
    if (isChanged) $.ui.invalidate('ui.render')

    const stream = next(e)
    let firstAt: number | undefined
    let piece = await stream.next()
    while (!piece.done) {
      firstAt ??= await $.clock.now()
      yield piece.value
      piece = await stream.next()
    }
    const result = piece.value
    const streamedMs = firstAt === undefined ? undefined : (await $.clock.now()) - firstAt
    if (activity.stepAnswered(result, streamedMs)) $.ui.invalidate('ui.render')

    return result
  })

  // A new prompt starts the tools line over.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      activity.turnStarted()
      $.ui.invalidate('ui.render')
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      activity.turnEnded()
      await readTaskIds($, activity)
      $.ui.invalidate('ui.render')
    }

    return next(e)
  })

  // A compaction of the main conversation that ran: not one computed ahead
  // of time, not one refused.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && !('skip' in result)) {
      activity.compacted()
      $.ui.invalidate('ui.render')
    }

    return result
  })

  // The conversation ends (`/clear`, a resume, exit): its activity goes with
  // it. A `/clear` starts the next one in this process with no session.start.
  on('session.end', async ($, e, next) => {
    activity.clear()
    $.ui.invalidate('ui.render')

    return next(e)
  })

  // After each turn, and when a window moves a point: redraw.
  on('session.measure', async ($, e, next) => {
    ;[git, compaction] = await Promise.all([readGit($), readCompaction($)])
    $.ui.invalidate('ui.render')

    return next(e)
  })

  on('command.run', { command: 'usage-line' }, async ($, e) => {
    const words = e.args.trim().split(/\s+/).filter(Boolean)
    let config = await loadConfig($)

    if (words.length === 0) {
      isEditing = true
      page = 0
      $.ui.invalidate('ui.render')

      return { text: 'Usage line checklist is open above the prompt: ctrl+x tab (or a click) to focus it.', isTextDisplayOnly: true }
    }

    const [first = '', ...rest] = words
    const say = (text: string) => ({ text, isTextDisplayOnly: true as const })

    // The look: a theme, single settings over it.
    if (first === 'theme' || first === 'themes') {
      const name = rest[0]
      if (name === undefined) return say(themeListing(config))
      if (!(name in THEMES)) return say(`Unknown theme ${name}.\n\n${themeListing(config)}`)
      config.theme = name
      config.look = {}
      const refused = applyWords(config, rest.slice(1))
      await saveConfig($, config)
      const warning = refused.length > 0 ? `Not set: ${refused.join('; ')}.\n\n` : ''

      return say(`${warning}Theme ${name}. Look: ${lookCommand(config)}`)
    }
    if (first === 'set') {
      if (rest.length === 0) return say(settingsListing(config))
      const refused = applyWords(config, rest)
      await saveConfig($, config)
      const warning = refused.length > 0 ? `Not set: ${refused.join('; ')}.\n\n` : ''

      return say(warning + settingsListing(config))
    }

    const unknown: string[] = []
    const shown = config.shown
    if (words.length === 1 && first === 'reset') {
      config = resetConfig(config)
    } else if (first === 'preset') {
      const preset = presetConfig(rest[0] ?? '', config)
      if (preset) config = preset
      else unknown.push(`${rest[0] ?? '(none)'} (presets: ${PRESET_NAMES.join(', ')})`)
    } else if (first === 'order') {
      // Named items first, in the order given; the rest keep theirs after.
      const named = rest.filter(word => isItem(word) || (unknown.push(word), false)) as Item[]
      config.order = [...new Set([...named, ...config.order])]
    } else {
      for (const word of words) {
        const sign = word[0]
        const name = sign === '+' || sign === '-' ? word.slice(1) : word
        if (!isItem(name)) {
          unknown.push(word)
          continue
        }
        // A bare name flips the item; + and - set it.
        shown[name] = sign === '+' ? true : sign === '-' ? false : !shown[name]
      }
    }

    await saveConfig($, config)
    const warning = unknown.length > 0 ? `Unknown: ${unknown.join(' ')}. Items: ${ITEM_NAMES.join(', ')}.\n\n` : ''

    return say(warning + listing(config))
  })

  // Track the selected checklist item, for the move shortcuts.
  on('ui.focus', { component: 'AbovePrompt' }, async ($, e, next) => {
    const name = e.element?.startsWith('item-') ? e.element.slice(5) : undefined
    if (name !== undefined && isItem(name)) focused = name

    return next(e)
  })

  // The checklist `/usage-line` opens in the band directly above the prompt:
  // one checkbox per item and a key per look setting, saved at once, so the
  // row under the prompt previews each change. The person focuses the band
  // (ctrl+x tab or a click); a mod cannot hand it the keyboard.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!isEditing || e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const config = await loadConfig($)
    const { shown, order } = config
    const look = resolveLook(config.theme, config.look)
    const width = Math.max(...ITEM_NAMES.map(name => name.length)) + 2
    const itemLabel = (name: Item) => `${shown[name] ? '[x]' : '[ ]'} ${name.padEnd(width)}${ITEMS[name].about}`
    // A key per setting the table gives one, on its row; the theme leads Look.
    const keysOf = (row: 'Look' | 'Model') => Object.entries(SETTINGS).flatMap(([what, setting]) =>
      setting.key?.row === row ? [{ what, hotkey: setting.key.hotkey, label: `${what} ${setting.now(look)}` }] : [])
    const lookKeys = [{ what: 'theme', hotkey: 't', label: `theme ${config.theme}` }, ...keysOf('Look')]
    const itemKeys = keysOf('Model')
    const hint = 'ctrl+x tab focus first · ↑↓ select · enter toggle · ctrl+↑↓ move the selected item'
    // A band taller than its room scrolls, and then the arrows scroll it
    // instead of moving the selection. So the list is cut into pages that
    // fit under the head (title, presets, look and model keys, key hint), each
    // part and item as many rows as it wraps to at this width, one row kept
    // for the band. The width leaves out the padding and the band's `[-]`.
    const columns = Math.max(20, e.props.bodyColumns - 6)
    // The title row: its keys, measured and drawn from this one list. The
    // page keys show only with more than one page, but are always counted:
    // at worst a row too many.
    const titleKeys = [
      { key: 'next', hotkey: 'n', label: 'next page', isPaging: true, onPress: () => turnPage(1) },
      { key: 'prev', hotkey: 'p', label: 'previous page', isPaging: true, onPress: () => turnPage(-1) },
      { key: 'move-up', action: 'app:diffFileListUp', label: 'ctrl+↑ move up', onPress: () => move(-1) },
      { key: 'move-down', action: 'app:diffFileListDown', label: 'ctrl+↓ move down', onPress: () => move(1) },
      { key: 'reset', hotkey: 'r', label: 'reset', onPress: async () => saveConfig($, resetConfig(await loadConfig($))) },
      { key: 'done', hotkey: 'd', label: 'done', onPress: () => done() },
    ]
    const title = 'Configure usage line'
    // The page label at its widest: there are never more pages than items.
    const widestPage = `page ${order.length}/${order.length}`
    const headRows = wrappedRows([columnsOf(title), columnsOf(widestPage), ...titleKeys.map(keyWidth)], columns, 2) +
      wrappedRows(['Presets'.length, ...PRESET_NAMES.map((name, i) => keyWidth({ hotkey: String(i + 1), label: name }))], columns, 2) +
      wrappedRows(['Look'.length, ...lookKeys.map(keyWidth)], columns, 2) +
      wrappedRows(['Model'.length, ...itemKeys.map(keyWidth)], columns, 2) +
      rows(hint, columns)
    const budget = Math.max(3, e.props.maxRows - headRows - 1)
    const paginate = (items: readonly Item[]): Item[][] => {
      const pages: Item[][] = [[]]
      let used = 0
      for (const name of items) {
        const need = rows(itemLabel(name), columns)
        const last = pages[pages.length - 1] as Item[]
        if (last.length > 0 && used + need > budget) {
          pages.push([name])
          used = need
        } else {
          last.push(name)
          used += need
        }
      }
      return pages
    }
    const pages = paginate(order)
    const pageCount = pages.length
    page = Math.min(page, pageCount - 1)
    const onPage = pages[page] ?? []
    const turnPage = (delta: number) => {
      page = (page + delta + pageCount) % pageCount
      $.ui.invalidate('ui.render')
    }
    // ctrl+↑ / ctrl+↓ move the selected item: the two Buttons below borrow the
    // diff view's file-list actions, which keybindings.json binds to those
    // chords. A move across a page edge follows the item to its new page.
    const move = async (delta: number) => {
      const name = focused ?? onPage[0]
      if (!name) return
      await moveItem($, name, delta)
      page = Math.max(0, paginate((await loadConfig($)).order).findIndex(one => one.includes(name)))
      $.ui.invalidate('ui.render')
      await $.ui.focus({ requestId: e.requestId, key: `item-${name}` }).catch(() => undefined)
    }
    const done = () => {
      isEditing = false
      $.ui.invalidate('ui.render')
    }

    return (
      <Box flexDirection="column" paddingX={1}>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text bold>{title}</Text>
          {pageCount > 1 && <Text dimColor>page {page + 1}/{pageCount}</Text>}
          {titleKeys.filter(one => pageCount > 1 || !one.isPaging).map(one => (
            <Button
              key={one.key}
              plain
              dimColor={one.action ? true : undefined}
              hotkey={one.hotkey}
              action={one.action}
              label={one.label}
              onPress={one.onPress}
            />
          ))}
        </Box>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text dimColor>Presets</Text>
          {PRESET_NAMES.map((name, i) => (
            <Button key={`preset-${name}`} plain hotkey={String(i + 1)} label={name} onPress={() => applyPreset($, name)} />
          ))}
        </Box>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text dimColor>Look</Text>
          {lookKeys.map(one => (
            <Button key={`look-${one.what}`} plain hotkey={one.hotkey} label={one.label} onPress={() => cycleLook($, one.what)} />
          ))}
        </Box>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text dimColor>Model</Text>
          {itemKeys.map(one => (
            <Button key={`look-${one.what}`} plain hotkey={one.hotkey} label={one.label} onPress={() => cycleLook($, one.what)} />
          ))}
        </Box>
        <Text dimColor>
          <Text bold>ctrl+x tab</Text> focus first · <Text bold>↑↓</Text> select · <Text bold>enter</Text> toggle · <Text bold>ctrl+↑↓</Text> move the selected item
        </Text>
        {onPage.map((name, i) => (
          <Button
            key={`item-${name}`}
            plain
            autoFocus={i === 0 ? true : undefined}
            label={itemLabel(name)}
            onPress={() => toggleItem($, name)}
          />
        ))}
      </Box>
    )
  })

  // The status line row sits under the prompt and above the hint line, drawn
  // in the saved look. A bar turns the warn color from warn= and the alert
  // color from alert=. A statusLine command's own output, if it prints any,
  // stays above it.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const { Box, Text } = $.ui.resolve(e)
    const config = await loadConfig($)
    const { shown, order } = config
    const look = resolveLook(config.theme, config.look)
    isAgentsShown = shown.agents
    const facts = await readFacts($, shown, activity.snapshot(), git, compaction)
    const drawing = paint(Text, look, facts.now)
    // Model and effort are kept as text too: with badge=on they join into
    // one `[Opus 5.5 ◑ high]` item when they sit next to each other.
    const c: Draw = {
      ...drawing,
      facts,
      context: contextFigures(facts.usage, facts.compaction, look),
      model: facts.modelId === undefined ? undefined : look.model === 'id' ? facts.modelId : modelName(facts.modelId),
      effort: facts.effortLevel ? effortText(facts.effortLevel, look) : undefined,
      dash: drawing.ascii ? '-' : '—',
      marks: drawing.ascii
        ? { running: '*', done: '+', current: '>', times: 'x', more: '+' }
        : { running: '◐', done: '✓', current: '▸', times: '×', more: '+' },
    }
    const segments = new Map<Item, JSX.Element>()
    const lines = new Map<Item, JSX.Element>()
    for (const name of order) {
      const element = shown[name] ? DRAW[name](c) : undefined
      if (element) (ACTIVITY_ITEMS.includes(name) ? lines : segments).set(name, element)
    }
    const { colored, joined } = drawing

    const drawn = order.filter(name => segments.has(name))
    // The badge: an effort drawn right after the model joins it.
    const at = drawn.indexOf('model')
    if (look.badge && c.model !== undefined && c.effort !== undefined && at >= 0 && drawn[at + 1] === 'effort') {
      segments.set('model', colored('model', `[${c.model} ${c.effort}]`))
      drawn.splice(at + 1, 1)
    }
    const parts = drawn.map(name => segments.get(name) as JSX.Element)
    // What is beneath (a statusLine command's output, another mod's drawing)
    // stays, above the row. With neither, the engine's own drawing is an
    // empty row, which would stand as a blank line: it is left out.
    const drawnBeneath = await next(e)
    const beneath = e.props.text || plainText(drawnBeneath) !== '' ? drawnBeneath : null
    if (parts.length === 0 && lines.size === 0) return drawnBeneath
    const row = parts.length > 0 ? <Box>{joined(parts)}</Box> : null
    // The room the status line has goes to what is beneath, then the row as
    // the rows it wraps to, then the activity lines in order. `columns` is
    // the width the status line's text wraps at.
    const width = Math.max(1, e.props.columns)
    const used = (e.props.text ? rows(e.props.text, width) : drawnRows(beneath, width)) + drawnRows(row, width)
    const room = Math.max(0, e.props.maxRows - used)
    const below = order.filter(name => lines.has(name)).slice(0, room).map(name => <Box>{lines.get(name)}</Box>)

    return (
      <Box flexDirection="column">
        {beneath}
        {row}
        {below}
      </Box>
    )
  })
}
