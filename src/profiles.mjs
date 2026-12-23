import fs from 'node:fs';
import { paths } from './paths.mjs';
import { readJson } from './config.mjs';
import { UserError } from './errors.mjs';

// How a profile works:
//   allow         sites added for this sandbox. "read" means GET and HEAD only: downloads, not uploads.
//   deny          sites that Docker's Claude kit opens, and that we close again. Deny always wins.
//   downloadOnly  sites that the kit opens fully, where we block uploads.
// A download-only site is still not leak-proof: a little data can be hidden in the address itself.
export const CONNECTORS = [
  { host: 'mcp-proxy.anthropic.com', label: 'Your connected mail, files and chat', why: 'Route to your Claude connectors (mail, files, chat). A hijacked sandbox must not reach them.' },
  { host: 'bridge.claudeusercontent.com', label: 'Claude in Chrome on this computer', why: 'Route to Claude in Chrome on your own computer.' },
];
const HARDENED_IMAGES = { host: 'dhi.io', why: 'Docker\'s own Linux packages. npm cannot be installed without it: the Debian version conflicts.' };
const DEBIAN = { host: 'deb.debian.org', why: 'Linux packages, such as Node.js. Not needed for Claude itself.' };
const NPM = { host: 'registry.npmjs.org', access: 'read', why: 'Installs npm packages. Test 8 fails without it.' };

export const DEFAULT_PROFILES = {
  strict: {
    title: 'Strict',
    summary: 'Claude only. No other websites, no web search, no old commits.',
    history: 'none',
    node: false,
    webTools: false,
    allow: [],
    deny: [...CONNECTORS, HARDENED_IMAGES, DEBIAN],
    downloadOnly: [],
  },
  web: {
    title: 'Web',
    summary: 'Claude, plus downloads from npm and Debian Linux. Includes Node.js.',
    history: 'branch',
    node: true,
    webTools: true,
    allow: [NPM],
    deny: CONNECTORS,
    downloadOnly: [DEBIAN, HARDENED_IMAGES],
  },
  dotnet: {
    title: '.NET',
    summary: 'Same as web, plus NuGet downloads. The .NET SDK is not included.',
    history: 'branch',
    node: true,
    webTools: true,
    allow: [NPM, { host: 'api.nuget.org', access: 'read', why: 'NuGet package index and downloads. UNTESTED: no .NET SDK in the image.' }],
    deny: CONNECTORS,
    downloadOnly: [DEBIAN, HARDENED_IMAGES],
  },
};

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// Turns what a person typed (even a full URL) into one exact host name, or explains why not.
export function parseHost(input) {
  let text = String(input ?? '').trim().toLowerCase();
  const refuse = (why) => {
    throw new UserError(`"${text}" can't be opened: ${why}`, { next: 'Give one website name, for example: pypi.org', code: 2 });
  };
  if (!text) refuse('it is empty.');
  if (text.includes('*')) refuse('wildcards would open many sites at once.');
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(text)) {
    try {
      text = new URL(text).hostname;
    } catch {
      refuse('it is not a valid address.');
    }
  } else {
    text = text.split('/')[0];
  }
  text = text.replace(/\.$/, '');
  if (/:\d+$/.test(text)) refuse('leave out the port number.');
  if (text.includes(':') || text.startsWith('[') || /^[\d.]+$/.test(text) || /^0x/.test(text)) refuse('use a website name, not an IP address.');
  const labels = text.split('.');
  if (labels.length < 2 || text.length > 253 || !labels.every((l) => LABEL.test(l))) refuse('it is not a full website name.');
  if (/^\d+$/.test(labels.at(-1))) refuse('use a website name, not an IP address.');
  if (['local', 'localhost', 'internal', 'lan', 'home', 'arpa', 'intranet', 'corp', 'private'].includes(labels.at(-1))) {
    refuse('it points to your own computer or network.');
  }
  return text;
}

export function loadProfiles() {
  const saved = fs.existsSync(paths.profiles) ? readJson(paths.profiles, {}) : {};
  // Built-in profiles always win, so a safety fix in a new version can't be undone by an old file.
  // Your own profiles can have any other name. Connectors stay closed in those too.
  const merged = { ...DEFAULT_PROFILES };
  for (const [name, p] of Object.entries(saved)) {
    if (Object.hasOwn(DEFAULT_PROFILES, name) || !p || typeof p !== 'object') continue;
    const deny = p.deny || [];
    merged[name] = {
      title: name, summary: 'Your own profile.', history: 'none', node: false, webTools: false, downloadOnly: [], ...p,
      allow: (p.allow || []).map((a) => ({ ...a, access: a.access === 'full' ? 'full' : 'read' })),
      deny: [...deny, ...CONNECTORS.filter((c) => !deny.some((d) => d.host === c.host))],
    };
  }
  for (const [name, p] of Object.entries(merged)) {
    for (const rule of [...(p.allow || []), ...(p.deny || []), ...(p.downloadOnly || [])]) {
      if (parseHost(rule.host) !== rule.host) throw new UserError(`Profile "${name}" has an invalid host: ${rule.host}`);
    }
  }
  return merged;
}

export function getProfile(name) {
  const all = loadProfiles();
  if (Object.hasOwn(all, name)) return { name, ...all[name] };
  throw new UserError(`There is no profile called "${name}".`, { next: `Choose one of: ${Object.keys(all).join(', ')}`, code: 2 });
}
