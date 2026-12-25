// How much memory and disk every sandbox takes. All of it is measured from outside, because a look inside would wake a
// sandbox that is off, and keep one that is on from going to sleep.
import fs from 'node:fs';
import os from 'node:os';
import * as sbx from './sbx.mjs';
import { agent } from './agents/index.mjs';
import { keptSize } from './images.mjs';
import { paths } from './paths.mjs';
import { platform } from '../platform/index.mjs';

// The Linux that every sandbox starts from. Docker makes a new one now and then, and keeps the old ones. An image that a
// person saved has another name, and is never counted as old.
const BUILT = /^docker\.io\/library\/sandbox-kit-assembled[:@]/;
const isOurs = (name) => BUILT.test(name) || agent.image.test(name);
export function sortImages(images) {
  const mine = images.filter((i) => i.names?.length && i.names.every(isOurs)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  // The newest stays, also when nothing uses it: the next sandbox is made from it.
  return { old: mine.filter((i, n) => n > 0 && !i.containers), size: images.reduce((sum, i) => sum + (i.unique_size ?? i.size), 0) };
}

const sum = (all) => all.reduce((total, n) => total + n, 0);
export async function usage() {
  const [found, list] = await Promise.all([sbx.disk(), sbx.list()]);
  const containers = found.containers ?? [];
  const volumes = found.volumes ?? [];
  const idOf = (name) => containers.find((c) => c.name === name)?.id;
  const on = list.filter((s) => s.status === 'running');
  const memory = await platform.memoryOf(on.map((s) => idOf(s.name)).filter(Boolean)).catch(() => ({}));
  const boxes = list.map(({ name, status }) => ({
    name,
    isOn: status === 'running',
    // Null: it could not be measured.
    memory: status === 'running' ? (memory[idOf(name)] ?? null) : 0,
    disk: sum([...containers.filter((c) => c.name === name), ...volumes.filter((v) => [`${name}-docker`, `${name}-workspace`].includes(v.name))].map((one) => one.size)),
  }));
  const { old, size } = sortImages(found.images ?? []);
  const drive = fs.statfsSync(fs.existsSync(paths.root) ? paths.root : os.homedir());
  const kept = keptSize(); // Docker images for the next sandboxes
  const oldSize = sum(old.map((i) => i.unique_size ?? i.size));
  return {
    boxes,
    memory: { used: sum(boxes.map((b) => b.memory ?? 0)), total: os.totalmem() },
    disk: { used: sum(boxes.map((b) => b.disk)) + size + kept, free: drive.bavail * drive.bsize },
    shared: size - oldSize + kept,
    old: { size: oldSize, ids: old.map((i) => i.id) },
  };
}

// Computers count memory in steps of 1024, and disks in steps of 1000.
export function sizeWords(bytes, step = 1000) {
  const mb = bytes / step ** 2;
  if (mb < 1) return bytes ? 'under 1 MB' : '0 MB';
  return mb < step ? `${Math.round(mb)} MB` : `${(mb / step).toFixed(mb / step < 100 ? 1 : 0)} GB`;
}
export const memoryWords = (bytes) => sizeWords(bytes, 1024);
