import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The two environment variables exist so tests can run without touching the real setup.
export const ROOT = process.env.SANDBOX_ROOT || path.join(os.homedir(), '.sandbox');
export const CLAUDE_DIR = process.env.SANDBOX_CLAUDE_DIR || path.join(os.homedir(), '.claude');

// One way to write a path, so that two can be compared. Windows can name the same folder RUNNER~1 and runneradmin, and only
// "native" sees that they are the same.
export const realPath = (file) => (fs.existsSync(file) ? fs.realpathSync.native(file) : path.resolve(file));

export const paths = {
  root: ROOT,
  app: path.join(ROOT, 'app'),
  bin: path.join(ROOT, 'bin'),
  repos: path.join(ROOT, 'repos'),
  backups: path.join(ROOT, 'backups'),
  images: path.join(ROOT, 'images'),
  logs: path.join(ROOT, 'logs'),
  run: path.join(ROOT, 'run'),
  config: path.join(ROOT, 'config.json'),
  state: path.join(ROOT, 'state.json'),
  profiles: path.join(ROOT, 'profiles.json'),
  claudeSkill: path.join(CLAUDE_DIR, 'skills', 'sandbox'),
};
