import { ui } from '../ui.mjs';
import * as sbx from '../sbx.mjs';
import { findSandbox, loadState, updateState } from '../state.mjs';
import { UserError } from '../errors.mjs';
import { unsentWork } from '../work.mjs';
import { ago, clean, plural } from '../text.mjs';
import { tilde } from '../self.mjs';
import { getProfile } from '../profiles.mjs';
import { projectsOf } from '../projects.mjs';
import { cleanLater, forgetImages, keptSize } from '../images.mjs';
import { memoryWords, sizeWords, usage } from '../usage.mjs';

export async function overview() {
  const state = loadState();
  const [all, sizes] = await Promise.all([sbx.list(), usage().catch(() => null)]);
  const live = new Map(all.map((s) => [s.name, s.status]));
  const rows = Object.entries(state.sandboxes).map(async ([name, box]) => {
    const status = box.status === 'creating' ? 'unfinished' : live.get(name) || 'missing';
    // Looking inside a stopped sandbox would start it, so only running ones are checked.
    const work = status === 'running' ? await unsentWork(name, box).catch(() => null) : null;
    const { disk, memory } = sizes?.boxes.find((b) => b.name === name) ?? {};
    return { ...box, name, status, work, disk, memory };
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
      ...(row.disk === undefined ? [] : [['Uses', `${sizeWords(row.disk)} of disk${row.memory ? `, ${memoryWords(row.memory)} of memory` : ''}`]]),
      ['Made', ago(row.createdAt)],
    ]);
  }
}

// Everything for the overview in the panel. It never looks inside a sandbox, so it is quick and wakes nothing.
const TRY_AGAIN = 10 * 60000; // when something could not be removed
async function forPanel() {
  const { sandboxes, cleanedAt = 0 } = loadState();
  const { boxes, old, ...rest } = await usage();
  if (old.ids.length && Date.now() - cleanedAt > TRY_AGAIN) {
    updateState((s) => void (s.cleanedAt = Date.now()));
    cleanLater();
  }
  const about = (name) => {
    const box = sandboxes[name];
    if (!box?.repoName) return { title: null, projects: [], made: null };
    return { title: getProfile(box.profile).title, projects: projectsOf(box).map((p) => clean(p.repoName)), made: ago(box.createdAt) };
  };
  return { ...rest, boxes: boxes.map((b) => ({ ...b, name: clean(b.name), ...about(b.name), isMaking: sandboxes[b.name]?.status === 'creating' })) };
}

export async function list(_args, options) {
  if (options.panel) return ui.write(`${JSON.stringify(await forPanel())}\n`);
  const rows = await overview();
  if (options.json) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  if (!rows.length) {
    ui.line('You have no sandboxes.');
    ui.next([['Make one for the project you are in', 'sandbox terminal']]);
    return;
  }
  ui.line(plural(rows.length, 'sandbox', 'sandboxes'));
  printBoxes(rows);
  const all = await usage().catch(() => null);
  if (!all) return;
  ui.line();
  ui.line(`Together: ${memoryWords(all.memory.used)} of memory and ${sizeWords(all.disk.used)} of disk, with the ${sizeWords(all.shared)} that all sandboxes share.`);
  if (all.old.ids.length) ui.next([[`Free ${sizeWords(all.old.size)}: old versions of Docker's Linux for Claude, that no sandbox uses`, 'sandbox clean']]);
}

// Turns a sandbox off now. By itself, that happens about 30 seconds after the last use.
export async function stop(args) {
  if (args.length !== 1) throw new UserError('Name the sandbox to turn off.', { next: 'See your sandboxes: sandbox list', code: 2 });
  const name = findSandbox(args[0]);
  await sbx.stop(name);
  ui.ok(`${name} is off. Its files and its chat are still there, and it starts again with your next message.`);
}

export async function cleanUp(_args, options) {
  const kept = options.images ? keptSize() : 0;
  if (options.images) forgetImages();
  if (kept) ui.ok(`Removed ${sizeWords(kept)} of Docker images. New sandboxes download them again.`);
  const { old } = await usage();
  const gone = await Promise.all(old.ids.map((id) => sbx.removeImage(id).then(() => true, () => false)));
  if (!old.ids.length) return kept ? undefined : ui.ok('There is nothing to clean up.');
  if (!gone.some(Boolean)) throw new UserError('The old versions could not be removed.', { next: 'Try again when no sandbox is being made.' });
  ui.ok(`Removed ${plural(gone.filter(Boolean).length, 'old version')} of Docker's Linux for Claude. Your sandboxes did not change.`);
}
