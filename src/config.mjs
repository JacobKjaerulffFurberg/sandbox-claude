import fs from 'node:fs';
import path from 'node:path';
import { paths } from './paths.mjs';
import { UserError } from './errors.mjs';

export function readJson(file, fallback) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new UserError(`${file} is not valid JSON, so it was left alone.`, { next: `Fix or move ${file}, then try again.` });
  }
}

// Writes to a temporary file first, then renames it, so a crash never leaves half a file.
export function writeAtomic(file, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, content, { mode });
  fs.renameSync(temp, file);
}

export const writeJson = (file, value, mode) => writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`, mode);

export function findOnPath(name) {
  const names = process.platform === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name];
  const extra = process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
  for (const dir of [...(process.env.PATH || '').split(path.delimiter), ...extra]) {
    if (!path.isAbsolute(dir)) continue;
    for (const candidate of names) {
      const full = path.join(dir, candidate);
      try {
        fs.accessSync(full, fs.constants.X_OK);
        if (fs.statSync(full).isFile()) return full;
      } catch {
        // keep looking
      }
    }
  }
  return null;
}

export const detectTools = () => ({
  node: findOnPath('node') || process.execPath,
  git: findOnPath('git'),
  sbx: findOnPath('sbx'),
  gh: findOnPath('gh'),
  open: process.platform === 'darwin' ? '/usr/bin/open' : null,
  osascript: process.platform === 'darwin' ? '/usr/bin/osascript' : null,
});

let tools;
export function getTools() {
  if (!tools) {
    const saved = readJson(paths.config, {}).tools || {};
    tools = detectTools();
    for (const [name, file] of Object.entries(saved)) if (file && fs.existsSync(file)) tools[name] = file;
  }
  return tools;
}

export const HOW_TO_INSTALL = process.platform === 'win32'
  ? { sbx: 'Install Docker Sandboxes: winget install Docker.sbx', git: 'Install Git: winget install Git.Git' }
  : { sbx: 'Install Docker Sandboxes: brew trust --tap docker/tap && brew install docker/tap/sbx', git: 'Install Git: xcode-select --install' };

export function tool(name) {
  const file = getTools()[name];
  if (file) return file;
  throw new UserError(`The program "${name}" was not found.`, { next: HOW_TO_INSTALL[name] || `Install ${name}.` });
}
