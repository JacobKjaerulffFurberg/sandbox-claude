// Files that a person gives to a sandbox. They are attached (attach.mjs): nothing is copied, and Claude sees them as they are
// now. Only what Docker can't attach, or a folder with things to leave out in very many places, is given in another way: put
// in the one folder that the sandbox can read and not change, the copy that it was made from.
// What a sandbox asks for is only a path, and a path from there can be anything: it is looked up and checked here, shown
// to the person, and given only after their yes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { canHideCode, holdsKey, holdsLogin, looksSecret, mayHoldLogin } from './risky.mjs';
import { paths, realPath as real } from './paths.mjs';
import { stagingPath } from './state.mjs';
import { clean, plural } from './text.mjs';
import { UserError } from './errors.mjs';
import { platform } from '../platform/index.mjs';
import { tilde } from './self.mjs';
import { SHARED, numberOf } from './attach.mjs';

const MOST = 500000; // files
const LONGEST = 60000; // for looking through a folder. A network drive can be slow
const LOOKED_INSIDE = 15000; // for looking in files for keys. After that, only their names count
const SMALL = 64000; // a file with a key in it is hardly ever bigger
const ATTACHED = 100; // files and folders, for a folder that has things to leave out in many places
const GIVEN = '.given'; // in the folder that the sandbox can read
const INSIDE = `/run/sandbox/source/${GIVEN}`; // the same folder, as the sandbox sees it
// Only what can't be attached and is on another disk is really copied. Then a file that is too big is left out.
const REAL_COPY = { file: 200e6, all: 2e9 };
// These hold keys, passwords for servers, or what a browser keeps. They are never given, and left out of a folder.
const PRIVATE = new Set(['.git', '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker']);
const KEPT = /\/\.config\/(?:gh|gcloud|op)(?:\/|$)|\/(?:library|appdata)\/(?:.*\/)?(?:keychains|cookies|safari|mail|messages|chrome[^/]*|chromium|firefox|bravesoftware|microsoft edge[^/]*|arc|vivaldi|com\.operasoftware\.[^/]*|opera software|github cli|gcloud|microsoft\/(?:edge[^/]*|credentials|protect|vault|crypto))(?:\/|$)/i;
// The patterns are written with "/", and a path on Windows has "\".
export function isPrivate(file, sign = path.sep) {
  const parts = file.split(sign);
  const plain = parts.join('/');
  return looksSecret(plain) || KEPT.test(plain) || parts.some((part) => PRIVATE.has(part.toLowerCase()));
}
// Settings such as .npmrc: kept out if there is a password or token in them, or if that can't be seen.
function hidesLogin(file) {
  if (!mayHoldLogin(file.split(path.sep).join('/'))) return false;
  try {
    const found = fs.statSync(file);
    return found.isFile() && (found.size > 1e6 || holdsLogin(fs.readFileSync(file, 'utf8')));
  } catch {
    return true;
  }
}
// A file that is only in iCloud or OneDrive takes no room on the disk. But Windows keeps a tiny file in its list of files, and a
// Mac only finds room for a new one after a moment. Those count as here, or a key in them would be missed.
export const isOnline = ({ blocks, size, ctimeMs }, now = Date.now(), system = process.platform) => blocks === 0 && (system === 'win32' ? size > 1024 : now - ctimeMs > 60000);
// Any other small file: is there a key in it? One that is only online is left alone, because reading would download it.
function hidesKey(file, found = fs.statSync(file, { throwIfNoEntry: false })) {
  if (!found?.isFile() || !found.size || found.size > SMALL || isOnline(found) || !canHideCode(file)) return false;
  try {
    return holdsKey(fs.readFileSync(file, 'latin1'));
  } catch {
    return false; // then the sandbox can't read it either
  }
}
// Folders of programs, right in the home folder. They are left out of it, and can be asked for by name.
const ofPrograms = (name) => name.startsWith('.') || ['library', 'appdata'].includes(name.toLowerCase());

// "ask-for-files" writes the path in the name of a website that can't exist. Returns that path, or null. What is not a file
// has a word in front: "project:shop-api", "app:3000,4000", "send:".
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
export function askedPath(host) {
  const code = /^([a-z2-7.]+)\.files\.invalid$/.exec(host)?.[1].replaceAll('.', '');
  if (!code) return null;
  let [bits, held] = [0, 0];
  const bytes = [];
  for (const sign of code) {
    held = ((held << 5) | ALPHABET.indexOf(sign)) & 0xfff;
    bits += 5;
    if (bits >= 8) bytes.push((held >> (bits -= 8)) & 0xff);
  }
  return Buffer.from(bytes).toString('utf8') || null;
}
export const kindOf = (asked) => /^(project|app|send|change|add):/.exec(asked)?.[1] ?? 'file';
export const fileKey = (asked) => `files-${createHash('sha256').update(asked).digest('hex').slice(0, 20)}`;

const inside = (file, folder) => {
  const rest = path.relative(folder, file);
  return rest === '' || (rest.split(path.sep)[0] !== '..' && !path.isAbsolute(rest));
};

// Where an asked path is on this computer: "~" is the person's home, and anything else starts in their project.
export const lookUp = (asked, box) =>
  real(asked === '~' || asked.startsWith('~/') ? path.join(os.homedir(), asked.slice(1)) : path.resolve(box.repoPath, asked));

const home = () => real(os.homedir());
export const nameOf = (file) => (file === home() ? '~ (your home folder)' : clean(tilde(file)));

// Why a file is never given, in plain words. Null if it can be.
export function whyNot(file) {
  if (file !== home() && inside(home(), file)) return 'That is more than your own files. Claude can ask for your home folder: ~';
  return isPrivate(file) || hidesLogin(file) || hidesKey(file) ? 'It looks like it holds a password or a key.' : null;
}

// What a person should know before they say yes. Null if there is nothing special about it.
export function warningFor(file, box) {
  if (file === home()) return 'This is everything of yours: all projects, documents and pictures. Hidden folders and Library stay out.';
  if (inside(file, real(box.repoPath))) return null;
  if (inside(file, home())) return ofPrograms(path.relative(home(), file).split(path.sep)[0]) ? 'Programs also keep passwords and keys there. What looks like one stays out, but some can be missed.' : null;
  return [os.tmpdir(), '/tmp', '/Users/Shared', '/Volumes'].some((folder) => inside(file, real(folder))) ? null : 'This is outside your home folder, and may belong to the system.';
}

const size = (bytes) => (bytes < 1000 ? plural(bytes, 'byte') : bytes < 1e6 ? `${Math.round(bytes / 1000)} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);

// What the panel says about a path that Claude asks for. It looks at the file itself, and in a small one for a key or a password.
export function describe(asked, box) {
  const file = lookUp(asked, box);
  const shown = nameOf(file);
  const found = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!found) return { shown, about: 'There is no such file here', canGive: false };
  const no = whyNot(file) ?? (found.isFile() || found.isDirectory() ? null : 'It is not a normal file.');
  if (no) return { shown, about: `Can't be given. ${no}`, canGive: false };
  return { shown, about: found.isDirectory() ? 'A whole folder' : `File, ${size(found.size)}`, canGive: true, warning: warningFor(file, box) ?? undefined };
}

// Looks at everything in a file or folder, and plans what to give. A folder with nothing to leave out is one item, however
// much is in it. Links are no reason to leave something out: in the sandbox, they can only lead to what is there.
async function plan(top) {
  const own = real(paths.root);
  const isHome = top === home();
  const items = [];
  const folders = [];
  const left = { secret: [], programs: [], closed: [], away: [] };
  let count = 0;
  const until = Date.now() + LONGEST;
  let inside = LOOKED_INSIDE; // what is left of it, in milliseconds
  const holds = (one, found) => {
    if (inside <= 0) return false;
    const start = performance.now();
    const is = hidesKey(one, found);
    inside -= performance.now() - start;
    return is;
  };
  const visit = (one, found, disk) => {
    const near = path.relative(top, one);
    const name = path.basename(one);
    if (one === own || (isHome && path.dirname(one) === top && ofPrograms(name))) return left.programs.push(near), false;
    if (found.isSymbolicLink()) return true;
    if (one !== top && (isPrivate(one) || hidesLogin(one) || holds(one, found))) return left.secret.push(near), false;
    const item = { from: one, to: path.relative(path.dirname(top), one), size: found.size, disk: found.dev, isFolder: found.isDirectory(), isAsOne: found.dev === disk && !(found.isFile() && found.size > 0 && found.blocks === 0) };
    if (!item.isFolder) {
      if (!found.isFile()) return false;
      if (++count > MOST) throw new UserError(`${nameOf(top)} has more than ${MOST.toLocaleString('en-US')} files.`, { next: 'Ask for a smaller folder in it.' });
      if (Date.now() > until) throw new UserError(`Looking through ${nameOf(top)} for passwords takes too long.`, { next: 'Ask for a smaller folder in it.' });
      items.push(item);
      return true;
    }
    let children;
    try {
      children = fs.readdirSync(one);
    } catch {
      return left.closed.push(near), false; // for example a folder that macOS keeps from this program
    }
    const start = items.length;
    const inFolders = folders.push(item.to);
    let isWhole = true;
    item.size = 0;
    for (const child of children) {
      const file = path.join(one, child);
      const its = fs.lstatSync(file, { throwIfNoEntry: false });
      if (its && !visit(file, its, found.dev)) isWhole = false;
    }
    if (!isWhole) return false;
    const its = items.splice(start);
    folders.length = inFolders - 1;
    items.push({ ...item, isAsOne: item.isAsOne && its.every((i) => i.isAsOne), count: its.reduce((sum, i) => sum + (i.count ?? 1), 0), size: its.reduce((sum, i) => sum + i.size, 0) });
    return true;
  };
  const found = fs.lstatSync(top);
  visit(top, found, found.dev);
  return { items, folders, left, isNamesOnly: inside <= 0 };
}

// The files in a folder, for when the disk can't take it as a whole. Its folders are made here.
function filesIn(folder, target) {
  fs.rmSync(path.join(target, folder.to), { recursive: true, force: true });
  fs.mkdirSync(path.join(target, folder.to), { recursive: true });
  return fs.readdirSync(folder.from, { recursive: true, withFileTypes: true }).flatMap((one) => {
    const from = path.join(one.parentPath, one.name);
    const to = path.join(folder.to, path.relative(folder.from, from));
    if (one.isDirectory()) fs.mkdirSync(path.join(target, to), { recursive: true });
    if (!one.isFile()) return [];
    const found = fs.lstatSync(from);
    return [{ from, to, size: found.size, disk: found.dev, isAsOne: !(found.size > 0 && found.blocks === 0) }];
  });
}

// Puts everything in a folder: at once where the disk can do that, and else as a real copy.
async function place({ items, folders }, target, disks) {
  for (const folder of folders) fs.mkdirSync(path.join(target, folder), { recursive: true });
  const disk = disks.canShareData(target) ? fs.statSync(target).dev : null;
  const there = [];
  // Returns what the disk could not do at once.
  const share = async (all) => {
    const mine = all.filter((one) => one.disk === disk);
    const failed = new Set(mine.length ? await disks.shareData(mine.map((one) => [one.from, path.join(target, one.to), !!one.isFolder])) : []);
    there.push(...mine.filter((_, i) => !failed.has(i)));
    return all.filter((one) => one.disk !== disk || failed.has(mine.indexOf(one)));
  };
  let wanted = items.flatMap((one) => (one.isFolder && !one.isAsOne ? filesIn(one, target) : [one]));
  // Files in iCloud that are not on this computer right now take no space on it. Reading one would download it.
  const maybe = wanted.filter((one) => !one.isAsOne && !one.isFolder).map((one) => one.from);
  const away = new Set(maybe.length ? await disks.onlyInCloud(maybe) : []);
  wanted = wanted.filter((one) => !away.has(one.from));
  let rest = await share(wanted);
  if (rest.some((one) => one.isFolder)) rest = await share(rest.flatMap((one) => (one.isFolder ? filesIn(one, target) : [one])));
  const [big, gone] = [[], []];
  let room = REAL_COPY.all;
  for (const one of rest) {
    if (one.size > REAL_COPY.file || one.size > room) {
      big.push(one);
      continue;
    }
    room -= one.size;
    await fs.promises.copyFile(one.from, path.join(target, one.to)).then(() => there.push(one), () => gone.push(one));
  }
  return { there, big, gone, away: [...away] };
}

// Deleting many files takes a while. So they first leave the folder that the sandbox can read, which is instant, and
// another process deletes them. On a Mac, a file that was locked in Finder is still locked in here.
const EMPTY = `
const all = process.argv.slice(1);
try { if (process.platform === 'darwin') require('node:child_process').execFileSync('/usr/bin/chflags', ['-R', 'nouchg', ...all], { stdio: 'ignore' }); } catch {}
for (const one of all) fs.rmSync(one, { recursive: true, force: true });
`;
function moveOut(one) {
  if (fs.existsSync(one)) fs.renameSync(one, path.join(fs.mkdtempSync(path.join(paths.root, 'trash-')), 'old'));
}
function emptyTrash() {
  const trash = fs.readdirSync(paths.root).filter((name) => /^trash-\w{6}$/.test(name)).map((name) => path.join(paths.root, name));
  if (trash.length) spawn(process.execPath, ['-e', EMPTY, ...trash], { detached: true, stdio: 'ignore' }).unref();
}
// Everything that was given to a sandbox, for when it is deleted.
export function takeAllBack(name) {
  moveOut(path.join(stagingPath(name), GIVEN));
  emptyTrash();
}

// Gives a file or folder to the sandbox. The same one again replaces what was there.
// "attach" attaches a list of { from, to } and returns the ones that worked. Without it, everything is copied.
export async function giveIn(name, box, input, disks = platform, attach = null) {
  const file = real(input);
  const shown = nameOf(file);
  if (!fs.existsSync(file)) throw new UserError(`There is no such file: ${shown}`);
  const no = whyNot(file);
  if (no) throw new UserError(`${shown} was not given. ${no}`);
  const { items, folders, left, isNamesOnly } = await plan(file);

  const given = box.files || [];
  const base = clean(path.basename(file));
  let as = given.find((f) => f.from === file)?.as;
  for (let n = 1; !as; n++) {
    const next = n === 1 ? base : `${n} ${base}`;
    if (!given.some((f) => f.as === next)) as = next;
  }
  const staging = stagingPath(name);
  if (!fs.existsSync(path.join(staging, '.git'))) throw new UserError(`The files of ${name} are gone.`, { next: `Remove it: sandbox remove ${name}` });
  const all = path.join(staging, GIVEN);
  fs.mkdirSync(all, { recursive: true, mode: 0o700 });
  const fresh = fs.mkdtempSync(path.join(all, '.new-'));
  // In the sandbox, paths are always written with "/".
  const placeOf = (one) => ({ from: one.from, ...(one.isFolder ? {} : { ino: numberOf(fs.statSync(one.from, { bigint: true })) }), to: [SHARED, as, ...one.to.split(path.sep).slice(1)].join('/') });
  const attachAll = async (some) => {
    const good = new Set((some.length && attach ? await attach(some.map(placeOf)) : []).map((m) => m.from));
    return some.filter((one) => good.has(one.from));
  };
  try {
    const here = fs.statSync(staging).dev;
    const whole = items.length <= ATTACHED ? items : items.filter((one) => one.isFolder || one.disk !== here);
    const live = whole.length <= ATTACHED ? await attachAll(whole) : [];
    const { there, big, gone, away } = await place({ items: items.filter((one) => !live.includes(one)), folders }, fresh, disks);
    left.away = away.map((one) => path.relative(file, one));
    const isCopied = there.length > 0;
    there.push(...live);
    const names = (files) => files.map((one) => path.relative(path.basename(file), one.to) || base);
    if (!there.length) throw new UserError(`Nothing in ${shown} could be given.`, { next: left.away.length ? 'It is in iCloud, and not on this computer. Open it once in Finder, then try again.' : big.length ? 'It is too big to copy.' : left.closed.length ? 'Your computer does not let Claude read it. In System Settings, look at Privacy & Security, Files & Folders.' : 'Is it empty?' });
    const target = path.join(all, as);
    moveOut(target);
    if (isCopied) {
      platform.unlock(path.join(fresh, path.basename(file)));
      fs.renameSync(path.join(fresh, path.basename(file)), target);
    }
    const out = [['may hold a password', left.secret], ['belong to programs', left.programs], ['are in iCloud and not on this computer', left.away], ['are too big to copy', names(big)], ['could not be read', [...left.closed, ...names(gone)]]].filter(([, files]) => files.length);
    const sum = (what) => there.reduce((total, one) => total + what(one), 0);
    return { from: file, as, to: `${live.length ? SHARED : INSIDE}/${as}`, mounts: live.map(placeOf), isCopied, count: sum((one) => one.count ?? 1), size: size(sum((one) => one.size)), left: out.map(([why, files]) => ({ why, files: files.map(clean) })), isNamesOnly, shown };
  } finally {
    moveOut(fresh);
    emptyTrash();
  }
}

// Whether it can be taken back. Until 2026-12-22, files were copied into the sandbox itself, and those stay there.
export const canTakeBack = (given) => [INSIDE, SHARED].some((place) => given.to === `${place}/${given.as}`);
// Files that were copied, seen beside the attached folders.
export const copiesOf = (as) => `${INSIDE}/${as}`;
export function takeBack(name, as) {
  moveOut(path.join(stagingPath(name), GIVEN, as));
  emptyTrash();
}
