// Files that a person gives to a sandbox. The sandbox never sees a folder of this computer itself. It gets a picture of the
// files as they are now, in the one folder that it can read and not change (the copy that it was made from). On a Mac that
// takes no time and no space, whatever the size: the disk keeps one copy of the data until one of the two changes.
// What a sandbox asks for is only a path, and a path from there can be anything: it is looked up and checked here, shown
// to the person, and given only after their yes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { holdsLogin, looksSecret, mayHoldLogin } from './risky.mjs';
import { paths, realPath as real } from './paths.mjs';
import { stagingPath } from './state.mjs';
import { clean, plural } from './text.mjs';
import { UserError } from './errors.mjs';
import { platform } from '../platform/index.mjs';
import { tilde } from './self.mjs';

const MOST = 500000; // files
const GIVEN = '.given'; // in the folder that the sandbox can read
const INSIDE = `/run/sandbox/source/${GIVEN}`; // the same folder, as the sandbox sees it
// Where the disk can't do it at once, the data is really copied. Then a file that is too big is left out.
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
export const kindOf = (asked) => /^(project|app|send|change):/.exec(asked)?.[1] ?? 'file';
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
  return isPrivate(file) || hidesLogin(file) ? 'It looks like it holds a password or a key.' : null;
}

// What a person should know before they say yes. Null if there is nothing special about it.
export function warningFor(file, box) {
  if (file === home()) return 'This is everything of yours: all projects, documents and pictures. Hidden folders and Library stay out.';
  if (inside(file, real(box.repoPath))) return null;
  if (inside(file, home())) return ofPrograms(path.relative(home(), file).split(path.sep)[0]) ? 'Programs also keep passwords and keys there. What looks like one stays out, but some can be missed.' : null;
  return [os.tmpdir(), '/tmp', '/Users/Shared', '/Volumes'].some((folder) => inside(file, real(folder))) ? null : 'This is outside your home folder, and may belong to the system.';
}

const size = (bytes) => (bytes < 1000 ? plural(bytes, 'byte') : bytes < 1e6 ? `${Math.round(bytes / 1000)} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);

// What the panel says about a path that Claude asks for. It looks at the file itself, and only in settings such as .npmrc at what is in it.
export function describe(asked, box) {
  const file = lookUp(asked, box);
  const shown = nameOf(file);
  const found = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!found) return { shown, about: 'There is no such file here', canGive: false };
  const no = whyNot(file) ?? (found.isFile() || found.isDirectory() ? null : 'It is not a normal file.');
  if (no) return { shown, about: `Can't be given. ${no}`, canGive: false };
  return { shown, about: found.isDirectory() ? 'A whole folder' : `File, ${size(found.size)}`, canGive: true, warning: warningFor(file, box) ?? undefined };
}

// Looks at everything in a file or folder, and plans what to give. Links are left out: they could lead anywhere. A folder
// with nothing to leave out is one item, however much is in it, because the disk can take it as a whole.
async function plan(top) {
  const own = real(paths.root);
  const isHome = top === home();
  const items = [];
  const folders = [];
  const left = { secret: [], programs: [], closed: [], away: [] };
  let count = 0;
  const visit = (one, found, disk) => {
    const near = path.relative(top, one);
    const name = path.basename(one);
    if (one === own || (isHome && path.dirname(one) === top && ofPrograms(name))) return left.programs.push(near), false;
    if (one !== top && (found.isSymbolicLink() || isPrivate(one) || hidesLogin(one))) return left.secret.push(near), false;
    const item = { from: one, to: path.relative(path.dirname(top), one), size: found.size, disk: found.dev, isFolder: found.isDirectory() };
    if (!item.isFolder) {
      if (!found.isFile()) return false;
      if (++count > MOST) throw new UserError(`${nameOf(top)} has more than ${MOST.toLocaleString('en-US')} files.`, { next: 'Ask for a smaller folder in it.' });
      items.push(item);
      return found.dev === disk && !(item.mayBeAway = found.size > 0 && found.blocks === 0);
    }
    let children;
    try {
      children = fs.readdirSync(one);
    } catch {
      return left.closed.push(near), false; // for example a folder that macOS keeps from this program
    }
    const start = items.length;
    const inFolders = folders.push(item.to);
    let isWhole = found.dev === disk;
    item.size = 0;
    for (const child of children) {
      const file = path.join(one, child);
      const its = fs.lstatSync(file, { throwIfNoEntry: false });
      if (its && !visit(file, its, found.dev)) isWhole = false;
    }
    if (!isWhole) return false;
    const inside = items.splice(start);
    folders.length = inFolders - 1;
    items.push({ ...item, count: inside.reduce((sum, i) => sum + (i.count ?? 1), 0), size: inside.reduce((sum, i) => sum + i.size, 0) });
    return true;
  };
  const found = fs.lstatSync(top);
  visit(top, found, found.dev);
  // Files in iCloud that are not on this computer right now take no space on it. Reading one would download it.
  const maybe = items.filter((one) => one.mayBeAway).map((one) => one.from);
  const away = new Set(maybe.length ? await platform.onlyInCloud(maybe) : []);
  left.away = [...away].map((one) => path.relative(top, one));
  return { items: items.filter((one) => !away.has(one.from)), folders, left };
}

// The files in a folder, for when the disk can't take it as a whole. Its folders are made here.
function filesIn(folder, target) {
  fs.rmSync(path.join(target, folder.to), { recursive: true, force: true });
  fs.mkdirSync(path.join(target, folder.to), { recursive: true });
  return fs.readdirSync(folder.from, { recursive: true, withFileTypes: true }).flatMap((one) => {
    const from = path.join(one.parentPath, one.name);
    const to = path.join(folder.to, path.relative(folder.from, from));
    if (one.isDirectory()) fs.mkdirSync(path.join(target, to), { recursive: true });
    return one.isFile() ? [{ from, to, size: fs.lstatSync(from).size, disk: folder.disk }] : [];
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
  let rest = await share(items);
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
  return { there, big, gone };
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
export async function giveIn(name, box, input, disks = platform) {
  const file = real(input);
  const shown = nameOf(file);
  if (!fs.existsSync(file)) throw new UserError(`There is no such file: ${shown}`);
  const no = whyNot(file);
  if (no) throw new UserError(`${shown} was not given. ${no}`);
  const { items, folders, left } = await plan(file);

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
  try {
    const { there, big, gone } = await place({ items, folders }, fresh, disks);
    const names = (files) => files.map((one) => path.relative(path.basename(file), one.to) || base);
    if (!there.length) throw new UserError(`Nothing in ${shown} could be given.`, { next: left.away.length ? 'It is in iCloud, and not on this computer. Open it once in Finder, then try again.' : big.length ? 'It is too big to copy.' : left.closed.length ? 'Your computer does not let Claude read it. In System Settings, look at Privacy & Security, Files & Folders.' : 'Is it empty?' });
    const target = path.join(all, as);
    moveOut(target);
    platform.unlock(path.join(fresh, path.basename(file)));
    fs.renameSync(path.join(fresh, path.basename(file)), target);
    const out = [['may hold a password, or lead elsewhere', left.secret], ['belong to programs', left.programs], ['are in iCloud and not on this computer', left.away], ['are too big to copy', names(big)], ['could not be read', [...left.closed, ...names(gone)]]].filter(([, files]) => files.length);
    const sum = (what) => there.reduce((total, one) => total + what(one), 0);
    return { from: file, as, to: `${INSIDE}/${as}`, count: sum((one) => one.count ?? 1), size: size(sum((one) => one.size)), left: out.map(([why, files]) => ({ why, files: files.map(clean) })), shown };
  } finally {
    moveOut(fresh);
    emptyTrash();
  }
}

// Whether it can be taken back. Until 2026-12-22, files were copied into the sandbox itself, and those stay there.
export const canTakeBack = (given) => given.to === `${INSIDE}/${given.as}`;
export function takeBack(name, as) {
  moveOut(path.join(stagingPath(name), GIVEN, as));
  emptyTrash();
}
