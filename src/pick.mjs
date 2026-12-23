import fs from 'node:fs';
import path from 'node:path';
import { ui } from './ui.mjs';
import * as sbx from './sbx.mjs';
import { git } from './git.mjs';
import { findSandbox, loadState } from './state.mjs';
import { tilde } from './self.mjs';
import { clean } from './text.mjs';
import { UserError } from './errors.mjs';

// The project a folder belongs to: its own top folder, and the main one if this is a Git worktree.
export async function projectRoots(folder) {
  const found = await git(folder, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { allowFail: true }).catch(() => null);
  if (!found || found.code !== 0) return [];
  const [top, common] = found.stdout.trim().split(/\r?\n/);
  const real = (p) => (fs.existsSync(p) ? fs.realpathSync(p) : p);
  return [...new Set([real(top), ...(path.basename(common) === '.git' ? [real(path.dirname(common))] : [])])];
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
