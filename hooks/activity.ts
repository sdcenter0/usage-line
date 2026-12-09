import type { TurnStepResult } from 'claude-code'

// What the main loop is doing this conversation: the tool calls its steps ask
// for, the task list its task tools leave, the last answered step's tokens and
// output speed, the effort its requests carry and how often it was compacted. Tools come from each step's response, so
// nothing hooks a tool call.
//
// The hooks forward the main loop's events (subagents' are theirs to skip),
// in the engine's order: stepStarted and stepAnswered for each step,
// turnStarted for a new prompt, turnEnded when it is answered, compacted for
// each compaction, and clear when the conversation ends. A task TaskCreate made gets its id from the call's
// result: after stepStarted or turnEnded, while `needsTaskIds()`, the hook
// reads the last messages and hands them to `taskIdsRead`. The row reads
// `snapshot()`. Nothing here reads the session itself.

export type ToolRun = { name: string; target: string }
// A task: `id` is the task tools' own, absent on a `TodoWrite` list's.
// `isNew` marks one `TaskCreate` asked for whose result is not read yet.
export type Task = { id?: string; content: string; active?: string; status: string; isNew?: boolean }
// The tokens of the last answered step: in, out, cache reads and writes; and
// its output speed in tokens a second, when it streamed long enough to tell.
export type Step = { input: number; output: number; cacheRead: number; cacheWrite: number; speed?: number }
export type Snapshot = {
  // The last step's calls, still running, and how many of each finished.
  running: readonly ToolRun[]
  finished: ReadonlyMap<string, number>
  tasks: readonly Task[]
  lastStep?: Step
  effort?: string
  compactions: number
}
export type Activity = {
  // A step starts: it carries the results of the last one's calls, and the
  // effort it is sent with. True when what the row shows changed.
  stepStarted: (effort: unknown) => boolean
  // The step's response, and how long it streamed: from its first piece to
  // its end, so the wait before the reply starts is left out.
  stepAnswered: (result: TurnStepResult, streamedMs?: number) => boolean
  turnStarted: () => void
  turnEnded: () => boolean
  // The conversation was compacted (not ahead of time, not refused).
  compacted: () => void
  // Whether tasks the last step created wait for their ids.
  needsTaskIds: () => boolean
  // The ids, from the last messages (`$.session.messages({ as: 'api' })`).
  taskIdsRead: (messages: unknown) => void
  // The conversation ended (`/clear`, a resume): its calls, tasks and tokens
  // go. The effort stays, as the process keeps it.
  clear: () => void
  snapshot: () => Snapshot
}

export const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
export const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined

// One line of model-written text, fit for the row: control characters out,
// whitespace folded, cut to `max` characters.
export const oneLine = (value: string, max: number): string => {
  const flat = value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim()

  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

// Shorter than this, a step's speed is mostly the network's: none is given.
const MIN_STREAM_MS = 500

export function createActivity(): Activity {
  let running: ToolRun[] = []
  const finished = new Map<string, number>()
  let tasks: Task[] = []
  // Whether the last step called TaskCreate, whose ids come with its results.
  let isCreating = false
  let lastStep: Step | undefined
  let effort: string | undefined
  let compactions = 0

  // The last step's calls are done once the next step starts or the turn ends.
  const finishStep = (): boolean => {
    if (running.length === 0 && !isCreating) return false
    for (const run of running) finished.set(run.name, (finished.get(run.name) ?? 0) + 1)
    running = []

    return true
  }

  return {
    stepStarted(given) {
      const level = given === undefined ? undefined : String(given)
      const isNewEffort = level !== undefined && level !== effort
      if (isNewEffort) effort = level

      return finishStep() || isNewEffort
    },
    stepAnswered(result, streamedMs) {
      let isChanged = false
      if (result.toolUses.length > 0) {
        running = result.toolUses.map(use => toolRun(use.name, use.input))
        for (const use of result.toolUses) tasks = applyTaskCall(tasks, use.name, use.input)
        isCreating = result.toolUses.some(use => use.name === 'TaskCreate')
        isChanged = true
      }
      if (result.usage) {
        const used = result.usage
        lastStep = {
          input: used.input_tokens,
          output: used.output_tokens,
          cacheRead: used.cache_read_input_tokens ?? 0,
          cacheWrite: used.cache_creation_input_tokens ?? 0,
          // None for a reply cut off before its count (it reports no output).
          speed: streamedMs !== undefined && streamedMs >= MIN_STREAM_MS && used.output_tokens > 0
            ? used.output_tokens / (streamedMs / 1000)
            : undefined,
        }
        isChanged = true
      }

      return isChanged
    },
    turnStarted() {
      running = []
      finished.clear()
    },
    turnEnded: () => finishStep(),
    compacted() {
      compactions++
    },
    needsTaskIds: () => isCreating,
    taskIdsRead(messages) {
      tasks = withTaskIds(messages, tasks)
      isCreating = false
    },
    clear() {
      running = []
      finished.clear()
      tasks = []
      isCreating = false
      lastStep = undefined
      compactions = 0
    },
    snapshot: () => ({ running, finished, tasks, lastStep, effort, compactions }),
  }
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
function withTaskIds(messages: unknown, tasks: Task[]): Task[] {
  const subjects = new Map<string, string>()
  const ids = new Map<string, string>()
  for (const message of Array.isArray(messages) ? messages : []) {
    const content = record(message).content
    for (const block of Array.isArray(content) ? content : []) {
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
