import { ui } from '../ui.mjs';
import * as sbx from '../sbx.mjs';
import { loadState } from '../state.mjs';
import { unsentWork } from '../work.mjs';
import { ago, clean, plural } from '../text.mjs';
import { tilde } from '../self.mjs';

export async function overview() {
  const state = loadState();
  const live = new Map((await sbx.list()).map((s) => [s.name, s.status]));
  const rows = Object.entries(state.sandboxes).map(async ([name, box]) => {
    const status = box.status === 'creating' ? 'unfinished' : live.get(name) || 'missing';
    // Looking inside a stopped sandbox would start it, so only running ones are checked.
    const work = status === 'running' ? await unsentWork(name, box).catch(() => null) : null;
    return { ...box, name, status, work };
  });
  return (await Promise.all(rows)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function describeWork(work, status) {
  if (status === 'missing') return 'gone: the sandbox was removed outside this tool';
  if (status === 'unfinished') return 'never finished starting';
  if (!work) return status === 'stopped' ? 'not checked, because it is stopped' : 'could not be checked';
  if (!work.any) return 'nothing waiting to be sent';
  const parts = [];
  if (work.ahead) parts.push(`${plural(work.ahead, 'commit')} not sent`);
  if (work.dirty) parts.push(`${plural(work.dirty, 'file')} not committed`);
  if (work.stash) parts.push(plural(work.stash, 'stash', 'stashes'));
  return parts.join(', ');
}

const siteNames = (box) => ['Claude', ...(box.sites || []).map((s) => `${s.host}${s.access === 'read' ? '' : ' (also uploads)'}`)].join(', ');

export function printBoxes(rows) {
  for (const row of rows) {
    ui.line();
    ui.line(`${ui.bold(row.name)}  ${row.status}`);
    ui.fields([
      ['Project', `${clean(tilde(row.repoPath))}${row.baseBranch ? ` (from ${clean(row.baseBranch)})` : ''}`],
      ...(row.profile ? [['Can reach', siteNames(row)]] : []),
      ['Work', describeWork(row.work, row.status)],
      ['Made', ago(row.createdAt)],
    ]);
  }
}

export async function list(_args, options) {
  const rows = await overview();
  if (options.json) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  if (!rows.length) {
    ui.line('You have no sandboxes.');
    ui.next([['Make the safest kind for the project you are in', 'sandbox terminal']]);
    return;
  }
  ui.line(plural(rows.length, 'sandbox', 'sandboxes'));
  printBoxes(rows);
}
