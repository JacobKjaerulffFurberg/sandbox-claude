import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { paths } from './paths.mjs';
import { readJson, writeJson } from './config.mjs';
import { UserError } from './errors.mjs';

export const NAME = /^[a-z0-9](?:[a-z0-9-]{0,41}[a-z0-9])?-[a-z0-9]{4}$/;

export function slug(text) {
  const s = String(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28)
    .replace(/-+$/, '');
  return s || 'repo';
}

export function newName(repoName, used = []) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789'; // no l, o, 0 or 1: easy to read aloud and retype
  for (;;) {
    const suffix = [...randomBytes(4)].map((b) => alphabet[b % alphabet.length]).join('');
    const name = `${slug(repoName)}-${suffix}`;
    if (!used.includes(name)) return name;
  }
}

const empty = () => ({ version: 1, usedNames: [], sandboxes: {} });

export function loadState() {
  const state = readJson(paths.state, empty());
  return { ...empty(), ...state };
}

// Two runs at once (for example the panel and a terminal) must not overwrite each other.
function withLock(work) {
  const lock = `${paths.state}.lock`;
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > 15000) {
        fs.rmdirSync(lock);
        continue;
      }
      if (Date.now() > deadline) throw new UserError('Another sandbox command is busy.', { next: 'Wait a moment and try again.' });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    return work();
  } finally {
    fs.rmdirSync(lock);
  }
}

// The same for work that takes longer, such as changing the rules of one sandbox: one after the other.
export async function alone(name, work) {
  const lock = path.join(paths.run, `${name}.lock`);
  fs.mkdirSync(paths.run, { recursive: true, mode: 0o700 });
  for (const until = Date.now() + 60000; ; ) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 60000) fs.rmSync(lock, { recursive: true, force: true }); // left by one that was stopped
      else if (Date.now() > until) throw new UserError('Another sandbox command is busy.', { next: 'Wait a moment and try again.' });
      else await new Promise((done) => setTimeout(done, 100));
    }
  }
  try {
    return await work();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

export function updateState(change) {
  return withLock(() => {
    const state = loadState();
    const result = change(state);
    writeJson(paths.state, state);
    return result;
  });
}

export const saveSandbox = (name, values) =>
  updateState((s) => {
    s.sandboxes[name] = { ...s.sandboxes[name], ...values };
    if (!s.usedNames.includes(name)) s.usedNames.push(name);
  });

export const forgetSandbox = (name) => updateState((s) => delete s.sandboxes[name]);

// The only folders this tool ever deletes: exactly ~/.sandbox/repos/<valid name>.
export function stagingPath(name) {
  if (!NAME.test(name)) throw new Error(`Invalid sandbox name: ${name}`);
  return path.join(paths.repos, name);
}

// Accepts a full name, its last four characters, or the start of a name or project, if only one matches.
export function findSandbox(query, state = loadState()) {
  const names = Object.keys(state.sandboxes);
  if (state.sandboxes[query]) return query;
  const matches = names.filter((n) => n.startsWith(query) || n.endsWith(`-${query}`) || state.sandboxes[n].repoName === query);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new UserError(`"${query}" matches more than one sandbox.`, { next: matches.map((n) => `Use the full name: ${n}`) });
  }
  throw new UserError(`There is no sandbox called "${query}".`, { next: 'See your sandboxes: sandbox list', code: 2 });
}

// The person took back what Claude had asked for. Remembers when, so that the old question doesn't come up again.
export const settle = (box, asked) => {
  if (asked) box.settled = [...(box.settled || []).filter((s) => s.asked !== asked), { asked, at: new Date().toISOString() }].slice(-200);
};
