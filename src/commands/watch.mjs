// The live view behind the sandbox panel: one line of JSON each time something changes.
import fs from 'node:fs';
import path from 'node:path';
import { ui } from '../ui.mjs';
import { paths } from '../paths.mjs';
import { busyWith, projectRoots, readyBox, sandboxFor, usedFor } from '../pick.mjs';
import { getProfile } from '../profiles.mjs';
import * as sbx from '../sbx.mjs';
import { loadState } from '../state.mjs';
import { clean } from '../text.mjs';
import { tilde } from '../self.mjs';
import { newerCommits, projectsOf, usedTogether } from '../projects.mjs';
import { keeper, portsIn } from '../apps.mjs';
import { UserError } from '../errors.mjs';
import { gather } from '../outbox.mjs';
import { hasChanged, isStuck } from '../attach.mjs';
import { addFiles } from '../adding.mjs';
import { answersFor, saveAnswers } from '../ask.mjs';
import { reach, refreshFiles, usualSites } from './permissions.mjs';
import { whatIs } from '../sites.mjs';

const LOOK_AGAIN = 2000; // how often the log of blocked websites is read
const LIST_AGAIN = 6000; // how often we ask which sandboxes are running
// How often we look inside for new work. An idle sandbox stops after half a minute, and a look counts as use. So this
// must be longer than that, or an open panel would keep every sandbox running.
const WORK_AGAIN = 45000;

// Everything the panel shows: the one sandbox a person most likely means, and what waits for an answer there. "list" is
// what Docker Sandboxes says exists. "work" is what we know of the work in each sandbox that has not been sent.
export async function snapshot(roots, list, work = {}, chat = null, up = null) {
  if (!roots.length) return { project: null, making: false, current: null, waiting: [] };
  const { sandboxes } = loadState();
  const mine = sandboxFor(chat, roots, list);
  const making = Object.values(sandboxes).some((b) => b.status === 'creating' && roots.includes(b.repoPath) && Date.now() - Date.parse(b.createdAt) < 10 * 60000);
  // The other projects that were in the last sandbox of this one. A new sandbox gets them again.
  const together = usedTogether(roots.at(-1)).map((folder) => ({ name: clean(path.basename(folder)), from: clean(tilde(folder)), folder }));
  // The same for the websites and servers that were open.
  const usual = usualSites(roots.at(-1)).map((s) => ({ host: s.host, about: whatIs(s.host), access: s.access, ...(s.inside ? { inside: true } : {}) }));
  const project = { name: clean(path.basename(roots.at(-1))), folder: roots.at(-1), together, usual };
  if (!mine) return { project, making, current: null, waiting: [] };
  const { name, running, box, isMine, busy } = mine;
  const seen = await reach(name);
  // What the person did in their own projects since then is not in the sandbox.
  const newer = (await Promise.all(projectsOf(sandboxes[name]).map(async (p) => ({ name: clean(p.repoName), commits: await newerCommits(p) })))).filter((p) => p.commits);
  const waiting = !running ? [] : [
    ...seen.blocked.map((b) => ({ name, host: b.host, about: b.about, ...(b.inside ? { inside: true } : {}), ...(b.change ? { change: true, isOpen: b.isOpen } : {}), first: Date.parse(b.first) })),
    ...seen.askedFiles.map(({ asked, at, kind, ...file }) => ({ name, host: asked, kind, first: Date.parse(at), file })),
  ];
  return {
    project,
    making,
    current: { name, isMine, newer, used: usedFor(box), busy: busy && { about: busy.about, isTerminal: !busy.chat }, title: getProfile(seen.profile).title, running, open: seen.open, refused: seen.refused, files: seen.files.map(({ shown, as, canClose, canAdd, isAway }) => ({ shown, as, canClose, ...(canAdd ? { canAdd } : {}), ...(isAway ? { isAway } : {}) })), work: work[name] ?? null,
      projects: seen.projects, wantsToSend: seen.wantsToSend, ...(busyWith(sandboxes[name])?.chat ? { isWorking: true } : {}), apps: seen.apps.map(({ asked, since, ports }) => ({ asked, since, port: ports[0], isUp: running && (up?.includes(ports[0]) ?? false) })) },
    waiting: waiting.sort((a, b) => a.first - b.first).map(({ first, ...one }) => one),
  };
}

// The numbers come from inside the sandbox, so they can be anything. They are only ever shown.
const count = (n) => Math.min(Math.max(n, 0), 999);
const lookedAt = {}; // when we were last done with that, for each sandbox
async function lookInside(name, work) {
  const box = loadState().sandboxes[name];
  const found = await gather(name, box, { timeout: 15000 }).then((got) => got.pending).catch(() => null);
  lookedAt[name] = Date.now();
  if (found) work[name] = { commits: count(found.ahead), unsaved: count(found.dirty), projects: Object.fromEntries(found.projects.map((p) => [p.as, { commits: count(p.ahead), unsaved: count(p.dirty) }])) };
}

// More files for a folder that the person has allowed already: this computer gets them without asking again.
const adding = new Set();
function addMore(waiting) {
  for (const { name, host: asked, kind, file } of waiting) {
    const box = loadState().sandboxes[name];
    if (kind !== 'add' || !file.canGive || adding.has(name + asked) || !box?.adds?.some((a) => a.asked === asked)) continue;
    adding.add(name + asked);
    addFiles(name, box, asked)
      .then(() => saveAnswers(name, answersFor(readyBox(name), getProfile(box.profile))))
      .catch(() => {}) // the request stays, and is tried again
      .finally(() => adding.delete(name + asked));
  }
}

// Most programs save a file by putting a new one in its place, and drives come and go. Then it is attached again. Not waited
// for: a network drive can take long to answer.
let isMending = false;
let tries = 0; // that could not attach something
let mendAgain = 0; // then not every two seconds any more: each try wakes the sandbox
async function mend(name) {
  if (isMending || Date.now() < mendAgain) return;
  isMending = true;
  try {
    const files = () => loadState().sandboxes[name]?.files || [];
    if (!(await hasChanged(files()))) return;
    await refreshFiles(name);
    tries = (await isStuck(files())) ? tries + 1 : 0;
  } catch (error) {
    if (process.env.SANDBOX_DEBUG) console.error(error);
    tries += 1; // it is tried before the next message too
  } finally {
    if (tries >= 5) [tries, mendAgain] = [0, Date.now() + 60000];
    isMending = false;
  }
}

const changedAt = () => fs.statSync(paths.state, { throwIfNoEntry: false })?.mtimeMs ?? 0;

export async function watch(args, options) {
  const folder = path.resolve(args[0] || '.');
  let roots = await projectRoots(folder);
  if (options.once) return ui.write(`${JSON.stringify(await snapshot(roots, await sbx.list(), {}, options.chat))}\n`);
  const parent = process.ppid;
  let last = '';
  let next = null;
  let gathered = 0;
  let list = [];
  let listed = 0;
  let state = -1;
  const work = {};
  let looked = { name: null, at: 0 };
  const apps = keeper();
  process.on('exit', apps.stop);
  // Stops when whoever started it is gone.
  while (process.ppid === parent && process.stdout.writable) {
    try {
      if (!roots.length) roots = await projectRoots(folder); // the folder can become a Git project at any time
      const now = changedAt();
      if (now !== state || Date.now() - listed > LIST_AGAIN) {
        list = await sbx.list();
        state = now;
        listed = Date.now();
        looked.isDue = true;
      }
      gathered = Date.now(); // before, so that the panel knows what this can't have seen yet
      next = await snapshot(roots, list, work, options.chat, apps.up(next?.current?.name));
      // Only right after a fresh list: looking inside a sandbox that has just stopped would start it again.
      const { current } = next;
      addMore(next.waiting);
      if (current?.running) mend(current.name);
      // While Claude offers an app, or one is open, the sandbox stays awake for it.
      const wanted = current?.running ? [...next.waiting.filter((w) => w.kind === 'app').map((w) => ({ asked: w.host })), ...current.apps] : [];
      apps.keep(current?.name, [...new Set(wanted.flatMap((a) => portsIn(a.asked)))].sort(), wanted.map((a) => a.since ?? a.asked).join());
      // Something else was at work in there after we looked, for example to keep the Docker images. The work has to be
      // looked at once more, or it could not be shown while the sandbox sleeps.
      const usedAt = Date.parse(list.find((s) => s.name === current?.name)?.last_used_at);
      const isStale = lookedAt[current?.name] >= looked.at && usedAt > lookedAt[current.name] + 1000;
      if (looked.isDue && current?.running && (current.name !== looked.name || state !== looked.state || isStale || Date.now() - looked.at > WORK_AGAIN)) {
        looked = { name: current.name, state, at: Date.now() };
        lookInside(current.name, work); // not waited for: a slow sandbox must not hold up the requests
      }
      looked.isDue = false;
    } catch (error) {
      if (process.env.SANDBOX_DEBUG) console.error(error);
      next = { problem: error instanceof UserError ? clean(error.message) : 'Docker Sandboxes does not answer. To find out why, type in a terminal: sandbox doctor' };
    }
    const line = JSON.stringify(next);
    if (line !== last) process.stdout.write(`${JSON.stringify({ ...next, at: gathered })}\n`);
    last = line;
    for (const until = Date.now() + LOOK_AGAIN; Date.now() < until && (state === -1 || changedAt() === state); ) await new Promise((r) => setTimeout(r, 200));
  }
}
