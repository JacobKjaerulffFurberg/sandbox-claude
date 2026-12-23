// How to type this tool's name on this computer right now. Hints must be copy-and-paste ready,
// so they use the full path until "sandbox" works on its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paths } from './paths.mjs';

// The variable is for tests.
export const binDirs = process.env.SANDBOX_BIN_DIR ? [process.env.SANDBOX_BIN_DIR] : process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin'];
export const launcherPath = (base) => path.join(paths.bin, process.platform === 'win32' ? `${base}.cmd` : base);
export const tilde = (p) => (p.startsWith(os.homedir() + path.sep) ? `~${p.slice(os.homedir().length)}` : p);

export function ownLink(link) {
  try {
    return fs.readlinkSync(link) === launcherPath('sandbox');
  } catch {
    return false;
  }
}
export const hasShortcut = () => binDirs.some((dir) => ownLink(path.join(dir, 'sandbox')));

const VERBS = 'terminal|chat|create|list|send|permissions|allow|block|give|remove|doctor|install|uninstall|setup|help';
// Only where a command can stand: at the start of a line, or after ": ", a quote or a bracket. "Sandbox" is also a
// normal word. A colour code can sit right before the name.
const MENTION = new RegExp(`(^ *|: |[("]|\\x1b\\[[0-9;]*m)sandbox (?=(?:${VERBS})\\b)`, 'gm');
let name;
export function withRealName(text) {
  if (!text.includes('sandbox ')) return text;
  if (name === undefined) {
    const launcher = launcherPath('sandbox');
    if (hasShortcut()) name = 'sandbox';
    else if (fs.existsSync(launcher)) name = /\s/.test(launcher) ? `"${launcher}"` : tilde(launcher);
    else name = 'sandbox';
  }
  return text.replace(MENTION, (_, before) => `${before}${name} `);
}
export const forgetName = () => (name = undefined);
