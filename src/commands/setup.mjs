// Gets a new computer ready: "sandbox setup". It shows every change first and asks once.
// It never overrides a choice someone already made: a different network policy stops it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ui } from '../ui.mjs';
import { run } from '../proc.mjs';
import { tool } from '../config.mjs';
import { paths } from '../paths.mjs';
import * as sbx from '../sbx.mjs';
import { Cancelled, UserError } from '../errors.mjs';
import { tilde } from '../self.mjs';
import { wrap } from '../text.mjs';
import { install, isInstalled, isOlderInstalled } from './install.mjs';
import { doctor } from './doctor.mjs';

const sbxRun = (args, options) => run(tool('sbx'), args, options);

async function diagnose() {
  const result = await sbxRun(['diagnose', '--json'], { allowFail: true });
  const checks = JSON.parse(result.stdout).checks || [];
  return (name) => checks.find((c) => c.name === name) || { status: 'missing', message: '' };
}

// Everything that still has to change on this computer, in order.
export async function plan({ shortcuts = true } = {}) {
  const check = await diagnose();
  const changes = [];
  const policy = check('Global network policy');
  if (policy.status !== 'pass') {
    changes.push({ what: 'Block all websites for sandboxes by default', how: 'sbx policy init deny-all', run: () => sbxRun(['policy', 'init', 'deny-all']) });
  } else if (!/deny-all/.test(policy.message || '')) {
    throw new UserError(`Docker Sandboxes already has another network policy on this computer: ${policy.message}. It was left alone.`, {
      next: ['See it: sbx policy ls --wide', 'The sandbox needs "deny-all". Changing it affects all sandboxes, so decide that yourself.'],
    });
  }
  const current = await sbx.settings();
  const off = sbx.MUST_BE_OFF.filter(([key]) => current[key] !== false);
  for (const [key, , change] of off) changes.push({ what: change, how: `sbx settings set ${key} false`, run: () => sbxRun(['settings', 'set', key, 'false']) });
  if (off.some(([key]) => key === 'ssh.agentForwardingEnabled')) {
    changes.push({ what: 'Restart Docker Sandboxes, so the SSH setting takes effect (stops running sandboxes)', how: 'sbx daemon restart', run: () => sbxRun(['daemon', 'restart']) });
  }
  if (!(await isInstalled({ shortcuts }))) {
    changes.push({
      what: isOlderInstalled() ? 'Update the sandbox tool to this version' : shortcuts ? 'Add /sandboxed to Claude, and sandbox to the terminal' : 'Put the sandbox tool in its own folder',
      how: `sandbox install${shortcuts ? '' : ' --no-shortcuts'}`,
      run: () => install([], { 'no-shortcuts': !shortcuts, quiet: true }),
    });
  }
  return { changes, signedIn: check('Authentication').status === 'pass' };
}

export async function setup(_args, options) {
  let { changes, signedIn } = await plan({ shortcuts: !options['no-shortcuts'] });

  if (!signedIn) {
    if (options.check || !ui.interactive) {
      ui.warn('You are not signed in to Docker. A person has to do this once, in a terminal.');
      ui.next([['Sign in (opens your browser; a free account is enough)', 'sbx login']]);
      if (!options.check) throw new UserError('Setup stopped before changing anything.', { next: 'Run it again after signing in.', code: 3 });
    } else {
      ui.line('First, sign in to Docker. Your browser will open. A free account is enough.');
      await sbxRun(['login'], { inherit: true });
      ({ changes, signedIn } = await plan({ shortcuts: !options['no-shortcuts'] }));
    }
  }

  if (changes.length) {
    ui.heading(options.check ? 'Still to do on this computer' : 'This will change');
    changes.forEach((c, i) => {
      ui.line(`  ${i + 1}  ${wrap(c.what, ui.width, '     ').trimStart()}`);
      ui.line(`     ${ui.cmd(c.how)}`);
    });
  } else ui.ok('This computer is set up.');
  if (options.check) {
    if (changes.length || !signedIn) throw new UserError('Nothing was changed. To set it up, run this again without --check.', { code: 3 });
    return;
  }

  if (changes.length) {
    if (!options.yes) {
      if (!ui.interactive) throw new UserError('Setup needs a yes before it changes anything.', { next: 'If you agree with the list above, run this again with --yes.', code: 3 });
      if (!/^y(es)?$/i.test(await ui.ask('\nMake these changes? Type yes or no: '))) throw new Cancelled();
    }
    ui.line();
    const step = ui.steps(changes.length);
    for (const c of changes) await step(c.what.split(' (')[0], c.run);
  }
  if (!options['no-test']) {
    ui.line();
    await doctor([], {});
  }
  ui.next([
    ...(options['no-shortcuts'] ? [] : [['Restart Claude. Then, in a chat about your project, open the panel', '/sandboxed']]),
    ['Or in a terminal, from a project folder', 'sandbox terminal'],
  ]);
  ui.note(`To undo: sandbox uninstall. Backups are in ${tilde(paths.backups)}.`);
}
