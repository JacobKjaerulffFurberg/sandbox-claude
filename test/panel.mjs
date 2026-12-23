// Tests the panel with Claude Code's own test tool: node test/panel.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mod = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mod');
const isWindows = process.platform === 'win32';
const isFolder = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;
const foldersIn = (top) => (isFolder(top) ? fs.readdirSync(top).map((name) => path.join(top, name)).filter(isFolder) : []);
// Claude Code as the desktop app keeps it: one folder for each version, and on Windows sometimes one more in that.
function inApp() {
  if (!isWindows) {
    const desktop = path.join(os.homedir(), 'Library', 'Application Support', 'Claude');
    return ['claude-code-fixed', 'claude-code'].flatMap((dir) => foldersIn(path.join(desktop, dir))).map((v) => path.join(v, 'claude.app', 'Contents', 'MacOS', 'claude'));
  }
  const { APPDATA = '', LOCALAPPDATA = '' } = process.env;
  const apps = [path.join(APPDATA, 'Claude'), ...foldersIn(path.join(LOCALAPPDATA, 'Claude-Data')), ...foldersIn(path.join(LOCALAPPDATA, 'Packages')).filter((f) => path.basename(f).startsWith('Claude_')).map((f) => path.join(f, 'LocalCache', 'Roaming', 'Claude'))];
  const versions = apps.flatMap((app) => foldersIn(path.join(app, 'claude-code'))).sort((a, b) => path.basename(b).localeCompare(path.basename(a), 'en', { numeric: true }));
  return versions.flatMap((v) => [v, ...foldersIn(v)]).map((v) => path.join(v, 'claude.exe'));
}
const onPath = (process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, isWindows ? 'claude.exe' : 'claude'));
const claude = [process.env.CLAUDE_BIN, ...onPath, ...inApp()].find((f) => f && fs.existsSync(f));
if (!claude) {
  console.log('SKIPPED: Claude Code was not found. Set CLAUDE_BIN to its path.');
  process.exit(0);
}
for (const command of ['validate', 'test']) {
  const r = spawnSync(claude, ['plugin', command, mod], { encoding: 'utf8' });
  console.log(command === 'test' || r.status !== 0 ? r.stdout + r.stderr : 'The panel is valid.');
  if (r.status !== 0) process.exit(1);
}
