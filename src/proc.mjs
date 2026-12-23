import { spawn } from 'node:child_process';
import path from 'node:path';
import { getTools } from './config.mjs';
import { cleanBlock } from './text.mjs';

export class CommandError extends Error {
  constructor(label, result) {
    const detail = cleanBlock(result.stderr || result.stdout).trim().split('\n').slice(-6).join('\n');
    super(`${label} failed${result.timedOut ? ' (timed out)' : ` (exit code ${result.code})`}${detail ? `:\n${detail}` : ''}`);
    this.name = 'CommandError';
    this.result = result;
  }
}

// The panel starts us with a minimal PATH, so add the folders of the tools we found at install.
function childEnv(extra) {
  const dirs = Object.values(getTools()).filter(Boolean).map((p) => path.dirname(p));
  const base = process.platform === 'win32' ? [] : ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const current = (process.env.PATH || '').split(path.delimiter);
  const PATH = [...new Set([...current, ...dirs, ...base])].filter(Boolean).join(path.delimiter);
  return { ...process.env, PATH, ...extra };
}

// Arguments are always an array and never pass through a shell.
export function run(file, args, options = {}) {
  const { input, timeout = 120000, env, cwd, label, allowFail = false, inherit = false } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd,
      env: childEnv(env),
      shell: false,
      windowsHide: true,
      stdio: inherit ? 'inherit' : [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    const out = [];
    const err = [];
    let timedOut = false;
    const timer = inherit || !timeout ? null : setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeout);
    child.stdout?.on('data', (d) => out.push(d));
    child.stderr?.on('data', (d) => err.push(d));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const result = {
        code: code ?? 1,
        timedOut,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      };
      if (result.code !== 0 && !allowFail) {
        reject(new CommandError(label || `${path.basename(file)} ${args[0] ?? ''}`.trim(), result));
      } else resolve(result);
    });
    if (input !== undefined && !inherit) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
  });
}
