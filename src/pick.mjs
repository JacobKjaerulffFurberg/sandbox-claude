import os from 'node:os';
import path from 'node:path';
import { ui } from './ui.mjs';
import * as sbx from './sbx.mjs';
import { git } from './git.mjs';
import { findSandbox, loadState, updateState } from './state.mjs';
import { realPath } from './paths.mjs';
import { tilde } from './self.mjs';
import { ago, clean } from './text.mjs';
import { UserError } from './errors.mjs';

// The project a folder belongs to: its own top folder, and the main one if this is a Git worktree.
export async function projectRoots(folder) {
  const found = await git(folder, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { allowFail: true }).catch(() => null);
  if (!found || found.code !== 0) return [];
  const [top, common] = found.stdout.trim().split(/\r?\n/);
  return [...new Set([realPath(top), ...(path.basename(common) === '.git' ? [realPath(path.dirname(common))] : [])])];
}

export const lastUsed = (box) => box.openedAt || box.createdAt;

// The sandboxes of one project (or all of them), the one a person most likely means first:
// running before stopped, and then the one used last.
export function rank(sandboxes, running, roots = null) {
  return Object.entries(sandboxes)
    .filter(([, b]) => b.status === 'ready' && (!roots || roots.includes(b.repoPath)))
    .map(([name, b]) => ({ name, box: b, running: running.has(name) }))
    .sort((a, b) => b.running - a.running || lastUsed(b.box).localeCompare(lastUsed(a.box)));
}

export const runningNames = async () => new Set((await sbx.list()).filter((s) => s.status === 'running').map((s) => s.name));

// Who is at work in a sandbox right now: a chat that waits for its answer, or an open terminal. Null for nobody, or only this
// chat itself. A program that ended without saying so doesn't count.
export function busyWith(box, chat = null) {
  const { turn } = box;
  if (!turn || (chat && turn.chat === chat) || turn.at < Date.now() - os.uptime() * 1000) return null;
  try {
    process.kill(turn.pid, 0);
  } catch (error) {
    if (error.code !== 'EPERM') return null;
  }
  return turn;
}
// Takes the sandbox for one message, or for as long as a terminal is open. False if somebody else has it.
export const takeTurn = (name, chat, about = null) =>
  updateState((s) => {
    const box = s.sandboxes[name];
    if (!box || busyWith(box, chat)) return false;
    box.turn = { chat, pid: process.pid, at: Date.now(), about };
    return true;
  });
export const endTurn = (name) =>
  updateState((s) => {
    if (s.sandboxes[name]?.turn?.pid !== process.pid) return;
    delete s.sandboxes[name].turn;
    s.sandboxes[name].endedAt = Date.now(); // the work can be another one now
  });

// The first words of a message, to tell people which task a sandbox was used for.
export const taskWords = (text) => {
  const line = clean(String(text ?? '').trim().split('\n')[0]).trim();
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}...` : line || null;
};
export const shortName = (name) => name.slice(-4);
export const usedFor = (box) => `last used ${ago(lastUsed(box))}${box.about ? ` for "${box.about}"` : ''}`;
export const atWork = (turn) => (turn.chat ? `another chat${turn.about ? `: "${turn.about}"` : ''}` : 'an open terminal');

// The sandbox that a chat works in, or will work in: its own, else what the person asked for in it, else the last one of the
// project that nobody is using. Null: it gets a new one.
export function sandboxFor(chat, roots, list) {
  const { sandboxes, chats = {}, wishes = {} } = loadState();
  const exists = new Set(list.map((s) => s.name));
  const awake = new Set(list.filter((s) => s.status === 'running').map((s) => s.name));
  const all = rank(sandboxes, awake).filter((s) => exists.has(s.name));
  const own = all.find((s) => s.name === chats[chat]);
  if (own) return { ...own, isMine: true, busy: busyWith(own.box, chat) };
  const wish = wishes[chat] ?? {};
  if (wish.isNew) return null;
  const fit = all.filter((s) => (wish.name ? s.name === wish.name : roots.includes(s.box.repoPath) && (!wish.kind || s.box.profile === wish.kind)));
  const best = fit.find((s) => !busyWith(s.box, chat)) ?? fit[0];
  return best ? { ...best, isMine: false, busy: busyWith(best.box, chat) } : null;
}

// The details of a sandbox that finished starting.
export function readyBox(name) {
  const box = loadState().sandboxes[name];
  if (box.status !== 'ready') throw new UserError(`${name} never finished starting.`, { next: `Remove it: sandbox remove ${name}` });
  return box;
}

// The same, for a sandbox that is about to be opened.
export async function boxToOpen(name) {
  const box = readyBox(name);
  if ((await sbx.list()).some((s) => s.name === name)) return box;
  throw new UserError(`${name} is gone. It was deleted outside this tool.`, { next: `Take it off the list: sandbox remove ${name}` });
}

// The sandbox a person named. Otherwise the running one of this project. Asks only if that is not clear.
export async function chooseSandbox(query, title = 'Which sandbox?') {
  if (query) return findSandbox(query);
  const { sandboxes } = loadState();
  const running = await runningNames();
  const roots = await projectRoots(process.cwd());
  const here = rank(sandboxes, running, roots);
  const all = here.length ? here : rank(sandboxes, running);
  if (!all.length) throw new UserError('You have no sandboxes yet.', { next: 'Make one: sandbox terminal' });
  const live = all.filter((s) => s.running);
  const sure = all.length === 1 ? all[0] : live.length === 1 ? live[0] : null;
  if (sure) {
    if (ui.interactive && !here.length) ui.note(`This folder has no sandbox. Using ${sure.name}, from ${clean(tilde(sure.box.repoPath))}.`);
    else if (ui.interactive && all.length > 1) ui.note(`Using ${sure.name}, the one that is running.`);
    return sure.name;
  }
  if (!ui.interactive) throw new UserError('You have more than one sandbox. Name one of them.', { next: all.map((s) => s.name), code: 2 });
  return ui.choose(title, all.map((s) => ({ label: s.name, detail: `${s.running ? 'Running' : 'Stopped'}, ${tilde(s.box.repoPath)}`, value: s.name })));
}
