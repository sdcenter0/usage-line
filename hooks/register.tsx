import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

// A colored info row under the prompt, above the hint line: model, context and
// the account's 5-hour and weekly windows, plus optional items. `/usage-line`
// toggles the items; the choice is kept in `config.json` beside the mod, so
// every session that loads this copy of the mod shows the same row.

const LINE_REFRESH_MS = 60_000
const LINE_BAR = 8

// Every item the row can show, in drawing order, with its default.
const ITEMS = {
  sandbox: { isOn: false, about: 'sandbox or host name' },
  model: { isOn: true, about: 'model name' },
  effort: { isOn: true, about: 'effort level' },
  project: { isOn: false, about: 'project folder name' },
  branch: { isOn: false, about: 'git branch' },
  changes: { isOn: false, about: 'uncommitted files, e.g. ±7 (git repos only)' },
  unpushed: { isOn: false, about: 'commits not pushed, e.g. ↑2 (git repos only)' },
  session: { isOn: false, about: 'short session id' },
  duration: { isOn: false, about: 'how long the session has run' },
  turns: { isOn: false, about: 'turns so far' },
  context: { isOn: true, about: 'context used, with a bar' },
  left: { isOn: false, about: 'context left' },
  tokens: { isOn: true, about: 'context tokens, e.g. 192k/1M tokens' },
  '5h': { isOn: true, about: '5-hour window, with a bar' },
  '5h-reset': { isOn: true, about: 'time until the 5-hour window resets, e.g. ↻3h38m' },
  weekly: { isOn: true, about: 'weekly window, with a bar' },
  'weekly-reset': { isOn: true, about: 'time until the weekly window resets, e.g. ↻1d16h' },
  spend: { isOn: false, about: 'spend limit: Claude gateways only, empty on Pro/Max' },
  'last-turn': { isOn: false, about: 'tokens in/out of the last reply' },
  cache: { isOn: false, about: 'prompt cache hit rate of the last request' },
  cost: { isOn: false, about: 'session cost estimate' },
  version: { isOn: false, about: 'Claude Code version' },
} as const

type Item = keyof typeof ITEMS

// Ready-made layouts: the items shown, in row order; the rest are hidden and
// follow in their default order.
const PRESETS: Record<string, { about: string; items: readonly Item[] }> = {
  default: { about: 'model, context and plan limits', items: ['model', 'effort', 'context', 'tokens', '5h', '5h-reset', 'weekly', 'weekly-reset'] },
  minimal: { about: 'just the numbers', items: ['context', '5h', 'weekly'] },
  dev: {
    about: 'sandbox and git first',
    items: ['sandbox', 'branch', 'changes', 'unpushed', 'model', 'effort', 'context', 'tokens', '5h', '5h-reset', 'weekly', 'weekly-reset'],
  },
  full: { about: 'everything', items: [] },
}

const PRESET_NAMES = Object.keys(PRESETS)
type Shown = Record<Item, boolean>

const ITEM_NAMES = Object.keys(ITEMS) as Item[]

const isItem = (name: string): name is Item => name in ITEMS

const defaults = (): Shown =>
  Object.fromEntries(ITEM_NAMES.map(name => [name, ITEMS[name].isOn])) as Shown

const pct = (n: number): string => `${Math.round(n)}%`

// A text bar: `width` cells, filled in proportion to `percent` (0 to 100).
const bar = (percent: number, width: number): string => {
  const filled = Math.round((Math.min(100, Math.max(0, percent)) / 100) * width)

  return '▰'.repeat(filled) + '▱'.repeat(width - filled)
}

const kilo = (tokens: number): string =>
  tokens < 1000
    ? `${tokens}`
    : tokens >= 1_000_000 ? `${+(tokens / 1_000_000).toFixed(1)}M` : `${Math.round(tokens / 1000)}k`

const countdown = (resetsAt: string | undefined, now: number): string => {
  if (resetsAt === undefined) return ''
  const left = Math.max(0, Date.parse(resetsAt) - now)
  const minutes = Math.floor(left / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60
  const span = days > 0 ? `${days}d${hours}h` : hours > 0 ? `${hours}h${mins}m` : `${mins}m`

  return ` ↻${span}`
}

const findLimit = (limits: readonly SessionRateLimit[], kind: string) =>
  limits.find(one => one.kind === kind)

type Config = { shown: Shown; order: Item[] }

// The saved choice and order, over the defaults; a missing or broken file
// means defaults. Items the saved order lacks (new ones) go last.
async function loadConfig($: EngineInterface): Promise<Config> {
  const shown = defaults()
  let order: Item[] = []
  try {
    const saved = JSON.parse(await $.fs.read(`${$.plugin.root}/config.json`)) as {
      items?: Record<string, unknown>
      order?: unknown
    }
    for (const [name, value] of Object.entries(saved.items ?? {})) {
      if (isItem(name) && typeof value === 'boolean') shown[name] = value
    }
    if (Array.isArray(saved.order)) {
      order = saved.order.filter((name): name is Item => typeof name === 'string' && isItem(name))
    }
  } catch {
    // No config yet: defaults.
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

  return { shown, order }
}

async function saveConfig($: EngineInterface, config: Config): Promise<void> {
  const text = JSON.stringify({ items: config.shown, order: config.order }, null, 2)
  await $.fs.write(`${$.plugin.root}/config.json`, `${text}\n`)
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

const span = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000)
  const hours = Math.floor(minutes / 60)

  return hours > 0 ? `${hours}h${minutes % 60}m` : `${minutes}m`
}

// The layout a preset names; `full` shows every item in the default order.
function presetConfig(name: string): Config | undefined {
  const preset = PRESETS[name]
  if (!preset) return undefined
  const items = preset.items.length > 0 ? preset.items : ITEM_NAMES
  const shown = Object.fromEntries(ITEM_NAMES.map(item => [item, items.includes(item)])) as Shown

  return { shown, order: [...new Set([...items, ...ITEM_NAMES])] }
}

async function applyPreset($: EngineInterface, name: string): Promise<void> {
  const config = presetConfig(name)
  if (config) await saveConfig($, config)
}

// Flips one item in the shared config.json and redraws.
async function toggleItem($: EngineInterface, name: Item): Promise<void> {
  const config = await loadConfig($)
  config.shown[name] = !config.shown[name]
  await saveConfig($, config)
}

// Moves one item a place up (-1) or down (+1) in the shared order.
async function moveItem($: EngineInterface, name: Item, delta: number): Promise<void> {
  const config = await loadConfig($)
  const from = config.order.indexOf(name)
  const to = from + delta
  if (from < 0 || to < 0 || to >= config.order.length) return
  config.order.splice(from, 1)
  config.order.splice(to, 0, name)
  await saveConfig($, config)
}

const listing = ({ shown, order }: Config): string =>
  [
    `Usage line items (✓ shown), in row order. /usage-line +item -item toggles, /usage-line order item ... puts items first, /usage-line preset ${PRESET_NAMES.join('|')} applies a layout, /usage-line reset restores defaults.`,
    '',
    ...order.map(name => `${shown[name] ? '✓' : ' '} ${name.padEnd(13)} ${ITEMS[name].about}`),
  ].join('\n')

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

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'usage-line',
      description: 'Check or uncheck what the usage row under the prompt shows',
      argumentHint: '[+item -item | order item ... | preset name | reset]',
    })
    git = await readGit($)
    // Once a minute: refresh git and keep the countdowns and duration current.
    $.clock.every(LINE_REFRESH_MS, () => {
      void readGit($).then(found => {
        git = found
        $.ui.invalidate('ui.render')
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

    const result = yield* next(e)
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

  // After each turn, and when a window moves a point: redraw.
  on('session.measure', async ($, e, next) => {
    git = await readGit($)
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

    const unknown: string[] = []
    const shown = config.shown
    if (words.length === 1 && words[0] === 'reset') {
      config = presetConfig('default') ?? { shown: defaults(), order: [...ITEM_NAMES] }
    } else if (words[0] === 'preset') {
      const preset = presetConfig(words[1] ?? '')
      if (preset) config = preset
      else unknown.push(`${words[1] ?? '(none)'} (presets: ${PRESET_NAMES.join(', ')})`)
    } else if (words[0] === 'order') {
      // Named items first, in the order given; the rest keep theirs after.
      const first = words.slice(1).filter(word => isItem(word) || (unknown.push(word), false)) as Item[]
      config.order = [...new Set([...first, ...config.order])]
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

    return { text: warning + listing(config), isTextDisplayOnly: true }
  })

  // Track the selected checklist item, for the move shortcuts.
  on('ui.focus', { component: 'AbovePrompt' }, async ($, e, next) => {
    const name = e.element?.startsWith('item-') ? e.element.slice(5) : undefined
    if (name !== undefined && isItem(name)) focused = name

    return next(e)
  })

  // The checklist `/usage-line` opens in the band directly above the prompt:
  // one checkbox per item, saved at once to the shared config.json, so the
  // row under the prompt previews each change. The person focuses the band
  // (ctrl+x tab or a click); a mod cannot hand it the keyboard.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!isEditing || e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const { shown, order } = await loadConfig($)
    const width = Math.max(...ITEM_NAMES.map(name => name.length)) + 2
    const aboutWidth = Math.max(...ITEM_NAMES.map(name => ITEMS[name].about.length))
    // A band taller than its room scrolls, and then the arrows scroll it
    // instead of moving the selection. So the list is cut into pages that
    // fit: two rows go to the title and the key hint.
    const pageSize = Math.max(3, e.props.maxRows - 3)
    const pages = Math.ceil(order.length / pageSize)
    page = Math.min(page, pages - 1)
    const onPage = order.slice(page * pageSize, (page + 1) * pageSize)
    const turnPage = (delta: number) => {
      page = (page + delta + pages) % pages
      $.ui.invalidate('ui.render')
    }
    // ctrl+↑ / ctrl+↓ move the selected item: the two Buttons below borrow the
    // diff view's file-list actions, which keybindings.json binds to those
    // chords. A move across a page edge follows the item to its new page.
    const move = async (delta: number) => {
      const name = focused ?? onPage[0]
      if (!name) return
      await moveItem($, name, delta)
      const at = (await loadConfig($)).order.indexOf(name)
      page = Math.floor(at / pageSize)
      $.ui.invalidate('ui.render')
      await $.ui.focus({ requestId: e.requestId, key: `item-${name}` }).catch(() => undefined)
    }
    const done = () => {
      isEditing = false
      $.ui.invalidate('ui.render')
    }

    return (
      <Box flexDirection="column" paddingX={1}>
        <Box flexDirection="row" gap={2}>
          <Text bold>Configure usage line</Text>
          {pages > 1 && <Text dimColor>page {page + 1}/{pages}</Text>}
          {pages > 1 && <Button key="next" plain hotkey="n" label="next page" onPress={() => turnPage(1)} />}
          {pages > 1 && <Button key="prev" plain hotkey="p" label="previous page" onPress={() => turnPage(-1)} />}
          <Button key="move-up" plain dimColor action="app:diffFileListUp" label="ctrl+↑ move up" onPress={() => move(-1)} />
          <Button key="move-down" plain dimColor action="app:diffFileListDown" label="ctrl+↓ move down" onPress={() => move(1)} />
          <Button key="reset" plain hotkey="r" label="reset" onPress={() => applyPreset($, 'default')} />
          <Button key="done" plain hotkey="d" label="done" onPress={done} />
        </Box>
        <Box flexDirection="row" gap={2}>
          <Text dimColor>Presets</Text>
          {PRESET_NAMES.map((name, i) => (
            <Button key={`preset-${name}`} plain hotkey={String(i + 1)} label={name} onPress={() => applyPreset($, name)} />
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
            label={`${shown[name] ? '[x]' : '[ ]'} ${name.padEnd(width)}${ITEMS[name].about.padEnd(aboutWidth)}`}
            onPress={() => toggleItem($, name)}
          />
        ))}
      </Box>
    )
  })

  // The status line row sits under the prompt and above the hint line. Each
  // segment has its own hue; a bar turns yellow from 70% and red from 90%.
  // A statusLine command's own output, if it prints any, stays above it.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const { Box, Text } = $.ui.resolve(e)
    const { shown, order } = await loadConfig($)
    const usage = await $.session.usage()
    const now = await $.clock.now()
    const tone = (percent: number, hue: string): string =>
      percent >= 90 ? 'red' : percent >= 70 ? 'yellow' : hue
    const segments = new Map<Item, JSX.Element>()
    const add = (item: Item, element: JSX.Element) => segments.set(item, element)

    if (shown.sandbox) {
      const sandbox = (await $.env.get('SANDBOX_VM_ID')) ?? (await $.env.get('HOSTNAME'))
      if (sandbox) add('sandbox', <Text color="#81a1c1">{sandbox}</Text>)
    }
    if (shown.model) add('model', <Text color="#e5d38f">{await $.session.model()}</Text>)
    if (shown.effort) {
      const effort = lastEffort ?? (await settingsEffort($))
      if (effort) add('effort', <Text color="#e5d38f">{effort}</Text>)
    }
    if (shown.project) {
      const root = await $.session.root()
      add('project', <Text color="#a3be8c">{root.split('/').filter(Boolean).pop() ?? root}</Text>)
    }
    if (git) {
      if (shown.branch) add('branch', <Text color="#a3be8c">{git.branch}</Text>)
      if (shown.changes) add('changes', <Text color="#a3be8c">±{git.changes}</Text>)
      if (shown.unpushed) add('unpushed', <Text color="#a3be8c">↑{git.ahead}</Text>)
    }
    if (shown.session) {
      add('session', <Text color="#88c0d0">{(await $.session.id()).slice(0, 8)}</Text>)
    }
    if (shown.duration) {
      add('duration', <Text color="#88c0d0">⏱ {span(now - usage.startedAt)}</Text>)
    }
    if (shown.turns) {
      const turns = await $.session.turns()
      add('turns', <Text color="#88c0d0">{turns} {turns === 1 ? 'turn' : 'turns'}</Text>)
    }

    const { percent, tokens, window } = usage.context
    if (percent !== undefined) {
      const hue = '#e8a87c'
      if (shown.context) {
        add('context',
          <Text>
            <Text color={hue}>Context </Text>
            <Text color={tone(percent, hue)}>{bar(percent, LINE_BAR)} {pct(percent)} used</Text>
          </Text>,
        )
      }
      if (shown.left) add('left', <Text color={tone(percent, hue)}>{pct(100 - percent)} context left</Text>)
      if (shown.tokens && tokens !== undefined) {
        add('tokens', <Text dimColor>{kilo(tokens)}/{kilo(window)} tokens</Text>)
      }
    }

    const windows = [
      { item: '5h', kind: 'five_hour', label: '5h', hue: '#d58fb4' },
      { item: 'weekly', kind: 'seven_day', label: 'weekly', hue: '#b48ead' },
    ] as const
    for (const one of windows) {
      const limit = findLimit(usage.rateLimits, one.kind)
      if (!shown[one.item] || !limit) continue
      add(one.item,
        <Text>
          <Text color={one.hue}>{one.label} </Text>
          <Text color={tone(limit.percentUsed, one.hue)}>
            {bar(limit.percentUsed, LINE_BAR)} {pct(limit.percentUsed)} used
          </Text>
        </Text>,
      )
    }
    // Each reset countdown is an item of its own, placed wherever it is put.
    const resets = [
      { item: '5h-reset', kind: 'five_hour' },
      { item: 'weekly-reset', kind: 'seven_day' },
    ] as const
    for (const one of resets) {
      const limit = findLimit(usage.rateLimits, one.kind)
      if (!shown[one.item] || !limit?.resetsAt) continue
      add(one.item, <Text dimColor>{countdown(limit.resetsAt, now).trim()}</Text>)
    }

    const spend = findLimit(usage.rateLimits, 'spend_limit')
    if (shown.spend && spend) {
      const hue = '#d08770'
      add('spend',
        <Text>
          <Text color={hue}>spend </Text>
          <Text color={tone(spend.percentUsed, hue)}>
            {bar(spend.percentUsed, LINE_BAR)} {pct(spend.percentUsed)} used
          </Text>
          <Text dimColor>{countdown(spend.resetsAt, now)}</Text>
        </Text>,
      )
    }
    // Until the first reply after a start or reload these have no figure yet:
    // show a dash, so a checked item is visibly on.
    const stepIn = lastStep ? lastStep.input + lastStep.cacheRead + lastStep.cacheWrite : 0
    if (shown['last-turn']) {
      add('last-turn',
        <Text color="#8fbcbb">
          last {lastStep ? `${kilo(stepIn)} in / ${kilo(lastStep.output)} out` : '—'}
        </Text>,
      )
    }
    if (shown.cache) {
      const hit = lastStep && stepIn > 0 ? pct((lastStep.cacheRead / stepIn) * 100) : '—'
      add('cache', <Text color="#8fbcbb">cache {hit}</Text>)
    }
    if (shown.cost && usage.cost) {
      add('cost', <Text color="#8fbcbb">${usage.cost.usd.toFixed(2)}</Text>)
    }
    if (shown.version) {
      add('version', <Text dimColor>v{(await $.session.version()).version}</Text>)
    }

    const parts = order
      .map(name => segments.get(name))
      .filter((part): part is JSX.Element => part !== undefined)
    if (parts.length === 0) return e.props.text ? next(e) : <Box />

    const row = (
      <Text>
        {parts.map((part, i) => (
          <Text>
            {i > 0 && <Text dimColor> · </Text>}
            {part}
          </Text>
        ))}
      </Text>
    )

    if (!e.props.text) return <Box>{row}</Box>

    return (
      <Box flexDirection="column">
        {await next(e)}
        <Box>{row}</Box>
      </Box>
    )
  })
}
