import type { AgentInfo, On, SessionContextBreakdown, SessionMessage, SessionMessagesValue, TurnStepChunk, TurnStepResult } from 'claude-code'
import { expect, mock, test, type MockClock, type TestBody } from 'claude-code/testing'
import { createActivity } from '../hooks/activity'
import { rows } from '../hooks/measure'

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
type Limits = { five?: { percent: number; left?: number }; model?: string }

// The clock the last `session` call mocked, for a test that moves it.
let clock: MockClock

function session(on: On, store: Record<string, unknown> = {}, given: Limits = {}): Map<string, unknown> {
  const five = given.five ?? { percent: 49, left: HOUR + 9 * 60_000 }
  const saved = new Map(Object.entries(store))
  on('store.get', (_, e) => ({ value: saved.get(e.key) }))
  on('store.set', (_, e) => {
    saved.set(e.key, e.value)
    return { value: undefined }
  })
  clock = mock.clock(on, { now: NOW })
  mock.env(on, {})
  on('session.model', () => ({ value: given.model ?? 'claude-opus-5-5' }))
  on('settings.read', () => ({ value: { effortLevel: 'high' } }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW - HOUR,
      context: { tokens: 84_000, window: 200_000, percent: 42 },
      rateLimits: [
        {
          kind: 'five_hour',
          percentUsed: five.percent,
          ...(five.left === undefined ? {} : { resetsAt: new Date(NOW + five.left).toISOString() }),
        },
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
  await ui.keepsBeneath()
  await ui.unmount()

  return found?.text ?? ''
}

test('the default look draws ▰▱ bars and separate countdowns', async ($, on) => {
  session(on)
  const text = await row($)
  expect(text).toBe(
    '[Opus 5.5 ◑ high] · Context ▰▰▰▱▱▱▱▱ 42% used · 84k/200k tokens · 5h ▰▰▰▰▱▱▱▱ 49% used · ↻1h9m · weekly ▰▰▰▰▰▱▱▱ 62% used · ↻1d17h',
  )
})

test('the solid theme draws the window time inside the bar item', async ($, on) => {
  session(on)
  await $.command.run(run('theme solid'))
  const text = await row($)
  // The bars are 12 cells of background color, so they read as spaces.
  expect(text).toBe(
    `[Opus 5.5 ◑ high] | Context ${' '.repeat(12)} 42% | 84k/200k tokens | Usage ${' '.repeat(12)} 49% (1h 9m / 5h) | Weekly ${' '.repeat(12)} 62% (1d 17h / 7d)`,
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
  expect(await row($)).toBe('[Opus 5.5] · Context ▰▱▱▱┃▱▱▱▱▱▱ 30% used · 120k/1M tokens (compact 400k)')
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

test('model=id and badge=off draw the id and the effort as items of their own', async ($, on) => {
  session(on)
  await $.command.run(run('set model=id badge=off effort=text'))
  expect((await row($)).startsWith('claude-opus-5-5 · high · Context')).toBe(true)
})

test('effort=symbol draws only the mark, and a 1M id loses its suffix', async ($, on) => {
  session(on, {}, { model: 'claude-opus-5-5[1m]' })
  await $.command.run(run('set effort=symbol'))
  expect((await row($)).startsWith('[Opus 5.5 ◑] · Context')).toBe(true)
})

test('an alias or an unknown id is drawn as given', async ($, on) => {
  session(on, {}, { model: 'opusplan' })
  expect((await row($)).startsWith('[opusplan ◑ high] ·')).toBe(true)
})

test('the badge joins effort across a hidden item, not one placed before the model', async ($, on) => {
  session(on)
  await $.command.run(run('order model project effort'))
  expect((await row($)).startsWith('[Opus 5.5 ◑ high] · Context')).toBe(true)
  await $.command.run(run('order effort model'))
  expect((await row($)).startsWith('◑ high · [Opus 5.5] · Context')).toBe(true)
})

test('the ascii theme draws effort as text', async ($, on) => {
  session(on)
  await $.command.run(run('theme ascii'))
  expect((await row($)).startsWith('[Opus 5.5 high] | Context')).toBe(true)
})

// 70% of the 5-hour window with 3h left: 2h gone, so 175% by the reset.
test('a window used faster than it lasts shows where it is heading', async ($, on) => {
  session(on, {}, { five: { percent: 70, left: 3 * HOUR } })
  expect((await row($)).includes('5h ▰▰▰▰▰▰▱▱ 70% used →175% · ↻3h0m')).toBe(true)
})

test('pace marks in ASCII under the ascii theme, and pace=color or off drops the mark', async ($, on) => {
  session(on, {}, { five: { percent: 70, left: 3 * HOUR } })
  await $.command.run(run('theme ascii'))
  expect((await row($)).includes('5h [#######---] 70% used ->175% | reset 3h0m')).toBe(true)
  await $.command.run(run('set pace=color'))
  expect((await row($)).includes('70% used | reset')).toBe(true)
  await $.command.run(run('set pace=off'))
  expect((await row($)).includes('->')).toBe(false)
})

test('a pace ending at alert= or more is marked, below it is not', async ($, on) => {
  // 54% with 2h left: 3h gone, 90% by the reset.
  session(on, {}, { five: { percent: 54, left: 2 * HOUR } })
  expect((await row($)).includes('54% used →90%')).toBe(true)
  await $.command.run(run('set alert=95'))
  expect((await row($)).includes('→')).toBe(false)
})

test('no pace under 10% used', async ($, on) => {
  session(on, {}, { five: { percent: 8, left: 4.9 * HOUR } })
  expect((await row($)).includes('→')).toBe(false)
})

test('no pace without a reset time', async ($, on) => {
  session(on, {}, { five: { percent: 70 } })
  expect((await row($)).includes('5h ▰▰▰▰▰▰▱▱ 70% used ·')).toBe(true)
})

// ---------------------------------------------------------------------------
// Activity lines

type Use = { name: string; input: unknown }
type Engine = Parameters<TestBody>[0]

// The engine beneath for activity: each main-loop step answers the next
// queued tool calls; agents and transcript rows as the test sets them.
// Register before the test's first `$` call.
function activity(on: On) {
  const queue: Use[][] = []
  const world = {
    agents: [] as Partial<AgentInfo>[],
    messages: [] as unknown[],
    reads: 0,
    usage: null as TurnStepResult['usage'],
  }
  on('turn.step', async function* (_, e): AsyncGenerator<never, TurnStepResult> {
    const uses = queue.shift() ?? []
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: uses, stopReason: uses.length > 0 ? 'tool_use' : 'end_turn', usage: world.usage }
  })
  on('session.end', () => ({ sessionId: 's1' }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: world.agents as AgentInfo[] }))
  on('session.messages', () => {
    world.reads++
    return { value: world.messages as SessionMessagesValue }
  })
  let index = 0
  const step = async ($: Engine, uses: Use[]) => {
    queue.push(uses)
    const stream = $.turn.step({ turnId: 't1', index: index++, model: 'claude-opus-5-5', messageCount: 1 })
    for await (const _ of stream) { /* drain */ }
    await stream
  }

  return { world, step }
}

async function lines($: Engine, props: { maxRows?: number; columns?: number; text?: string | null } = {}): Promise<string[]> {
  const ui = await $.ui.mount({ ...STATUS_LINE, props: { ...STATUS_LINE.props, ...props } })
  const tree = await ui.drawn()
  await ui.keepsBeneath()
  await ui.unmount()
  const flat = (node: unknown): string =>
    typeof node === 'string' ? node
      : node && typeof node === 'object'
        ? [((node as { text?: string }).text ?? ''), ...(((node as { children?: unknown[] }).children) ?? []).map(flat)].join('')
        : ''
  const boxes = ((tree as { children?: unknown[] }).children ?? [])

  return boxes.map(flat).filter(line => line !== '')
}

test('the tools line shows the running calls and what finished this turn', async ($, on) => {
  session(on)
  const { step } = activity(on)
  await $.command.run(run('+tools'))
  await step($, [{ name: 'Read', input: { file_path: '/repo/a.ts' } }, { name: 'Read', input: { file_path: '/repo/b.ts' } }])
  await step($, [{ name: 'Edit', input: { file_path: '/repo/hooks/register.tsx' } }])
  expect((await lines($))[1]).toBe('◐ Edit: register.tsx · ✓ Read ×2')
})

test('tools name an MCP tool by its own name, a command by its text, and fold the rest into a count', async ($, on) => {
  session(on)
  const { step } = activity(on)
  await $.command.run(run('+tools'))
  await step($, [{ name: 'Grep', input: { pattern: 'x' } }, { name: 'Glob', input: { pattern: '*' } }])
  await step($, [{ name: 'WebFetch', input: { url: 'https://example.com/a' } }, { name: 'Read', input: { file_path: 'a' } }])
  await step($, [
    { name: 'mcp__lab__ping', input: {} },
    { name: 'Bash', input: { command: 'bun test --watch\nmore' } },
    { name: 'Read', input: { file_path: 'b' } },
  ])
  expect((await lines($))[1]).toBe('◐ Bash: bun test --watch more · ◐ Read: b · ✓ Grep · ✓ Glob · ✓ WebFetch · +2 more')
})

test('a new prompt clears the tools line, and the turn end marks its calls done', async ($, on) => {
  session(on)
  const { step } = activity(on)
  await $.command.run(run('+tools'))
  await step($, [{ name: 'Read', input: { file_path: 'a' } }])
  await $.turn.complete({ turnId: 't1', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  expect((await lines($))[1]).toBe('✓ Read')
  await $.turn.start({ text: 'next', turnId: 't2' })
  expect((await lines($)).length).toBe(1)
})

test('the agents line shows each running subagent, what it does and for how long', async ($, on) => {
  session(on)
  const { world } = activity(on)
  world.agents = [
    { id: 'a2', type: 'general-purpose', status: 'running', label: 'Writing the tests\nand more', startTime: NOW - 42_000 },
    { id: 'a1', type: 'Explore', status: 'running', label: 'Finding auth code', startTime: NOW - 135_000 },
    { id: 'a3', type: 'Plan', status: 'completed', label: 'Done', startTime: NOW - 500_000 },
  ]
  await $.command.run(run('+agents'))
  expect((await lines($))[1]).toBe('◐ Explore: Finding auth code (2m15s) · ◐ general-purpose: Writing the tests (42s)')
})

test('the todos line follows the TodoWrite list', async ($, on) => {
  session(on)
  const { step } = activity(on)
  await $.command.run(run('+todos'))
  await step($, [{
    name: 'TodoWrite',
    input: {
      todos: [
        { content: 'Read the code', activeForm: 'Reading the code', status: 'completed' },
        { content: 'Fix the pace test', activeForm: 'Fixing the pace test', status: 'in_progress' },
        { content: 'Ship it', activeForm: 'Shipping it', status: 'pending' },
      ],
    },
  }])
  expect((await lines($))[1]).toBe('▸ Fixing the pace test (1/3)')
})

test('the todos line follows TaskCreate and TaskUpdate, ids read from the results', async ($, on) => {
  session(on)
  const { world, step } = activity(on)
  await $.command.run(run('+todos'))
  await step($, [
    { name: 'TaskCreate', input: { subject: 'Read the code', activeForm: 'Reading the code' } },
    { name: 'TaskCreate', input: { subject: 'Write the docs', activeForm: 'Writing the docs' } },
  ])
  expect((await lines($))[1]).toBe('▸ Read the code (0/2)')
  world.messages = [
    {
      role: 'assistant',
      content: [
        { type: 'tool_use', id: 'u1', name: 'TaskCreate', input: { subject: 'Read the code' } },
        { type: 'tool_use', id: 'u2', name: 'TaskCreate', input: { subject: 'Write the docs' } },
      ],
    },
    {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'u1', content: 'Task #7 created successfully: Read the code' },
        { type: 'tool_result', tool_use_id: 'u2', content: [{ type: 'text', text: 'Task #8 created successfully: Write the docs' }] },
      ],
    },
  ]
  await step($, [{ name: 'TaskUpdate', input: { taskId: '7', status: 'completed' } }, { name: 'TaskUpdate', input: { taskId: '8', status: 'in_progress' } }])
  expect((await lines($))[1]).toBe('▸ Writing the docs (1/2)')
  await step($, [{ name: 'TaskUpdate', input: { taskId: '8', status: 'completed' } }])
  expect((await lines($)).length).toBe(1)
})

test('activity lines take only the room the status line has, and draw in ASCII', async ($, on) => {
  session(on)
  const { world, step } = activity(on)
  world.agents = [{ id: 'a1', type: 'Explore', status: 'running', label: 'Look', startTime: NOW - 5_000 }]
  await $.command.run(run('+tools +agents'))
  await $.command.run(run('theme ascii'))
  await step($, [{ name: 'Read', input: { file_path: 'a' } }])
  expect((await lines($)).slice(1)).toEqual(['* Read: a', '* Explore: Look (5s)'])
  expect((await lines($, { maxRows: 2 })).length).toBe(2)
})

test('a row that wraps takes its rows from the room the activity lines have', async ($, on) => {
  session(on)
  const { step } = activity(on)
  await $.command.run(run('+tools'))
  await step($, [{ name: 'Read', input: { file_path: 'a' } }])
  // The row is about 130 columns: 2 rows at 100, 3 at 60.
  expect((await lines($, { columns: 100, maxRows: 3 })).length).toBe(2)
  expect((await lines($, { columns: 60, maxRows: 3 })).length).toBe(1)
  // The terminal wraps at spaces: at 44 columns the 130-column row takes 4
  // rows, not the 3 its length alone gives.
  expect((await lines($, { columns: 44, maxRows: 4 })).length).toBe(1)
  expect((await lines($, { columns: 44, maxRows: 5 })).length).toBe(2)
  // A statusLine command's two lines come first: with the row, no room is left.
  expect((await lines($, { columns: 200, maxRows: 4, text: 'one' })).some(line => line.includes('Read'))).toBe(true)
  expect((await lines($, { columns: 200, maxRows: 3, text: 'one\ntwo' })).some(line => line.includes('Read'))).toBe(false)
})

test('rows wrap at spaces, count wide characters as two columns, and cut a long word', () => {
  expect(rows('aaaa bbbb cccc', 9)).toBe(2)
  expect(rows('aaaa bbbb cccc', 14)).toBe(1)
  expect(rows('one\ntwo', 20)).toBe(2)
  expect(rows('分支分支分支', 10)).toBe(2)
  expect(rows('◐ ✓ ▸ ↻', 7)).toBe(1)
  expect(rows('x'.repeat(25), 10)).toBe(3)
  expect(rows('', 10)).toBe(1)
})

test('a /clear ends the old conversation\'s activity and stats, and keeps the effort', async ($, on) => {
  session(on)
  const { world, step } = activity(on)
  await $.command.run(run('+tools +todos +last-turn'))
  world.usage = { input_tokens: 1000, output_tokens: 50 } as TurnStepResult['usage']
  await step($, [{
    name: 'TodoWrite',
    input: { todos: [{ content: 'Old task', activeForm: 'Doing the old task', status: 'in_progress' }] },
  }])
  world.usage = null
  await step($, [{ name: 'Read', input: { file_path: 'a' } }])
  const before = await lines($)
  expect(before[0]).toContain('last 1k in / 50 out')
  expect(before.slice(1)).toEqual(['◐ Read: a · ✓ TodoWrite', '▸ Doing the old task (0/1)'])
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } } as never)
  const after = await lines($)
  await step($, [{ name: 'Grep', input: { pattern: 'x' } }])
  await $.session.end({ reason: 'resume', sessionId: 's2', resume: { id: 's2' } } as never)
  expect(await lines($)).toHaveLength(1)
  expect(after).toHaveLength(1)
  expect(after[0]).toContain('last —')
  expect(after[0]).toContain('[Opus 5.5 ◑ high]')
})

test('speed is the last reply\'s output over the time it streamed, with none for a short one', async ($, on) => {
  session(on)
  // Each step streams one piece, then takes `ms` more to end, writing `out`.
  const steps = [{ ms: 2000, out: 124 }, { ms: 200, out: 30 }]
  on('turn.step', async function* (_, e): AsyncGenerator<TurnStepChunk, TurnStepResult> {
    const { ms, out } = steps.shift() ?? { ms: 0, out: 0 }
    await clock.advance(10)
    yield { kind: 'text', index: 0, text: 'ok' }
    await clock.advance(ms)
    return {
      turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: out } as TurnStepResult['usage'],
    }
  })
  await $.command.run(run('preset minimal'))
  await $.command.run(run('+speed'))
  expect(await row($)).toContain('— tok/s')
  const step = async (index: number) => {
    const stream = $.turn.step({ turnId: 't1', index, model: 'claude-opus-5-5', messageCount: 1 })
    for await (const _ of stream) { /* drain */ }
    await stream
  }
  await step(0)
  expect(await row($)).toContain('62 tok/s')
  await step(1)
  expect(await row($)).toContain('— tok/s')
})

test('a reply cut off before its count has no speed', () => {
  const activity = createActivity()
  const answer = (output: number): TurnStepResult => ({
    turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'end_turn',
    usage: { input_tokens: 10, output_tokens: output } as TurnStepResult['usage'],
  })
  activity.stepAnswered(answer(124), 2000)
  expect(activity.snapshot().lastStep?.speed).toBe(62)
  activity.stepAnswered(answer(0), 2000)
  expect(activity.snapshot().lastStep?.speed).toBeUndefined()
  activity.stepAnswered(answer(124))
  expect(activity.snapshot().lastStep?.speed).toBeUndefined()
})

test('a reply stopped midway closes the stream beneath it', async ($, on) => {
  session(on)
  const world = { isClosed: false }
  on('turn.step', async function* (_, e): AsyncGenerator<TurnStepChunk, TurnStepResult> {
    try {
      yield { kind: 'text', index: 0, text: 'one' }
      yield { kind: 'text', index: 0, text: 'two' }
      return { turnId: e.turnId, index: e.index, answer: 'onetwo', toolUses: [], stopReason: 'end_turn', usage: null }
    } finally {
      world.isClosed = true
    }
  })
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
  await stream.next()
  await stream.return(undefined as never)
  expect(world.isClosed).toBe(true)
})

test('compactions count the main conversation\'s, not ones ahead of time or refused, and /clear starts over', async ($, on) => {
  session(on)
  const { step } = activity(on)
  const summary: SessionMessage[] = [{ role: 'user', text: 'summary', toolUses: [] }]
  on('session.compact', (_, e) => (e.instructions === 'refuse' ? { skip: 'no' } : { messages: summary }))
  const compact = (input: object) => $.session.compact({ messages: summary, ...input } as never)
  await $.command.run(run('preset minimal'))
  await $.command.run(run('+compactions'))
  expect(await row($)).toContain('0 compactions')
  await compact({ trigger: 'manual' } as never)
  expect(await row($)).toMatch(/ 1 compaction$/)
  await compact({ trigger: 'auto' } as never)
  await compact({ trigger: 'precompute' } as never)
  await compact({ trigger: 'manual', instructions: 'refuse' } as never)
  await compact({ trigger: 'auto', agentId: 'a1' } as never)
  expect(await row($)).toContain('2 compactions')
  await step($, [])
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } } as never)
  expect(await row($)).toContain('0 compactions')
})

// The color the row draws `shown` in: the innermost Text showing it.
async function colorOf($: Engine, shown: string): Promise<unknown> {
  const ui = await $.ui.mount(STATUS_LINE)
  const found = await ui.findAll({ type: 'Text', text: shown })
  await ui.keepsBeneath()
  await ui.unmount()

  return found.map(one => one.props.color).filter(Boolean).pop()
}

// A git working copy on `branch`, with `status` the lines after the branch line.
function gitRepo(on: On, head: string, status: string[]): void {
  on('command.register', () => ({ value: { command: 'usage-line' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/repo' }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: [head, ...status, ''].join('\n'), stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
}

test('git shows commits behind and conflicted files, and main in the warn color', async ($, on) => {
  session(on)
  gitRepo(on, '## main...origin/main [ahead 2, behind 3]', ['UU a.ts', 'AA b.ts', ' M c.ts', '?? d.ts'])
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run(run('preset minimal'))
  await $.command.run(run('order branch changes unpushed behind conflicts'))
  await $.command.run(run('+branch +changes +unpushed +behind +conflicts'))
  expect(await row($)).toBe('main · ±4 · ↑2 · ↓3 · 2 conflicts · Context ▰▰▰▱▱▱▱▱ 42% used · 5h ▰▰▰▰▱▱▱▱ 49% used · weekly ▰▰▰▰▰▱▱▱ 62% used')
  expect(await colorOf($, 'main')).toBe('yellow')
  expect(await colorOf($, '2 conflicts')).toBe('red')
})

test('a feature branch is drawn in the git color, and no conflicts draw nothing', async ($, on) => {
  session(on)
  gitRepo(on, '## feat/x...origin/feat/x', [' M c.ts'])
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run(run('preset minimal'))
  await $.command.run(run('order branch behind conflicts'))
  await $.command.run(run('+branch +behind +conflicts'))
  expect((await row($)).startsWith('feat/x · ↓0 · Context')).toBe(true)
  expect(await colorOf($, 'feat/x')).toBe('#a3be8c')
})

const keeps = async ($: Engine, text: string | null): Promise<boolean> => {
  const ui = await $.ui.mount({ ...STATUS_LINE, props: { ...STATUS_LINE.props, text } })
  const kept = await ui.keepsBeneath()
  await ui.unmount()
  return kept
}

test('the row keeps a statusLine command\'s output, and no empty row', async ($, on) => {
  session(on)
  expect(await keeps($, 'from a command')).toBe(true)
  expect(await keeps($, null)).toBe(false)
})

const OTHER_MOD = {
  name: 'other',
  register: (on: On) => {
    on('ui.render', { component: 'StatusLine' }, async ($, e) => {
      const { Text } = $.ui.resolve(e)
      return <Text>other mod</Text>
    })
  },
}

test('the row keeps another mod\'s drawing', { plugins: [OTHER_MOD] }, async ($, on) => {
  session(on)
  expect(await lines($)).toEqual(['other mod', expect.stringContaining('[Opus 5.5 ◑ high] · Context')])
})

const CHECKLIST = {
  plugin: 'usage-line',
  component: 'AbovePrompt',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 200 },
} as const

test('the checklist has keys for model, effort, badge and pace', async ($, on) => {
  const saved = session(on)
  await $.command.run(run(''))
  const ui = await $.ui.mount(CHECKLIST as never)
  for (const key of ['look-model', 'look-effort', 'look-badge', 'look-pace']) await ui.press({ key })
  await ui.unmount()
  expect((saved.get('config') as { look: object }).look).toEqual({ model: 'id', effort: 'symbol', badge: 'off', pace: 'color' })
})

test('every checklist key steps its setting to a value set takes, in the order set lists them', async ($, on) => {
  const saved = session(on)
  await $.command.run(run(''))
  const ui = await $.ui.mount(CHECKLIST as never)
  const keys = ['bar', 'width', 'sep', 'numbers', 'reset', 'labels', 'colors', 'model', 'effort', 'badge', 'pace']
  for (const key of keys) await ui.press({ key: `look-${key}` })
  await ui.unmount()
  const look = (saved.get('config') as { look: Record<string, string> }).look
  expect(Object.keys(look)).toEqual(keys)
  expect(look).toEqual({
    bar: 'solid', width: '10', sep: 'pipe', numbers: 'left', reset: 'inline', labels: 'dim', colors: 'off',
    model: 'id', effort: 'symbol', badge: 'off', pace: 'color',
  })
  const words = Object.entries(look).map(([key, value]) => `${key}=${value}`).join(' ')
  const result = await $.command.run(run(`set ${words}`))
  expect(result.text?.startsWith('Not set')).toBe(false)
  const listed = (result.text ?? '').split('\n').filter(line => / [*] /.test(line)).map(line => line.trim().split('=')[0])
  expect(listed).toEqual(keys)
})

test('set refuses a name that is not a setting, the object\'s own included', async ($, on) => {
  session(on)
  const result = await $.command.run(run('set constructor=1 toString=x hasOwnProperty=on'))
  expect(result.text?.startsWith('Not set: constructor=1: unknown setting constructor; toString=x: unknown setting toString;')).toBe(true)
})

test('the checklist pages by the rows its head wraps to', async ($, on) => {
  session(on)
  await $.command.run(run(''))
  const page = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...CHECKLIST, props: { ...CHECKLIST.props, bodyColumns } } as never)
    const found = await ui.find({ text: /^page 1\/\d+$/ })
    await ui.unmount()
    return found?.text
  }
  // 30 one-row items under a 5-row head at 200 columns: 14 rows a page. At
  // 60 the head wraps to 11 rows, leaving 8, and most items wrap to 2.
  expect(await page(200)).toBe('page 1/3')
  expect(await page(60)).toBe('page 1/6')
})

test('the activity items are off by default', async ($, on) => {
  session(on)
  const { step, world } = activity(on)
  world.agents = [{ id: 'a1', type: 'Explore', status: 'running', label: 'Look', startTime: NOW }]
  await step($, [{ name: 'Read', input: { file_path: 'a' } }])
  expect((await lines($)).length).toBe(1)
})

test('a TodoWrite list reads no transcript, and a create with no result is dropped', async ($, on) => {
  session(on)
  const { world, step } = activity(on)
  await $.command.run(run('+todos'))
  await step($, [{ name: 'TodoWrite', input: { todos: [{ content: 'One', activeForm: 'Doing one', status: 'in_progress' }] } }])
  await step($, [{ name: 'Read', input: { file_path: 'a' } }])
  await step($, [])
  expect(world.reads).toBe(0)
  await step($, [{ name: 'TodoWrite', input: { todos: [] } }, { name: 'TaskCreate', input: { subject: 'Refused' } }])
  expect((await lines($))[1]).toBe('▸ Refused (0/1)')
  await step($, [])
  expect(world.reads).toBe(1)
  expect((await lines($)).length).toBe(1)
})

test('activity lines draw with no row when only they are shown', async ($, on) => {
  session(on)
  const { step } = activity(on)
  await $.command.run(run('preset minimal'))
  await $.command.run(run('-context -5h -weekly +tools'))
  await step($, [{ name: 'Read', input: { file_path: 'a' } }])
  expect(await lines($)).toEqual(['◐ Read: a'])
})
