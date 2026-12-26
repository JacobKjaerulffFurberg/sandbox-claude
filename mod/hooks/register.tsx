// The sandbox panel. It shows what "sandbox watch" prints, and its buttons run sandbox commands.
// All checks are in sandbox itself, on this computer. Website names come from the sandbox: data only.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement } from 'claude-code'

import type { Asked, Doing, Fleet, Note, Request, Result, Review, Seat, Slot, Usual, View } from '../types'
import { badge, cube, ICONS, spark, TINT, toggle, wires } from './art'
import type { Kind, Wire } from './art'
import { answer as talk, forget, hangUp, resultOf, STEP_TOOLS, STEPS, take } from './chat'
import { drawFleet } from './fleet'
import { bigButton, chosen, drawReview, sendWords } from './review'
import { PROGRAM } from './where'

const PANE = 'sandbox'
const TITLE = 'Sandbox'
const SHOWN = 10
const WIDE = 58 // from this many columns, the map has the sandbox at the left and the websites at the right
const LONG = /[./]|[^./]{16}(?=[^./]{4})/g // where a long website name or path may go on in the next line
const HUB = 10 // rows of text that the sandbox takes in the map
const SETTLE = 1000 // how long the list must stand still before a button on it works
const REST = 2500 // how long answered requests stay on screen after the last answer
const LATE = 15000 // how long a switch waits for the news to agree. After that, the news is right
const SLOW = 8000 // how long the list may still hold a request that was answered
const TELL_AGAIN = 60_000
const MEASURE_AGAIN = 4000
const PATIENCE = 5000 // how long a new chat may take to connect its window
// A chat that nothing was said in yet has not taken its sandbox. Until then, that one can belong to another chat.
const isOthers = (at: Seat | null, now: View | null) => !now?.current || (!!at && !at.hasTalked && !now.current.isMine)
const EMPTY: View = { project: null, making: false, current: null, waiting: [] }

// What to know before a yes.
const INSIDE = 'This is inside your own network. Claude gets what your computer can get there, without your passwords.'
// The same for a website that Claude may send data to.
const CHANGE = 'Claude could send anything there that it can read in the sandbox.'
// What a button says while its answer is on the way.
const BUSY = { allow: 'Opening', change: 'Opening', reopen: 'Opening', refuse: 'Keeping it closed', close: 'Closing', give: 'Opening', keep: 'Telling Claude', back: 'Closing', out: 'Taking it out' } as const
type Answer = keyof typeof BUSY
type Flip = 'close' | 'reopen' | 'back' | 'out'
const busyWords = (one: Request, kind: Answer) => (kind === 'give' && one.kind === 'project' ? 'Copying' : BUSY[kind])
// What a card says after the answer.
const DID = { allow: 'Open', change: 'Open', refuse: 'Stays closed', give: 'You said yes', keep: 'You said no' } as const
const didWords = (one: Request, kind: string) => (one.kind === 'app' ? (kind === 'give' ? 'Open in your browser' : 'Stays closed') : (DID[kind as keyof typeof DID] ?? 'Answered'))
const isYes = (kind: string) => kind !== 'refuse' && kind !== 'keep'
const PROFILES = { strict: 'Strict', web: 'Web' } as const

const view = atom({ plugin: 'sandbox', key: 'view' } as const, null, { shape: 'view-9' })
const note = atom({ plugin: 'sandbox', key: 'note' } as const, null, { shape: 'note-1' })
const answering = atom({ plugin: 'sandbox', key: 'answering' } as const, {}, { shape: 'answering-1' })
// The requests as they stand on screen. One that is answered keeps its place and its size until all are answered, so no
// button moves while a person goes through them.
const slots = atom({ plugin: 'sandbox', key: 'slots' } as const, [], { shape: 'slots-1' })
// The switches that were pressed, as the person left them. What they show is this, and not the news from "sandbox watch",
// until that has caught up: the news is always a little late.
const wishes = atom({ plugin: 'sandbox', key: 'wishes' } as const, {}, { shape: 'wishes-1' })
const isOn = atom({ plugin: 'sandbox', key: 'isOn' } as const, false, { shape: 'on-1' })
// Whether this chat works in the sandbox, and whether something was already said there.
const seat = atom({ plugin: 'sandbox', key: 'seat' } as const, null, { shape: 'seat-1' })
const newKind = atom({ plugin: 'sandbox', key: 'kind' } as const, 'web', { shape: 'kind-2' })
const review = atom({ plugin: 'sandbox', key: 'review' } as const, null, { shape: 'review-2' })
// The projects and websites of last time that a new sandbox goes without.
const left = atom({ plugin: 'sandbox', key: 'without' } as const, [], { shape: 'without-1' })
// The overview of all sandboxes, whether it is on screen, and what a press there is doing.
const fleet = atom({ plugin: 'sandbox', key: 'fleet' } as const, null, { shape: 'fleet-1' })
const isFleet = atom({ plugin: 'sandbox', key: 'isFleet' } as const, false, { shape: 'isFleet-1' })
const doing = atom({ plugin: 'sandbox', key: 'doing' } as const, null, { shape: 'doing-1' })
const zoom = atom({ plugin: 'sandbox', key: 'zoom' } as const, 1, { shape: 'zoom-1' })

let folder = '.'
let chat = '' // the id of this chat
let isSeated = false // the same as "seat", for when that can't be read
let steps: { dispose: () => Promise<unknown> }[] = []
let watching: AsyncGenerator<unknown> | null = null
let isFollowing = false
let isClosedByPerson = false
let isMeasuring = false
let movedAt = 0 // when the requests, or everything, moved
let shiftedAt = 0 // when what stands below the requests moved
let ringAt = 0 // when the keyboard was put on another button
let places: string[] = [] // the websites in the order they came, so that a switch never moves one
let toldAt = 0
let drawn: string[] = [] // the keys of the buttons, in the order they are drawn
let ring: string | null = null // the button that has the keyboard
const short = (name: string) => name.slice(-4)
// These can be opened to read, or also to change things. And what to know before that.
const hasTwo = (one: Request) => !!(one.inside || one.change)
const warningOf = (one: Request) => one.file?.warning ?? (one.inside ? INSIDE : one.change ? CHANGE : undefined)
const called = (one: Request) => one.file?.shown ?? one.host
const fileWords = (one: { canAdd?: boolean; isAway?: boolean }) => (one.canAdd ? 'Can add files, not change any' : one.isAway ? 'Not there. Drive or VPN off?' : 'Can read, not change')
const idOf = (one: Request) => `${one.name} ${one.host}`

const say = async ($: EngineInterface, text: string, kind: Note['kind']) => {
  if (kind === 'problem') movedAt = await $.clock.now() // the message pushes everything down
  await update($, note, () => ({ text, kind }))
}

const open = ($: EngineInterface) => $.ui.open({ id: PANE, title: TITLE, columns: 60 })

// True once the panel is on screen. In a new chat the first command runs before the app has connected its window,
// so a "no" can turn into a "yes" a moment later. Where nothing can ever show a panel, such as "claude -p", it stays "no".
async function show($: EngineInterface) {
  const opened = await open($)
  if (opened.isPlaced) return true
  $.ui.log(`sandbox panel is not on screen yet: ${opened.reason}`, { to: 'debug' })
  for (let waited = 0; waited < PATIENCE; waited += 200) {
    await $.clock.sleep(200)
    if ((await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced)) return true
  }
  return false
}

// Claude Desktop starts a chat in an empty folder, ahead of time, and moves it to the project afterwards. So the folder
// that the chat started in says nothing: ask again each time, and start over when it is another one.
async function locate($: EngineInterface) {
  const root = (await $.session.root()) || folder
  const id = (await read($, seat))?.chat ?? (await $.session.id())
  if (root === folder && id === chat) return
  folder = root
  chat = id
  await update($, view, () => null)
  await update($, slots, () => [])
  await watching?.return(undefined)
}

// Keeps the panel up to date for as long as this chat is open.
function follow($: EngineInterface) {
  if (isFollowing) return
  isFollowing = true
  // Left over from before the panel was started again: nobody is at work on these any more.
  void Promise.all([update($, answering, () => ({})), update($, wishes, () => ({}))]).catch(() => {})
  const stopped = () => void (isFollowing = false) // The chat was closed, or the panel was updated.
  // Nothing tells us when an open chat moves to another folder.
  void (async () => {
    for (;;) {
      await $.clock.sleep(3000)
      await locate($)
    }
  })().catch(stopped)
  void (async () => {
    for (;;) {
      let answered = false
      const here = `${folder} ${chat}`
      try {
        let rest = ''
        const news = $.process.spawn({ argv: [...PROGRAM, 'watch', folder, `--chat=${chat}`] })
        watching = news
        for await (const piece of news) {
          if (`${folder} ${chat}` !== here) break
          if (piece.stream !== 'stdout') continue
          const lines = (rest + piece.text).split('\n')
          rest = lines.pop() ?? ''
          for (const line of lines) if (line) await arrive($, JSON.parse(line) as View)
          answered ||= lines.length > 0
        }
      } catch (error) {
        $.ui.log(`sandbox watch: ${String(error)}`, { to: 'debug' })
      }
      if (`${folder} ${chat}` !== here) continue
      if (!answered) await arrive($, { ...EMPTY, problem: 'The sandbox program does not start. Install it again.' })
      await $.clock.sleep(5000)
    }
  })().catch(stopped)
}

function slotsFor(old: Slot[], next: View, busy: Record<string, string>, now: number): Slot[] {
  const waiting = new Map(next.waiting.map(one => [idOf(one), one]))
  const kept = old.filter(({ one }) => one.name === next.current?.name).map((slot): Slot => {
    const id = idOf(slot.one)
    const still = waiting.get(id)
    waiting.delete(id)
    if (still) return slot.did && now - slot.at < SLOW ? slot : { one: still, did: null, isYes: false, at: 0 }
    const kind = busy[id] ?? ''
    return slot.did ? slot : { ...slot, did: didWords(slot.one, kind), isYes: isYes(kind), at: now }
  })
  return [...kept, ...[...waiting.values()].map(one => ({ one, did: null, isYes: false, at: 0 }))]
}
// Takes the answered requests off the screen, once nobody is busy with that list any more.
async function tidy($: EngineInterface): Promise<void> {
  const isDone = (all: Slot[]) => all.length > 0 && all.every(slot => slot.did)
  if (!isDone(await read($, slots))) return
  await $.clock.sleep(REST)
  const all = await read($, slots)
  const now = await $.clock.now()
  if (!isDone(all) || all.some(slot => now - slot.at < REST)) return
  // The news still has one of them as a request. Without this it would come back for a moment, with its buttons.
  const waiting = new Set(((await read($, view))?.waiting ?? []).map(idOf))
  if (all.some(slot => waiting.has(idOf(slot.one)) && now - slot.at < SLOW)) return tidy($)
  movedAt = now
  await update($, slots, () => [])
}
const tidyLater = ($: EngineInterface) => void tidy($).catch(() => {})

// Where a switch really stands, as far as the news goes.
const stoodOpen = (seen: View | null, { host }: Request) => {
  const box = seen?.current
  return !!box && (box.open.some(one => one.host === host) || box.files.some(one => one.as === host) || box.projects.some(one => one.as === host) || box.apps.some(one => one.asked === host))
}
// Lets go of the switches that the news agrees with. News that was gathered before the work was done says nothing yet.
async function dropWishes($: EngineInterface, next: View, now: number) {
  await update($, wishes, all => Object.fromEntries(Object.entries(all).filter(([, wish]) =>
    !wish.doneAt || (now - wish.doneAt < LATE && !((next.at ?? now) >= wish.doneAt && stoodOpen(next, wish.one) === wish.isOpen)))))
}
const isDone = (seen: View | null) => Boolean(seen?.current?.wantsToSend && !seen.current.isWorking)

async function arrive($: EngineInterface, next: View) {
  // A problem keeps the last good picture on screen.
  if (next.problem) return update($, view, old => ({ ...(old ?? EMPTY), problem: next.problem }))
  const old = await read($, view)
  const before = (old?.waiting ?? []).map(idOf)
  const now = await $.clock.now()
  const [stood, busy] = [await read($, slots), await read($, answering)]
  const stand = slotsFor(stood, next, busy, now)
  const looks = (all: Slot[]) => all.map(({ one }) => JSON.stringify(one))
  const [was, is] = [looks(stood), looks(stand)]
  // More requests at the end move only what stands below them.
  if (!was.length ? is.length : was.some((one, i) => is[i] !== one)) movedAt = now
  if (!old?.current?.work?.commits !== !next.current?.work?.commits) movedAt = now
  if (was.length !== is.length || (['files', 'apps', 'projects'] as const).some(what => old?.current?.[what].length !== next.current?.[what].length)) shiftedAt = now
  await update($, slots, () => stand)
  tidyLater($)
  await update($, view, () => next)
  await dropWishes($, next, now)

  // What another chat asks for is shown there.
  if (isOthers(await read($, seat), next)) return
  // Claude is done. The review only opens when the person presses the button, which stands out until then.
  if (isDone(next) && !isDone(old)) {
    if (!isClosedByPerson) void open($)
    const text = 'Claude is finished. Your next step: Review and send'
    $.ui.toast(text)
    if (old) await $.ui.notify(text, { title: TITLE, key: 'done' }).catch(() => {})
  }
  const fresh = next.waiting.filter(one => !before.includes(idOf(one)))
  if (!old || !fresh.length) return
  await update($, note, said => (said?.kind === 'done' ? null : said))
  // One message for a whole row of requests, not one for each.
  if (before.length && now - toldAt < TELL_AGAIN) return
  toldAt = now
  const isShown = !isClosedByPerson && (await open($)).isPlaced
  const more = fresh.length > 1 ? ` and ${fresh.length - 1} more` : ''
  const what = fresh[0]?.file ? called(fresh[0]) : fresh[0]?.host
  const text = `${fresh[0]?.kind === 'app' ? `Your app runs in the sandbox: ${what}` : `Claude in the sandbox asks for ${what}`}${more}.${isShown ? '' : ' To answer, type /sandboxed'}`
  $.ui.toast(text)
  await $.ui.notify(text, { title: TITLE, key: 'request' }).catch(() => {})
}

// What went wrong and what to do, from the lines that sandbox prints.
const WOULD_LOSE = 4 // from src/commands/remove.mjs
const problemIn = (printed: string) =>
  /^Error: *([^]+)/m.exec(printed)?.[1]?.replace(/\s+/g, ' ').trim().slice(0, 400) ?? 'That did not work. Try again.'

// Returns what it printed if it worked. If not, the panel says why.
async function run($: EngineInterface, args: string[], onLoss?: (why: string) => void) {
  try {
    const { exitCode, stdout, stderr } = await $.process.run([...PROGRAM, ...args], { cwd: folder, timeoutMs: 600_000 })
    if (exitCode === 0) return stdout || ' '
    if (exitCode === 130) await update($, note, () => null) // the person cancelled a window
    else if (exitCode === WOULD_LOSE && onLoss) onLoss(problemIn(`${stderr}\n${stdout}`).replace(/ It was not deleted\..*$/, ''))
    else await say($, problemIn(`${stderr}\n${stdout}`), 'problem')
  } catch {
    await say($, 'That did not work. Try again.', 'problem')
  }
  return null
}

// Each of these returns what to say if it worked.
async function allow($: EngineInterface, one: Request, then: string, canChange = false) {
  const onlyRead = one.change && !canChange
  const isReady = onlyRead && one.isOpen
  const worked = (isReady || (await run($, ['allow', one.name, one.host, ...(one.inside ? ['--inside'] : []), ...(canChange ? ['--upload'] : [])]))) && (!onlyRead || (await run($, ['give', one.name, `--answer=change:${one.host}`, '--no'])))
  return worked && `${one.host} is open${canChange ? ' to read and change' : onlyRead ? ', only to read' : ''}. ${then}`
}
async function close($: EngineInterface, one: Request, wasOpen: boolean) {
  const worked = await run($, ['block', one.name, one.host])
  return worked && (wasOpen ? `${one.host} is closed again.` : `${one.host} stays closed. Claude goes on without it.`)
}
// Claude can read the file as it is now, and can't change it. This computer puts it there.
async function give($: EngineInterface, one: Request, answer: 'give' | 'keep') {
  const worked = await run($, ['give', one.name, `--answer=${one.host}`, ...(answer === 'keep' ? ['--no'] : [])])
  return worked && (one.kind === 'app' ? 'The app is open in your browser.' : didWords(one, answer))
}
async function takeBack($: EngineInterface, one: Request) {
  const worked = await run($, ['give', one.name, `--back=${one.host}`])
  return worked && (one.host.startsWith('add:') ? "Claude can't add files there any more." : one.kind === 'app' || one.host.startsWith('app:') ? 'The app is closed.' : "Claude can't read it any more.")
}
async function takeOut($: EngineInterface, one: Request) {
  const worked = await run($, ['give', one.name, '--project', `--back=${one.host}`])
  return worked && 'It is out of the sandbox. Your own project did not change.'
}
const work = ($: EngineInterface, one: Request, answer: Answer) =>
  answer === 'give' || answer === 'keep' ? give($, one, answer)
  : answer === 'allow' ? allow($, one, 'Claude goes on by itself. If not, tell it: Try again')
  : answer === 'change' ? allow($, one, 'Claude goes on by itself. If not, tell it: Try again', true)
  : answer === 'reopen' ? allow($, one, 'Tell Claude: Try again')
  : answer === 'back' ? takeBack($, one)
  : answer === 'out' ? takeOut($, one)
  : close($, one, answer === 'close')

// Something moved a moment ago, so this press may be meant for another button. The message floats: it moves nothing itself.
async function isTooSoon($: EngineInterface, isBelow = false) {
  const now = await $.clock.now()
  if (now - Math.max(movedAt, ringAt, isBelow ? shiftedAt : 0) >= SETTLE) return false
  $.ui.toast('The list just changed. Look again, then choose.')
  return true
}
// The card of an answered request says so, in its place.
async function settleSlots($: EngineInterface, answers: Map<string, Answer>) {
  const at = await $.clock.now()
  await update($, slots, all => all.map(slot => {
    const kind = answers.get(idOf(slot.one))
    return kind ? { ...slot, did: didWords(slot.one, kind), isYes: isYes(kind), at } : slot
  }))
  tidyLater($)
}
// Yes to everything that is on screen now.
async function pressAll($: EngineInterface, all: Request[]) {
  const busy = await read($, answering)
  const open = all.filter(one => !(idOf(one) in busy) && (!one.file || one.file.canGive))
  if (!open.length || (await isTooSoon($))) return
  const answerOf = (one: Request): Answer => (one.file ? 'give' : 'allow')
  await update($, answering, old => ({ ...old, ...Object.fromEntries(open.map(one => [idOf(one), answerOf(one)])) }))
  const worked = await Promise.all(open.map(one => work($, one, answerOf(one))))
  const failed = open.filter((_, i) => !worked[i]).map(idOf)
  await settleSlots($, new Map(open.filter((_, i) => worked[i]).map(one => [idOf(one), answerOf(one)])))
  await update($, answering, old => Object.fromEntries(Object.entries(old).filter(([id]) => !open.some(one => idOf(one) === id))))
}
async function press($: EngineInterface, one: Request, answer: Answer) {
  const id = idOf(one)
  if (id in (await read($, answering))) return
  const isRequest = (await read($, slots)).some(slot => !slot.did && idOf(slot.one) === id)
  if (await isTooSoon($, !isRequest)) return
  await update($, answering, all => ({ ...all, [id]: answer }))
  const words = await work($, one, answer)
  if (words && isRequest) await settleSlots($, new Map([[id, answer]]))
  else if (words) $.ui.toast(words)
  await update($, answering, ({ [id]: _, ...others }) => others)
}

// A switch moves at once, and the work follows. Pressed again before that is done, it moves back, and the last press counts.
// The work of one switch is done one at a time, so that an older press never wins.
async function turnTo($: EngineInterface, one: Request, kind: Flip) {
  const id = idOf(one)
  const wish = (await read($, wishes))[id]
  // Files and projects can't be put back here: Claude asks for them again.
  if (wish && (kind === 'back' || kind === 'out')) return
  if (await isTooSoon($, true)) return
  const isOpen = kind === 'reopen'
  await update($, wishes, all => ({ ...all, [id]: { one, isOpen, doneAt: 0 } }))
  if (wish && !wish.doneAt) return // the work below sees it
  for (let now = kind; ; now = now === 'close' ? 'reopen' : 'close') {
    const words = await work($, one, now)
    const last = (await read($, wishes))[id]
    if (!words) return update($, wishes, ({ [id]: _, ...others }) => others) // the switch goes back, and the panel says why
    if (!last || last.isOpen === (now === 'reopen')) {
      $.ui.toast(words)
      break
    }
  }
  const doneAt = await $.clock.now()
  await update($, wishes, all => (all[id] ? { ...all, [id]: { ...all[id]!, doneAt } } : all))
  // No more news may come, if nothing else changes.
  void $.clock.sleep(LATE).then(async () => { const seen = await read($, view); if (seen) await dropWishes($, seen, await $.clock.now()) }).catch(() => {})
}

// When buttons come and go, a terminal keeps the keyboard in the same place, and that can be "Allow" for another
// website. So it is put back on its own button. If that is gone it goes to "OK", where one Enter too many does no harm.
function keepRing($: EngineInterface, keys: string[], isTerminal: boolean) {
  const isSame = keys.join() === drawn.join()
  drawn = keys
  if (!ring || isSame) return
  const key = keys.includes(ring) ? ring : (['ok', ...keys.filter(k => k.startsWith('refuse-'))].find(k => keys.includes(k)) ?? keys[0])
  if (isTerminal) void $.clock.now().then(now => (ringAt = now)).catch(() => {}) // one Enter too many must not answer the next one
  void $.clock.sleep(50).then(() => $.ui.focus({ requestId: PANE, key })).catch(() => {}) // after this drawing
}

// Shows the work in the sandbox before it is sent.
async function look($: EngineInterface, name: string) {
  if ((await read($, note))?.kind === 'busy') return // a double click
  await say($, 'Getting the work from the sandbox', 'busy')
  const printed = await run($, ['send', name, '--review'])
  if (!printed) return
  const found = JSON.parse(printed) as Pick<Review, 'name' | 'items' | 'left'>
  movedAt = await $.clock.now()
  await update($, review, () => ({ ...found, off: [], long: [], seen: null, results: null, way: 'pull' }))
  await update($, note, () => null)
}
// Sends exactly the commits that are on screen.
async function send($: EngineInterface) {
  const plan = await read($, review)
  if (!plan || (await read($, note))?.kind === 'busy' || (await isTooSoon($))) return
  const items = chosen(plan)
  await say($, `${sendWords(items, plan.way).replace(/^Send/, 'Sending').replace(/^Save/, 'Saving').replace(/^Push/, 'Pushing')}`, 'busy')
  const printed = await run($, ['send', plan.name, ...items.map(one => `--tip=${one.tip}`), `--as=${plan.way}`, '--open'])
  if (!printed) return
  const { results } = JSON.parse(printed) as { results: Result[] }
  await update($, review, old => old && { ...old, results })
  await update($, note, () => null)
}

// Measures again and again, but only while the overview is on screen.
async function measure($: EngineInterface) {
  const { exitCode, stdout } = await $.process.run([...PROGRAM, 'list', '--panel'], { cwd: folder, timeoutMs: 30_000 })
  if (exitCode !== 0) throw new Error('no answer')
  await update($, fleet, () => JSON.parse(stdout) as Fleet)
}
async function showFleet($: EngineInterface) {
  await update($, note, () => null)
  await update($, doing, () => null)
  await update($, isFleet, () => true)
  if (isMeasuring) return
  isMeasuring = true
  let failed = 0
  void (async () => {
    while (await read($, isFleet)) {
      await measure($).then(() => (failed = 0), () => (failed += 1))
      if (failed === 3) await say($, 'Docker Sandboxes does not answer. To find out why, type in a terminal: sandbox doctor', 'problem')
      await $.clock.sleep(MEASURE_AGAIN)
    }
  })().catch(() => {}).then(() => (isMeasuring = false))
}
const DONE = { stop: 'It is off, and its memory is free. It starts again with the next message in its chat.', remove: 'It is deleted, and its disk space is free. Your own projects did not change.' } as const
async function act($: EngineInterface, kind: Exclude<Doing['kind'], 'ask'>, name: string, anyway = false) {
  const now = await read($, doing)
  if (now && now.kind !== 'ask') return // a double click
  await update($, note, () => null)
  await update($, doing, () => ({ kind, name }))
  const isOwn = !!(await read($, seat))?.hasTalked && (await read($, view))?.current?.name === name && !!(await read($, view))?.current?.isMine
  let why = ''
  const worked = await run($, anyway ? [kind, name, '--anyway'] : [kind, name], text => (why = text))
  await measure($).catch(() => {})
  await update($, doing, () => (why ? { kind: 'ask', name, why } : null))
  if (worked) await say($, `${DONE[kind]}${kind === 'remove' && isOwn ? ' This chat ends with it. To go on, type /sandboxed in a new chat.' : ''}`, 'done')
}

// This chat takes its place in the sandbox: from now on, what the person types here goes to Claude in there. It stays so
// after a restart of the app, because it is kept with the chat.
async function sit($: EngineInterface, wasNormal = false) {
  const id = await $.session.id()
  await update($, seat, old => old ?? { chat: id, hasTalked: false, wasNormal }, { lasts: 'transcript' })
  await settle($)
  await locate($)
}
async function settle($: EngineInterface) {
  isSeated = !!(await read($, seat))
  if (!isSeated || steps.length) return
  for (const [name, title, what] of Object.values(STEPS)) {
    steps.push(await $.tool.register({ name, title, description: title, inputSchema: { type: 'object', properties: { [what]: { type: 'string' } } }, isReadOnly: true, isConcurrencySafe: true }))
  }
}
// Only as long as nothing was said there. After that, this chat holds text from the sandbox, and the Claude on this
// computer, with all its tools, must not read that.
async function stand($: EngineInterface) {
  await update($, seat, old => (old?.hasTalked ? old : null), { lasts: 'transcript' })
  isSeated = !!(await read($, seat))
  if (isSeated) return
  for (const step of steps.splice(0)) await step.dispose()
}

// Says which sandbox this chat wants, and returns what it gets in words. Without a wish, that is the last one of the project.
const choose = async ($: EngineInterface, wish: string[]) => ((await run($, ['join', ...wish, `--chat=${chat}`])) ?? '').trim()

// The button beside the chat. The panel is never left without news.
async function showPanel($: EngineInterface) {
  isClosedByPerson = false
  await locate($)
  follow($)
  await open($)
}

const isFresh = async ($: EngineInterface) => (await $.session.turns()) === 0

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    folder = e.cwd
    // The old, short name. If something else on this computer has it, that one keeps it.
    await $.command.register({ name: 'box', description: 'The same as /sandboxed', argumentHint: '[new | strict | web | permissions | send | delete]', isHidden: true }).catch(() => {})
    await settle($)
    await locate($)
    await update($, isFleet, () => false)
    // An old chat that is opened again still belongs to its sandbox, also when nobody typed /sandboxed since the app started.
    if (isSeated || (await read($, isOn))) follow($)
    if (await read($, isOn)) void open($)
    return next(e)
  })

  // However late the window connects, the panel in it is never left without news.
  on('session.attach', async ($, e, next) => {
    await settle($)
    await locate($)
    if (isSeated || (await read($, isOn))) follow($)
    return next(e)
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (e.origin.kind === 'person') isClosedByPerson = true
    await update($, isFleet, () => false)
    return next(e)
  })

  on('ui.focus', { requestId: PANE }, async (_, e, next) => {
    ring = e.element ?? null
    return next(e)
  })

  // What the person types.
  on('prompt.submit', async ($, e, next) => {
    if (!isSeated || e.isMeta) return next(e)
    const mine = await take($, e.text, e.attachments)
    const entered = await next(e)
    if (entered.drop !== undefined) forget(mine)
    return entered
  })

  // The answer. Without "next", the Claude on this computer is not asked.
  on('turn.step', async function* ($, e, next) {
    if (!isSeated || e.agentId !== undefined) return yield* next(e)
    const without = await read($, left)
    const others = ((await read($, view))?.project?.together ?? []).map(one => one.folder).filter(one => !without.includes(one))
    const profile = await read($, newKind)
    const usual = profile === 'web' ? ((await read($, view))?.project?.usual ?? []).map(one => one.host) : []
    const way = { folder, chat, profile, others, open: usual.filter(host => !without.includes(host)), drop: usual.filter(host => without.includes(host)) }
    const onStart = () => update($, seat, old => old && { ...old, hasTalked: true }, { lasts: 'transcript' })
    next.signal.addEventListener('abort', hangUp) // the person pressed Stop
    return yield* talk($, e, way, problemIn, onStart)
  }).catch(async function* ($, e, next) {
    if (!isSeated || e.agentId !== undefined) return yield* next(e)
    const text = 'This did not work. Send your message again.'
    yield { kind: 'text', index: 9999, text }
    yield { kind: 'stop', stopReason: 'end_turn', usage: null }
    return { turnId: e.turnId, index: e.index, answer: text, toolUses: [], stopReason: 'end_turn', usage: null }
  })

  on('turn.complete', async (_, e, next) => {
    if (isSeated && e.isAborted && e.agentId === undefined) hangUp()
    return next(e)
  })

  // A step in the sandbox only shows what happened there. Every other tool of this computer is refused in this chat.
  on('tool.call', async (_, e, next) => {
    if (!isSeated || e.agentId !== undefined || next.origin?.kind === 'plugin') return next(e)
    if (!STEP_TOOLS.includes(e.tool)) return { deny: 'This chat works in the sandbox, so the tools of this computer are off.' }
    next.signal.addEventListener('abort', hangUp)
    const { text, ok } = await resultOf(e.tool_use_id ?? '')
    return ok ? { result: text } : { deny: text }
  }).catch((_, e, next) => (isSeated && e.agentId === undefined ? { deny: 'This did not work.' } : next(e)))

  // Claude in the sandbox keeps its own memory. The Claude on this computer does not sum up what was said there.
  on('session.compact', async (_, e, next) => (isSeated && e.agentId === undefined ? { skip: 'This chat works in the sandbox. Claude there makes room by itself.' } : next(e)))

  // After /clear, a new chat with Claude begins, in the same sandbox.
  on('session.end', async ($, e, next) => {
    const wasSeated = isSeated
    const before = (await read($, view))?.current
    const ended = await next(e)
    if (wasSeated && e.reason === 'clear') {
      await sit($)
      if (before) await choose($, [before.name])
    }
    return ended
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const at = await read($, seat)
    if (!at || e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const now = await read($, view)
    const asks = isOthers(at, now) ? 0 : (now?.waiting.length ?? 0)
    return (
      <Box flexDirection="column">
        {await next(e)}
        <Box justifyContent="space-between" alignItems="center" gap={1}>
          <Text color={asks ? 'warning' : 'success'}>{asks ? 'Claude asks you for something. See the panel' : '● This chat works in the sandbox'}</Text>
          <Button key="panel" label="Show the sandbox panel" onPress={() => showPanel($)}>Panel</Button>
        </Box>
      </Box>
    )
  })

  on('command.run', { command: ['sandboxed', 'box'] }, async ($, e, next) => {
    const [word = '', name = ''] = e.args.trim().split(/\s+/)
    if (!['', 'new', 'continue', 'permissions', 'strict', 'web', 'send', 'delete'].includes(word)) {
      // In a sandbox chat this would go to Claude in there, who knows nothing about it.
      if (!isSeated) return next(e)
      return { text: `There is no /sandboxed ${word}. You can type /sandboxed, or add one of these: new, strict, web, permissions, send, delete.`, isTextDisplayOnly: true }
    }
    isClosedByPerson = false
    await update($, isFleet, () => false)
    await locate($)
    await update($, isOn, () => true)
    if (!(await show($))) {
      // The written instructions take over. They only belong to the full name.
      return e.command === 'box' ? { text: 'The panel can\'t be shown here. Type /sandboxed instead.', isTextDisplayOnly: true } : next(e)
    }
    follow($)
    if (word === 'delete') {
      const now = await read($, view)
      await showFleet($)
      if (now?.current) await update($, doing, () => ({ kind: 'ask', name: now.current!.name }))
      return { text: 'All your sandboxes are in the panel, each with a Delete button.', isTextDisplayOnly: true }
    }
    // A chat that already has messages only goes to the sandbox if the person presses the button for that.
    // Two words are only about a sandbox that is there already.
    if (!['permissions', 'send'].includes(word) && (await isFresh($))) await sit($)
    if (word === 'strict' || word === 'web') await update($, newKind, () => word)
    // A chat that has already worked in a sandbox stays in that one.
    const wantsOther = ['strict', 'web', 'new', 'continue'].includes(word)
    const isTaken = !!(await read($, seat))?.hasTalked
    const wish = word === 'new' ? ['--new'] : word === 'continue' ? [name || '--any'] : word === 'strict' || word === 'web' ? [`--kind=${word}`] : []
    const gets = isSeated && !isTaken ? await choose($, wish) : ''
    if (word === 'send') {
      const target = name || (await read($, view))?.current?.name
      if (target) void look($, target)
    }
    const text = wantsOther && isTaken ? 'This chat stays in its own sandbox. For another one, open a new chat and type the same there.'
      : isSeated ? `${gets && `${gets}\n\n`}This chat works in the sandbox now. Type your task here. Claude there has a copy of your project. Name anything else it should look at or work on, such as another project, and it asks you in the panel.` : 'The sandbox panel is open. To go on with this chat in the sandbox, press Use this chat there. Or type /sandboxed in a new chat.'
    return { text, isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Progress } = $.ui.resolve(e)
    const now = await read($, view)
    const said = await read($, note)
    const busy = await read($, answering)
    const wished = await read($, wishes)
    const profile = await read($, newKind)
    const at = await read($, seat)
    const plan = await read($, review)
    const without = await read($, left)
    const box = now?.current ?? null
    const stands = (await read($, slots)).filter(({ one }) => one.name === box?.name)
    const isAnswered = (one: Request) => stands.some(slot => slot.did && idOf(slot.one) === idOf(one))
    const waiting = (now?.waiting ?? []).filter(one => !isAnswered(one))

    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column">
          <Text bold>{box ? `Sandbox ${short(box.name)}` : TITLE}</Text>
          <Text color={waiting.length ? 'warning' : undefined}>
            {waiting.length ? `${waiting.length} waiting for you` : box?.running ? 'Running. Nothing is waiting' : 'Not running'}
          </Text>
        </Box>
      )
    }

    // "words" is what a screen reader says: it must make sense without the text around the button. It also has the
    // text on the button in it, because that is what people say when they control the computer with their voice.
    const keys: string[] = []
    const button = (key: string, label: string, words: string, onPress: () => Promise<unknown>, variant?: 'primary', autoFocus?: true) => {
      keys.push(key)
      return <Button key={key} label={words} variant={variant} autoFocus={autoFocus} onPress={onPress}>{label}</Button>
    }
    const problem = now?.problem ?? (said?.kind === 'problem' ? said.text : null)
    const message =
      said?.kind === 'busy' && !problem ? (
        <Progress label={said.text} />
      ) : now?.making && !problem ? (
        <Progress label="Making a new sandbox. This takes about 10 seconds" />
      ) : problem || said ? (
        <Box justifyContent="space-between" alignItems="center" gap={1} borderStyle="round" borderColor={problem ? 'error' : 'success'} paddingX={1}>
          <Box flexShrink={1}>
            <Text wrap="wrap" color={problem ? 'error' : 'success'}>{problem ? `Problem: ${problem}` : said?.text}</Text>
          </Box>
          {!now?.problem && button('ok', 'OK', 'OK, hide this message', () => update($, note, () => null))}
        </Box>
      ) : null

    if (!now) return <Progress label="Looking for your sandbox" />
    if (!now.project) {
      if (now.problem && message) return message
      return (
        <Box flexDirection="column" gap={1}>
          <Text bold>This folder is not a Git project</Text>
          <Text>A sandbox gets a copy of what is saved in Git. To set that up, type this in the chat:</Text>
          <Text bold>Turn this folder into a Git project, with a first commit</Text>
        </Box>
      )
    }
    const project = now.project.name
    // A request is never hidden behind another screen.
    const asksToo = (key: string, words: string, back: () => Promise<unknown>) => waiting.length > 0 && (
      <Box justifyContent="space-between" alignItems="center" gap={1}>
        <Text bold color="warning" wrap="wrap">{`Claude also asks for ${called(waiting[0]!)}${waiting.length > 1 ? ` and ${waiting.length - 1} more` : ''}`}</Text>
        <Box flexShrink={0}>{button(key, 'Show', `Show what Claude asks for${words}`, back)}</Box>
      </Box>
    )

    // The review comes first: Claude opens it by itself when it is done.
    if (!plan && (await read($, isFleet))) {
      const close = () => update($, isFleet, () => false)
      const screen = (
        <Box flexDirection="column" gap={1}>
          {asksToo('fleet-asks', '', close)}
          {message}
          {drawFleet(await read($, fleet), { ui: $.ui.resolve(e), isDesktop: e.surface === 'desktop', button, here: box?.name ?? null, doing: await read($, doing), ask: name => update($, doing, () => (name ? { kind: 'ask', name } : null)), act: (kind, name, anyway) => act($, kind, name, anyway), close })}
        </Box>
      )
      keepRing($, keys, e.surface === 'terminal')
      return screen
    }

    if (plan) {
      const change = (part: Partial<Review>) => update($, review, old => old && { ...old, ...part })
      const screen = (
        <Box flexDirection="column" gap={1}>
          {asksToo('review-asks', '. Nothing is sent', () => update($, review, () => null))}
          {drawReview(plan, { ui: $.ui.resolve(e), isDesktop: e.surface === 'desktop', button, keys, change, send: () => send($), close: () => update($, review, () => null) })}
          {message}
        </Box>
      )
      keepRing($, keys, e.surface === 'terminal')
      return screen
    }

    // Drawings are for the app in Claude Desktop. Everywhere else the same things are words and buttons.
    const Svg = e.surface === 'desktop' ? $.ui.resolve(e).Svg : null
    const art = (source: string) => Svg && <Svg source={source} alt="" />
    const isWide = e.props.bodyColumns >= WIDE

    // The button that was pressed stays in its place until the answer is there, so nothing slides under the pointer.
    const isFlip = (kind: Answer): kind is Flip => kind === 'close' || kind === 'reopen' || kind === 'back' || kind === 'out'
    const answer = (one: Request, kind: Answer, label: string, words: string, variant?: 'primary', autoFocus?: true) => {
      if (isFlip(kind)) {
        const wish = wished[idOf(one)]
        const isMoving = !!wish && wish.isOpen === (kind === 'reopen')
        const other = kind === 'close' ? 'reopen' : kind === 'reopen' ? 'close' : kind
        return button(`${kind}-${idOf(one)}`, isMoving ? BUSY[kind] : label, isMoving ? `${BUSY[kind]}: ${called(one)}` : words, () => turnTo($, one, isMoving ? other : kind), variant, autoFocus)
      }
      const chosen = busy[idOf(one)]
      if (chosen && chosen !== kind) return null
      return button(`${kind}-${idOf(one)}`, chosen ? busyWords(one, kind) : label, chosen ? `${busyWords(one, kind)}: ${called(one)}` : words, () => press($, one, kind), variant, autoFocus)
    }

    // The kinds of new sandbox, where there is no map to choose them on.
    const kinds = () => (
      <Box flexDirection="column" gap={1}>
        <Box gap={1} flexWrap="wrap">
          {(['strict', 'web'] as const).map(which => button(`kind-${which}`, `${which === profile ? '● ' : '○ '}${PROFILES[which]}`, `${PROFILES[which]}. ${which === profile ? 'Chosen' : 'Choose this kind'}`, () => update($, newKind, () => which)))}
        </Box>
        <Text dimColor>{profile === 'web' ? 'Claude can also download npm and Linux packages. It asks for anything else.' : 'Only Claude itself, no other websites.'}</Text>
      </Box>
    )
    const isNew = !box
    // Small, in the corner: every sandbox on this computer.
    const allButton = () => {
      const words = 'All sandboxes: what is on, and the memory and disk they use'
      if (!Svg) return button('fleet', 'All sandboxes', words, () => showFleet($))
      keys.push('fleet')
      return (
        <Button key="fleet" plain label={words} onPress={() => showFleet($)}>
          <Box key="face-fleet" alignItems="center" gap="xs" borderStyle="round" borderColor="promptBorder" paddingX={0.6} paddingY={0} hover={{ borderColor: TINT.claude, backgroundColor: `${TINT.claude}26` }}>
            {art(ICONS.boxes)}
            <Text>All</Text>
          </Box>
        </Button>
      )
    }
    // One line with something to do, only while there is something to do.
    const bar = (key: string, drawing: string, text: string, label: string, words: string, onPress: () => Promise<unknown>, tint: string) => (
      <Box key={`bar-${key}`} justifyContent="space-between" alignItems="center" gap={1} borderStyle={Svg ? 'round' : undefined} borderColor={`${tint}80`} backgroundColor={Svg ? `${tint}14` : undefined} paddingX={Svg ? 1 : 0} paddingY={Svg ? 0.4 : 0}>
        <Box alignItems="center" gap={1} flexShrink={1} minWidth={0}>
          {Svg && <Box flexShrink={0}>{art(drawing)}</Box>}
          <Text wrap="wrap">{text}</Text>
        </Box>
        <Box flexShrink={0}>{button(key, label, words, onPress, 'primary')}</Box>
      </Box>
    )
    // A chat that had messages before /sandboxed: in, and out again as long as nothing was said there.
    const chatBar =
      !at ? bar('chat', ICONS.chat, 'This chat is not in the sandbox yet.', 'Use this chat', 'Use this chat in the sandbox', () => sit($, true), TINT.claude)
      : at.wasNormal && !at.hasTalked ? bar('chat', ICONS.chat, 'Your next message goes to the sandbox.', 'Undo', 'Undo: take this chat out of the sandbox', () => stand($), TINT.claude)
      : null

    // What this chat gets, before its first message, and what is not in it yet.
    const isWaiting = !!box && !box.isMine && !!at && !at.hasTalked
    const newer = (box?.newer ?? []).map(one => `${one.name} has ${one.commits} newer commit${one.commits === 1 ? '' : 's'}`).join(', ')
    const by = box?.busy ? (box.busy.isTerminal ? 'an open terminal' : `another chat${box.busy.about ? `: "${box.busy.about}"` : ''}`) : ''
    const hints = [
      isWaiting && !by ? `Reusing this sandbox${box.used ? `, ${box.used}` : ''}. For a clean one, type /sandboxed new` : '',
      newer ? `${newer}. ${isWaiting ? 'Your first message brings that in, if all work here was sent' : 'A new chat brings that in, or tell Claude: Merge my newest commits'}` : '',
      by && !isWaiting && at ? `In use by ${by}. Your next message starts when that is done` : '',
    ].filter(Boolean)
    const hintTexts = hints.map(text => <Text key={text} dimColor wrap="wrap">{text}</Text>)

    const usual = isNew && profile === 'web' ? (now.project.usual ?? []) : []
    const usualWords = (one: Usual) => (without.includes(one.host) ? 'Left out' : one.inside ? `Your network, ${one.access === 'full' ? 'read and change' : 'only read'}` : one.access === 'full' ? 'Downloads and uploads, as last time' : (one.about ?? 'Open, as last time'))
    const flip = (what: string) => update($, left, all => (all.includes(what) ? all.filter(one => one !== what) : [...all, what]))
    if (isNew && !Svg) {
      const start = (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            <Text bold size="heading">{`Start a sandbox for ${project}`}</Text>
            <Text>{at ? 'Type your task in the chat. Claude works on it in a sealed-off copy of your project.' : 'Claude works freely there, in a sealed-off copy of your project.'}</Text>
          </Box>
          {message}
          {!now.making && kinds()}
          {!now.making && usual.length > 0 && (
            <Box flexDirection="column">
              <Text bold>Open, as last time</Text>
              {usual.map(one => {
                const isOff = without.includes(one.host)
                return (
                  <Box key={`usual-${one.host}`} justifyContent="space-between" gap={1}>
                    <Box flexShrink={1}><Text wrap="wrap">{one.host}<Text dimColor>{`, ${usualWords(one)}`}</Text></Text></Box>
                    {button(`again-${one.host}`, isOff ? 'Open' : 'Leave out', `${isOff ? 'Open again' : 'Leave out'} ${one.host}`, () => flip(one.host))}
                  </Box>
                )
              })}
            </Box>
          )}
          <Box>{allButton()}</Box>
          {chatBar}
        </Box>
      )
      keepRing($, keys, e.surface === 'terminal')
      return start
    }

    // A new sandbox is on the same screen as one that is there, with a map of what it will reach.
    const mine = isNew ? null : box
    const isRunning = !!mine?.running
    const commits = mine?.work?.commits ?? 0
    const status = isRunning ? '● Running' : isNew ? '○ Not started' : '○ Stopped'
    const header = (
      <Box justifyContent="space-between" alignItems="center" gap={1}>
        <Box flexShrink={1} flexDirection="column">
          <Text bold size="heading" wrap="wrap">{project}</Text>
          <Text dimColor size="footnote">{mine ? `${mine.title} sandbox ${short(mine.name)}` : at?.hasTalked && !now.making ? 'The sandbox of this chat is gone. For another one, type /sandboxed in a new chat' : `New ${PROFILES[profile].toLowerCase()} sandbox. It starts with your first message`}</Text>
        </Box>
        <Box flexShrink={0} alignItems="center" gap={1}>
          <Box borderStyle={Svg ? 'round' : undefined} borderColor={isRunning ? TINT.open : 'promptBorder'} paddingX={1} paddingY={0} backgroundColor={Svg && isRunning ? `${TINT.open}1f` : undefined}>
            <Text color={isRunning ? 'success' : undefined} dimColor={!isRunning}>{status}</Text>
          </Box>
          {allButton()}
        </Box>
      </Box>
    )
    // One big button, only when there is work.
    const changed = Object.values(mine?.work?.projects ?? {}).filter(one => one.commits > 0).length
    const isFinished = isDone(now)
    const hasWork = commits > 0 || (isFinished && !mine?.work) // after a while, the sandbox sleeps and nobody has counted
    const newWork = `${commits} new commit${commits === 1 ? '' : 's'}${changed > 1 ? ` in ${changed} projects` : ''}`
    const sendCard = (name: string) => bigButton({ ui: $.ui.resolve(e), isDesktop: !!Svg, keys }, 'send', isFinished ? 'Claude is finished' : 'New work, not sent yet', isFinished ? `Your next step: look at ${commits ? newWork : 'the work'}, and send it` : newWork, 'Review and send', () => look($, name), isFinished)
    const busyBar = isWaiting && by ? bar('new', ICONS.chat, `This sandbox is in use by ${by}. Wait for it, or make a new one? To wait, just type your task: it starts when the other one is done.`, 'New sandbox', 'New sandbox for this chat, instead of waiting', () => choose($, ['--new']), TINT.claude) : null
    const bars = (chatBar || busyBar || hasWork || hints.length > 0) && (
      <Box flexDirection="column" gap={1}>
        {busyBar}
        {hintTexts}
        {chatBar}
        {mine && hasWork && sendCard(mine.name)}
      </Box>
    )
    // Up to so many that wait. The answered ones between them stay where they are.
    let free = SHOWN
    const shownSlots = isNew ? [] : stands.filter(slot => slot.did || free-- > 0)
    const asks = shownSlots.map(slot => slot.one)
    const unanswered = isNew ? 0 : stands.filter(slot => !slot.did).length
    const slotOf = (one: Request) => shownSlots.find(slot => slot.one === one)!
    const kindsAsked = [...new Set(asks.map(one => one.kind ?? (one.file ? 'file' : 'website')))]
    const isOne = asks.length === 1
    const wish =
      kindsAsked.length > 1 ? 'Claude asks for these. Allow only what you know.'
      : kindsAsked[0] === 'project' ? `Claude wants its own copy of ${isOne ? 'this project' : 'these projects'}, to read and work in. Yours ${isOne ? 'does' : 'do'} not change.`
      : kindsAsked[0] === 'file' ? `Claude wants to read ${isOne ? 'this' : 'these'}. It can read everything in there, and change nothing.`
      : kindsAsked[0] === 'add' ? 'Claude made files for you, and wants to put them here.'
      : kindsAsked[0] === 'app' ? 'Claude has something to show you. It opens in your browser.'
      : asks.some(one => one.inside || one.change) ? 'Claude asks for these. Allow only what you know.'
      : asks.every(one => one.about) ? `Claude needs ${isOne ? 'this' : 'these'} to build or run your project. ${isOne ? 'It opens' : 'They open'} for downloads only.`
      : isOne ? 'Claude wants to download from this website. Allow it only if you know it.' : 'Claude wants to download from these websites. Allow only the ones you know.'
    // A file or folder with a warning gets an answer of its own.
    const mixed = asks.filter(one => !slotOf(one).did && one.kind !== 'app' && !one.inside && !one.change) // these are looked at one by one
    const givable = mixed.some(one => one.file?.warning && one.kind !== 'project') ? [] : mixed.filter(one => !one.file || one.file.canGive)
    const asked = asks.length > 0 && (
      <Box justifyContent="space-between" alignItems="center" gap={1}>
        <Box flexDirection="column" flexShrink={1}>
          <Text bold color={unanswered ? 'warning' : 'success'}>{unanswered ? `Waiting for you (${unanswered})` : 'All answered. Claude goes on by itself'}</Text>
          <Text wrap="wrap">{wish}</Text>
        </Box>
        {givable.length > (stands.some(slot => slot.did) ? 0 : 1) && <Box flexShrink={0}>{button('all', givable.length > 1 ? `Yes to all ${givable.length}` : 'Yes to this one', `Yes to all ${givable.length}: ${givable.map(called).join(', ')}`, () => pressAll($, givable))}</Box>}
      </Box>
    )
    const firstOpen = shownSlots.findIndex(slot => !slot.did && !(idOf(slot.one) in busy))
    const answers = (one: Request, i: number) => {
      const { did, isYes: isGood } = slotOf(one)
      const chosen = busy[idOf(one)] as Answer | undefined
      if (did) return <Text bold color={isGood ? 'success' : undefined} dimColor={!isGood}>{`${isGood ? '✓' : '✕'} ${did}`}</Text>
      if (chosen) return <Text dimColor>{`${busyWords(one, chosen)} ...`}</Text>
      const first = i === firstOpen ? true : undefined // The keyboard starts on the safe answer.
      const [no, yes] = one.kind === 'project' ? ["Don't add", 'Add it'] : one.kind === 'app' ? ['Not now', 'Open it'] : one.kind === 'add' ? ['No', 'Let it add files'] : ["Don't give", 'Let it read']
      return one.file ? (
        <Box gap={1} flexWrap="wrap">
          {one.file.canGive ? answer(one, 'keep', no, `${no}: ${called(one)}`, undefined, first) : answer(one, 'keep', 'OK, tell Claude', `OK, tell Claude about ${called(one)}`, undefined, first)}
          {one.file.canGive && answer(one, 'give', yes, `${yes}: ${called(one)}`, 'primary')}
        </Box>
      ) : (
        <Box gap={1} flexWrap="wrap">
          {!one.isOpen && answer(one, 'refuse', 'Keep closed', `Keep closed: ${one.host}`, undefined, first)}
          {answer(one, 'allow', hasTwo(one) ? 'Only read' : 'Allow', `${hasTwo(one) ? 'Only read' : 'Allow'} ${one.host}`, one.isOpen ? undefined : 'primary', one.isOpen ? first : undefined)}
          {hasTwo(one) && answer(one, 'change', 'Read and change', `Read and change ${one.host}`)}
        </Box>
      )
    }
    const more = unanswered > SHOWN && <Text>{`And ${unanswered - SHOWN} more, after these.`}</Text>
    // One that is on screen stays there, so that closing many websites doesn't push the first ones out.
    const refused = (mine?.refused ?? []).filter((host, i, all) => i >= all.length - SHOWN || places.includes(host))
    const given = (mine?.files ?? []).slice(-SHOWN)
    const apps = mine?.apps ?? []
    // Every project that Claude has a copy of. For a new sandbox: this one, and those of the last time.
    const projects = mine?.projects ?? []
    const others = projects.filter(one => one.as)
    const together = isNew ? (now.project.together ?? []).slice(0, SHOWN) : []
    const workOf = (as: string, about: string) => {
      const its = mine?.work?.projects[as]
      return its?.commits ? `${its.commits} new commit${its.commits === 1 ? '' : 's'}` : its?.unsaved ? `${its.unsaved} changed file${its.unsaved === 1 ? '' : 's'}` : about
    }

    if (!Svg) {
      if (!mine) return null
      const site = (one: Request, shown: string, about: string, kind: 'reopen' | 'close' | 'back' | 'out' | null) => (
        <Box key={`site-${kind === 'back' ? 'file-' : ''}${one.host}`} justifyContent="space-between" gap={1}>
          <Box flexShrink={1}>
            <Text wrap="wrap">{shown}<Text dimColor>{about}</Text></Text>
          </Box>
          {kind === 'close' && answer(one, kind, 'Close', `Close ${one.host}`)}
          {kind === 'back' && one.kind === 'app' && answer(one, 'give', 'Open', `Open ${shown} in my browser`)}
          {kind === 'back' && answer(one, kind, one.kind === 'app' ? 'Close' : 'Take back', `${one.kind === 'app' ? 'Close' : 'Take back'} ${shown}`)}
          {kind === 'out' && answer(one, kind, 'Take out', `Take out ${shown}`)}
          {kind === 'reopen' && answer(one, kind, 'Allow', `Allow ${one.host} after all`)}
        </Box>
      )
      const list = (
        <Box flexDirection="column" gap={1}>
          {header}
          {bars}
          {asked ? (
            <Box flexDirection="column">
              {asked}
              {asks.map((one, i) => (
                <Box key={`ask-${idOf(one)}`} flexDirection="column" borderStyle="round" borderColor={slotOf(one).did ? 'promptBorder' : 'warning'} paddingX={1}>
                  <Text bold wrap="wrap">{called(one)}</Text>
                  {one.file && <Text dimColor>{one.file.about}</Text>}
                  {one.change && <Text dimColor>{one.isOpen ? 'Open to read. Claude wants to send data too' : 'Claude wants to send data there'}</Text>}
                  {warningOf(one) && <Text wrap="wrap" color="warning">{warningOf(one)}</Text>}
                  {answers(one, i)}
                </Box>
              ))}
              {more}
              {e.surface === 'terminal' && !e.props.isFocused && <Text dimColor>From the keyboard: ctrl+x, then tab</Text>}
            </Box>
          ) : isRunning && !message ? (
            <Text dimColor>Nothing is waiting for you. When Claude needs a website or a file, it asks here.</Text>
          ) : null}
          {message}
          <Box flexDirection="column">
            <Text bold>Claude works on its own copy of</Text>
            {projects.map(one => (one.as ? site({ name: mine.name, host: one.as }, one.name, `, ${workOf(one.as, `from ${one.branch}`)}`, 'out') : <Text key="site-main" wrap="wrap">{one.name}<Text dimColor>{`, ${workOf('', `from ${one.branch}`)}`}</Text></Text>))}
          </Box>
          {apps.length > 0 && (
            <Box flexDirection="column">
              <Text bold>Apps</Text>
              {apps.map(one => site({ name: mine.name, host: one.asked, kind: 'app' }, `localhost:${one.port}`, one.isUp ? ', running' : ', not running now', 'back'))}
            </Box>
          )}
          <Box flexDirection="column">
            <Text bold>Open for downloads</Text>
            {mine.open.length === 0 && <Text dimColor>No websites. Only Claude itself.</Text>}
            {mine.open.map(({ host, access, canClose }) =>
              site({ name: mine.name, host }, host, `${access === 'full' ? ', also uploads' : ''}${canClose ? '' : ', always'}`, canClose ? 'close' : null),
            )}
          </Box>
          {given.length > 0 && (
            <Box flexDirection="column">
              <Text bold>Your files</Text>
              {given.map(file => site({ name: mine.name, host: file.as }, file.shown, `, ${fileWords(file).toLowerCase()}`, file.canClose ? 'back' : null))}
            </Box>
          )}
          <Box flexDirection="column">
            <Text bold>Closed</Text>
            {refused.map(host => site({ name: mine.name, host }, host, ', you said no', 'reopen'))}
            <Text dimColor>All other websites</Text>
            <Text dimColor>Your computer, mail and Chrome. Claude can ask for a file, a folder or another project.</Text>
          </Box>
        </Box>
      )
      keepRing($, keys, e.surface === 'terminal')
      return list
    }

    // The map: the sandbox, a line to every place, and a switch on each line. All heights count rows of text, so the
    // drawing of the lines is always as tall as the list beside it, in every size of text.
    const level = await read($, zoom)
    const size = ([
      { row: 2, line: 0.9, edges: 10, letter: 0.81, picture: 18, isShort: true, text: 'footnote' },
      { row: 3, line: 1, edges: 11, letter: 0.87, picture: 28, isShort: false, text: 'body' },
      { row: 4, line: 1.2, edges: 13, letter: 0.92, picture: 40, isShort: false, text: 'heading' },
    ] as const)[level] ?? { row: 3, line: 1, edges: 11, letter: 0.87, picture: 28, isShort: false, text: 'body' }
    // Lines only break at a space or a hyphen, so a long name gets invisible places to break. The app keeps one word of
    // up to 24 signs in one piece, so there are always more than that.
    const name = (text: string) => <Text weight="semibold" size={size.text} wrap="wrap">{text.length > room ? text.replace(LONG, '$&\u200b').padEnd(25, '\u200b') : text}</Text>
    // The name of a website is never cut off: the end of it says whose it is. So a long one gets more rows.
    const room = Math.max(8, ((isWide ? (e.props.bodyColumns - 5) * 0.46 : e.props.bodyColumns - 11) - size.edges) / size.letter)
    const rowsFor = (host: string) => size.row + (Math.ceil(host.length / room) - 1) * size.line
    const about = (text: string) => (size.isShort ? null : <Text dimColor size="footnote" wrap="truncate-end">{text}</Text>)
    const faceOf = (kind: Kind, picture: string, title: string, words: string, end: string | null, canPress: boolean, rows: number = size.row) => (
      <Box
        key={`face-${title}`} height={rows - 0.4} alignItems="center" gap={1} borderStyle="round" paddingX={1} paddingY={0} flexGrow={1}
        borderColor={kind === 'closed' ? 'promptBorder' : `${TINT[kind]}80`} backgroundColor={kind === 'closed' ? undefined : `${TINT[kind]}14`}
        hover={canPress ? { borderColor: TINT[kind], backgroundColor: `${TINT[kind]}26` } : undefined}
      >
        <Box flexShrink={0}>{art(picture)}</Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          {name(title)}
          {about(words)}
        </Box>
        {end && <Box flexShrink={0}>{art(end)}</Box>}
      </Box>
    )
    // A website or a file with a switch. The whole card is the button.
    const switched = (host: string, isOpen: boolean, words: string, file?: string) => {
      const one = { name: mine?.name ?? '', host }
      const kind = file ? 'back' : isOpen ? 'close' : 'reopen'
      const shown = file ?? host
      const key = `${kind}-${idOf(one)}`
      keys.push(key)
      return (
        <Button key={key} plain label={`${file ? 'Take back' : isOpen ? 'Close' : 'Allow'} ${shown}. Now: ${words}`} onPress={() => turnTo($, one, kind)}>
          {faceOf(isOpen ? 'open' : 'closed', file ? ICONS.file : badge(host, size.picture), shown, words, toggle(isOpen), true, rowsFor(shown))}
        </Button>
      )
    }
    // For a new sandbox, one switch chooses the kind: Strict, or Web.
    const packages = () => {
      const isWeb = profile === 'web'
      keys.push('packages')
      return (
        <Button key="packages" plain label={`Basic downloads: ${isWeb ? 'downloads are open. Close them' : 'closed. Allow downloads'}`} onPress={() => update($, newKind, () => (isWeb ? 'strict' : 'web'))}>
          {faceOf(isWeb ? 'open' : 'closed', badge('npmjs.com', size.picture), 'Basic downloads', isWeb ? 'npm and Linux packages' : 'Closed, no Node.js', toggle(isWeb), true)}
        </Button>
      )
    }
    const picture = (source: string) => source.replace('width="24" height="24"', `width="${size.picture}" height="${size.picture}"`)
    // A project that Claude has a copy of. All but the first can be taken out again.
    const projectCard = (one: { as: string; name: string; branch: string }) => {
      const words = workOf(one.as, `A copy of ${one.branch}`)
      if (!one.as) return faceOf('work', picture(ICONS.project), one.name, words, null, false, rowsFor(one.name))
      const request = { name: mine?.name ?? '', host: one.as }
      const isLeaving = !!wished[idOf(request)]
      keys.push(`out-${idOf(request)}`)
      return (
        <Button key={`out-${idOf(request)}`} plain label={`Take out ${one.name}. Now: ${words}`} onPress={() => turnTo($, request, 'out')}>
          {faceOf('work', picture(ICONS.project), one.name, isLeaving ? BUSY.out : words, toggle(!isLeaving), true, rowsFor(one.name))}
        </Button>
      )
    }
    // For a new sandbox: a project that was in the last one too.
    const togetherCard = (one: { name: string; folder: string }) => {
      const isOff = without.includes(one.folder)
      keys.push(`with-${one.folder}`)
      return (
        <Button key={`with-${one.folder}`} plain label={`${one.name}: ${isOff ? 'left out. Add it' : 'will be there too. Leave it out'}`} onPress={() => flip(one.folder)}>
          {faceOf(isOff ? 'closed' : 'work', picture(ICONS.project), one.name, isOff ? 'Left out' : 'A copy, as last time', toggle(!isOff), true, rowsFor(one.name))}
        </Button>
      )
    }
    const usualCard = (one: Usual) => {
      const isOff = without.includes(one.host)
      keys.push(`again-${one.host}`)
      return (
        <Button key={`again-${one.host}`} plain label={`${one.host}: ${isOff ? 'left out. Open it again' : `${usualWords(one)}. Leave it out`}`} onPress={() => flip(one.host)}>
          {faceOf(isOff ? 'closed' : 'open', badge(one.host, size.picture), one.host, usualWords(one), toggle(!isOff), true, rowsFor(one.host))}
        </Button>
      )
    }
    const appCard = (one: { asked: string; port: number; isUp: boolean }) => {
      const request: Request = { name: mine?.name ?? '', host: one.asked, kind: 'app' }
      return (
        <Box height={size.row + 2.2 - 0.4} flexDirection="column" justifyContent="center" gap="xs" borderStyle="round" paddingX={1} paddingY={0} flexGrow={1} borderColor={`${TINT.open}80`} backgroundColor={`${TINT.open}14`}>
          <Box alignItems="center" gap={1}>
            <Box flexShrink={0}>{art(picture(ICONS.app))}</Box>
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              {name(`localhost:${one.port}`)}
              {about(one.isUp ? 'Your app, running' : 'Not running now')}
            </Box>
          </Box>
          <Box gap={1}>
            {one.isUp && answer(request, 'give', 'Open', `Open localhost:${one.port} in my browser`)}
            {answer(request, 'back', 'Close', `Close localhost:${one.port}`)}
          </Box>
        </Box>
      )
    }
    type Place = { key: string; kind: Kind; rows: number; draw: () => RenderElement }
    // Small text over the whole width of the card: a warning, or the reason why something can't be given.
    const extraFor = (file: Asked | undefined) => {
      const lines = (text: string) => Math.ceil(text.length / (room * 1.15))
      return file?.warning ? lines(file.warning) * 0.85 : file && !file.canGive ? (lines(file.about) - 1) * 0.85 : 0
    }
    const kindOf = (one: Request): Kind => (slotOf(one).did ? (slotOf(one).isYes ? 'open' : 'closed') : 'ask')
    // Open and closed websites stand in the order they came, so a switch never moves a card. One that was just answered
    // is still at the top.
    const isAbove = (host: string) => asks.some(one => !one.file && one.host === host)
    const sites = [...(mine?.open ?? []).map(one => ({ ...one, isOpen: true })), ...refused.map(host => ({ host, access: '', canClose: true, inside: undefined, isOpen: false }))]
      .map(one => {
        const wish = wished[idOf({ name: mine?.name ?? '', host: one.host })]
        return { ...one, isOpen: wish?.isOpen ?? one.isOpen, isMoving: !!wish && !wish.doneAt }
      })
    for (const { host } of sites) if (!places.includes(host)) places.push(host)
    sites.sort((a, b) => places.indexOf(a.host) - places.indexOf(b.host))
    const list: Place[] = [
      ...asks.map((one, i) => ({
        key: `ask-${idOf(one)}`,
        kind: kindOf(one),
        rows: rowsFor(called(one)) + 2.4 + extraFor(one.file) + (hasTwo(one) ? Math.ceil((warningOf(one) ?? '').length / (room * 1.15)) * 0.85 + (room < 40 ? 1.8 : 0) : 0),
        draw: () => (
          <Box flexDirection="column" justifyContent="center" gap="sm" flexGrow={1} borderStyle="round" borderColor={TINT[kindOf(one)]} backgroundColor={`${TINT[kindOf(one)]}1f`} paddingX={1} paddingY={0}>
            <Box alignItems="center" gap={1}>
              <Box flexShrink={0}>{art(one.kind === 'project' ? ICONS.project : one.kind === 'app' ? ICONS.app : one.file ? ICONS.file : badge(one.host, size.picture))}</Box>
              <Box flexDirection="column" flexShrink={1} minWidth={0}>
                {name(called(one))}
                {one.file && !one.file.canGive ? <Text dimColor size="footnote" wrap="wrap">{one.file.about}</Text> : about(one.file?.about ?? (one.change ? (one.isOpen ? 'Wants to send data too' : 'Wants to send data there') : one.inside ? 'A server inside your network' : one.about) ?? 'Not on our list of known websites')}
              </Box>
            </Box>
            {warningOf(one) && <Text size="footnote" color="warning" wrap="wrap">{warningOf(one)}</Text>}
            {answers(one, i)}
          </Box>
        ),
      })),
      ...apps.map(one => ({ key: `app-${one.asked}`, kind: 'open' as const, rows: size.row + 2.2, draw: () => appCard(one) })),
      // One project alone is named in the box at the left. With more, each has its own card.
      ...(others.length ? projects : []).map(one => ({ key: `project-${one.as}`, kind: 'work' as const, rows: rowsFor(one.name), draw: () => projectCard(one) })),
      ...together.map(one => ({ key: `with-${one.folder}`, kind: without.includes(one.folder) ? ('closed' as const) : ('work' as const), rows: rowsFor(one.name), draw: () => togetherCard(one) })),
      { key: 'claude', kind: 'claude', rows: size.row, draw: () => faceOf('claude', spark(size.picture), 'Claude', 'Always open', null, false) },
      ...sites.filter(({ host }) => !isAbove(host)).map(({ host, access, canClose, inside, isOpen, isMoving }) => {
        if (!isOpen) return { key: `shut-${host}`, kind: 'closed' as const, rows: rowsFor(host), draw: () => switched(host, false, isMoving ? BUSY.close : 'You said no') }
        const words = isMoving ? BUSY.reopen : inside ? `Your network, ${access === 'full' ? 'read and change' : 'only read'}` : `${access === 'full' ? 'Downloads and uploads' : 'Downloads only'}${canClose ? '' : ', always'}`
        return { key: `open-${host}`, kind: 'open' as const, rows: rowsFor(host), draw: () => (canClose ? switched(host, true, words) : faceOf('open', badge(host, size.picture), host, words, null, false, rowsFor(host))) }
      }),
      ...given.map(({ shown, as, canClose, canAdd, isAway }) => ({ key: `file-${as}`, kind: 'open' as const, rows: rowsFor(shown), draw: () => (canClose ? switched(as, !wished[idOf({ name: mine?.name ?? '', host: as })], wished[idOf({ name: mine?.name ?? '', host: as })] ? BUSY.back : fileWords({ canAdd, isAway }), shown) : faceOf('open', ICONS.file, shown, 'Has a copy', null, false, rowsFor(shown))) })),
      ...(isNew ? [{ key: 'kinds', kind: profile === 'web' ? ('open' as const) : ('closed' as const), rows: size.row, draw: packages }] : []),
      ...usual.map(one => ({ key: `again-${one.host}`, kind: without.includes(one.host) ? ('closed' as const) : ('open' as const), rows: rowsFor(one.host), draw: () => usualCard(one) })),
      { key: 'rest', kind: 'closed', rows: size.row, draw: () => faceOf('closed', ICONS.lock, 'All other websites', 'Closed. Claude asks you', null, false) },
      { key: 'yours', kind: 'closed', rows: size.row, draw: () => faceOf('closed', ICONS.lock, given.length ? 'The rest of your computer' : 'Your computer', 'Closed. Claude asks you', null, false) },
    ]
    const listed = list.reduce((sum, one) => sum + one.rows, 0)
    const total = isWide ? Math.max(listed, HUB + 1) : listed
    let top = (total - listed) / 2
    const lines: Wire[] = list.map(({ kind, rows }) => ({ kind, y: (top += rows) - rows / 2 }))
    const hub = (
      <Box flexDirection={isWide ? 'column' : 'row'} height={isWide ? HUB : 5} alignItems="center" justifyContent={isWide ? 'center' : 'flex-start'} gap={isWide ? 0 : 1} borderStyle="round" borderColor={isRunning ? TINT.claude : 'promptBorder'} backgroundColor={isRunning ? `${TINT.claude}14` : undefined} paddingX={1} paddingY={0}>
        <Box flexShrink={0}>{art(cube(isRunning, isWide ? 104 : 76))}</Box>
        <Box flexDirection="column" alignItems={isWide ? 'center' : 'flex-start'} flexShrink={1} minWidth={0}>
          <Text weight="semibold">{isRunning ? 'Claude works here' : isNew ? 'Claude will work here' : 'Not running now'}</Text>
          <Text dimColor size="footnote">In a sealed-off copy of</Text>
          <Text dimColor size="footnote" wrap="truncate-end">{others.length ? `your ${projects.length} projects` : project}</Text>
        </Box>
      </Box>
    )
    const rows = (
      <Box flexDirection="column" flexGrow={1} flexShrink={1} width={isWide ? '46%' : undefined} minWidth={0} height={total} justifyContent="center">
        {list.map(one => (
          <Box key={one.key} height={one.rows} flexDirection="column" justifyContent="center" flexShrink={0} paddingY={0.25}>{one.draw()}</Box>
        ))}
      </Box>
    )
    const strings = (
      <Box width={isWide ? '18%' : 5} height={total} flexShrink={0} alignItems="stretch">
        <Svg source={wires(lines, total, isRunning, isWide ? total / 2 : undefined)} width={2000} alt="" />
      </Box>
    )
    const lens = (key: string, sign: string, words: string, to: number) =>
      button(key, sign, words, () => update($, zoom, () => Math.min(2, Math.max(0, to))))
    const map = (
      <Box flexDirection="column" gap={1} borderStyle="round" borderColor="promptBorder" backgroundColor="userMessageBackground">
        <Box justifyContent="space-between" alignItems="center" gap={1}>
          <Text weight="semibold">{isNew ? 'What it will reach' : 'What it can reach'}</Text>
          <Box gap="xs">
            {lens('zoom-out', '−', '− Zoom out', level - 1)}
            {lens('zoom-in', '+', '+ Zoom in', level + 1)}
          </Box>
        </Box>
        {asked}
        {isWide ? (
          <Box alignItems="center" gap={0}>
            <Box flexDirection="column" width="36%" flexShrink={0}>{hub}</Box>
            {strings}
            {rows}
          </Box>
        ) : (
          <Box flexDirection="column" gap={0}>
            {hub}
            <Box gap={0}>
              {strings}
              {rows}
            </Box>
          </Box>
        )}
        {more}
      </Box>
    )
    const panel = (
      <Box flexDirection="column" gap={1}>
        {header}
        {bars}
        {message}
        {map}
      </Box>
    )
    keepRing($, keys, e.surface === 'terminal')
    return panel
  })
}
