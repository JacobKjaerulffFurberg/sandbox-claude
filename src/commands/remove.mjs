import fs from 'node:fs';
import path from 'node:path';
import { ui } from '../ui.mjs';
import * as sbx from '../sbx.mjs';
import { findSandbox, forgetSandbox, loadState, stagingPath } from '../state.mjs';
import { takeAllBack } from '../files.mjs';
import { atWork, busyWith } from '../pick.mjs';
import { unsentWork } from '../work.mjs';
import { describeWork } from './list.mjs';
import { cleanLater } from '../images.mjs';
import { paths } from '../paths.mjs';
import { Cancelled, UserError } from '../errors.mjs';

// The panel asks a second time when it gets this code.
export const WOULD_LOSE = 4;

export async function remove(args, options = {}) {
  if (args.length !== 1) throw new UserError('Name the sandbox to delete.', { next: 'See your sandboxes: sandbox list', code: 2 });
  const there = new Set((await sbx.list()).map((s) => s.name));
  // One that was not made with this tool only goes by its full name.
  const isOurs = Boolean(loadState().sandboxes[args[0]]) || !there.has(args[0]);
  const name = isOurs ? findSandbox(args[0]) : args[0];
  const box = isOurs ? loadState().sandboxes[name] : null;
  const exists = there.has(name);
  const busy = box && busyWith(box);

  let reason = null;
  if (options.anyway) reason = null; // the person has read it already
  else if (!isOurs) reason = `${name} was not made with this tool, so it could not be checked for work that would be lost.`;
  else if (exists && busy) reason = `${name} is in use right now by ${atWork(busy)}. That work would be lost.`;
  else if (exists && box.status === 'ready') {
    try {
      const work = await unsentWork(name, box);
      if (work.any) reason = `${name} has work that would be lost: ${describeWork(work, 'running')}.`;
    } catch {
      reason = `${name} could not be checked, so it may have work that would be lost.`;
    }
  }
  if (reason) {
    if (!ui.interactive) throw new UserError(`${reason} It was not deleted.`, { next: [...(isOurs ? [`Send the work first: sandbox send ${name}`] : []), 'Or run this command in a terminal to delete it anyway.'], code: WOULD_LOSE });
    ui.warn(reason);
    if (isOurs) ui.line(`To keep the work, press Enter now, then run: ${ui.cmd(`sandbox send ${name}`)}`);
    const typed = await ui.ask('To delete it forever, type the full sandbox name: ');
    if (!typed) throw new Cancelled('Nothing was deleted.');
    if (typed !== name) throw new UserError('The name did not match, so nothing was deleted.');
  } else if (ui.interactive && exists && !options.anyway) {
    if (!/^y(es)?$/i.test(await ui.ask(`Delete ${name} and its chat? Type yes or no: `))) throw new Cancelled('Nothing was deleted.');
  }

  if (exists) await sbx.remove(name);
  if (isOurs) {
    takeAllBack(name);
    fs.rmSync(stagingPath(name), { recursive: true, force: true });
    forgetSandbox(name);
  }
  cleanLater(); // it may have been the last one with an old Linux
  ui.ok(`${name} is deleted. Your own project is unchanged.`);
}
