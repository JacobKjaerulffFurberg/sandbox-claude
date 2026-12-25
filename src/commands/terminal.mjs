import fs from 'node:fs';
import path from 'node:path';
import { ui } from '../ui.mjs';
import * as sbx from '../sbx.mjs';
import { atWork, boxToOpen, busyWith, endTurn, projectRoots, rank, runningNames, takeTurn, usedFor } from '../pick.mjs';
import { findSandbox, loadState, saveSandbox } from '../state.mjs';
import { unsentWork } from '../work.mjs';
import { getProfile } from '../profiles.mjs';
import { clean, plural } from '../text.mjs';
import { UserError, notGit } from '../errors.mjs';
import { getTools } from '../config.mjs';
import { platform } from '../../platform/index.mjs';
import { createSandbox, teachClaude } from './create.mjs';
import { describeWork } from './list.mjs';
import { changePermissions, giveProject, openAgain, reach, refreshFiles, refreshInside, usualSites } from './permissions.mjs';
import { keepLater } from '../images.mjs';
import { newerCommits, rememberTogether, usedTogether } from '../projects.mjs';
import { remove } from './remove.mjs';
import { reuseInTerminal } from './talk.mjs';
import { send } from './send.mjs';

const NEW = Symbol('new');
const looksLikePath = (text) => text.startsWith('.') || text.includes('/') || text.includes('\\') || fs.existsSync(text);

// The sandbox to open: { name, isNew }. It asks if this project already has one, and makes a new one if needed.
export async function pickSandbox(target, options, command) {
  if (target && !looksLikePath(target)) return { name: findSandbox(target), isNew: false };
  const roots = await projectRoots(path.resolve(target || '.'));
  if (!roots.length) throw notGit(`sandbox ${command} ~/code/my-app`);
  const [root] = roots;
  const existing = options.new || !ui.interactive ? [] : rank(loadState().sandboxes, await runningNames(), roots).filter((s) => !options.profileGiven || s.box.profile === options.profile);
  if (existing.length) {
    const newer = await Promise.all(existing.map(({ box }) => newerCommits(box)));
    const choice = await ui.choose(`Sandboxes for ${clean(path.basename(root))}`, [
      ...existing.map(({ name, box, running }, i) => ({ label: `Continue in ${name}`, detail: `${getProfile(box.profile).title}, ${running ? 'running' : 'stopped'}, ${usedFor(box)}${newer[i] ? `. Your project has ${plural(newer[i], 'newer commit')}` : ''}`, value: name })),
      { label: 'Make a new one', detail: `${getProfile(options.profile).title}. ${getProfile(options.profile).summary}`, value: NEW },
    ], { fallback: 0 });
    if (choice !== NEW) return { name: choice, isNew: false };
  }
  return { name: (await createSandbox(root, { profileName: options.profile, isQuick: true })).name, isNew: true };
}

// An older sandbox gets today's rules and answers before it is opened again. A new one just got them.
export async function refresh(name, box) {
  await sbx.requireSafeSetup();
  await refreshFiles(name).catch(() => {});
  await teachClaude(name, box, getProfile(box.profile));
  await refreshInside(name).catch(() => {}); // it stays as it was
}

// After a chat: what is waiting, and every next step as one number. Returns true to go back to Claude.
async function afterSession(name) {
  for (;;) {
    const box = loadState().sandboxes[name];
    const [{ blocked, askedFiles }, work] = await Promise.all([reach(name), unsentWork(name, box).catch(() => null)]);
    ui.heading(`Back from ${name}`);
    ui.fields([
      ['Work', describeWork(work, 'running')],
      ['Blocked', blocked.length ? blocked.slice(0, 4).map((b) => b.host).join(', ') + (blocked.length > 4 ? ` and ${blocked.length - 4} more` : '') : 'no websites'],
      ...(askedFiles.length ? [['Asks for', askedFiles.map((f) => f.shown).join(', ')]] : []),
    ]);
    if (work?.dirty) ui.para('Files that are not committed are never sent. Go back and ask Claude to commit them.', '  ');
    const next = await ui.choose(
      'What next?',
      [
        // Always the same numbers, so that a number typed from habit never means "delete".
        { label: 'Review the work and send it', value: () => send([name], {}) },
        { label: askedFiles.length ? 'Answer what Claude asks for' : blocked.length ? 'Open a blocked website' : 'See or change what it can reach', value: () => changePermissions(name, 'go back') },
        { label: 'Go back to Claude', value: 'claude' },
        { label: 'Delete this sandbox', value: () => remove([name]) },
      ],
      { back: 'finish' },
    );
    if (next === 'claude') return true;
    if (!next) {
      ui.line(`${name} and its chat are kept. Go on later: ${ui.cmd(`sandbox terminal ${name}`)}`);
      return false;
    }
    try {
      await next();
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      ui.problem(error);
    }
    if (!loadState().sandboxes[name]) return false;
  }
}

export async function terminal(args, options) {
  let { name, isNew } = await pickSandbox(args[0], options, 'terminal');
  let box = await boxToOpen(name);

  if (options.window) {
    await platform.openTerminal(name, getTools().node, [process.argv[1], 'terminal', name]);
    ui.ok(`${name} is opening in a new terminal window.`);
    return;
  }
  if (!ui.interactive) {
    throw new UserError('Claude needs a terminal window to run in.', { next: `Open one with: sandbox terminal ${name} --window` });
  }
  // Two at once would change the same files.
  while (!takeTurn(name, null)) {
    const busy = busyWith(loadState().sandboxes[name]);
    if (!busy) continue;
    const isWaiting = await ui.choose(`${name} is in use by ${atWork(busy)}`, [
      { label: 'Wait until that is done', value: true },
      { label: 'Make a new sandbox for this project', value: false },
    ], { fallback: 0 });
    if (isWaiting) {
      ui.line('Waiting. To stop, press Ctrl-C.');
      while (busyWith(loadState().sandboxes[name] ?? {})) await new Promise((r) => setTimeout(r, 1000));
    } else {
      name = (await createSandbox(box.repoPath, { profileName: box.profile, isQuick: true })).name;
      isNew = true;
    }
    box = await boxToOpen(name);
  }
  try {
    await open(name, isNew, box);
  } finally {
    if (loadState().sandboxes[name]) endTurn(name);
  }
}

async function open(name, isNew, box) {
  if (!isNew) {
    await refresh(name, box);
    for (const text of await reuseInTerminal(name, process.cwd())) ui.note(text);
  }
  // The same as the panel shows for a new sandbox.
  const usual = isNew && box.profile !== 'strict' ? usualSites(box.repoPath) : [];
  const together = isNew ? usedTogether(box.repoPath) : [];
  if (usual.length || together.length) {
    const chosen = await ui.choose('Start with what was there last time?', [
      { label: 'Yes', detail: [...together.map((folder) => `${clean(path.basename(folder))} (a copy)`), ...usual.map((s) => `${s.host}${s.access === 'full' ? ' (read and change)' : ''}`)].join(', '), value: true },
      { label: 'No, Claude asks again', value: false },
    ], { fallback: 0 });
    if (chosen) {
      for (const folder of together) await giveProject(name, folder).catch((error) => ui.warn(`${clean(path.basename(folder))} could not be added: ${clean(error.message)}`));
      if (together.length) await teachClaude(name, loadState().sandboxes[name], getProfile(box.profile)); // so it knows all of them
      for (const { host, why } of await openAgain(name, usual.map((s) => s.host))) ui.warn(`${host} is not open: ${why}`);
    } else rememberTogether(box.repoPath, []);
  }
  saveSandbox(name, { openedAt: new Date().toISOString() });
  // A chat beside the panel goes on there, so it is not continued here.
  let more = !isNew && !Object.values(loadState().chats ?? {}).includes(name) && (await sbx.hasChat(name));
  for (;;) {
    ui.heading(more ? `Back to your chat in ${name} (${box.profile})` : `Opening Claude in ${name} (${box.profile})`);
    ui.para('Claude works without asking, because it can only touch the copy.');
    ui.fields([
      more ? ['/clear', 'Start a new chat in this sandbox'] : ['/login', 'Sign in to Claude, if it says you are not logged in'],
      ['/exit', 'Leave. Your work stays in the sandbox'],
    ]);
    ui.line();
    const { code } = await sbx.attach(name, more ? ['--', '--continue'] : []);
    keepLater(name);
    if (code !== 0) ui.note(`The session ended with code ${code}.`);
    if (!(await afterSession(name))) return;
    more = await sbx.hasChat(name);
  }
}
