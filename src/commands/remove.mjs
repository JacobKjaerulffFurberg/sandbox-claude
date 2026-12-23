import fs from 'node:fs';
import path from 'node:path';
import { ui } from '../ui.mjs';
import * as sbx from '../sbx.mjs';
import { findSandbox, forgetSandbox, loadState, stagingPath } from '../state.mjs';
import { takeAllBack } from '../files.mjs';
import { unsentWork } from '../work.mjs';
import { describeWork } from './list.mjs';
import { paths } from '../paths.mjs';
import { Cancelled, UserError } from '../errors.mjs';

export async function remove(args) {
  if (args.length !== 1) throw new UserError('Name the sandbox to delete.', { next: 'See your sandboxes: sandbox list', code: 2 });
  const name = findSandbox(args[0]);
  const box = loadState().sandboxes[name];
  const exists = (await sbx.list()).some((s) => s.name === name);

  let reason = null;
  if (exists && box.status === 'ready') {
    try {
      const work = await unsentWork(name, box);
      if (work.any) reason = `${name} has work that would be lost: ${describeWork(work, 'running')}.`;
    } catch {
      reason = `${name} could not be checked, so it may have work that would be lost.`;
    }
  }
  if (reason) {
    if (!ui.interactive) throw new UserError(`${reason} It was not deleted.`, { next: [`Send the work first: sandbox send ${name}`, 'Or run this command in a terminal to delete it anyway.'] });
    ui.warn(reason);
    ui.line(`To keep the work, press Enter now, then run: ${ui.cmd(`sandbox send ${name}`)}`);
    const typed = await ui.ask('To delete it forever, type the full sandbox name: ');
    if (!typed) throw new Cancelled('Nothing was deleted.');
    if (typed !== name) throw new UserError('The name did not match, so nothing was deleted.');
  } else if (ui.interactive && exists) {
    if (!/^y(es)?$/i.test(await ui.ask(`Delete ${name} and its chat? Type yes or no: `))) throw new Cancelled('Nothing was deleted.');
  }

  if (exists) await sbx.remove(name);
  takeAllBack(name);
  fs.rmSync(stagingPath(name), { recursive: true, force: true });
  forgetSandbox(name);
  ui.ok(`${name} is deleted. Your own project is unchanged.`);
}
