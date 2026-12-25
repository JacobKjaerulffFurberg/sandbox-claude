// New files from a sandbox, for a folder of the person, such as one on a shared drive. The sandbox can't write there. It only
// says that something is ready. After the person has allowed the folder, this computer gets the files and puts them there.
// It never replaces a file, and never follows what the sandbox says about where one belongs: only a plain name counts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import * as sbx from './sbx.mjs';
import { tool } from './config.mjs';
import { fileKey, isPrivate, lookUp, nameOf } from './files.mjs';
import { realPath } from './paths.mjs';
import { riskOf } from './risky.mjs';
import { platform } from '../platform/index.mjs';
import { updateState } from './state.mjs';
import { clean } from './text.mjs';
import { UserError } from './errors.mjs';

const MOST = { files: 200, bytes: 5e9 };
const folderIn = (asked) => asked.slice(4); // after "add:"

const inside = (file, folder) => {
  const rest = path.relative(folder, file);
  return rest === '' || (rest.split(path.sep)[0] !== '..' && !path.isAbsolute(rest));
};

// Where a new file could start a program, or change how one works: never. Null if files can be added.
export function whyNotAdd(folder) {
  const home = realPath(os.homedir());
  const near = path.relative(home, folder);
  if (isPrivate(folder)) return 'It looks like it holds passwords or keys.';
  if (folder === home || inside(home, folder)) return 'Programs read their settings there. Choose a folder in it.';
  const parts = (inside(folder, home) ? near : folder).split(path.sep);
  if (parts.some((part) => part.startsWith('.') || /^(?:library|appdata|system32)$/i.test(part)) || (process.env.PATH || '').split(path.delimiter).some((one) => one && realPath(one) === folder)) return 'Programs keep their own files there.';
  // Files in a project are run, built and read by other tools. They go through the review.
  for (let up = folder; up !== home && up !== path.dirname(up); up = path.dirname(up)) if (fs.existsSync(path.join(up, '.git'))) return 'It is in a Git project. Ask for that project, and send the change for review.';
  if (inside(folder, home)) return null;
  const isShared = process.platform === 'win32' ? path.parse(folder).root.toLowerCase() !== path.parse(process.env.SystemRoot || 'C:\\').root.toLowerCase() : [os.tmpdir(), '/tmp', '/Users/Shared', '/Volumes'].some((one) => inside(folder, realPath(one)));
  return isShared ? null : 'It belongs to the system.';
}

export function describeAdd(asked, box) {
  const folder = lookUp(folderIn(asked), box);
  const shown = nameOf(folder);
  if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return { shown, about: 'There is no such folder here', canGive: false };
  const no = whyNotAdd(folder);
  if (no) return { shown, about: `Nothing can be added. ${no}`, canGive: false };
  return { shown, about: 'Wants to add files here', canGive: true, warning: 'Claude can add new files here from now on, but not change or delete any. Others who use this folder see them too.' };
}

// A name that is a plain file name on every computer.
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
export const isPlainName = (name) => name.length <= 200 && !/[\\/:*?"<>|\p{Cc}\p{Cf}]|^\.|[. ]$/u.test(name) && !RESERVED.test(name) && !/^(?:desktop\.ini|autorun\.inf)$/i.test(name);

// Files that run when somebody opens them, or that a tool runs or follows by itself, also another Claude. A disk can see
// two ways to write a letter as the same one, so the plain way counts.
const OPENS = /\.(?:app|terminal|tool|pkg|mpkg|dmg|iso|img|vhdx?|workflow|action|shortcut|mobileconfig|prefpane|scptd?|jxa|webloc|inetloc|fileloc|url|desktop|exe|com|scr|pif|cpl|msi|msix|msp|appx|appinstaller|application|gadget|hta|lnk|reg|inf|chm|jar|jnlp|jse?|mjs|cjs|vbe?|wsf|wsh|ws|sct|py[cwz]?|pyzw|rb|pl|php|lua|csh|ksh|tcsh|ps1xml|psd1|psc1|xll|xlam?|xlsm|xltm|docm|dotm|pptm|potm|ppam|ppsm|sldm|slk|library-ms|search-ms|settingcontent-ms)$/i;
export const canStart = (name) => [name, name.normalize('NFKC').toLowerCase()].some((one) => OPENS.test(one) || Boolean(riskOf(one)));

const LIST = 'cd "$HOME/.sandbox-add/$1" 2>/dev/null && find . -maxdepth 1 -type f -printf "%f\\0"';

// Gets one file. "wx" makes sure that a file that is there already is never touched.
async function fetchFile(name, from, target, room) {
  const out = fs.createWriteStream(target, { flags: 'wx' });
  await new Promise((ok, no) => out.once('open', ok).once('error', no));
  const child = spawn(tool('sbx'), ['exec', '--no-progress', name, 'bash', '-c', 'cat -- "$HOME/.sandbox-add/$1/$2"', 'sandbox', ...from], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const ended = new Promise((resolve) => child.on('close', resolve).on('error', () => resolve(1)));
  let size = 0;
  try {
    await pipeline(child.stdout, async function* (parts) {
      for await (const part of parts) {
        if ((size += part.length) > room) throw new Error('too big');
        yield part;
      }
    }, out);
    if ((await ended) !== 0) throw new Error('it could not be read');
    return size;
  } catch (error) {
    child.kill();
    fs.rmSync(target, { force: true }); // this one was made here
    throw error;
  }
}

// Puts what is ready in the folder. The answer for Claude is kept in the state.
export async function addFiles(name, box, asked) {
  const folder = lookUp(folderIn(asked), box);
  const about = describeAdd(asked, box);
  if (!about.canGive) throw new UserError(`${about.shown}: ${about.about}.`);
  const key = fileKey(asked);
  const names = (await sbx.script(name, LIST, [key], { allowFail: true })).stdout.split('\0').filter(Boolean);
  const [added, not] = [[], []];
  let room = MOST.bytes;
  for (const file of names.slice(0, MOST.files)) {
    if (!isPlainName(file)) not.push(`${clean(file).slice(0, 80)} (it needs a plain name)`);
    else if (canStart(file)) not.push(`${file} (this kind of file can start a program, or changes what one does. Code goes with ask-to-send)`);
    else {
      try {
        room -= await fetchFile(name, [key, file], path.join(folder, file), room);
        await platform.markDownloaded(path.join(folder, file));
        added.push(file);
      } catch (error) {
        not.push(`${file} (${error.code === 'EEXIST' ? 'there is a file with that name already, use another name' : error.code ? 'this computer could not write it' : error.message})`);
      }
    }
  }
  if (names.length > MOST.files) not.push(`and ${names.length - MOST.files} more: at most ${MOST.files} at once`);
  const text = [added.length ? `Added: ${added.join(', ')}.` : 'Nothing was added.', ...(not.length ? [`Not added: ${not.join(', ')}.`] : [])].join(' ');
  updateState((s) => {
    const b = s.sandboxes[name];
    b.adds = [...(b.adds || []).filter((a) => a.asked !== asked), { asked, folder, at: new Date().toISOString(), text, isAll: added.length > 0 && !not.length }].slice(-50);
    b.keptFiles = (b.keptFiles || []).filter((k) => k.asked !== asked);
  });
  return { shown: about.shown, text, added, not };
}
