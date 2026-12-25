export type Site = { host: string; access: string; canClose: boolean; inside?: string[] }
// A file on this computer that Claude asks for. "shown" is where it really is. "warning" is what to know before a yes.
export type Asked = { shown: string; about: string; canGive: boolean; warning?: string }
// A closed website that the sandbox tried to reach. With "file", "host" is what Claude asked for: the path of a file, another
// project ("project:shop-api"), an app to look at ("app:3000,4000"), or a folder to add files to ("add:/Volumes/team").
// "change": Claude wants to send data there too. "isOpen": it can read there already.
export type Request = { name: string; host: string; kind?: 'file' | 'project' | 'app' | 'add'; file?: Asked; about?: string | null; inside?: boolean; change?: boolean; isOpen?: boolean }
// A request on screen. "did" is what the card says after the answer, "isYes" if that was a yes, and "at" when.
export type Slot = { one: Request; did: string | null; isYes: boolean; at: number }
// A switch as the person left it. "doneAt" is when the work for it was done, or 0 as long as it is not.
export type Wish = { one: Request; isOpen: boolean; doneAt: number }
export type Work = { commits: number; unsaved: number }
// A Git project that Claude has a copy of. "as" is empty for the one that the sandbox was made for.
export type Project = { as: string; name: string; from: string; branch: string; hasServer: boolean }
export type Current = {
  name: string
  // Whether it is the sandbox of this chat. If not, it is the one that this chat gets with its first message.
  isMine?: boolean
  // When it was used last, and for what. "busy": another chat or a terminal is at work in it right now.
  used?: string
  busy?: { about: string | null; isTerminal: boolean } | null
  // The projects that got commits since they were copied.
  newer?: { name: string; commits: number }[]
  title: string
  running: boolean
  open: Site[]
  refused: string[]
  // The files that the person lets Claude read. "as" is their name in the sandbox. "canAdd": a folder that Claude can only
  // add files to. "isAway": it is on a drive that is gone now.
  files: { shown: string; as: string; canClose: boolean; canAdd?: boolean; isAway?: boolean }[]
  // What is not sent yet. Null as long as it is not known.
  work: (Work & { projects: Record<string, Work> }) | null
  projects: Project[]
  apps: { asked: string; port: number; isUp: boolean }[]
  // When Claude last said that it is done, as long as there is something to send.
  isWorking?: boolean; wantsToSend: string | null
}
export type Usual = { host: string; about: string | null; access: string; inside?: boolean }
// What "sandbox watch" prints. A line with a problem has nothing else.
export type View = {
  // "together": the other projects that were in the last sandbox of this one.
  // "usual": the websites and servers that were open in it.
  project: { name: string; folder: string; together?: { name: string; from: string; folder: string }[]; usual?: Usual[] } | null
  making: boolean
  current: Current | null
  waiting: Request[]
  // When this was gathered.
  at?: number
  problem?: string
}
// This chat works in the sandbox. "chat" is its id there. With "hasTalked", it can't go back.
// "wasNormal": it had messages before, so the person may want it back.
export type Seat = { chat: string; hasTalked: boolean; wasNormal?: boolean }
// What "sandbox send --review" prints: one item for each branch with new commits.
export type Item = {
  id: string
  project: string
  branch: string
  tip: string
  goal: { kind: 'server' | 'project'; where: string; base: string | null }
  isUpdate: boolean
  baseToo: boolean
  // The person's own Git checks that do not run on this work, and whether the commits are without their name.
  skipped?: string[]
  isNameless?: boolean
  // The title and what the whole change is, the same in every project, and what changed in this one.
  title: string
  text: string
  about: string
  commits: string[]
  // "diff" is null where it is too long, or not text. "added" is null if it is not text.
  files: { file: string; added: number | null; removed: number | null; diff: string | null }[]
  checks: { file: string; why: string }[]
  problem: { what: string; next: string } | null
}
export type Result = { project: string; branch: string; kind: 'server' | 'project'; url?: string; isMade?: boolean; isNew?: boolean; canSignIn?: boolean; ghProblem?: string; isPushed?: boolean; canPush?: boolean; problem?: { what: string; next: string } }
// The review in the panel. "off" has what the person leaves out, "seen" the file that is open, "long" the projects with all files shown, and "results" is there after sending.
export type Review = { name: string; items: Item[]; left: string[]; off: string[]; long: string[]; seen: string | null; results: Result[] | null; way: Way }
// Where work goes that has a server: a pull request, only a branch there, or a branch in the project on this computer.
export type Way = 'pull' | 'push' | 'save'
// What "sandbox list --panel" prints, in bytes. "title" is null for a sandbox that this tool did not make. "memory" is null if it could not be measured.
export type FleetBox = { name: string; isOn: boolean; memory: number | null; disk: number; title: string | null; projects: string[]; made: string | null; isMaking: boolean }
export type Fleet = { boxes: FleetBox[]; memory: { used: number; total: number }; disk: { used: number; free: number }; shared: number }
// What happens in the overview now. "ask": the person pressed Delete, and is asked if that is right. With "why": it has
// something that would be lost, and they are asked once more.
export type Doing = { name: string; kind: 'ask' | 'stop' | 'remove'; why?: string }
export type Note = { text: string; kind: 'busy' | 'done' | 'problem' }

declare module 'claude-code' {
  interface PluginState {
    'sandbox': {
      view: Shaped<View | null>
      note: Shaped<Note | null>
      answering: Shaped<Record<string, string>>
      slots: Shaped<Slot[]>
      wishes: Shaped<Record<string, Wish>>
      isOn: Shaped<boolean>
      seat: Shaped<Seat | null>
      kind: Shaped<'strict' | 'web'>
      zoom: Shaped<number>
      review: Shaped<Review | null>
      without: Shaped<string[]>
      fleet: Shaped<Fleet | null>
      isFleet: Shaped<boolean>
      doing: Shaped<Doing | null>
    }
  }
}
