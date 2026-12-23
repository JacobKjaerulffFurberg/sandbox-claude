// Apps that run in a sandbox, seen in the browser of the person. Claude says that one runs, with "show-app". It opens only
// after a click here, and only for this computer. From then on the panel keeps the sandbox awake, because an idle one stops.
import fs from 'node:fs';
import net from 'node:net';
import { spawn } from 'node:child_process';
import * as sbx from './sbx.mjs';
import { tool } from './config.mjs';
import { settle, updateState } from './state.mjs';
import { UserError } from './errors.mjs';
import { platform } from '../platform/index.mjs';

const KEEP = fs.readFileSync(new URL('./vm/keep-apps.py', import.meta.url), 'utf8');
export const portsIn = (asked) => {
  const ports = /^app:(\d{4,5}(?:,\d{4,5}){0,4})$/.exec(asked)?.[1].split(',').map(Number) ?? [];
  return ports.every((p) => p >= 1024 && p <= 65535) ? ports : [];
};
const pageOf = (ports) => `http://localhost:${ports[0]}`;

export function describeApp(asked) {
  const ports = portsIn(asked);
  if (!ports.length) return { shown: 'An app', about: "Can't be opened. Its port number is wrong", canGive: false };
  return {
    shown: `localhost:${ports[0]}`,
    about: ports.length > 1 ? `Its app is running, with port ${ports.slice(1).join(', ')}` : 'Its app is running',
    canGive: true,
    warning: 'It opens in your browser, and a page there can reach any website.',
  };
}

const answers = (port, host) => new Promise((resolve) => {
  const socket = net.connect({ port, host, timeout: 1500 });
  const done = (yes) => (socket.destroy(), resolve(yes));
  socket.on('connect', () => done(true)).on('error', () => done(false)).on('timeout', () => done(false));
});

export async function openApp(name, asked) {
  const ports = portsIn(asked);
  if (!ports.length) throw new UserError('That is not a port number that can be opened.');
  const mine = new Set((await sbx.ports(name)).map((p) => p.host_port));
  for (const port of ports.filter((p) => !mine.has(p))) {
    // The page talks to its API by number, so it must be the same number here.
    if ((await answers(port, '127.0.0.1')) || (await answers(port, '::1'))) {
      throw new UserError(`Something else on this computer already uses port ${port}, maybe your own copy of the app.`, { next: 'Stop that first, or tell Claude to use another port.' });
    }
    await sbx.publish(name, port);
  }
  updateState((s) => {
    const b = s.sandboxes[name];
    b.apps = [...(b.apps || []).filter((a) => a.asked !== asked), { asked, at: new Date().toISOString() }].slice(-10);
  });
  // The panel starts the bridge to the app now. Give it a moment.
  for (let tries = 0; tries < 20 && !(await fetch(pageOf(ports), { redirect: 'manual' }).then(() => true, () => false)); tries++) await new Promise((r) => setTimeout(r, 250));
  await platform.openPage(pageOf(ports));
  return pageOf(ports);
}

export async function closeApp(name, asked) {
  for (const port of portsIn(asked)) await sbx.unpublish(name, port).catch(() => {});
  updateState((s) => {
    s.sandboxes[name].apps = (s.sandboxes[name].apps || []).filter((a) => a.asked !== asked);
    settle(s.sandboxes[name], asked);
  });
}

// Keeps a sandbox awake for its apps, for as long as this program runs. "up" has the ports that answer now.
export function keeper() {
  let now = null;
  const stop = () => {
    now?.child.kill();
    now = null;
  };
  return {
    stop,
    up: (name) => (now && now.name === name ? now.up : null),
    // It ends by itself when the apps are gone. "since" makes a new start of the same app something new.
    keep(name, ports, since) {
      const key = `${name} ${ports} ${since}`;
      if (now?.key === key) return;
      stop();
      if (!name || !ports.length) return;
      const child = spawn(tool('sbx'), ['exec', '--no-progress', '-i', name, 'python3', '-c', KEEP, ...ports.map(String)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      const mine = { key, name, child, up: null };
      now = mine;
      child.stdin.on('error', () => {});
      child.on('error', () => (mine.up = []));
      child.on('close', () => (mine.up = []));
      let rest = '';
      child.stdout.on('data', (d) => {
        const lines = (rest + d).split('\n');
        rest = lines.pop();
        if (lines.length) mine.up = lines.at(-1).split(',').filter(Boolean).map(Number);
      });
    },
  };
}
