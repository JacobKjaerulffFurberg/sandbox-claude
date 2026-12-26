import { expect, mock, test } from 'claude-code/testing'

import type { Fleet, Item, View } from './types'

const PANE = {
  plugin: 'sandbox',
  component: 'Pane',
  requestId: 'sandbox',
  props: { title: 'Sandbox', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const project = { name: 'shop', folder: '/code/shop' }
const box = {
  name: 'shop-k3fz', title: 'Strict', isMine: true, running: true, refused: ['ads.example'], files: [], apps: [], wantsToSend: null,
  work: { commits: 3, unsaved: 0, projects: { '': { commits: 3, unsaved: 0 } } }, projects: [{ as: '', name: 'shop', from: '~/code/shop', branch: 'main', hasServer: true }],
  open: [{ host: 'pypi.org', access: 'read', canClose: true }, { host: 'deb.debian.org', access: 'read', canClose: false }],
}
const joke = { name: 'shop-k3fz', host: 'icanhazdadjoke.com' }
const calm: View = { project, making: false, current: box, waiting: [] }
const some: View = { ...calm, waiting: [joke] }
const none: View = { ...calm, current: null }
const asks = (...hosts: string[]): View => ({ ...calm, waiting: hosts.map(host => ({ name: box.name, host })) })

type Line = View | { problem: string } | (() => Promise<unknown>)

// Stands in for Claude Code and for the sandbox program. "lines" is what "sandbox watch" prints.
function engine(on: any, lines: Line[], answers: Record<string, unknown> = {}) {
  const clock = mock.clock(on)
  const seen = { clock, ran: [] as string[][], tools: [] as any[], said: [] as any[], toasts: [] as string[], focus: [] as string[], names: [] as string[], opened: 0, root: '/code/shop', watched: [] as string[], talks: [] as any[], model: 0, turns: (answers.turns as number) ?? 0 }
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: seen.root }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.turns', () => ({ value: seen.turns }))
  on('tool.register', (_: unknown, e: any) => ({ value: { name: e.name } }))
  // The Claude on this computer.
  on('turn.step', async function* (_: unknown, e: any) {
    seen.model += 1
    return { turnId: e.turnId, index: e.index, answer: 'local', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  on('ui.open', () => ((seen.opened += 1), { value: { isPlaced: answers.isPlaced ?? true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.focus', { plugin: '*' }, (_: unknown, e: any) => (seen.focus.push(e.element ?? e.key), {}))
  on('ui.toast', (_: unknown, e: any) => (seen.toasts.push(e.text), { value: undefined }))
  on('ui.notify', () => ({ value: { isSent: false, reason: 'no-surface' } }))
  on('ui.log', () => ({ value: undefined }))
  on('command.run', () => ({ text: 'the written instructions' }))
  on('command.register', (_: unknown, e: any) => (seen.names.push(e.name), { value: { command: e.name } }))
  on('process.spawn', async function* (_: unknown, e: any) {
    const isTalk = e.argv[1] === 'talk'
    if (isTalk) seen.talks.push({ args: e.argv.slice(2), ...JSON.parse(e.input) })
    else seen.watched.push(e.argv[2])
    for (const line of isTalk ? ((answers.talk as Line[][])?.[seen.talks.length - 1] ?? []) : lines) {
      if (typeof line === 'function') await line()
      else yield { stream: 'stdout', text: `${JSON.stringify(line)}\n` }
    }
    return { value: { code: 0, signal: null } }
  })
  on('process.run', async (_: unknown, e: any) => (seen.ran.push([...e.argv]), { value: (typeof answers.run === 'function' ? await answers.run(e.argv.slice(1)) : answers.run) ?? { exitCode: 0, stdout: '', stderr: '' } }))
  on('tool.list', () => ({ value: ((answers.has as string[]) ?? []).map(name => ({ name })) }))
  on('prompt.submit', (_: unknown, e: any) => (seen.said.push(e), { text: e.text }))
  on('tool.call', (_: unknown, e: any) => (seen.tools.push(e), answers.tool ?? { result: {}, text: 'tab_id: 7' }))
  return seen
}
const begin = async ($: any, seen: any, surface: string, args = '') => {
  await $.session.start({ cwd: '/code/shop', surface, isInteractive: true })
  const said = await $.command.run({ command: 'sandboxed', args })
  await seen.clock.advance(100) // lets the first line of "watch" arrive
  return said
}
const all = (seen: any) => seen.ran.map((r: string[]) => r.slice(1).join(' '))
// Which sandbox a chat wants is asked with "join". Only the tests about that look at it.
const commands = (seen: any) => all(seen).filter((one: string) => !one.startsWith('join '))
const wishes = (seen: any) => all(seen).filter((one: string) => one.startsWith('join '))
// Types a message in the chat, and returns every piece of the answer.
const talkTo = async ($: any, seen: any, text: string) => {
  if (text) await $.prompt.submit({ text })
  const pieces: any[] = []
  const answer = $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 })
  for (;;) {
    const { done, value } = await answer.next()
    if (done) return { pieces, ...value }
    pieces.push(value)
  }
}
const has = async (ui: any, text: RegExp) => expect(await ui.find({ type: 'Text', text })).toBeDefined()
const hasNot = async (ui: any, text: RegExp) => expect(await ui.find({ type: 'Text', text })).toBe(undefined)

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}: shows what is open, closed and asked for, and the buttons run the right command`, async ($, on) => {
    const seen = engine(on, [some])
    expect((await begin($, seen, surface)).text).toContain('works in the sandbox now')
    const ui = await $.ui.mount({ ...PANE, surface })
    const both = [/^shop$/, /Running/, /Waiting for you \(1\)/, /^icanhazdadjoke\.com$/, /^pypi\.org/, /^deb\.debian\.org/, /, always$/, /you said no/i, /All other websites/]
    for (const words of [...both, surface === 'desktop' ? /^Your computer$/ : /mail and Chrome/]) await has(ui, words)
    // Only what needs an answer or can be switched, and the work. Nothing to start, choose or type.
    expect((await ui.findAll({ type: 'Button' })).map((b: any) => b.key ?? b.props.key).filter((key: string) => !/ |^zoom-/.test(key))).toEqual(['fleet', 'send'])
    expect(await ui.find({ type: 'Input' })).toBe(undefined)
    expect(await ui.find({ key: 'close-shop-k3fz deb.debian.org' })).toBe(undefined)
    for (const key of ['allow-shop-k3fz icanhazdadjoke.com', 'close-shop-k3fz pypi.org', 'reopen-shop-k3fz ads.example']) {
      await seen.clock.advance(4000)
      await ui.press({ key })
    }
    expect(commands(seen)).toEqual(['allow shop-k3fz icanhazdadjoke.com', 'block shop-k3fz pypi.org', 'allow shop-k3fz ads.example'])
    await ui.unmount()
  })
}

test('a no is sent as a no', async ($, on) => {
  const seen = engine(on, [some])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await seen.clock.advance(1500)
  await ui.press({ key: 'refuse-shop-k3fz icanhazdadjoke.com' })
  expect(commands(seen)).toEqual(['block shop-k3fz icanhazdadjoke.com'])
  await has(ui, /^✕ Stays closed$/)
  await ui.unmount()
})

test('the name of every button says what it is about', async ($, on) => {
  const seen = engine(on, [some])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (const [key, label] of [
    ['allow-shop-k3fz icanhazdadjoke.com', 'Allow icanhazdadjoke.com'],
    ['refuse-shop-k3fz icanhazdadjoke.com', 'Keep closed: icanhazdadjoke.com'],
    ['close-shop-k3fz pypi.org', 'Close pypi.org. Now: Downloads only'],
    ['reopen-shop-k3fz ads.example', 'Allow ads.example. Now: You said no'],
    ['send', 'New work, not sent yet, 3 new commits: Review and send'],
  ]) expect((await ui.find({ key }))?.props.label).toBe(label)
  // People who use their voice say the text they see, so it has to be in the name.
  // On a card that is the name on it, not the small words under the name.
  for (const { props, text } of await ui.findAll({ type: 'Button' })) {
    const label = String(props.label).toLowerCase()
    if (!props.plain) expect(label).toContain(text.toLowerCase())
    else expect(['all', 'pypi.org', 'ads.example', 'new work, not sent yet'].some(name => text.toLowerCase().startsWith(name) && label.includes(name))).toBe(true)
  }
  await ui.unmount()
})

test('a press right after the list moved does nothing', async ($, on) => {
  const seen = engine(on, [some])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'allow-shop-k3fz icanhazdadjoke.com' })
  expect(commands(seen)).toEqual([])
  expect(seen.toasts.at(-1)).toMatch(/The list just changed/) // it floats, so it moves nothing itself
  await seen.clock.advance(1000)
  await ui.press({ key: 'allow-shop-k3fz icanhazdadjoke.com' })
  expect(commands(seen)).toEqual(['allow shop-k3fz icanhazdadjoke.com'])
  await ui.unmount()
})

test('the keyboard starts on the safe answer', async ($, on) => {
  const seen = engine(on, [asks('a.example', 'b.example')])
  await begin($, seen, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'refuse-shop-k3fz a.example' }))?.props.autoFocus).toBe(true)
  expect((await ui.find({ key: 'allow-shop-k3fz a.example' }))?.props.autoFocus).toBe(undefined)
  await ui.unmount()
})

test('after an answer, the keyboard goes to a harmless button, never to Allow for another website', async ($, on) => {
  let answered = () => {}
  const seen = engine(on, [asks('a.example', 'b.example'), () => new Promise<void>(resolve => (answered = resolve)), asks('b.example')])
  await begin($, seen, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await seen.clock.advance(1500)
  await $.ui.focus({ component: 'Pane', requestId: 'sandbox', plugin: 'sandbox', element: 'allow-shop-k3fz a.example', origin: { kind: 'person' } } as never)
  await ui.press({ key: 'allow-shop-k3fz a.example' })
  answered()
  await seen.clock.advance(100)
  await has(ui, /Waiting for you \(1\)/)
  await seen.clock.advance(100)
  expect(seen.focus.at(-1)).toBe('refuse-shop-k3fz b.example')
  await ui.press({ key: 'refuse-shop-k3fz b.example' }) // one Enter too many
  expect(commands(seen)).toEqual(['allow shop-k3fz a.example'])
  await ui.unmount()
})

test('a new request opens the panel and tells the person, once for a whole row of them', async ($, on) => {
  const seen = engine(on, [calm, asks('a.example', 'b.example'), asks('a.example', 'b.example', 'c.example'), asks('a.example', 'b.example', 'c.example', 'd.example')])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /Waiting for you \(4\)/)
  expect(seen.toasts).toEqual(['Claude in the sandbox asks for a.example and 1 more.'])
  await ui.unmount()
})

test('after an answer, the next request is told again', async ($, on) => {
  const seen = engine(on, [calm, asks('a.example'), calm, asks('b.example')])
  await begin($, seen, 'desktop')
  expect(seen.toasts.length).toBe(2)
})

test('the line with the work is only there when there is something to send', async ($, on) => {
  const seen = engine(on, [{ ...calm, current: { ...box, work: { commits: 0, unsaved: 2 } } }])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /What it can reach/)
  expect(await ui.find({ key: 'send' })).toBe(undefined)
  await ui.unmount()
})

for (const bodyColumns of [36, 76]) {
  test(`the map has one line for every place, and a name is never cut off (${bodyColumns} columns)`, async ($, on) => {
    const long = `${'very-long-name-'.repeat(4)}for.a-website.example`
    const seen = engine(on, [{ ...some, waiting: [{ name: box.name, host: long }] }])
    await begin($, seen, 'desktop')
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'desktop' })
    const drawings = (await ui.findAll({ type: 'Svg' })).map((s: any) => String(s.props.source))
    const lines = drawings.find(s => s.includes('preserveAspectRatio'))
    // One asks, Claude, two are open, one was refused, and two are always closed.
    expect(lines?.match(/stroke-dasharray="7 9"/g)?.length).toBe(1)
    expect(lines?.match(/stroke-width="1.8"/g)?.length).toBe(3)
    expect(lines?.match(/stroke-dasharray="2 5"/g)?.length).toBe(3)
    const name = (await ui.findAll({ type: 'Text' })).find((t: any) => t.text.replaceAll('\u200b', '') === long)
    expect(name?.props.wrap).toBe('wrap')
    await ui.unmount()
  })
}

test('zooming in and out changes how much each card says', async ($, on) => {
  const seen = engine(on, [some])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /^Downloads only$/)
  for (let i = 0; i < 4; i++) await ui.press({ key: 'zoom-out' }) // more often than there are steps
  await hasNot(ui, /^Downloads only$/)
  await has(ui, /^pypi\.org$/)
  await ui.press({ key: 'zoom-in' })
  await has(ui, /^Downloads only$/)
  await ui.unmount()
})

test('without a sandbox it has the same map, and a switch for the kind', async ($, on) => {
  const seen = engine(on, [none])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (const words of [/^shop$/, /New web sandbox/, /Not started/, /What it will reach/, /^Claude$/, /^Basic downloads$/, /^All other websites$/, /^Your computer$/]) await has(ui, words)
  expect((await ui.find({ key: 'packages' }))?.props.label).toBe('Basic downloads: downloads are open. Close them')
  await ui.press({ key: 'packages' })
  await has(ui, /New strict sandbox/)
  // The first message makes it.
  await talkTo($, seen, 'hello')
  expect(seen.talks[0].args).toEqual(['/code/shop', '--chat=chat-1', '--profile=strict', '--model=m'])
  await ui.unmount()
})

test('without a map, the kinds of sandbox are words and buttons', async ($, on) => {
  const seen = engine(on, [none])
  await begin($, seen, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await has(ui, /Start a sandbox for shop/)
  await has(ui, /Type your task in the chat/)
  await has(ui, /download npm and Linux packages/)
  await ui.press({ key: 'kind-strict' })
  await has(ui, /no other websites/)
  await talkTo($, seen, 'hello')
  expect(seen.talks[0].args).toContain('--profile=strict')
  await ui.unmount()
})

for (const [surface, key] of [['desktop', 'packages'], ['terminal', 'kind-web']] as const) {
  test(`${surface}: a new chat goes on in the sandbox of the project, and says what it was used for`, async ($, on) => {
    const other = { ...box, isMine: false, used: 'last used 2 hours ago for "Add gift cards"', newer: [{ name: 'shop', commits: 2 }], wantsToSend: '2026-12-25T10:00:00Z' }
    const says = 'Reusing sandbox k3fz, last used 2 hours ago for "Add gift cards". For a clean one, type /sandboxed new'
    const seen = engine(on, [{ ...some, current: other }], { run: (argv: string[]) => ({ exitCode: 0, stdout: argv[0] === 'join' ? `${says}\n` : '', stderr: '' }) })
    expect((await begin($, seen, surface)).text).toContain(says)
    const ui = await $.ui.mount({ ...PANE, surface })
    await has(ui, /^Reusing this sandbox, last used 2 hours ago for "Add gift cards"/)
    await has(ui, /shop has 2 newer commits\. Your first message brings that in/)
    // What Claude finished for another chat doesn't open by itself here.
    expect([commands(seen), seen.toasts]).toEqual([[], []])
    for (const args of ['new', 'strict', 'continue', 'continue shop-ab23']) await $.command.run({ command: 'sandboxed', args })
    expect(wishes(seen)).toEqual(['join --chat=chat-1', 'join --new --chat=chat-1', 'join --kind=strict --chat=chat-1', 'join --any --chat=chat-1', 'join shop-ab23 --chat=chat-1'])
    await ui.unmount()
  })

  test(`${surface}: when another chat is at work in the sandbox, the person can wait or make a new one`, async ($, on) => {
    const other = { ...box, isMine: false, used: 'last used now', busy: { about: 'Add gift cards', isTerminal: false } }
    const seen = engine(on, [{ ...calm, current: other }])
    await begin($, seen, surface)
    const ui = await $.ui.mount({ ...PANE, surface })
    await has(ui, /in use by another chat: "Add gift cards"\. Wait for it, or make a new one\?/)
    await hasNot(ui, /^Reusing this sandbox/)
    await ui.press({ key: 'new' })
    expect(wishes(seen).at(-1)).toBe('join --new --chat=chat-1')
    await ui.unmount()
  })
}

const news = (...all: unknown[]) => all as Line[]
const step = { is: 'step', id: 'toolu_1', kind: 'run', about: 'npm test' }

test('after /sandboxed, what the person types goes to the sandbox, and the Claude on this computer is not asked', async ($, on) => {
  const seen = engine(on, [calm], { talk: [news({ is: 'in', name: 'shop-k3fz' }, { is: 'block' }, { is: 'text', text: 'I run ' }, { is: 'text', text: 'the tests.' }, step, { is: 'stop' }, { is: 'done', id: 'toolu_1', ok: true, text: '12 passed' }, { is: 'block' }, { is: 'text', text: 'All good.' }, { is: 'stop' }, { is: 'end', ok: true })] })
  await begin($, seen, 'desktop')
  const first = await talkTo($, seen, 'Run the tests')
  expect(seen.talks).toEqual([{ args: ['/code/shop', '--chat=chat-1', '--profile=web', '--model=m'], text: 'Run the tests', files: [] }])
  expect(first.pieces.map((p: any) => p.text ?? p.name ?? p.json ?? p.stopReason)).toEqual(['I run ', 'the tests.', 'mcp__sandbox__run_command', '{"command":"npm test"}', 'tool_use'])
  expect(await $.tool.call({ tool: 'mcp__sandbox__run_command', tool_use_id: 'toolu_1' } as never)).toEqual({ result: '12 passed' })
  expect((await talkTo($, seen, '')).answer).toBe('All good.')
  expect([seen.model, seen.talks.length, seen.tools.length]).toEqual([0, 1, 0])
  // The chat holds text from the sandbox now. So it can't go back, and the tools of this computer stay off.
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'chat' })).toBe(undefined)
  expect((await $.command.run({ command: 'sandboxed', args: 'new' })).text).toContain('stays in its own sandbox')
  await hasNot(ui, /Not started/)
  expect((await $.tool.call({ tool: 'Bash', command: 'open -a Calculator' } as never)).deny).toContain('the tools of this computer are off')
  expect(seen.tools).toEqual([])
  await ui.unmount()
})

test('an old chat that is opened again gets its news, also without typing /sandboxed', async ($, on) => {
  // What Claude Code keeps with the chat. Nothing else is left after a restart of the app.
  on('state.get', async (_: unknown, e: any, next: any) => (e.key === 'seat' ? { value: { value: { shape: 'seat-1', value: { chat: 'chat-1', hasTalked: true } }, version: 1 } } : next(e)))
  const seen = engine(on, [some])
  await $.session.start({ cwd: '/code/shop', surface: 'desktop', isInteractive: true })
  await seen.clock.advance(100)
  expect(seen.watched).toEqual(['/code/shop'])
  const bar = await $.ui.mount({ plugin: 'sandbox', component: 'AbovePrompt', surface: 'desktop', props: {} } as never)
  await has(bar, /Claude asks you for something/)
  const before = seen.opened
  await bar.press({ key: 'panel' })
  expect(seen.opened).toBe(before + 1)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /^pypi\.org/)
  await ui.unmount()
})

test('the panel says when the own project went on without the sandbox', async ($, on) => {
  const seen = engine(on, [{ ...calm, current: { ...box, newer: [{ name: 'shop', commits: 2 }] } }])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /shop has 2 newer commits\. A new chat brings that in, or tell Claude: Merge my newest commits/)
  await ui.unmount()
})

test('a failure in the sandbox is said in the chat, and nothing else answers', async ($, on) => {
  const seen = engine(on, [calm], { talk: [news({ is: 'in', name: 'shop-k3fz' })] })
  await begin($, seen, 'desktop')
  expect((await talkTo($, seen, 'hi')).answer).toContain('This did not work.')
  expect(seen.model).toBe(0)
})

test('a chat that already has messages goes to the sandbox only after a press, and can go back until it is used there', async ($, on) => {
  const seen = engine(on, [calm], { turns: 3 })
  expect((await begin($, seen, 'desktop')).text).toContain('press Use this chat')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /not in the sandbox/)
  await talkTo($, seen, 'for the normal Claude')
  await ui.press({ key: 'chat' })
  await hasNot(ui, /not in the sandbox/)
  await has(ui, /Your next message goes to the sandbox/)
  await ui.press({ key: 'chat' })
  await has(ui, /not in the sandbox/)
  await talkTo($, seen, 'also for the normal Claude')
  expect([seen.model, seen.talks.length]).toEqual([2, 0])
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' } as never)).text).toBe('tab_id: 7')
  await ui.press({ key: 'chat' })
  await talkTo($, seen, 'for the sandbox')
  expect([seen.model, seen.talks.map((t: any) => t.text)]).toEqual([2, ['for the sandbox']])
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}: Claude asks for files, and the person says yes or no, with a warning where it matters`, async ($, on) => {
    const wants = (host: string, about: string, canGive: boolean, warning?: string) => ({ name: box.name, host, file: { shown: host, about, canGive, warning } })
    const seen = engine(on, [calm, { ...calm, current: { ...box, files: [{ shown: '~/notes.txt', as: 'notes.txt', canClose: true }] }, waiting: [wants('~/a b.png', 'File, 2 KB', true), wants('~', 'A whole folder', true, 'This is everything of yours.'), wants('nope.txt', 'There is no such file here', false)] }])
    await begin($, seen, surface)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(seen.toasts).toEqual(['Claude in the sandbox asks for ~/a b.png and 2 more.'])
    for (const words of [/^~\/a b\.png$/, /File, 2 KB/, /^This is everything of yours\.$/, /There is no such file here/, /can read everything in there/, /^~\/notes\.txt/]) await has(ui, words)
    expect(await ui.find({ key: 'give-shop-k3fz nope.txt' })).toBe(undefined)
    expect((await ui.find({ key: 'keep-shop-k3fz nope.txt' }))?.text).toBe('OK, tell Claude')
    expect((await ui.find({ key: 'keep-shop-k3fz ~/a b.png' }))?.props.autoFocus).toBe(true)
    for (const key of ['give-shop-k3fz ~', 'keep-shop-k3fz ~/a b.png', 'keep-shop-k3fz nope.txt', 'back-shop-k3fz notes.txt']) {
      await seen.clock.advance(1500)
      await ui.press({ key })
    }
    expect(commands(seen)).toEqual(['give shop-k3fz --answer=~', 'give shop-k3fz --answer=~/a b.png --no', 'give shop-k3fz --answer=nope.txt --no', 'give shop-k3fz --back=notes.txt'])
    await ui.unmount()
  })
}

const more = (asked: string, kind: 'project' | 'app', shown: string, about = 'Project, a copy of main') => ({ name: box.name, host: asked, kind, file: { shown, about, canGive: true } })
const api = { as: 'shop-api', name: 'shop-api', from: '~/code/shop-api', branch: 'main', hasServer: true }

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}: Claude asks for other projects and shows an app, and one press says yes to all`, async ($, on) => {
    const waiting = [more('project:shop-api', 'project', '~/code/shop-api'), more('project:shop-config', 'project', '~/code/shop-config')]
    const seen = engine(on, [calm, { ...calm, waiting }])
    await begin($, seen, surface)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(seen.toasts).toEqual(['Claude in the sandbox asks for ~/code/shop-api and 1 more.'])
    await has(ui, /its own copy of these projects.*Yours do not change/)
    expect((await ui.find({ key: 'give-shop-k3fz project:shop-api' }))?.text).toBe('Add it')
    expect((await ui.find({ key: 'keep-shop-k3fz project:shop-api' }))?.props.autoFocus).toBe(true)
    await seen.clock.advance(1500)
    await ui.press({ key: 'all' })
    expect(commands(seen).sort()).toEqual(['give shop-k3fz --answer=project:shop-api', 'give shop-k3fz --answer=project:shop-config'])
    await ui.unmount()
  })

  test(`${surface}: every project has its own work, and an app can be opened and closed`, async ($, on) => {
    const work = { commits: 5, unsaved: 1, projects: { '': { commits: 3, unsaved: 0 }, 'shop-api': { commits: 2, unsaved: 0 } } }
    const seen = engine(on, [{ ...calm, current: { ...box, work, projects: [...box.projects, api], apps: [{ asked: 'app:3000,4000', port: 3000, isUp: true }] }, waiting: [more('app:5173', 'app', 'localhost:5173', 'An app in the sandbox')] }])
    await begin($, seen, surface)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ key: 'send' }))?.props.label).toBe('New work, not sent yet, 5 new commits in 2 projects: Review and send')
    for (const words of [/2 new commits/, /3 new commits/, /^shop-api/, /^localhost:3000/, /running/i, /something to show you/]) await has(ui, words)
    for (const key of ['give-shop-k3fz app:3000,4000', 'back-shop-k3fz app:3000,4000', 'give-shop-k3fz app:5173', 'out-shop-k3fz shop-api']) {
      await seen.clock.advance(1500)
      await ui.press({ key })
    }
    expect(commands(seen)).toEqual(['give shop-k3fz --answer=app:3000,4000', 'give shop-k3fz --back=app:3000,4000', 'give shop-k3fz --answer=app:5173', 'give shop-k3fz --project --back=shop-api'])
    await ui.unmount()
  })

  test(`${surface}: when Claude is done, the work is there to read, and one press sends what is chosen`, async ($, on) => {
    const item = (project: string, part: Partial<Item> = {}): Item => ({
      id: `${project}:claude/x`, project, branch: 'claude/x', tip: `tip-${project}`, goal: { kind: 'server', where: 'github.com/me/shop', base: 'main' }, isUpdate: false, baseToo: false, title: 'Add genres', text: 'Each song has a genre now.', about: `This is new in ${project}.`,
      commits: ['0a3030b  Show the genre'], files: [{ file: 'server.js', added: 1, removed: 1, diff: '@@ -1 +1 @@\n-old\n+new' }], checks: [], problem: null, ...part,
    })
    const items = [item('shop', { checks: [{ file: '.github/workflows/ci.yml', why: 'runs in GitHub Actions' }] }), item('shop-api'), item('shop-config', { goal: { kind: 'project', where: '/code/shop-config', base: null } })]
    const results = [{ project: 'shop', branch: 'claude/x', kind: 'server', url: 'https://github.com/me/shop/pull/7', isMade: true, isNew: true }, { project: 'shop-config', branch: 'claude/x', kind: 'project' }]
    const seen = engine(on, [calm, { ...calm, current: { ...box, wantsToSend: '2026-12-23T10:00:00Z' } }], { run: (argv: string[]) => ({ exitCode: 0, stderr: '', stdout: JSON.stringify(argv.includes('--review') ? { name: box.name, items, left: ['shop: 1 uncommitted file'] } : { results }) }) })
    await begin($, seen, surface)
    const ui = await $.ui.mount({ ...PANE, surface })
    // It says so clearly, and opens nothing by itself.
    await has(ui, /^Claude is finished$/)
    await has(ui, /^Your next step: look at 3 new commits, and send it$/)
    expect(commands(seen)).toEqual([])
    expect(seen.toasts.at(-1)).toMatch(/Claude is finished/)
    await ui.press({ key: 'send' })
    for (const words of [/^Review and send \(3 projects\)$/, /^shop-api$/, /^This is new in shop-api\.$/, /^This is new in shop-config\.$/, /^Pull request to main, 1 commit$/, /New branch in your project/, /ci\.yml runs in GitHub Actions/, /^Add genres$/, /Not committed, so not sent: shop: 1 uncommitted file/]) await has(ui, words)
    expect((await ui.findAll({ type: 'Text', text: /^Each song has a genre now\.$/ })).length).toBe(1) // the same text for all, said once
    expect(await ui.find({ type: 'Code' })).toBe(undefined)
    await ui.press({ key: 'file-shop:claude/x server.js' })
    expect((await ui.find({ type: 'Code' }))?.props.source).toContain('+new')
    expect((await ui.find({ key: 'review-send' }))?.props.label).toMatch(/: Send all 3$/)
    await ui.press({ key: 'review-send' }) // it just came up, so this may be a slip
    expect(commands(seen)).toEqual(['send shop-k3fz --review'])
    await seen.clock.advance(1500)
    await ui.press({ key: 'off-shop-api:claude/x' })
    await ui.press({ key: 'review-send' })
    expect(commands(seen).at(-1)).toBe('send shop-k3fz --tip=tip-shop --tip=tip-shop-config --as=pull --open')
    for (const words of [/draft pull request is open/, /git switch claude\/x/]) await has(ui, words)
    expect((await ui.find({ type: 'Link' }))?.props.href).toBe('https://github.com/me/shop/pull/7')
    await ui.press({ key: 'review-close' })
    await has(ui, /Running/)
    await ui.unmount()
  })
}

test('a new sandbox gets the projects of the last time, unless the person switches them off', async ($, on) => {
  const together = [{ name: 'shop-api', from: '~/code/shop-api', folder: '/code/shop-api' }, { name: 'shop-config', from: '~/code/shop-config', folder: '/code/shop-config' }]
  const seen = engine(on, [{ ...none, project: { ...project, together } }])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /as last time/)
  await ui.press({ key: 'with-/code/shop-config' })
  await has(ui, /^Left out$/)
  await talkTo($, seen, 'hello')
  expect(seen.talks[0].args).toEqual(['/code/shop', '--chat=chat-1', '--profile=web', '--model=m', '--with=/code/shop-api'])
  await ui.unmount()
})

test('a request is never hidden behind the review', async ($, on) => {
  const seen = engine(on, [some], { run: { exitCode: 0, stderr: '', stdout: JSON.stringify({ name: box.name, items: [], left: [] }) } })
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'send' })
  await has(ui, /nothing new to send/)
  await has(ui, /also asks for icanhazdadjoke\.com/)
  await ui.press({ key: 'review-asks' })
  await has(ui, /Waiting for you/)
  await ui.unmount()
})

const GB = 1024 ** 3
const many: Fleet = {
  memory: { used: 4 * GB, total: 24 * GB }, disk: { used: 12.6e9, free: 600e9 }, shared: 2.9e9,
  boxes: [
    { name: 'blog-a1b2', isOn: false, memory: 0, disk: 0.4e9, title: 'Web', projects: ['blog'], made: '2 days ago', isMaking: false },
    { name: 'tune-c3d4', isOn: true, memory: 3 * GB, disk: 1.8e9, title: 'Web', projects: ['tune', 'tune-api', 'tune-config'], made: '1 hour ago', isMaking: false },
    { name: 'shop-k3fz', isOn: true, memory: null, disk: 0.6e9, title: 'Strict', projects: ['shop'], made: 'just now', isMaking: false },
    { name: 'other', isOn: false, memory: 0, disk: 0.1e9, title: null, projects: [], made: null, isMaking: false },
  ],
}
for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}: the overview has every sandbox with its memory and disk, and turns off and deletes`, async ($, on) => {
    const seen = engine(on, [some], { run: (args: string[]) => ({ exitCode: 0, stderr: '', stdout: args[0] === 'list' ? JSON.stringify(many) : 'ok' }) })
    await begin($, seen, surface)
    expect(commands(seen)).toEqual([]) // nothing is measured before the person asks for it
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'fleet' })
    await seen.clock.advance(100)
    for (const words of [/^All sandboxes$/, /^2 of 4 on/, /^4\.0 GB$/, /^of 24\.0 GB$/, /^12\.6 GB$/, /^600 GB still free$/, /^tune \+ 2 more$/, /^3\.0 GB$/, /^1\.8 GB$/, /^unknown$/, /open here/, /^Not made with/, /also asks for icanhazdadjoke\.com/]) await has(ui, words)
    // Every one can be deleted. One that something else made can't be turned off here.
    const keys = (await ui.findAll({ type: 'Button' })).map((b: any) => b.key ?? b.props.key)
    expect(keys).toEqual(['fleet-asks', 'fleet-close', 'stop-shop-k3fz', 'remove-shop-k3fz', 'stop-tune-c3d4', 'remove-tune-c3d4', 'remove-blog-a1b2', 'remove-other'])
    const did = () => commands(seen).filter((c: string) => c !== 'list --panel')
    await ui.press({ key: 'stop-tune-c3d4' })
    await has(ui, /It is off/)
    // Deleting asks first.
    await ui.press({ key: 'remove-blog-a1b2' })
    await has(ui, /^Delete it, with its chat/)
    await ui.press({ key: 'keep-blog-a1b2' })
    expect(did()).toEqual(['stop tune-c3d4'])
    await ui.press({ key: 'remove-blog-a1b2' })
    await ui.press({ key: 'sure-blog-a1b2' })
    // Nobody can look into this one, so the first question says it, and is the only one.
    await ui.press({ key: 'remove-other' })
    await has(ui, /not made with \/sandboxed, so nobody can tell/)
    await ui.press({ key: 'sure-other' })
    expect(did()).toEqual(['stop tune-c3d4', 'remove blog-a1b2', 'remove other --anyway'])
    // It measures again by itself, until the person goes back.
    const before = commands(seen).length
    await seen.clock.advance(4100)
    expect(commands(seen).length).toBe(before + 1)
    await ui.press({ key: 'fleet-close' })
    await has(ui, /Waiting for you/)
    await seen.clock.advance(4100)
    const after = commands(seen).length
    await seen.clock.advance(20_000)
    expect(commands(seen).length).toBe(after)
    await ui.unmount()
  })
}

test('a sandbox with work that was not sent is only deleted after a second yes, that says what would be lost', async ($, on) => {
  const seen = engine(on, [calm], { run: (args: string[]) => (args[0] === 'list' ? { exitCode: 0, stderr: '', stdout: JSON.stringify(many) } : args.includes('--anyway') ? { exitCode: 0, stdout: 'ok', stderr: '' } : { exitCode: 4, stdout: '', stderr: 'Error: blog-a1b2 has work that would be lost: 2 commits not sent. It was not deleted.\n  Send the work first: sandbox send blog-a1b2\n' }) })
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'fleet' })
  await seen.clock.advance(100)
  await ui.press({ key: 'remove-blog-a1b2' })
  await ui.press({ key: 'sure-blog-a1b2' })
  await has(ui, /^blog-a1b2 has work that would be lost: 2 commits not sent\. Delete it anyway\? This can't be undone\.$/)
  await hasNot(ui, /Problem/)
  await ui.press({ key: 'keep-blog-a1b2' })
  await ui.press({ key: 'remove-blog-a1b2' })
  await ui.press({ key: 'sure-blog-a1b2' })
  expect(commands(seen).filter((c: string) => /anyway/.test(c))).toEqual([])
  await ui.press({ key: 'sure-blog-a1b2' })
  expect(commands(seen).filter((c: string) => /anyway/.test(c))).toEqual(['remove blog-a1b2 --anyway'])
  await has(ui, /It is deleted/)
  await ui.unmount()
})

test('the old name /box does the same', async ($, on) => {
  const seen = engine(on, [none])
  await $.session.start({ cwd: '/code/shop', surface: 'desktop', isInteractive: true })
  expect(seen.names).toEqual(['box'])
  expect((await $.command.run({ command: 'box', args: 'delete' })).text).toContain('Delete button')
  expect(seen.opened).toBe(1)
})

test('where no panel can be shown, /box says to type the full name', async ($, on) => {
  const seen = engine(on, [none], { isPlaced: false })
  on('ui.panes', () => ({ value: [] }))
  await $.session.start({ cwd: '/code/shop', surface: 'desktop', isInteractive: true })
  const said = $.command.run({ command: 'box', args: '' })
  for (let i = 0; i < 60; i += 1) await seen.clock.advance(100)
  expect((await said).text).toContain('Type /sandboxed instead')
})

test('/sandboxed delete asks about the sandbox of this chat, and an unknown word never goes to Claude in there', async ($, on) => {
  const seen = engine(on, [calm], { run: (args: string[]) => ({ exitCode: 0, stderr: '', stdout: args[0] === 'list' ? JSON.stringify(many) : 'ok' }) })
  await begin($, seen, 'desktop')
  expect((await $.command.run({ command: 'sandboxed', args: 'remov' })).text).toContain('There is no /sandboxed remov')
  expect((await $.command.run({ command: 'sandboxed', args: 'delete' })).text).toContain('Delete button')
  await seen.clock.advance(100)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /^Delete it, with this chat/)
  expect(commands(seen).filter((c: string) => /^remove/.test(c))).toEqual([]) // it only asks
  await ui.press({ key: 'sure-shop-k3fz' })
  expect(commands(seen)).toContain('remove shop-k3fz')
  await ui.unmount()
})

test('a failure is said in full', async ($, on) => {
  const seen = engine(on, [some], { tool: { deny: 'no such tool' }, run: { exitCode: 1, stdout: '', stderr: '\nError: Docker is not running, so the sandbox\n       can not start.\n  Start it: sbx daemon start\n' } })
  await begin($, seen, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'send' })
  expect(commands(seen)).toEqual(['send shop-k3fz --review'])
  await has(ui, /^Problem: Docker is not running, so the sandbox can not start\. Start it: sbx daemon start$/)
  await ui.unmount()
})

test('a problem is shown, also before there is anything else, and goes away by itself', async ($, on) => {
  let ui: any
  const seen = engine(on, [
    { problem: 'Docker Sandboxes does not answer.' },
    async () => {
      ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
      await has(ui, /Problem: Docker Sandboxes does not answer/)
    },
    calm,
  ])
  await begin($, seen, 'desktop')
  await has(ui, /^shop$/)
  await hasNot(ui, /Problem/)
  await ui.unmount()
})

test('a program that does not start is a problem, not an endless wait', async ($, on) => {
  const seen = engine(on, [])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /Problem: The sandbox program does not start/)
  await ui.unmount()
})

test('a folder without Git says what to type', async ($, on) => {
  const seen = engine(on, [{ ...none, project: null }])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /Turn this folder into a Git project/)
  await ui.unmount()
})

test('in a new chat the window connects after the command, and the panel still comes to life', async ($, on) => {
  const seen = engine(on, [some], { isPlaced: false })
  let isConnected = false
  on('ui.panes', () => ({ value: [{ id: 'sandbox', title: 'Sandbox', isShown: isConnected, isFocused: false, isPlaced: isConnected }] }))
  await $.session.start({ cwd: '/code/shop', surface: null, isInteractive: false })
  const said = $.command.run({ command: 'sandboxed', args: '' })
  await seen.clock.advance(1000)
  isConnected = true
  await seen.clock.advance(1000)
  expect((await said).text).toContain('works in the sandbox now')
  await seen.clock.advance(100)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /^icanhazdadjoke\.com$/)
  await ui.unmount()
})

test('the app starts a chat in an empty folder and moves it to the project: the panel follows the project', async ($, on) => {
  let stop = () => {}
  const seen = engine(on, [some, () => new Promise<void>(resolve => (stop = resolve))])
  seen.root = '/empty/spare-1'
  await $.session.start({ cwd: '/empty/spare-1', surface: 'desktop', isInteractive: true })
  seen.root = '/code/shop' // moved before the first command, without a word
  await $.command.run({ command: 'sandboxed', args: '' })
  await seen.clock.advance(100)
  expect(seen.watched).toEqual(['/code/shop'])
  seen.root = '/code/other' // moved while the panel is open
  await seen.clock.advance(3100)
  stop() // the real program is stopped by Claude Code, this stand-in is not
  await seen.clock.advance(100)
  expect(seen.watched).toEqual(['/code/shop', '/code/other'])
})

test('where no panel can be shown, the written instructions take over, but a later window still gets the news', async ($, on) => {
  const seen = engine(on, [some], { isPlaced: false })
  on('ui.panes', () => ({ value: [] }))
  on('session.attach', (_: unknown, e: any) => ({ clientId: e.clientId }))
  await $.session.start({ cwd: '/code/shop', surface: null, isInteractive: false })
  const said = $.command.run({ command: 'sandboxed', args: '' })
  await seen.clock.advance(6000)
  expect((await said).text).toBe('the written instructions')
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:1' })
  await seen.clock.advance(100)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await has(ui, /^icanhazdadjoke\.com$/)
  await ui.unmount()
})

const known = (host: string, about: string | null) => ({ name: box.name, host, about })
test('a website says what it is', async ($, on) => {
  const seen = engine(on, [{ ...calm, waiting: [known('auth.docker.io', 'Docker Hub, for the images in a Dockerfile'), known('pypi.org', 'Python packages')] }])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (const words of [/Claude needs these to build or run your project/, /^Docker Hub, for the images in a Dockerfile$/, /^Python packages$/]) await has(ui, words)
  await ui.unmount()
})

test('an app that waits does not take "Yes to all" away, and an unknown website says so', async ($, on) => {
  const app = { name: box.name, host: 'app:3000', kind: 'app' as const, file: { shown: 'localhost:3000', about: 'The app', warning: 'It runs in your browser', canGive: true } }
  const seen = engine(on, [{ ...calm, waiting: [known('pypi.org', 'Python packages'), known('x.example', null), app] }])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (const words of [/Allow only what you know/, /^Not on our list of known websites$/]) await has(ui, words)
  expect((await ui.find({ key: 'all' }))?.props.label).toBe('Yes to all 2: pypi.org, x.example')
  await ui.unmount()
})

test('a server inside the network is never part of "Yes to all", and has three answers', async ($, on) => {
  const seen = engine(on, [{ ...calm, waiting: [known('pypi.org', 'Python packages'), known('files.pythonhosted.org', 'Python packages'), { ...known('api.acme.corp', null), inside: true }] }])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (const words of [/^A server inside your network$/, /This is inside your own network/]) await has(ui, words)
  expect((await ui.find({ key: 'all' }))?.props.label).toBe('Yes to all 2: pypi.org, files.pythonhosted.org')
  await seen.clock.advance(1500)
  await ui.press({ key: `change-${box.name} api.acme.corp` })
  expect(commands(seen).at(-1)).toBe(`allow ${box.name} api.acme.corp --inside --upload`)
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) test(`${surface}: a new sandbox opens the websites and servers of the last time, unless the person switches them off`, async ($, on) => {
  const usual = [{ host: 'pypi.org', about: 'Python packages', access: 'read' }, { host: 'api.acme.corp', about: null, access: 'full', inside: true }, { host: 'x.example', about: null, access: 'read' }]
  const seen = engine(on, [{ ...none, project: { ...project, usual } }])
  await begin($, seen, surface)
  const ui = await $.ui.mount({ ...PANE, surface })
  await has(ui, /Your network, read and change/)
  if (surface === 'desktop') {
    await ui.press({ key: 'again-x.example' })
    await has(ui, /^Left out$/)
    await talkTo($, seen, 'hello')
    expect(seen.talks[0].args).toEqual(['/code/shop', '--chat=chat-1', '--profile=web', '--model=m', '--open=pypi.org', '--open=api.acme.corp', '--drop=x.example'])
  }
  await ui.unmount()
})

test('Strict opens nothing of the last time', async ($, on) => {
  const seen = engine(on, [{ ...none, project: { ...project, usual: [{ host: 'pypi.org', about: null, access: 'read' }] } }])
  await begin($, seen, 'desktop', 'strict')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'again-pypi.org' })).toBeUndefined()
  await talkTo($, seen, 'hello')
  expect(seen.talks[0].args).toEqual(['/code/shop', '--chat=chat-1', '--profile=strict', '--model=m'])
  await ui.unmount()
})

test('Claude asks to send data to a website: only read, or read and change', async ($, on) => {
  const seen = engine(on, [{ ...calm, waiting: [{ ...known('api.example.com', null), change: true, isOpen: true }, { ...known('b.example.com', null), change: true }] }])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (const words of [/^Wants to send data too$/, /^Wants to send data there$/, /could send anything there/]) await has(ui, words)
  expect(await ui.find({ key: `refuse-${box.name} api.example.com` })).toBeUndefined()
  expect(await ui.find({ key: 'all' })).toBeUndefined()
  await seen.clock.advance(1500)
  await ui.press({ key: `allow-${box.name} api.example.com` })
  expect(commands(seen)).toEqual([`give ${box.name} --answer=change:api.example.com --no`])
  await seen.clock.advance(1500)
  await ui.press({ key: `change-${box.name} b.example.com` })
  expect(commands(seen).at(-1)).toBe(`allow ${box.name} b.example.com --upload`)
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}: Claude adds files to a folder after a yes, and a drive that is gone says so`, async ($, on) => {
    const drive = '/Volumes/team'
    const ask = { name: box.name, host: `add:${drive}/reports`, kind: 'add' as const, file: { shown: `${drive}/reports`, about: 'Wants to add files here', canGive: true, warning: 'Claude can add new files here from now on.' } }
    const files = [{ shown: `${drive}/specs`, as: 'specs', canClose: true, isAway: true }, { shown: `${drive}/out`, as: `add:${drive}/out`, canClose: true, canAdd: true }]
    const seen = engine(on, [{ ...calm, current: { ...box, files }, waiting: [ask] }])
    await begin($, seen, surface)
    const ui = await $.ui.mount({ ...PANE, surface })
    for (const words of [/wants to put them here/, /add new files here from now on/, /drive or vpn off/i, /can add files, not change any/i]) await has(ui, words)
    for (const key of [`give-${box.name} add:${drive}/reports`, `back-${box.name} add:${drive}/out`]) {
      await seen.clock.advance(1500)
      await ui.press({ key })
    }
    expect(commands(seen)).toEqual([`give ${box.name} --answer=add:${drive}/reports`, `give ${box.name} --back=add:${drive}/out`])
    await ui.unmount()
  })
}

test('fast answers, one after the other: no button moves until all are answered', async ($, on) => {
  let go: (() => void)[] = []
  const pause = () => new Promise<void>(resolve => void go.push(resolve))
  const openNow = (...hosts: string[]) => ({ ...box, open: [...box.open, ...hosts.map(host => ({ host, access: 'read', canClose: true }))] })
  const seen = engine(on, [asks('a.example', 'b.example', 'c.example'), pause, { ...asks('b.example', 'c.example', 'd.example'), current: openNow('a.example') }, pause, { ...calm, current: openNow('a.example', 'b.example', 'c.example', 'd.example') }])
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Every card of the map from the top, with its height.
  const hosts = async () => (await ui.findAll({ type: 'Text', text: /^[a-d]\.example$/ })).map((one: any) => one.text)
  const heights = async () => (await ui.findAll({ type: 'Box' })).map((one: any) => one.props.height).filter((h: unknown) => typeof h === 'number')
  await seen.clock.advance(1500)
  const before = await heights()
  await ui.press({ key: 'allow-shop-k3fz a.example' })
  await ui.press({ key: 'refuse-shop-k3fz b.example' }) // at once, without a pause
  expect(commands(seen)).toEqual(['allow shop-k3fz a.example', 'block shop-k3fz b.example'])
  expect(await heights()).toEqual(before)
  expect(await hosts()).toEqual(['a.example', 'b.example', 'c.example'])
  for (const words of [/^✓ Open$/, /^✕ Stays closed$/, /Waiting for you \(1\)/]) await has(ui, words)
  expect(await ui.find({ key: 'ok' })).toBe(undefined) // no message that pushes the list down
  // Another request comes, below the others. The ones above can still be answered at once.
  go[0]!()
  await seen.clock.advance(10)
  expect(await hosts()).toEqual(['a.example', 'b.example', 'c.example', 'd.example'])
  await ui.press({ key: 'allow-shop-k3fz c.example' })
  await ui.press({ key: 'allow-shop-k3fz d.example' })
  expect(commands(seen).slice(2)).toEqual(['allow shop-k3fz c.example', 'allow shop-k3fz d.example'])
  await has(ui, /^All answered/)
  go[1]!()
  await seen.clock.advance(10)
  await has(ui, /^All answered/)
  // Only then the list is put in order.
  await seen.clock.advance(3000)
  await hasNot(ui, /^All answered/)
  expect(await ui.find({ key: 'close-shop-k3fz a.example' })).toBeDefined()
  await ui.unmount()
})

test('a request that did not work stays, with its buttons, and can come back after an answer', async ($, on) => {
  const seen = engine(on, [asks('a.example', 'b.example')], { run: (argv: string[]) => ({ exitCode: argv.includes('a.example') ? 1 : 0, stdout: '', stderr: argv.includes('a.example') ? 'Error: no VPN' : '' }) })
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await seen.clock.advance(1500)
  await ui.press({ key: 'allow-shop-k3fz a.example' })
  await has(ui, /^Problem: no VPN/)
  expect(await ui.find({ key: 'allow-shop-k3fz a.example' })).toBeDefined()
  await has(ui, /Waiting for you \(2\)/)
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) test(`${surface}: work with a server goes there as a pull request or only a branch, or stays on this computer`, async ($, on) => {
  const item = { id: ':claude/x', project: 'shop', branch: 'claude/x', tip: 't1', goal: { kind: 'server', where: 'github.com/me/shop', base: 'main' }, isUpdate: false, baseToo: false, title: 'Add genres', text: '', about: '', commits: ['0a3030b  Show it'], files: [], checks: [], problem: null }
  const seen = engine(on, [{ ...calm, current: { ...box, wantsToSend: '2026-12-23T10:00:00Z' } }], { run: (argv: string[]) => ({ exitCode: 0, stderr: '', stdout: JSON.stringify(argv.includes('--review') ? { name: box.name, items: [item], left: [] } : { results: [{ project: 'shop', branch: 'claude/x', kind: 'server', isPushed: true, url: 'https://github.com/me/shop/compare/x' }] }) }) })
  await begin($, seen, surface)
  const ui = await $.ui.mount({ ...PANE, surface })
  await ui.press({ key: 'send' })
  const word = async () => String((await ui.find({ key: 'review-send' }))?.props.label).split(': ').at(-1)
  expect(await word()).toBe('Send pull request')
  await ui.press({ key: 'way-save' })
  expect(await word()).toBe('Save as a branch')
  for (const words of [/Nothing leaves this computer/, /^New branch in your project/]) await has(ui, words)
  await ui.press({ key: 'way-push' })
  expect(await word()).toBe('Push the branch')
  await has(ui, /^New branch on github\.com/)
  await seen.clock.advance(1500)
  await ui.press({ key: 'review-send' })
  expect(commands(seen).at(-1)).toBe('send shop-k3fz --tip=t1 --as=push --open')
  await has(ui, /^Pushed, as the branch claude\/x\.$/)
  await ui.press({ key: 'review-close' })
  expect((await ui.find({ key: 'send' }))?.props.label).toMatch(/^Claude is finished, Your next step/)
  await ui.unmount()
})

test('pressing many switches fast: none jumps back, and the last press on each counts', async ($, on) => {
  const waits: (() => void)[] = []
  const hold = () => new Promise<void>(resolve => void waits.push(resolve))
  const hosts = ['a.example', 'b.example', 'c.example']
  // What the sandbox program says: which are closed by then, and when it looked.
  const news = (at: number, ...closed: string[]) => ({ ...calm, at, current: { ...box, refused: closed, open: hosts.filter(host => !closed.includes(host)).map(host => ({ host, access: 'read', canClose: true })) } })
  const lines: any[] = [news(0), hold]
  const answers: Record<string, () => void> = {}
  const seen = engine(on, lines, { run: (argv: string[]) => argv[0] === 'join' ? undefined : new Promise(resolve => { answers[`${argv[0]} ${argv[2]}`] = () => resolve({ exitCode: 0, stdout: '', stderr: '' }) }) })
  await begin($, seen, 'desktop')
  const now = async () => Number(await seen.clock.now())
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const isOpen = async () => Promise.all(hosts.map(async host => !!(await ui.find({ key: `close-shop-k3fz ${host}` }))))
  await seen.clock.advance(1500)
  const presses = hosts.map(host => ui.press({ key: `close-shop-k3fz ${host}` }))
  await seen.clock.advance(10)
  expect(await isOpen()).toEqual([false, false, false]) // at once
  // The first is done, and news arrives from before the others were.
  answers['block a.example']!()
  await presses[0]
  lines.push(news((await now()) + 1, 'a.example'), hold, news((await now()) - 5000), hold)
  waits[0]!()
  await seen.clock.advance(10)
  expect(await isOpen()).toEqual([false, false, false])
  // The person changes their mind about b while it is still closing.
  const again = ui.press({ key: 'reopen-shop-k3fz b.example' })
  await seen.clock.advance(10)
  expect(await isOpen()).toEqual([false, true, false])
  expect(commands(seen)).toEqual(['block shop-k3fz a.example', 'block shop-k3fz b.example', 'block shop-k3fz c.example'])
  answers['block b.example']!()
  answers['block c.example']!()
  await seen.clock.advance(10)
  expect(commands(seen).at(-1)).toBe('allow shop-k3fz b.example')
  answers['allow b.example']!()
  await Promise.all([again, ...presses])
  // News that was gathered too early changes nothing. In the end the news is right.
  waits[1]!()
  await seen.clock.advance(10)
  expect((await isOpen()).slice(1)).toEqual([true, false])
  lines.push(news((await now()) + 1, 'a.example', 'c.example'), hold)
  waits[2]!()
  await seen.clock.advance(20000)
  expect(await isOpen()).toEqual([false, true, false])
  await ui.unmount()
})

test('a switch goes back when the work failed, and says why', async ($, on) => {
  const seen = engine(on, [calm], { run: (argv: string[]) => (argv[0] === 'block' ? { exitCode: 1, stdout: '', stderr: 'Error: Docker is off' } : undefined) })
  await begin($, seen, 'desktop')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await seen.clock.advance(1500)
  await ui.press({ key: 'close-shop-k3fz pypi.org' })
  await has(ui, /^Problem: Docker is off/)
  expect(await ui.find({ key: 'close-shop-k3fz pypi.org' })).toBeDefined()
  await ui.unmount()
})
