// One chat. After /sandbox, everything the person types in this chat goes to Claude in the sandbox, and what that Claude
// says and does is shown here. The Claude on this computer is not asked anything any more, and its tools are refused.
// Nothing that comes back is run here: a step in the sandbox is shown as a call of one of the tools below, which do nothing.
import type { EngineInterface, TurnStepChunk, TurnStepInput, TurnStepResult } from 'claude-code'

import { PROGRAM } from './where'

type News = { is: 'busy' | 'in' | 'block' | 'text' | 'step' | 'stop' | 'done' | 'end'; text?: string; name?: string; id?: string; kind?: string; about?: string; ok?: boolean }
type File = { type: string; mediaType: string; data: string }
type Message = { text: string; files: File[] }
export type Way = { folder: string; chat: string; profile: string; isNew: boolean; others: string[]; open: string[]; drop: string[] }

// What a step in the sandbox is called in the chat.
export const STEPS = {
  run: ['run_command', 'Run a command in the sandbox', 'command'],
  read: ['read_file', 'Read a file in the sandbox', 'file'],
  edit: ['edit_file', 'Change a file in the sandbox', 'file'],
  search: ['search_files', 'Search in the sandbox', 'text'],
  web: ['open_website', 'Open a website from the sandbox', 'website'],
  helper: ['ask_helper', 'Start a helper in the sandbox', 'task'],
  step: ['other_step', 'Do something in the sandbox', 'step'],
} as const
const stepFor = (kind = '') => STEPS[kind as keyof typeof STEPS] ?? STEPS.step
export const OURS = 'mcp__sandbox__'
export const STEP_TOOLS = Object.values(STEPS).map(([name]) => `${OURS}${name}`)

type Talk = { news: ReturnType<EngineInterface['process']['spawn']>; lines: News[]; results: Map<string, News>; rest: string; said: string; isOver: boolean; hasEnded: boolean; reading: Promise<void> | null }
let talk: Talk | null = null
const inbox: Message[] = []

// Keeps what the person typed, with its pictures, exactly as typed. The app adds notes for the Claude on this computer
// to a message. Those stay here.
export async function take($: EngineInterface, text: string, attachments: readonly { id?: string; type: string }[] = []) {
  const files: File[] = []
  for (const { id, type } of attachments) {
    if (!id || (type !== 'image' && type !== 'document')) continue
    let [data, mediaType, offset] = ['', '', 0 as number | undefined]
    while (offset !== undefined) {
      const part = await $.prompt.media({ id, offset })
      if (part.deny !== undefined || part.unreadable !== undefined) break
      data += part.base64
      mediaType = part.mediaType
      offset = part.next
    }
    if (data) files.push({ type, mediaType, data })
  }
  const mine = { text, files }
  inbox.push(mine)
  return mine
}
export const forget = (mine: Message) => void (inbox.includes(mine) && inbox.splice(inbox.indexOf(mine), 1))

function begin($: EngineInterface, way: Way, e: { model: string; effort?: unknown }): Talk {
  const mine = inbox.splice(0)
  const input = JSON.stringify({ text: mine.map(m => m.text).filter(Boolean).join('\n\n'), files: mine.flatMap(m => m.files) })
  const argv = [...PROGRAM, 'talk', way.folder, `--chat=${way.chat}`, `--profile=${way.profile}`, `--model=${e.model}`, ...(typeof e.effort === 'string' ? [`--effort=${e.effort}`] : []), ...(way.isNew ? ['--new'] : []), ...way.others.map(folder => `--with=${folder}`), ...way.open.map(host => `--open=${host}`), ...way.drop.map(host => `--drop=${host}`)]
  return { news: $.process.spawn({ argv, cwd: way.folder, input }), lines: [], results: new Map(), rest: '', said: '', isOver: false, hasEnded: false, reading: null }
}

// Reads the next piece. A step and the calls in it can wait at the same time, so they share one reading.
const readMore = (now: Talk) => (now.reading ??= readPiece(now).finally(() => (now.reading = null)))
async function readPiece(now: Talk) {
  const { done, value } = await now.news.next()
  if (done) return void (now.isOver = true)
  if (value.stream !== 'stdout') return void (now.said = (now.said + value.text).slice(-2000))
  const lines = (now.rest + value.text).split('\n')
  now.rest = lines.pop() ?? ''
  for (const line of lines) {
    if (!line) continue
    const one = JSON.parse(line) as News
    if (one.is === 'done') now.results.set(one.id ?? '', one)
    else now.lines.push(one)
  }
}

// Ends what is going on in the sandbox: the person pressed Stop, or the answer is complete.
export function hangUp() {
  const now = talk
  talk = null
  if (now && !now.isOver) void now.news.return?.(undefined as never).catch(() => {})
}

// The answer to a message, or the next part of it. It ends each time Claude in the sandbox takes a step, as a normal
// answer does. "onStart" hears which sandbox it is.
export async function* answer($: EngineInterface, e: TurnStepInput, way: Way, problemIn: (printed: string) => string, onStart: () => Promise<unknown>): AsyncGenerator<TurnStepChunk, TurnStepResult> {
  const reply = { turnId: e.turnId, index: e.index, answer: '', toolUses: [] as { name: string; input: unknown }[], stopReason: 'end_turn' as TurnStepResult['stopReason'], usage: null }
  let index = -1
  let isOpen = false
  const write = (text: string): TurnStepChunk => {
    if (!isOpen) index += 1
    isOpen = true
    reply.answer += text
    return { kind: 'text', index, text }
  }
  for (;;) {
    if (!talk) {
      if (!inbox.length) break
      talk = begin($, way, e)
    }
    const now: Talk = talk
    while (!now.lines.length && !now.isOver) await readMore(now)
    const one = now.lines.shift()
    if (!one) {
      talk = null
      isOpen = false
      if (!now.hasEnded) yield write(`**This did not work.** ${problemIn(now.said)}`)
      if (inbox.length) continue // typed while Claude was at work
      break
    }
    if (one.is === 'in') await onStart()
    if (one.is === 'busy') yield { kind: 'thinking', index: ++index, text: one.text ?? '' }
    if (one.is === 'block') isOpen = false
    if (one.is === 'text' && one.text) yield write(one.text)
    if (one.is === 'end') now.hasEnded = true
    if (one.is === 'step') {
      const [name, , what] = stepFor(one.kind)
      const input = { [what]: one.about ?? '' }
      isOpen = false
      index += 1
      reply.toolUses.push({ name: `${OURS}${name}`, input })
      yield { kind: 'tool', index, id: one.id ?? `step_${index}`, name: `${OURS}${name}` }
      yield { kind: 'input', index, json: JSON.stringify(input) }
    }
    if (one.is === 'stop' && reply.toolUses.length) {
      reply.stopReason = 'tool_use'
      break
    }
  }
  if (index < 0) yield write('Nothing was sent to the sandbox.')
  yield { kind: 'stop', stopReason: reply.stopReason, usage: null }
  return reply
}

// What came out of one step. The step itself already happened, in the sandbox.
export async function resultOf(id: string) {
  const now = talk
  while (now && !now.results.has(id) && !now.isOver) await readMore(now)
  const one = now?.results.get(id)
  return one ? { text: one.text || (one.ok ? 'Done' : 'It did not work'), ok: !!one.ok } : { text: 'Stopped', ok: false }
}
