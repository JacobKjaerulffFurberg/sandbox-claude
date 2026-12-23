import path from 'node:path';
import { ui } from '../ui.mjs';
import { lastUsed, projectRoots, rank } from '../pick.mjs';
import { loadState } from '../state.mjs';
import { getProfile } from '../profiles.mjs';
import { ago, clean } from '../text.mjs';
import { overview, printBoxes } from './list.mjs';
import { pickRepo } from './create.mjs';
import { terminal } from './terminal.mjs';
import { send } from './send.mjs';
import { changePermissions } from './permissions.mjs';
import { remove } from './remove.mjs';
import { doctor } from './doctor.mjs';

const pick = (title, rows) => ui.choose(title, rows.map((r) => ({ label: r.name, value: r.name })));
const only = (title, rows) => (rows.length === 1 ? rows[0].name : pick(title, rows));

// "sandbox" on its own: shows what exists, then offers only what makes sense right now.
export async function home(_args, options) {
  ui.line(ui.bold('Sandbox'));
  ui.para('Claude Code in a sealed-off Linux machine, with a copy of one project.');
  const rows = await overview();
  if (rows.length) printBoxes(rows);

  const roots = await projectRoots(process.cwd());
  const here = roots.length ? clean(path.basename(roots[0])) : null;
  const start = (profile) => () => terminal(['.'], { ...options, profile, new: true });
  const ready = rows.filter((r) => r.status === 'running' || r.status === 'stopped');
  const running = new Set(rows.filter((r) => r.status === 'running').map((r) => r.name));
  const last = rank(loadState().sandboxes, running, roots).map((s) => ready.find((r) => r.name === s.name)).find(Boolean);
  const others = ready.filter((r) => r !== last);
  const choices = [
    ...(last ? [{ label: `Continue in ${last.name}`, detail: `${getProfile(last.profile).title}, ${last.status}, last used ${ago(lastUsed(last))}`, value: () => terminal([last.name], options) }] : []),
    ...(here
      ? [
          { label: `Start a ${last ? 'new ' : ''}strict sandbox for ${here} (safest)`, detail: getProfile('strict').summary, value: start('strict') },
          { label: `Start a ${last ? 'new ' : ''}web sandbox for ${here}`, detail: getProfile('web').summary, value: start('web') },
        ]
      : [{ label: 'Choose a project and open Claude in a strict sandbox', detail: getProfile('strict').summary, value: async () => terminal([await pickRepo()], options) }]),
    ...(others.length ? [{ label: last ? 'Open another sandbox' : 'Open a sandbox', value: async () => terminal([await only('Open which one?', others)], options) }] : []),
    ...(ready.length ? [{ label: 'Review work and send it', value: () => send([], options) }] : []),
    ...(ready.length ? [{ label: 'See or change what a sandbox can reach', value: async () => changePermissions(await only('Which sandbox?', ready)) }] : []),
    ...(rows.length ? [{ label: 'Delete a sandbox', value: async () => remove([await pick('Delete which one?', rows)]) }] : []),
    { label: 'Test that the isolation works', value: () => doctor([], options) },
  ];
  await (await ui.choose('What would you like to do?', choices))();
}
