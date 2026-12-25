// The Docker images that a project downloaded, kept on this computer, so that the next sandbox of that project doesn't download
// them again. Docker stores an image in parts, and the name of a part is the checksum of what is in it. Only those parts are
// kept, never which image they belong to: Docker in the new sandbox still asks the server what an image is today, and then
// finds the parts there already. So a sandbox can't slip a changed image into another one. This computer checks every part
// that comes out, and Docker checks every part that goes in. Only parts from a server are kept, not what was built from the
// person's code, and a sandbox only gets the parts of its own projects.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import * as sbx from './sbx.mjs';
import { tool } from './config.mjs';
import { paths } from './paths.mjs';
import { projectsOf } from './projects.mjs';
import { loadState, updateState } from './state.mjs';

const MOST = 30e9; // bytes, for all projects together. What was not used for longest goes first
const DAYS = 30;
const ROOM = 20e9; // that must stay free on the disk
const PART = /^[0-9a-f]{64}$/;
const HEAD = 80; // before each part: its name, and its size in 16 digits
const fileOf = (part) => path.join(paths.images, part);
const sizeOf = (part) => fs.statSync(fileOf(part), { throwIfNoEntry: false })?.size ?? null;

const CTR = 'ctr -a /run/docker/containerd/containerd.sock -n moby content';
const STORE = '/var/lib/docker/containerd/daemon/io.containerd.content.v1.content/blobs/sha256';
// A part that came from a server says from which one. In a build, Docker leaves that out for the layers, and then they look
// the same as layers with the person's own code. So a layer only counts when a list of layers from a server names it.
const LIST = `
import json, os, subprocess
lines = subprocess.run(${JSON.stringify([...CTR.split(' '), 'ls'])}, capture_output=True, text=True).stdout.splitlines()[1:]
parts = {line.split()[0][7:]: "containerd.io/distribution.source." in line for line in lines if line.startswith("sha256:")}
server = {part for part, is_from_server in parts.items() if is_from_server}
for part in list(server):
    try:
        file = os.path.join(${JSON.stringify(STORE)}, part)
        if os.path.getsize(file) < 4000000:
            about = json.load(open(file, "rb"))
            server |= {one["digest"][7:] for one in [about["config"], *about["layers"]]}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass  # not a list of layers
for part in parts:
    print(part, "server" if part in server else "own")
`;
const SEND = `
cd ${STORE} || exit 1
for part in "$@"; do size=$(stat -c %s "$part") || exit 1; printf '%s%016d' "$part" "$size"; cat "$part"; done
`;
// "gc.root" keeps a part that no image uses yet.
const TAKE = `
import subprocess, sys
ctr = ${JSON.stringify(CTR.split(' '))}
read = sys.stdin.buffer.read
while len(head := read(${HEAD})) == ${HEAD}:
    name, left = "sha256:" + head[:64].decode(), int(head[64:])
    into = subprocess.Popen([*ctr, "ingest", "--expected-digest", name, "sandbox-" + name[7:]], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    while left and (some := read(min(left, 1 << 20))):
        left -= len(some)
        try:
            into.stdin.write(some)
        except BrokenPipeError:
            pass  # Docker has it already
    try:
        into.stdin.close()
    except BrokenPipeError:
        pass
    into.wait()
    subprocess.run([*ctr, "label", name, "containerd.io/gc.root=sandbox"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
`;

const partsIn = async (name) => {
  const { stdout } = await sbx.script(name, 'python3 -I -c "$1"', [LIST], { root: true, allowFail: true });
  return new Map(stdout.split('\n').map((l) => l.split(' ')).filter(([part]) => PART.test(part)));
};
const start = (name, command, stdio) => spawn(tool('sbx'), ['exec', '--no-progress', '-i', '-u', 'root', name, ...command], { stdio, windowsHide: true });

// Reads parts from a stream, and keeps each one that is asked for and is what its name says. Anything else ends it.
export async function readParts(stream, wanted, most = MOST) {
  const left = new Set(wanted);
  const kept = [];
  let head = Buffer.alloc(0);
  let now = null;
  const finish = async () => {
    now.out.end();
    await once(now.out, 'close');
    if (now.hash.digest('hex') !== now.part) throw new Error('a part is not what its name says');
    fs.renameSync(now.temp, fileOf(now.part));
    kept.push(now.part);
    now = null;
  };
  try {
    for await (let some of stream) {
      while (some.length) {
        if (!now) {
          const need = HEAD - head.length;
          head = Buffer.concat([head, some.subarray(0, need)]);
          some = some.subarray(need);
          if (head.length < HEAD) break;
          const [part, size] = [head.toString('latin1', 0, 64), head.toString('latin1', 64)];
          head = Buffer.alloc(0);
          if (!left.delete(part) || !/^\d{16}$/.test(size) || Number(size) > most) throw new Error('not a part that was asked for');
          most -= Number(size);
          const temp = path.join(paths.images, `new-${randomBytes(6).toString('hex')}`);
          now = { part, left: Number(size), temp, hash: createHash('sha256'), out: fs.createWriteStream(temp, { flags: 'wx', mode: 0o600 }) };
        }
        const mine = some.subarray(0, now.left);
        some = some.subarray(mine.length);
        now.left -= mine.length;
        now.hash.update(mine);
        if (mine.length && !now.out.write(mine)) await once(now.out, 'drain');
        if (!now.left) await finish();
      }
    }
  } finally {
    if (now) {
      now.out.destroy();
      fs.rmSync(now.temp, { force: true });
    }
  }
  return kept;
}

// Makes room: what is old, and then what was not used for longest.
export function tidy(most = MOST) {
  const all = fs.readdirSync(paths.images).map((name) => ({ name, ...(({ size, mtimeMs }) => ({ size, mtimeMs }))(fs.statSync(path.join(paths.images, name))) })).sort((a, b) => b.mtimeMs - a.mtimeMs);
  let total = 0;
  for (const { name, size, mtimeMs } of all) {
    const age = Date.now() - mtimeMs;
    if (PART.test(name)) total += size;
    if (PART.test(name) ? total > most || age > DAYS * 86400000 : age > 3600000) fs.rmSync(path.join(paths.images, name), { recursive: true, force: true });
  }
}

// What a sandbox downloaded is kept here. A sandbox that is off is left alone.
async function keep(name) {
  if (!(await sbx.list()).some((s) => s.name === name && s.status === 'running')) return;
  const box = loadState().sandboxes[name];
  const used = [...(await partsIn(name))].filter(([, from]) => from === 'server').map(([part]) => part).slice(0, 1000);
  if (!used.length) return;
  const now = new Date();
  for (const part of used) if (sizeOf(part) !== null) fs.utimesSync(fileOf(part), now, now);
  const wanted = used.filter((part) => sizeOf(part) === null);
  const disk = fs.statfsSync(paths.images);
  const room = Math.min(MOST, disk.bavail * disk.bsize - ROOM);
  if (wanted.length && room > 0) {
    const child = start(name, ['bash', '-c', SEND, 'sandbox', ...wanted], ['ignore', 'pipe', 'ignore']);
    child.on('error', () => {});
    // What came through is good, also when it ends halfway.
    await readParts(child.stdout, wanted, room).catch((error) => process.env.SANDBOX_DEBUG && console.error(error));
    child.kill();
  }
  tidy();
  updateState((s) => {
    const before = s.images?.[box.repoPath] || [];
    s.images = { ...s.images, [box.repoPath]: [...new Set([...used, ...before])].filter((part) => sizeOf(part) !== null).slice(0, 2000) };
  });
}

const partsFor = (name) => {
  const { images = {}, sandboxes } = loadState();
  return [...new Set(projectsOf(sandboxes[name]).flatMap((p) => images[p.repoPath] || []))].filter((part) => PART.test(part) && sizeOf(part) !== null);
};

// A new sandbox gets the parts that its projects used before.
async function give(name) {
  const mine = partsFor(name);
  if (!mine.length) return;
  await sbx.script(name, 'for _ in $(seq 60); do [ -S /run/docker/containerd/containerd.sock ] && break; sleep .5; done', [], { root: true });
  const there = await partsIn(name);
  const child = start(name, ['python3', '-I', '-c', TAKE], ['pipe', 'ignore', 'ignore']);
  const ended = new Promise((resolve) => child.on('close', resolve).on('error', resolve));
  child.stdin.on('error', () => {});
  for (const part of mine.filter((one) => !there.has(one))) {
    if (child.stdin.destroyed) break;
    const file = await fs.promises.open(fileOf(part)).catch(() => null);
    if (!file) continue;
    try {
      const { size } = await file.stat();
      child.stdin.write(`${part}${String(size).padStart(16, '0')}`);
      for await (const some of file.createReadStream({ autoClose: false, highWaterMark: 1 << 20 })) {
        if (!child.stdin.write(some)) await Promise.race([once(child.stdin, 'drain').catch(() => {}), ended]);
      }
    } finally {
      await file.close();
    }
  }
  child.stdin.end();
  await ended;
}

// The two below for one sandbox never run at the same time.
export async function images([name], options) {
  fs.mkdirSync(paths.images, { recursive: true, mode: 0o700 });
  const lock = path.join(paths.images, `busy-${name}`);
  for (const until = Date.now() + 10 * 60000; ; await new Promise((r) => setTimeout(r, 500))) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch {
      if (!options.give || Date.now() > until) return; // the next message keeps them
    }
  }
  try {
    await (options.give ? give : keep)(name);
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

// These work in a process of their own, so nobody waits for them.
const alone = (...args) => spawn(process.execPath, [process.argv[1], ...args], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
const later = (...args) => alone('images', ...args);
// Old versions of Docker's Linux for Claude, that no sandbox uses any more. Nobody has to think of them.
export const cleanLater = () => alone('clean');
export const keepLater = (name) => later(name);
export const giveLater = (name) => partsFor(name).length && later(name, '--give');

export const keptSize = () => (fs.existsSync(paths.images) ? fs.readdirSync(paths.images).reduce((sum, one) => sum + (sizeOf(one) ?? 0), 0) : 0);
export const forgetImages = () => {
  fs.rmSync(paths.images, { recursive: true, force: true });
  updateState((s) => void delete s.images);
};
