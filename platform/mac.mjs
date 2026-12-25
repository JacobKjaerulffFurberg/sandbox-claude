import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { run } from '../src/proc.mjs';
import { tool, writeAtomic } from '../src/config.mjs';
import { paths } from '../src/paths.mjs';

// Values reach AppleScript as arguments ("on run argv"), never as part of the script text.
const osa = (lines, args) => run(tool('osascript'), [...lines.flatMap((l) => ['-e', l]), ...args], { allowFail: true, timeout: 0 });
const cancelled = (r) => r.code !== 0 && /-128/.test(r.stderr);

// Returns a path, or null if the person cancels. "kind" is one of the two words below, never text from elsewhere.
async function pick(kind, prompt, startIn) {
  const result = await osa(
    [
      'on run argv',
      'tell current application to activate',
      'if (item 2 of argv) is "" then',
      `return POSIX path of (choose ${kind} with prompt (item 1 of argv))`,
      'end if',
      `return POSIX path of (choose ${kind} with prompt (item 1 of argv) default location (POSIX file (item 2 of argv)))`,
      'end run',
    ],
    [prompt, startIn && fs.existsSync(startIn) ? startIn : ''],
  );
  if (cancelled(result)) return null;
  if (result.code !== 0) throw new Error(`The ${kind} picker failed: ${result.stderr.trim()}`);
  return result.stdout.replace(/\n$/, '').replace(/(.)\/$/, '$1');
}

export const pickFolder = (prompt, startIn) => pick('folder', prompt, startIn);
export const pickFile = (prompt, startIn) => pick('file', prompt, startIn);

// Shows a message. With a second button, returns true if the person chooses it.
export async function dialog(title, message, action) {
  const result = await osa(
    [
      'on run argv',
      'tell current application to activate',
      'if (item 3 of argv) is "" then',
      'display dialog (item 2 of argv) with title (item 1 of argv) buttons {"OK"} default button 1 with icon caution',
      'return ""',
      'end if',
      'set answer to display dialog (item 2 of argv) with title (item 1 of argv) buttons {"Cancel", (item 3 of argv)} default button 2 cancel button 1 with icon caution',
      'return button returned of answer',
      'end run',
    ],
    [title, message, action || ''],
  );
  return Boolean(action) && result.code === 0 && result.stdout.trim() === action;
}

const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;

// A small script that starts one program with fixed arguments and passes on the rest.
export const launcher = (program, args) => `#!/bin/sh\nexec ${[program, ...args].map(quote).join(' ')} "$@"\n`;

export async function openTerminal(name, program, args) {
  const file = path.join(paths.run, `${name}.command`);
  writeAtomic(file, `#!/bin/sh\nclear\nexec ${[program, ...args].map(quote).join(' ')}\n`, 0o700);
  await run('/usr/bin/open', [file]);
}

// Only pages of the web: anything else could start a program.
export async function openPage(url) {
  if (/^https?:\/\//.test(url)) await run(tool('open'), [url]);
}

export async function routerAddress() {
  const result = await run('/sbin/route', ['-n', 'get', 'default'], { allowFail: true });
  return /gateway:\s*(\S+)/.exec(result.stdout)?.[1] ?? null;
}

// Which of these files are in iCloud, and not on this Mac. The system marks them with a flag that Node.js does not show.
const DATALESS = 0x40000000;
export async function onlyInCloud(files) {
  const away = [];
  for (let i = 0; i < files.length; i += 500) {
    const some = files.slice(i, i + 500);
    const { stdout } = await run('/usr/bin/stat', ['-f', '%f', ...some], { allowFail: true });
    const flags = stdout.trim().split('\n');
    if (flags.length === some.length) away.push(...some.filter((_, n) => Number(flags[n]) & DATALESS));
  }
  return away;
}

// Marks a file as downloaded, so that macOS warns before it starts anything in it. Not every shared drive can keep the mark.
export const markDownloaded = (file) => run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};Sandbox;`, file], { allowFail: true });

// Takes away the lock that a person can put on a file in Finder. With it, even a clone can't be moved.
export const unlock = (file) => spawnSync('/usr/bin/chflags', ['nouchg', file], { stdio: 'ignore' });

// Puts files and whole folders in another place without copying what is in them: the disk keeps the data once, until one of
// the two is changed. This is a call of macOS that Node.js and "cp" don't offer for a whole folder: 100,000 files take
// less than a second. "all" is a list of [from, to]. Returns the numbers of those that failed.
const APFS = 26;
export const canShareData = (folder) => fs.statfsSync(folder).type === APFS;
const CLONE = `ObjC.import('Foundation')
ObjC.bindFunction('clonefile', ['int', ['char *', 'char *', 'int']])
function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  const all = JSON.parse($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding).js)
  return JSON.stringify(all.flatMap(([from, to], i) => ($.clonefile(from, to, 1) === 0 ? [] : [i])))
}`;
export async function shareData(all) {
  const { code, stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', CLONE], { input: JSON.stringify(all), allowFail: true, timeout: 0 });
  return code === 0 ? JSON.parse(stdout) : all.map((_, i) => i);
}

// The memory of each sandbox, in bytes, by its Docker id. "top" counts what is really in use. "ps" keeps counting what a
// sandbox gave back long ago.
export async function memoryOf(ids) {
  if (!ids.length) return {};
  const processes = (await run('/bin/ps', ['-axo', 'pid=,command='])).stdout.split('\n');
  const found = ids.map((id) => [id, processes.find((p) => p.includes(` -id ${id} `))?.trim().split(/\s+/)[0]]).filter(([, pid]) => pid);
  if (!found.length) return {};
  const { stdout } = await run('/usr/bin/top', ['-l', '1', ...found.flatMap(([, pid]) => ['-pid', pid]), '-stats', 'pid,mem']);
  const sizes = Object.fromEntries([...stdout.matchAll(/^(\d+)\s+(\d+)([BKMG])/gm)].map(([, pid, n, unit]) => [pid, n * 1024 ** 'BKMG'.indexOf(unit)]));
  return Object.fromEntries(found.filter(([, pid]) => sizes[pid] !== undefined).map(([id, pid]) => [id, sizes[pid]]));
}
