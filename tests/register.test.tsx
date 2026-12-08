import type { On, SessionContextBreakdown } from 'claude-code'
import { expect, mock, test, type TestBody } from 'claude-code/testing'

const HOUR = 3_600_000
const NOW = Date.parse('2026-12-07T12:00:00Z')

const STATUS_LINE = {
  plugin: 'usage-line',
  component: 'StatusLine',
  surface: 'terminal',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 4, columns: 200 },
} as const

// The session the row reads: 42% of the context, 49% of the 5-hour window
// with 1h 9m left, 62% of the weekly one with 1d 17h left.
// Returns the mod's store, to read what it saved.
function session(on: On, store: Record<string, unknown> = {}): Map<string, unknown> {
  const saved = new Map(Object.entries(store))
  on('store.get', (_, e) => ({ value: saved.get(e.key) }))
  on('store.set', (_, e) => {
    saved.set(e.key, e.value)
    return { value: undefined }
  })
  mock.clock(on, { now: NOW })
  mock.env(on, {})
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('settings.read', () => ({ value: { effortLevel: 'high' } }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW - HOUR,
      context: { tokens: 84_000, window: 200_000, percent: 42 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 49, resetsAt: new Date(NOW + HOUR + 9 * 60_000).toISOString() },
        { kind: 'seven_day', percentUsed: 62, resetsAt: new Date(NOW + 41 * HOUR).toISOString() },
      ],
    },
  }))

  return saved
}

const run = (args: string) => ({
  command: 'usage-line',
  args,
  origin: { kind: 'composer' } as const,
  presentation: { isFullscreen: false, columns: 120 },
})

async function row($: Parameters<TestBody>[0]): Promise<string> {
  const ui = await $.ui.mount(STATUS_LINE)
  const found = await ui.find({ type: 'Text' })
  await ui.unmount()

  return found?.text ?? ''
}

test('the default look draws ▰▱ bars and separate countdowns', async ($, on) => {
  session(on)
  const text = await row($)
  expect(text).toBe(
    'claude-opus-5-5 · high · Context ▰▰▰▱▱▱▱▱ 42% used · 84k/200k tokens · 5h ▰▰▰▰▱▱▱▱ 49% used · ↻1h9m · weekly ▰▰▰▰▰▱▱▱ 62% used · ↻1d17h',
  )
})

test('the solid theme draws the window time inside the bar item', async ($, on) => {
  session(on)
  await $.command.run(run('theme solid'))
  const text = await row($)
  // The bars are 12 cells of background color, so they read as spaces.
  expect(text).toBe(
    `claude-opus-5-5 | high | Context ${' '.repeat(12)} 42% | 84k/200k tokens | Usage ${' '.repeat(12)} 49% (1h 9m / 5h) | Weekly ${' '.repeat(12)} 62% (1d 17h / 7d)`,
  )
})

test('the ascii theme draws no character outside ASCII', async ($, on) => {
  session(on)
  await $.command.run(run('theme ascii'))
  const text = await row($)
  expect(/^[\x20-\x7e]*$/.test(text)).toBe(true)
  expect(text.includes('5h [#####-----] 49% used')).toBe(true)
})

test('a theme takes settings after its name, and set changes one', async ($, on) => {
  const saved = session(on)
  const picked = await $.command.run(run('theme solid width=4 label.5h=Five_hour'))
  expect(picked.text?.includes('Look: /usage-line theme solid width=4 label.5h=Five_hour')).toBe(true)
  await $.command.run(run('set numbers=left'))
  const text = await row($)
  expect(text.includes(`Five hour ${' '.repeat(4)} 51% left (1h 9m / 5h)`)).toBe(true)
  expect(saved.get('config') as object).toMatchObject({
    theme: 'solid',
    look: { width: '4', 'label.5h': 'Five_hour', numbers: 'left' },
  })
})

test('a wrong setting is refused with the reason, the good ones still apply', async ($, on) => {
  const saved = session(on)
  const result = await $.command.run(run('set bar=wobbly color.5h=nope sep=pipe width=99'))
  expect(result.text?.startsWith('Not set: bar=wobbly: bar takes')).toBe(true)
  expect(result.text?.includes('color.5h=nope: color.5h takes')).toBe(true)
  expect(result.text?.includes('width=99: width takes')).toBe(true)
  expect(saved.get('config') as object).toMatchObject({ theme: 'default', look: { sep: 'pipe' } })
})

test('key= with no value goes back to the theme value', async ($, on) => {
  const saved = session(on)
  await $.command.run(run('set bar=dots width=5'))
  await $.command.run(run('set bar='))
  expect((saved.get('config') as { look: object }).look).toEqual({ width: '5' })
})

test('a config saved before themes loads in the default look', async ($, on) => {
  session(on, { config: { items: { tokens: false }, order: ['weekly', '5h'] } })
  const text = await row($)
  expect(text.includes('weekly ▰▰▰▰▰▱▱▱ 62% used · ↻1d17h · 5h ▰▰▰▰▱▱▱▱ 49% used')).toBe(true)
  expect(text.includes('tokens')).toBe(false)
})

test('a stored setting no version knows is skipped', async ($, on) => {
  session(on, { config: { theme: 'gone', look: { bar: 'ascii', glitter: 'yes', width: 'wide' } } })
  const text = await row($)
  expect(text.includes('5h [####----] 49% used')).toBe(true)
})

test('reset clears the theme and the settings', async ($, on) => {
  const saved = session(on)
  await $.command.run(run('theme dracula bar=full'))
  await $.command.run(run('reset'))
  expect(saved.get('config') as object).toMatchObject({ theme: 'default', look: {} })
})

test('a preset keeps the look', async ($, on) => {
  const saved = session(on)
  await $.command.run(run('theme mono'))
  await $.command.run(run('preset minimal'))
  expect(saved.get('config') as object).toMatchObject({ theme: 'mono' })
})

// A 1M window that auto-compacts at 400k, with 120k in use.
function compacting(on: On): void {
  mock.store(on, {})
  mock.clock(on, { now: NOW })
  mock.env(on, {})
  on('command.register', () => ({ value: { command: 'usage-line' } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('settings.read', () => ({ value: {} }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/' }))
  on('session.usage', (_, e) => ({
    value: {
      startedAt: NOW,
      context: {
        tokens: 120_000,
        window: 1_000_000,
        percent: 12,
        // Only the two fields the mod reads.
        ...(e.breakdown
          ? { breakdown: { isAutoCompactEnabled: true, autoCompactThreshold: 400_000 } as unknown as SessionContextBreakdown }
          : {}),
      },
      rateLimits: [],
    },
  }))
}

test('split: the bar spans the whole window, a marker sits at the auto-compact point', async ($, on) => {
  compacting(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // 12% of 10 cells fills 1, the marker goes after cell 4 (400k of 1M), and
  // the number counts up to the auto-compact point: 120k of 400k is 30%.
  await $.command.run(run('set width=10'))
  expect(await row($)).toBe('claude-opus-5-5 · Context ▰▱▱▱┃▱▱▱▱▱▱ 30% used · 120k/1M tokens (compact 400k)')
})

test('compact: the bar runs only up to the auto-compact point', async ($, on) => {
  compacting(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run(run('set width=10 context=compact'))
  expect((await row($)).includes('Context ▰▰▰▱▱▱▱▱▱▱ 30% used')).toBe(true)
})

test('window: the bar and number count against the whole window, as before', async ($, on) => {
  compacting(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run(run('set width=10 context=window'))
  expect((await row($)).includes('Context ▰▱▱▱▱▱▱▱▱▱ 12% used')).toBe(true)
})
