// Tests the panel with Claude Code's own test tool: node test/panel.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mod = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mod');
const desktop = path.join(os.homedir(), 'Library', 'Application Support', 'Claude');
const inApp = ['claude-code-fixed', 'claude-code'].flatMap((dir) => {
  const top = path.join(desktop, dir);
  return fs.existsSync(top) ? fs.readdirSync(top).map((v) => path.join(top, v, 'claude.app', 'Contents', 'MacOS', 'claude')) : [];
});
const claude = [process.env.CLAUDE_BIN, ...(process.env.PATH || '').split(':').map((d) => path.join(d, 'claude')), ...inApp].find((f) => f && fs.existsSync(f));
if (!claude) {
  console.log('SKIPPED: Claude Code was not found. Set CLAUDE_BIN to its path.');
  process.exit(0);
}
for (const command of ['validate', 'test']) {
  const r = spawnSync(claude, ['plugin', command, mod], { encoding: 'utf8' });
  console.log(command === 'test' || r.status !== 0 ? r.stdout + r.stderr : 'The panel is valid.');
  if (r.status !== 0) process.exit(1);
}
