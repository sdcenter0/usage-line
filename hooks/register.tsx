import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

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
  branch: { isOn: false, about: 'git branch' },
  changes: { isOn: false, about: 'uncommitted files, e.g. ±7 (git repos only)' },
  unpushed: { isOn: false, about: 'commits not pushed, e.g. ↑2 (git repos only)' },
  session: { isOn: false, about: 'short session id' },
  duration: { isOn: false, about: 'how long the session has run' },
  turns: { isOn: false, about: 'turns so far' },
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
      'sandbox', 'branch', 'changes', 'unpushed', 'model', 'effort', 'context', 'tokens', '5h', '5h-reset', 'weekly', 'weekly-reset',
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
  git: 'project, branch, changes, unpushed',
  session: 'session, duration, turns',
  context: 'context bar and number',
  '5h': '5-hour bar and number',
  weekly: 'weekly bar and number',
  spend: 'spend bar and number',
  stats: 'last-turn, cache, cost',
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

const oneOf = <T extends string>(list: readonly T[], value: string): T | undefined =>
  list.find(one => one === value)

const SWITCHES: Record<string, boolean> = { on: true, off: false, true: true, false: false, yes: true, no: false }

// The settings `/usage-line set` takes, for its help text.
const SETTING_HELP = [
  `bar=${BARS.join('|')}`,
  `width=1-40`,
  `sep=${SEPARATOR_NAMES.join('|')}|<text>`,
  `labels=${LABELS.join('|')}`,
  `numbers=${NUMBERS.join('|')}`,
  `reset=${RESETS.join('|')}`,
  `context=${CONTEXTS.join('|')}`,
  `glyphs=${GLYPHS.join('|')}`,
  `model=${MODELS.join('|')}`,
  `effort=${EFFORTS.join('|')}`,
  'badge=on|off',
  `pace=${PACES.join('|')}`,
  'colors=on|off',
  'warn=0-100',
  'alert=0-100',
  `color.<${Object.keys(COLOR_KEYS).join('|')}>=#hex|name`,
  `label.<${Object.keys(LABEL_ITEMS).join('|')}>=<text> (_ for a space)`,
]

// Sets one setting on `look`; the reason it is refused, or undefined.
function applySetting(look: Look, key: string, value: string): string | undefined {
  const percent = Number(value)
  switch (key) {
    case 'bar': {
      const bar = oneOf(BARS, value)
      if (!bar) return `bar takes ${BARS.join(', ')}`
      look.bar = bar
      return undefined
    }
    case 'width': {
      const width = Number(value)
      if (!Number.isInteger(width) || width < 1 || width > 40) return 'width takes a whole number from 1 to 40'
      look.width = width
      return undefined
    }
    case 'sep':
      if (value === '' || value.length > 8) return 'sep takes a name or up to 8 characters'
      look.sep = value
      return undefined
    case 'labels': {
      const labels = oneOf(LABELS, value)
      if (!labels) return `labels takes ${LABELS.join(', ')}`
      look.labels = labels
      return undefined
    }
    case 'numbers': {
      const numbers = oneOf(NUMBERS, value)
      if (!numbers) return `numbers takes ${NUMBERS.join(', ')}`
      look.numbers = numbers
      return undefined
    }
    case 'context': {
      const context = oneOf(CONTEXTS, value)
      if (!context) return `context takes ${CONTEXTS.join(', ')}`
      look.context = context
      return undefined
    }
    case 'reset': {
      const reset = oneOf(RESETS, value)
      if (!reset) return `reset takes ${RESETS.join(', ')}`
      look.reset = reset
      return undefined
    }
    case 'glyphs': {
      const glyphs = oneOf(GLYPHS, value)
      if (!glyphs) return `glyphs takes ${GLYPHS.join(', ')}`
      look.glyphs = glyphs
      return undefined
    }
    case 'model': {
      const model = oneOf(MODELS, value)
      if (!model) return `model takes ${MODELS.join(', ')}`
      look.model = model
      return undefined
    }
    case 'effort': {
      const effort = oneOf(EFFORTS, value)
      if (!effort) return `effort takes ${EFFORTS.join(', ')}`
      look.effort = effort
      return undefined
    }
    case 'pace': {
      const pace = oneOf(PACES, value)
      if (!pace) return `pace takes ${PACES.join(', ')}`
      look.pace = pace
      return undefined
    }
    case 'colors':
    case 'badge':
      if (!(value in SWITCHES)) return `${key} takes on or off`
      look[key] = SWITCHES[value] as boolean
      return undefined
    case 'warn':
    case 'alert':
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) return `${key} takes a number from 0 to 100`
      look[key] = percent
      return undefined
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

// The next value after `current` in `list`, wrapping round.
const after = <T,>(list: readonly T[], current: T): T =>
  list[(list.indexOf(current) + 1) % list.length] as T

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

type Git = { branch: string; changes: number; ahead: number }

// Branch, uncommitted files and unpushed commits in one `git status` call;
// undefined outside a git working copy.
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

  return { branch, changes: files.length, ahead }
}

// ---------------------------------------------------------------------------
// Activity: what the main loop's tools, its subagents and its task list are
// doing. Tools come from each step's response, so nothing hooks a tool call;
// agents from `$.agent.list()`; tasks from the task tools' calls.

const AGENT_REFRESH_MS = 5_000
// Shown on the tools line: the running calls, then the most used finished ones.
const MAX_RUNNING = 2
const MAX_DONE = 3
const MAX_AGENTS = 2

type ToolRun = { name: string; target: string }
// A task: `id` is the task tools' own, absent on a `TodoWrite` list's.
// `isNew` marks one `TaskCreate` asked for whose result is not read yet.
type Task = { id?: string; content: string; active?: string; status: string; isNew?: boolean }

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined

// One line of model-written text, fit for the row: control characters out,
// whitespace folded, cut to `max` characters.
const oneLine = (value: string, max: number): string => {
  const flat = value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim()

  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

const baseName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path

// A tool as the row names it (`mcp__server__tool` is `tool`), and what it works
// on: a file name, a command, a pattern, a host.
function toolRun(name: string, input: unknown): ToolRun {
  const args = record(input)
  const shown = /^mcp__.+__.+$/.test(name) ? name.split('__').pop() ?? name : name
  const path = text(args.file_path) ?? text(args.notebook_path)
  const url = text(args.url)
  let host: string | undefined
  try {
    host = url ? new URL(url).host : undefined
  } catch {
    host = undefined
  }
  const target = path ? baseName(path)
    : text(args.command) ?? text(args.pattern) ?? host ?? text(args.query) ?? text(args.description) ?? ''

  return { name: shown, target: oneLine(target, 24) }
}

// Applies a task tool's call to the list: `TodoWrite` carries the whole list,
// `TaskCreate` adds one (its id comes with its result, see `readTaskIds`),
// `TaskUpdate` changes one by id.
function applyTaskCall(tasks: Task[], name: string, input: unknown): Task[] {
  const args = record(input)
  if (name === 'TodoWrite' && Array.isArray(args.todos)) {
    return args.todos.map((todo): Task => {
      const one = record(todo)
      return { content: text(one.content) ?? '', active: text(one.activeForm), status: text(one.status) ?? 'pending' }
    })
  }
  if (name === 'TaskCreate') {
    const subject = text(args.subject)
    return subject ? [...tasks, { content: subject, active: text(args.activeForm), status: 'pending', isNew: true }] : tasks
  }
  if (name === 'TaskUpdate') {
    const id = String(args.taskId ?? '')
    return tasks.flatMap(task => {
      if (task.id !== id) return [task]
      if (args.status === 'deleted') return []
      return [{
        ...task,
        status: text(args.status) ?? task.status,
        content: text(args.subject) ?? task.content,
        active: text(args.activeForm) ?? task.active,
      }]
    })
  }

  return tasks
}

const TASK_CREATED = /^Task #(\d+) created successfully/

// Gives tasks created by the last step their ids, from its `TaskCreate`
// results: the subject the call gave, and the id its result names. A create
// with no such result (refused, failed) made no task, so it is dropped.
async function readTaskIds($: EngineInterface, tasks: Task[]): Promise<Task[]> {
  const messages = await $.session.messages({ as: 'api', last: 4 }).catch(() => [])
  const subjects = new Map<string, string>()
  const ids = new Map<string, string>()
  for (const message of Array.isArray(messages) ? messages : []) {
    for (const block of message.content ?? []) {
      const one = record(block)
      if (one.type === 'tool_use' && one.name === 'TaskCreate') {
        const subject = text(record(one.input).subject)
        if (subject && typeof one.id === 'string') subjects.set(one.id, subject)
      }
      if (one.type === 'tool_result' && typeof one.tool_use_id === 'string') {
        const body = typeof one.content === 'string'
          ? one.content
          : Array.isArray(one.content) ? one.content.map(part => text(record(part).text) ?? '').join('') : ''
        const id = TASK_CREATED.exec(body)?.[1]
        const subject = subjects.get(one.tool_use_id)
        if (id && subject) ids.set(subject, id)
      }
    }
  }

  return tasks.flatMap(task => {
    if (!task.isNew) return [task]
    const id = ids.get(task.content)

    return id === undefined ? [] : [{ id, content: task.content, active: task.active, status: task.status }]
  })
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

// The text a drawing shows, all its pieces joined.
const plainText = (node: unknown): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(plainText).join('')
  const element = record(node)

  return element.children === undefined ? text(record(element.props).label) ?? '' : plainText(element.children)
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
type LookKey = 'theme' | 'bar' | 'sep' | 'width' | 'reset' | 'numbers' | 'labels' | 'colors' | 'model' | 'effort' | 'badge' | 'pace'

async function cycleLook($: EngineInterface, what: LookKey): Promise<void> {
  const config = await loadConfig($)
  const look = resolveLook(config.theme, config.look)
  if (what === 'theme') {
    config.theme = after(THEME_NAMES, config.theme)
    config.look = {}
  } else if (what === 'bar') config.look.bar = after(BARS, look.bar)
  else if (what === 'sep') config.look.sep = after(SEPARATOR_NAMES, SEPARATOR_NAMES.includes(look.sep) ? look.sep : 'space')
  else if (what === 'width') config.look.width = String(after(WIDTHS, WIDTHS.find(one => one >= look.width) ?? 20))
  else if (what === 'reset') config.look.reset = after(RESETS, look.reset)
  else if (what === 'numbers') config.look.numbers = after(NUMBERS, look.numbers)
  else if (what === 'labels') config.look.labels = after(LABELS, look.labels)
  else if (what === 'model') config.look.model = after(MODELS, look.model)
  else if (what === 'effort') config.look.effort = after(EFFORTS, look.effort)
  else if (what === 'pace') config.look.pace = after(PACES, look.pace)
  else if (what === 'badge') config.look.badge = look.badge ? 'off' : 'on'
  else config.look.colors = look.colors ? 'off' : 'on'
  await saveConfig($, config)
}

// How many rows a wrapping row of pieces `widths` wide takes in `columns`,
// with `gap` columns between pieces.
const wrappedRows = (widths: readonly number[], columns: number, gap: number): number => {
  let rows = 1
  let used = 0
  for (const width of widths) {
    const need = used === 0 ? width : used + gap + width
    if (need > columns && used > 0) {
      rows++
      used = width
    } else used = need
  }

  return rows
}

// What the terminal draws for a plain Button with a hotkey: `t: theme default`.
const keyWidth = (key: { hotkey?: string; label: string }): number =>
  (key.hotkey ? key.hotkey.length + 2 : 0) + key.label.length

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
  const now: Record<string, string> = {
    bar: look.bar, width: String(look.width), sep: look.sep, labels: look.labels, numbers: look.numbers,
    reset: look.reset, context: look.context, glyphs: look.glyphs, model: look.model, effort: look.effort, badge: look.badge ? 'on' : 'off',
    pace: look.pace, colors: look.colors ? 'on' : 'off', warn: String(look.warn), alert: String(look.alert),
  }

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

export const register: Register = on => {
  // Whether the checklist band above the prompt is showing.
  let isEditing = false
  // The checklist page on show, and the item the band's selection is on.
  let page = 0
  let focused: Item | undefined
  // The effort the main loop's last request carried (`turn.step`).
  let lastEffort: string | undefined
  // The main loop's last answered request: tokens in and out, cache reads.
  let lastStep: { input: number; output: number; cacheRead: number; cacheWrite: number } | undefined
  // Git, read once a minute and after each turn rather than on every redraw.
  let git: Git | undefined
  // The auto-compact point, read with git rather than on every redraw.
  let compaction: Compaction | undefined
  // The main loop's tool calls this turn: those its last step asked for, still
  // running, and how many of each finished.
  let running: ToolRun[] = []
  const finished = new Map<string, number>()
  // The task list as the task tools' calls left it.
  let tasks: Task[] = []
  // Whether the agents line is on, as the last drawing found it, and whether
  // the last look found agents at work, so their line clears once.
  let isAgentsShown = false
  let hadAgents = false
  // Whether the last step called TaskCreate, whose ids come with its results.
  let isCreating = false
  // The calls of the last step are done once the next step starts or the turn ends.
  const finishTools = () => {
    for (const run of running) finished.set(run.name, (finished.get(run.name) ?? 0) + 1)
    running = []
  }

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

  // Every main-loop request states the effort it is sent with, `/effort`
  // changes included: remember it for the row.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined && e.effort !== undefined && String(e.effort) !== lastEffort) {
      lastEffort = String(e.effort)
      $.ui.invalidate('ui.render')
    }
    // A main-loop step carries the results of the last one's calls: those ran.
    if (e.agentId === undefined && (running.length > 0 || isCreating)) {
      finishTools()
      if (isCreating) tasks = await readTaskIds($, tasks)
      isCreating = false
      $.ui.invalidate('ui.render')
    }

    const result = yield* next(e)
    if (e.agentId === undefined && result.toolUses.length > 0) {
      running = result.toolUses.map(use => toolRun(use.name, use.input))
      for (const use of result.toolUses) tasks = applyTaskCall(tasks, use.name, use.input)
      isCreating = result.toolUses.some(use => use.name === 'TaskCreate')
      $.ui.invalidate('ui.render')
    }
    if (e.agentId === undefined && result.usage) {
      const used = result.usage
      lastStep = {
        input: used.input_tokens,
        output: used.output_tokens,
        cacheRead: used.cache_read_input_tokens ?? 0,
        cacheWrite: used.cache_creation_input_tokens ?? 0,
      }
      $.ui.invalidate('ui.render')
    }

    return result
  })

  // A new prompt starts the tools line over.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      running = []
      finished.clear()
      $.ui.invalidate('ui.render')
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      finishTools()
      if (isCreating) tasks = await readTaskIds($, tasks)
      isCreating = false
      $.ui.invalidate('ui.render')
    }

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
    const lookKeys = [
      { what: 'theme', hotkey: 't', label: `theme ${config.theme}` },
      { what: 'bar', hotkey: 'b', label: `bar ${look.bar}` },
      { what: 'width', hotkey: 'w', label: `width ${look.width}` },
      { what: 'sep', hotkey: 's', label: `sep ${look.sep}` },
      { what: 'numbers', hotkey: 'u', label: `numbers ${look.numbers}` },
      { what: 'reset', hotkey: 'c', label: `reset ${look.reset}` },
      { what: 'labels', hotkey: 'l', label: `labels ${look.labels}` },
      { what: 'colors', hotkey: 'o', label: `colors ${look.colors ? 'on' : 'off'}` },
    ] as const
    const itemKeys = [
      { what: 'model', hotkey: 'm', label: `model ${look.model}` },
      { what: 'effort', hotkey: 'e', label: `effort ${look.effort}` },
      { what: 'badge', hotkey: 'g', label: `badge ${look.badge ? 'on' : 'off'}` },
      { what: 'pace', hotkey: 'a', label: `pace ${look.pace}` },
    ] as const
    const hint = 'ctrl+x tab focus first · ↑↓ select · enter toggle · ctrl+↑↓ move the selected item'
    // A band taller than its room scrolls, and then the arrows scroll it
    // instead of moving the selection. So the list is cut into pages that
    // fit under the head (title, presets, look and model keys, key hint), each
    // part and item as many rows as it wraps to at this width, one row kept
    // for the band. The width leaves out the padding and the band's `[-]`.
    const columns = Math.max(20, e.props.bodyColumns - 6)
    // The title row counts the page keys, which show only with more than one
    // page: at worst a row too many.
    const titleKeys = [
      { label: 'Configure usage line' }, { label: 'page 1/9' }, { hotkey: 'n', label: 'next page' }, { hotkey: 'p', label: 'previous page' },
      { label: 'ctrl+↑ move up' }, { label: 'ctrl+↓ move down' }, { hotkey: 'r', label: 'reset' }, { hotkey: 'd', label: 'done' },
    ]
    const headRows = wrappedRows(titleKeys.map(keyWidth), columns, 2) +
      wrappedRows(['Presets'.length, ...PRESET_NAMES.map((name, i) => keyWidth({ hotkey: String(i + 1), label: name }))], columns, 2) +
      wrappedRows(['Look'.length, ...lookKeys.map(keyWidth)], columns, 2) +
      wrappedRows(['Model'.length, ...itemKeys.map(keyWidth)], columns, 2) +
      Math.ceil(hint.length / columns)
    const budget = Math.max(3, e.props.maxRows - headRows - 1)
    const paginate = (items: readonly Item[]): Item[][] => {
      const pages: Item[][] = [[]]
      let rows = 0
      for (const name of items) {
        const need = Math.ceil(itemLabel(name).length / columns)
        const last = pages[pages.length - 1] as Item[]
        if (last.length > 0 && rows + need > budget) {
          pages.push([name])
          rows = need
        } else {
          last.push(name)
          rows += need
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
          <Text bold>Configure usage line</Text>
          {pageCount > 1 && <Text dimColor>page {page + 1}/{pageCount}</Text>}
          {pageCount > 1 && <Button key="next" plain hotkey="n" label="next page" onPress={() => turnPage(1)} />}
          {pageCount > 1 && <Button key="prev" plain hotkey="p" label="previous page" onPress={() => turnPage(-1)} />}
          <Button key="move-up" plain dimColor action="app:diffFileListUp" label="ctrl+↑ move up" onPress={() => move(-1)} />
          <Button key="move-down" plain dimColor action="app:diffFileListDown" label="ctrl+↓ move down" onPress={() => move(1)} />
          <Button key="reset" plain hotkey="r" label="reset" onPress={async () => saveConfig($, resetConfig(await loadConfig($)))} />
          <Button key="done" plain hotkey="d" label="done" onPress={done} />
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
    const usage = await $.session.usage()
    const now = await $.clock.now()
    const ascii = look.glyphs === 'ascii'
    const segments = new Map<Item, JSX.Element>()
    const add = (item: Item, element: JSX.Element) => segments.set(item, element)

    // A palette color, or none when colors are off.
    const hue = (key: ColorKey): string | undefined => (look.colors ? look.palette[key] : undefined)
    const tone = (percent: number, key: ColorKey): string | undefined =>
      percent >= look.alert ? hue('alert') : percent >= look.warn ? hue('warn') : hue(key)
    // Quiet text: the muted color if one is set, else dim.
    const quiet = hue('muted')
    const mutedProps = quiet ? { color: quiet } : { dimColor: true }
    const colored = (key: ColorKey, text: string) => <Text color={hue(key)}>{text}</Text>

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

    // A bar item: label, bar, number and, by `reset=`, the time to reset.
    // How a projection to the window's end colors a bar: the alert color when
    // it runs out before the reset, the warn color when it ends at alert= or
    // over. Undefined when the pace gives no cause for either.
    const paceColor = (projected: number | undefined): ColorKey | undefined =>
      projected === undefined || look.pace === 'off' ? undefined
        : projected > 100 ? 'alert' : projected >= look.alert ? 'warn' : undefined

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
        pieces.push(
          <Text {...mutedProps}>
            {look.reset === 'window' && windowName ? `(${left} / ${windowName})` : ascii ? `reset ${left}` : `↻${left}`}
          </Text>,
        )
      }

      return <Text>{pieces.map((piece, i) => <Text>{i > 0 && ' '}{piece}</Text>)}</Text>
    }

    if (shown.sandbox) {
      const sandbox = (await $.env.get('SANDBOX_VM_ID')) ?? (await $.env.get('HOSTNAME'))
      if (sandbox) add('sandbox', colored('sandbox', sandbox))
    }
    // Model and effort are kept as text too: with badge=on they join into
    // one `[Opus 5.5 ◑ high]` item when they sit next to each other.
    let model: string | undefined
    let effort: string | undefined
    if (shown.model) {
      const id = await $.session.model()
      model = look.model === 'id' ? id : modelName(id)
      add('model', colored('model', look.badge ? `[${model}]` : model))
    }
    if (shown.effort) {
      const level = lastEffort ?? (await settingsEffort($))
      if (level) {
        effort = effortText(level, look)
        add('effort', colored('model', effort))
      }
    }
    if (shown.project) {
      const root = await $.session.root()
      add('project', colored('git', root.split('/').filter(Boolean).pop() ?? root))
    }
    if (git) {
      if (shown.branch) add('branch', colored('git', git.branch))
      if (shown.changes) add('changes', colored('git', `${ascii ? '~' : '±'}${git.changes}`))
      if (shown.unpushed) add('unpushed', colored('git', `${ascii ? '^' : '↑'}${git.ahead}`))
    }
    if (shown.session) add('session', colored('session', (await $.session.id()).slice(0, 8)))
    if (shown.duration) add('duration', colored('session', `${ascii ? '' : '⏱ '}${span(now - usage.startedAt)}`))
    if (shown.turns) {
      const turns = await $.session.turns()
      add('turns', colored('session', `${turns} ${turns === 1 ? 'turn' : 'turns'}`))
    }

    const { percent, tokens, window } = usage.context
    if (percent !== undefined) {
      // With auto-compaction short of the whole window, `split` draws the bar
      // over the whole window with a marker where compaction runs, and counts
      // the percentage up to that point; `compact` draws only up to it.
      const at = compaction && compaction.at < window && look.context !== 'window' ? compaction.at : undefined
      const used = tokens ?? (percent / 100) * window
      const toCompact = at === undefined ? percent : Math.min(100, (used / at) * 100)
      const split = at !== undefined && look.context === 'split'
        ? { percent: (used / window) * 100, marker: (at / window) * 100 }
        : undefined
      if (shown.context) add('context', gauge('context', 'context', toCompact, undefined, 'context', split))
      if (shown.left) {
        add('left', <Text color={tone(toCompact, 'context')}>{pct(100 - toCompact)} {at === undefined ? 'context left' : 'to auto-compact'}</Text>)
      }
      if (shown.tokens && tokens !== undefined) {
        add('tokens',
          <Text {...mutedProps}>
            {kilo(tokens)}/{kilo(window)} tokens{compaction && compaction.at < window ? ` (compact ${kilo(compaction.at)})` : ''}
          </Text>,
        )
      }
    }

    const windows = [
      { item: '5h', kind: 'five_hour', span: '5h', reset: '5h-reset', ms: 5 * HOUR_MS },
      { item: 'weekly', kind: 'seven_day', span: '7d', reset: 'weekly-reset', ms: 7 * 24 * HOUR_MS },
    ] as const
    for (const one of windows) {
      const limit = findLimit(usage.rateLimits, one.kind)
      if (!limit) continue
      if (shown[one.item]) {
        const projected = projectedUse(limit.percentUsed, limit.resetsAt, one.ms, now)
        add(one.item, gauge(one.item, one.item, limit.percentUsed, limit.resetsAt, one.span, undefined, projected))
      }
      // The reset countdown is an item of its own, placed wherever it is put,
      // unless the look draws it inside the bar item.
      if (shown[one.reset] && limit.resetsAt && look.reset === 'item') {
        add(one.reset, <Text {...mutedProps}>{ascii ? 'reset ' : '↻'}{timeLeft(limit.resetsAt, now)}</Text>)
      }
    }

    const spend = findLimit(usage.rateLimits, 'spend_limit')
    if (shown.spend && spend) add('spend', gauge('spend', 'spend', spend.percentUsed, spend.resetsAt, undefined))

    // Until the first reply after a start or reload these have no figure yet:
    // show a dash, so a checked item is visibly on.
    const dash = ascii ? '-' : '—'
    const stepIn = lastStep ? lastStep.input + lastStep.cacheRead + lastStep.cacheWrite : 0
    if (shown['last-turn']) {
      add('last-turn', colored('stats', `last ${lastStep ? `${kilo(stepIn)} in / ${kilo(lastStep.output)} out` : dash}`))
    }
    if (shown.cache) {
      add('cache', colored('stats', `cache ${lastStep && stepIn > 0 ? pct((lastStep.cacheRead / stepIn) * 100) : dash}`))
    }
    if (shown.cost && usage.cost) add('cost', colored('stats', `$${usage.cost.usd.toFixed(2)}`))
    if (shown.version) add('version', <Text {...mutedProps}>v{(await $.session.version()).version}</Text>)

    // Activity: lines of their own under the row, in the order of their items.
    const lines = new Map<Item, JSX.Element>()
    const between = separator(look)
    const marks = ascii
      ? { running: '*', done: '+', current: '>', times: 'x', more: '+' }
      : { running: '◐', done: '✓', current: '▸', times: '×', more: '+' }
    const joined = (pieces: JSX.Element[]) => (
      <Text>{pieces.map((piece, i) => <Text>{i > 0 && <Text {...mutedProps}>{between}</Text>}{piece}</Text>)}</Text>
    )
    if (shown.tools && (running.length > 0 || finished.size > 0)) {
      const calls = running.slice(-MAX_RUNNING).map(run => (
        <Text>
          <Text color={hue('activity')}>{marks.running} {run.name}</Text>
          {run.target ? <Text {...mutedProps}>: {run.target}</Text> : null}
        </Text>
      ))
      const counts = [...finished].sort((a, b) => b[1] - a[1])
      const past = counts.slice(0, MAX_DONE).map(([name, count]) => (
        <Text {...mutedProps}>{marks.done} {name}{count > 1 ? ` ${marks.times}${count}` : ''}</Text>
      ))
      const hidden = Math.max(0, running.length - MAX_RUNNING) + Math.max(0, counts.length - MAX_DONE)
      if (hidden > 0) past.push(<Text {...mutedProps}>{marks.more}{hidden} more</Text>)
      lines.set('tools', joined([...calls, ...past]))
    }
    isAgentsShown = shown.agents
    if (shown.agents) {
      const agents = await activeAgents($)
      if (agents.length > 0) {
        const pieces = agents.slice(0, MAX_AGENTS).map(agent => (
          <Text>
            <Text color={hue('activity')}>{marks.running} {oneLine(agent.type, 24)}</Text>
            <Text {...mutedProps}>: {oneLine(agent.label.split('\n')[0] ?? '', 40)} ({elapsed(now - agent.startTime)})</Text>
          </Text>
        ))
        if (agents.length > MAX_AGENTS) pieces.push(<Text {...mutedProps}>{marks.more}{agents.length - MAX_AGENTS} more</Text>)
        lines.set('agents', joined(pieces))
      }
    }
    if (shown.todos) {
      const doneCount = tasks.filter(task => task.status === 'completed').length
      const current = tasks.find(task => task.status === 'in_progress') ?? tasks.find(task => task.status === 'pending')
      if (current && doneCount < tasks.length) {
        lines.set('todos',
          <Text>
            <Text color={hue('activity')}>{marks.current} {oneLine(current.status === 'in_progress' ? current.active ?? current.content : current.content, 60)}</Text>
            <Text {...mutedProps}> ({doneCount}/{tasks.length})</Text>
          </Text>,
        )
      }
    }

    const drawn = order.filter(name => segments.has(name) && !ACTIVITY_ITEMS.includes(name))
    // The badge: an effort drawn right after the model joins it.
    const at = drawn.indexOf('model')
    if (look.badge && model !== undefined && effort !== undefined && at >= 0 && drawn[at + 1] === 'effort') {
      segments.set('model', colored('model', `[${model} ${effort}]`))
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
    // the rows it wraps to, then the activity lines in order.
    const width = Math.max(1, e.props.columns - 2)
    const used = (e.props.text ? e.props.text.split('\n').length : beneath ? 1 : 0) +
      (row ? Math.ceil(plainText(row).length / width) : 0)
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
