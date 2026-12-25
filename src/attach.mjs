// Files and folders of this computer that a sandbox can look into, without a copy. Docker Sandboxes attaches them, always read-only,
// and the computer enforces that: root in the sandbox can't write in them either. They stand in /shared in the sandbox.
import fs from 'node:fs';
import * as sbx from './sbx.mjs';
import { UserError } from './errors.mjs';

export const SHARED = '/shared';
const AT_ONCE = 10;
export const numberOf = (found) => String(found.ino); // of a file on its disk. As text: too long for a number on Windows
const sameAs = (a) => (b) => a.from === b.from && a.to === b.to;

async function each(all, work) {
  const out = [];
  for (let i = 0; i < all.length; i += AT_ONCE) out.push(...(await Promise.all(all.slice(i, i + AT_ONCE).map(work))));
  return out;
}

const attached = async (name) => ((await sbx.inspect(name)).runtime_mounts || []).map((m) => ({ from: m.host_path, to: m.container_target, isReadOnly: m.read_only === true })).filter((m) => m.to.startsWith(`${SHARED}/`));

// Prints the number of each one that can't be read. macOS can keep a folder from Docker, for example.
const LOOK = 'n=0; for one in "$@"; do if [ -d "$one" ]; then ls -A "$one"; else head -c 1 "$one"; fi > /dev/null 2>&1 || echo $n; n=$((n + 1)); done';

// Attaches each { from, to }. Returns the ones that Claude can read now. The others are for the caller to give in another way.
export async function attach(name, wanted) {
  // Docker reads "from:to:ro", so it can't take a path with another ":" in it. That of a drive on Windows is fine.
  const able = wanted.filter((m) => !/[:\0]/.test(m.from.replace(/^[a-z]:(?=\\)/i, '')) && !m.to.includes(':'));
  if (!able.length) return [];
  await sbx.exec(name, ['true']); // it must be running
  const done = (await each(able, async (m) => (await sbx.mount(name, m)).code === 0)).flatMap((ok, i) => (ok ? [able[i]] : []));
  const now = await attached(name);
  const wrong = done.filter((m) => !now.some((one) => sameAs(m)(one) && one.isReadOnly));
  const closed = done.length ? new Set((await sbx.script(name, LOOK, done.map((m) => m.to))).stdout.split('\n').filter(Boolean).map(Number)) : new Set();
  const bad = done.filter((m, i) => closed.has(i) || wrong.includes(m));
  if (bad.length) await detach(name, bad);
  return done.filter((m) => !bad.includes(m));
}

// Takes them away, also while a program in the sandbox has a file open. Throws if one is still there.
export async function detach(name, mounts) {
  await each(mounts, (m) => sbx.umount(name, m));
  const left = await attached(name);
  if (mounts.some((m) => left.some(sameAs(m)))) throw new UserError('The folder could not be taken back.', { next: `Turn the sandbox off, then try again: sandbox stop ${name}` });
}

// A file that became a link counts as gone: it could lead to anything, and the yes was for this one.
const lookAt = (mounts) => Promise.all(mounts.map(async (m) => {
  const found = await fs.promises.stat(m.from, { bigint: true }).catch(() => null);
  return found && (await fs.promises.realpath(m.from).catch(() => null)) === m.from ? found : null;
}));
const isReplaced = (m, found) => m.ino !== undefined && found && numberOf(found) !== String(m.ino);

// Whether there is something to do for "keepAttached". It only looks at this computer, so it can be asked all the time.
export async function hasChanged(files) {
  const mounts = files.flatMap((f) => (f.mounts || []).map((m) => ({ ...m, isAway: Boolean(f.isAway) })));
  const found = await lookAt(mounts);
  return mounts.some((m, i) => isReplaced(m, found[i]) || (!found[i] && !m.isAway)) || files.some((f) => f.isAway && mounts.every((m, i) => !f.mounts.some((one) => one.to === m.to) || found[i]));
}

// Whether something could not be attached, although it is there. One more save in the meantime is no failure.
export async function isStuck(files) {
  const mounts = files.filter((f) => f.isAway).flatMap((f) => f.mounts || []);
  const found = await lookAt(mounts);
  return mounts.length > 0 && mounts.every((m, i) => found[i] && !isReplaced(m, found[i]));
}

// A sandbox can't do anything while one of its folders is gone, for example a network drive without the VPN. So before it is
// opened, what is gone is taken off, and what is back is attached again. The same for a file that was replaced by a new one,
// which is how most programs save: "ino" is its number on the disk. Returns the places in the sandbox that are gone, and
// the new numbers.
export async function keepAttached(name, mounts) {
  const there = await lookAt(mounts);
  const isNew = (m, i) => isReplaced(m, there[i]);
  const now = await attached(name);
  const gone = mounts.filter((_, i) => !there[i]);
  const lost = mounts.filter((m, i) => (!there[i] || isNew(m, i)) && now.some(sameAs(m)));
  if (lost.length) await detach(name, lost);
  const back = mounts.filter((m, i) => there[i] && (isNew(m, i) || !now.some(sameAs(m))));
  const good = back.length ? await attach(name, back) : [];
  return { gone: [...gone, ...back.filter((m) => !good.includes(m))].map((m) => m.to), numbers: new Map(mounts.flatMap((m, i) => (isNew(m, i) ? [[m.to, numberOf(there[i])]] : []))) };
}
