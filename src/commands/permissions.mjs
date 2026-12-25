// What one sandbox can reach: see it, open a website, close it again, let it read a file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ui } from '../ui.mjs';
import * as sbx from '../sbx.mjs';
import { agent } from '../agents/index.mjs';
import { chooseSandbox, readyBox, runningNames } from '../pick.mjs';
import { alone, loadState, settle, updateState } from '../state.mjs';
import { answersFor, saveAnswers } from '../ask.mjs';
import { attach, detach, keepAttached } from '../attach.mjs';
import { addFiles, describeAdd } from '../adding.mjs';
import { askedPath, canTakeBack, copiesOf, describe, giveIn, kindOf, lookUp, nameOf, takeBack } from '../files.mjs';
import { addProject, describeProject, dropProject, findProject, isGitProject, projectsOf } from '../projects.mjs';
import { giveLater } from '../images.mjs';
import { closeApp, describeApp, openApp, portsIn } from '../apps.mjs';
import { unsentWork } from '../work.mjs';
import { platform } from '../../platform/index.mjs';
import { CONNECTORS, getProfile, parseHost } from '../profiles.mjs';
import { fileWords, table } from '../table.mjs';
import { whatIs } from '../sites.mjs';
import { addressesOf, hasInsideName, isInside, isNever } from '../network.mjs';
import { clean, plural } from '../text.mjs';
import { realPath } from '../paths.mjs';
import { tilde } from '../self.mjs';
import { Cancelled, UserError } from '../errors.mjs';

// Tried by programs themselves, which work without them. This one is the usage log of .NET.
const OWN_CALLS = new Set([...agent.ownCalls, 'dc.services.visualstudio.com']);
const DOWNLOADS = 'downloads only';

// Skips internal names and IP addresses, which nobody can or should open.
const isWebsite = (host) => {
  try {
    return parseHost(host) === host;
  } catch {
    return false;
  }
};

const isPartOfProfile = (box, host) => getProfile(box.profile).downloadOnly.some((d) => d.host === host);

// Tells a waiting "ask-for-website" in the sandbox what the person decided. A stopped sandbox gets the
// answers when it is opened again.
async function answer(name) {
  if (!(await runningNames()).has(name)) return;
  const box = readyBox(name);
  await saveAnswers(name, answersFor(box, getProfile(box.profile))).catch(() => ui.warn('Claude was not told. Go back to the chat and type: Try again'));
}

export async function reach(name) {
  const box = readyBox(name);
  const refused = box.refused || [];
  // Leave out what is closed on purpose, and what has been opened since.
  const settled = new Set([...getProfile(box.profile).deny, ...(box.sites || [])].map((d) => d.host).concat(refused));
  // The log can hold one website several times, for example once for each port.
  // Nobody waits any more for what was asked before the sandbox was last opened.
  const opened = Date.parse(box.openedAt) || 0;
  const tries = new Map();
  const asks = new Map();
  const shownAt = new Map();
  for (const b of await sbx.blockedHosts(name).catch(() => [])) {
    const host = clean(b.host).replace(/:\d+$/, '');
    const asked = askedPath(host);
    if (asked) {
      // Asked once more after the answer: the person changed their mind, or the file is another one now.
      const kind = kindOf(asked);
      const answered = [...(box.files || []), ...(box.projects || []), ...(box.apps || []), ...(box.adds || []), ...(box.keptFiles || []), ...(box.settled || [])].filter((f) => f.asked === asked).map((f) => Date.parse(f.at));
      // Claude waits for a file or a project, and for nothing else. An app or finished work is still there later.
      const since = kind === 'send' ? Date.parse(box.reviewedAt) || 0 : kind === 'app' ? Date.now() - 12 * 3600000 : opened;
      if (kind === 'app' && box.apps?.some((a) => a.asked === asked)) shownAt.set(asked, b.last); // it is open already
      else if (Date.parse(b.last) > Math.max(since, ...answered)) asks.set(asked, b.last);
      continue;
    }
    if (settled.has(host) || !isWebsite(host) || Date.parse(b.last) < opened) continue;
    const { count = 0, first = b.first } = tries.get(host) || {};
    tries.set(host, { count: count + b.count, first: first < b.first ? first : b.first });
  }
  // The oldest first, so that a new request never moves the ones a person is about to answer.
  const blocked = [...tries].map(([host, t]) => ({ host, about: whatIs(host), ...(hasInsideName(host) || box.insideAsked?.includes(host) ? { inside: true } : {}), ...t })).sort((a, b) => Date.parse(a.first) - Date.parse(b.first));
  const describeAsk = { file: describe, add: describeAdd, project: (asked) => describeProject(asked.slice(8), box), app: describeApp };
  // A website that Claude wants to send data to. It can be open already, to read.
  for (const [asked, at] of asks) {
    if (kindOf(asked) !== 'change') continue;
    asks.delete(asked);
    const host = asked.slice(7);
    const site = box.sites?.find((s) => s.host === host);
    if (!isWebsite(host) || refused.includes(host) || site?.access === 'full') continue;
    const about = { host, about: whatIs(host), change: true, isOpen: Boolean(site), count: 1, first: at, last: at, ...(hasInsideName(host) || site?.inside || box.insideAsked?.includes(host) ? { inside: true } : {}) };
    const same = blocked.findIndex((b) => b.host === host);
    if (same < 0) blocked.push(about);
    else blocked[same] = { ...about, first: blocked[same].first };
  }
  blocked.sort((a, b) => Date.parse(a.first) - Date.parse(b.first));
  const wantsToSend = asks.get('send:') ?? null;
  asks.delete('send:');
  const askedFiles = [...asks].sort((a, b) => Date.parse(a[1]) - Date.parse(b[1])).slice(0, 20).map(async ([asked, at]) => ({ asked, at, kind: kindOf(asked), ...(await describeAsk[kindOf(asked)](asked, box)) }));
  return {
    name,
    profile: box.profile,
    projects: projectsOf(box).map((p) => ({ as: p.as, name: clean(p.repoName), from: clean(tilde(p.repoPath)), branch: clean(p.baseBranch), hasServer: Boolean(p.origin) })),
    apps: (box.apps || []).map(({ asked, at }) => ({ asked, since: `${at} ${shownAt.get(asked) ?? ''}`, ports: portsIn(asked) })),
    wantsToSend,
    open: (box.sites || []).map((s) => ({ ...s, canClose: !isPartOfProfile(box, s.host) })),
    closedOnPurpose: CONNECTORS.map((c) => c.label),
    refused,
    blocked: blocked.filter((b) => !OWN_CALLS.has(b.host)),
    askedFiles: await Promise.all(askedFiles),
    files: [
      ...(box.files || []).map((f) => ({ shown: nameOf(f.from), as: f.as, at: f.at, canClose: canTakeBack(f), ...(f.isAway ? { isAway: true } : {}) })),
      ...(box.adds || []).map((a) => ({ shown: nameOf(a.folder), as: a.asked, at: a.at, canClose: true, canAdd: true })),
    ],
    triedByClaudeCode: blocked.filter((b) => OWN_CALLS.has(b.host)).map((b) => b.host),
  };
}

// What Claude asks for, in the words of a person.
export const ASKED = { file: 'to read', add: 'to add files', project: 'to work in a copy', app: 'to show you' };

function show(r) {
  const rows = [
    ...r.blocked.map((b) => ['Waiting', b.host, b.inside ? 'closed. A server inside your own network' : b.about ? `closed. ${b.about}` : `closed, tried ${plural(b.count, 'time')}`]),
    ...r.askedFiles.map((f) => ['Waiting', f.shown, `${ASKED[f.kind]}. ${f.about}${f.warning ? `. ${f.warning}` : ''}`]),
    ['Open', 'Claude', 'always, or it could not answer'],
    ...r.projects.map((p) => ['Open', p.name, `its own copy, from ${p.branch}`]),
    ...r.apps.map((a) => ['Open', `localhost:${a.ports[0]}`, 'an app in your browser']),
    ...r.open.map((s) => ['Open', s.host, s.inside ? `inside your network, ${s.access === 'full' ? 'can read and change' : 'can only read'}` : s.access === 'full' ? 'downloads and uploads' : DOWNLOADS]),
    ...r.files.map((f) => ['Open', f.shown, fileWords(f).toLowerCase()]),
    ...r.closedOnPurpose.map((label) => ['Closed', label, 'on purpose']),
    ...r.refused.map((host) => ['Closed', host, 'you said no']),
    ['Closed', 'Every other website', ''],
  ];
  const pad = Math.min(44, Math.max(...rows.map(([, what]) => what.length))) + 2;
  ui.heading(`What ${r.name} can reach`);
  for (const [state, what, how] of rows) ui.line(`  ${ui.style(state === 'Open' ? 'green' : 'yellow', state.padEnd(9))}${`${what.length < pad ? what.padEnd(pad) : `${what}  `}${how}`.trimEnd()}`);
  if (r.triedByClaudeCode.length) {
    ui.line();
    ui.para(`Claude Code also tried ${r.triedByClaudeCode.join(', ')} by itself. It works without.`, '  ');
  }
}

// The addresses inside the person's network that this sandbox may use.
const insideOf = (box) => (box.sites || []).flatMap((s) => s.inside || []);

// A server behind a VPN can get another address. So when a sandbox is opened, the names are looked up once more.
export async function refreshInside(name) {
  const box = readyBox(name);
  const sites = await Promise.all(
    (box.sites || []).map(async (s) => {
      if (!s.inside) return s;
      const now = (await addressesOf(s.host)).filter(isInside);
      return now.length && !now.some(isNever) ? { ...s, inside: now } : s; // nothing found: the VPN is off
    }),
  );
  if (insideOf({ sites }).sort().join() === insideOf(box).sort().join()) return;
  await sbx.closeOwnNetwork(name, insideOf({ sites }));
  updateState((s) => void (s.sandboxes[name].sites = sites));
}

// Folders on a drive that is gone are taken off, and are attached again when it is back.
export async function refreshFiles(name) {
  const { files = [] } = readyBox(name);
  const mounts = files.flatMap((f) => f.mounts || []);
  if (!mounts.length) return;
  const { gone, numbers } = await keepAttached(name, mounts);
  const isAway = (f) => (f.mounts || []).some((m) => gone.includes(m.to));
  if (!numbers.size && !files.some((f) => isAway(f) !== Boolean(f.isAway))) return;
  updateState((s) => s.sandboxes[name].files.forEach((f) => {
    if (isAway(f)) f.isAway = true;
    else delete f.isAway;
    for (const m of f.mounts || []) if (numbers.has(m.to)) m.ino = numbers.get(m.to);
  }));
}

// What a new sandbox of a project gets again: the websites and servers that were open in the last ones. Until something
// is opened or closed, that is what the sandboxes of today have.
const isUsual = (box, s) => !isPartOfProfile(box, s.host) && !getProfile(box.profile).allow.some((a) => a.host === s.host);
const usualIn = (state, repoPath) =>
  state.usual?.[repoPath] ??
  [...new Map(Object.values(state.sandboxes).filter((b) => b.repoPath === repoPath && b.status !== 'creating').flatMap((b) => (b.sites || []).filter((s) => isUsual(b, s)).map((s) => [s.host, { host: s.host, access: s.access, ...(s.inside ? { inside: true } : {}) }]))).values()];
export const usualSites = (repoPath) => usualIn(loadState(), repoPath);
const setUsual = (state, repoPath, host, site) => {
  state.usual = { ...state.usual, [repoPath]: [...usualIn(state, repoPath).filter((s) => s.host !== host), ...(site ? [site] : [])].slice(-200) };
};
export const forgetSites = (repoPath, hosts) => updateState((s) => hosts.forEach((host) => setUsual(s, repoPath, host, null)));

// Opens them again, as far as they are still known and still where they were. Returns what did not work.
export async function openAgain(name, hosts) {
  const wanted = usualSites(readyBox(name).repoPath).filter((s) => hosts.includes(s.host));
  const problems = [];
  const openOne = (s) => openSite(name, s.host, { upload: s.access === 'full', inside: Boolean(s.inside) }).catch((error) => {
    if (!(error instanceof UserError)) throw error;
    problems.push({ host: s.host, why: error.message });
  });
  for (const s of wanted.filter((one) => one.inside)) await openOne(s); // each of these changes the same rules
  await Promise.all(wanted.filter((one) => !one.inside).map(openOne));
  return problems;
}

export async function openSite(name, input, { upload = false, inside = false } = {}) {
  const box = readyBox(name);
  const host = parseHost(input);
  const access = upload ? 'full' : 'read';

  const closed = getProfile(box.profile).deny.find((d) => d.host === host);
  if (closed) {
    throw new UserError(`${host} is closed on purpose in this sandbox. ${closed.why}`, {
      next: box.profile === 'strict' && !closed.label ? 'If you need packages, make a sandbox with: sandbox terminal --new' : [],
    });
  }
  if (upload && isPartOfProfile(box, host)) throw new UserError(`Uploads to ${host} are blocked on purpose. Downloads already work.`);
  if (box.sites?.some((s) => s.host === host && (s.access === access || s.access === 'full'))) {
    ui.ok(`${host} was already open for ${name}.`);
    return;
  }
  if (/(?:^|\.)(?:github\.com|githubusercontent\.com|gitlab\.com|bitbucket\.org)$/.test(host)) {
    ui.warn('The sandbox does not need this to send work: "sandbox send" does that from your computer.');
  }
  const addresses = await addressesOf(host);
  const mine = addresses.filter(isInside);
  if (mine.some(isNever)) throw new UserError(`${host} is this computer itself. A sandbox can't use that.`);
  if (!addresses.length && hasInsideName(host)) throw new UserError(`${host} was not found from this computer.`, { next: 'Is your VPN on? Then try again.' });
  // The same name can lead somewhere else without the VPN. A yes for a server of their own is no yes for that one.
  if (inside && !mine.length) throw new UserError(`${host} is not on your own network right now, so it stays closed.`, { next: 'Is your VPN on? Then try again.' });
  if (mine.length && !inside) {
    // A website that nobody knows could also point its name in here. So this always takes a second look.
    if (ui.interactive) {
      const chosen = await ui.choose(`${host} is a server inside your own network. What may Claude do there?`, [
        { label: 'Only read', value: () => openSite(name, host, { inside: true }) },
        { label: 'Read and change', value: () => openSite(name, host, { inside: true, upload: true }) },
        { label: 'Keep it closed', value: () => closeSite(name, host) },
      ]);
      return chosen();
    }
    updateState((s) => {
      const b = s.sandboxes[name];
      b.insideAsked = [...new Set([...(b.insideAsked || []), host])].slice(-200);
      b.refused = (b.refused || []).filter((x) => x !== host);
    });
    throw new UserError(`${host} is a server inside your own network, so look again, and choose what Claude may do there.`, { next: `In a terminal: sandbox allow ${name} ${host} --inside` });
  }
  if (upload && mine.length) ui.warn(`Claude can change things on ${host}, as far as that server lets this computer do it.`);
  else if (upload) ui.warn(`With --upload, anything Claude can read in the sandbox could be sent to ${host}.`);
  // These rules are about all servers inside the network together. So two answers at once must not both change them.
  const others = () => insideOf({ sites: (readyBox(name).sites || []).filter((s) => s.host !== host) });
  const change = async () => {
    if (!box.isNetworkClosed || mine.length) await sbx.closeOwnNetwork(name, [...others(), ...mine]);
    if (box.kitSites?.includes(host)) await sbx.setKitHost(name, host, access);
    else {
      if (box.sites?.some((s) => s.host === host)) await sbx.closeHost(name, host); // else the downloads-only rule stays in force
      await sbx.allowHost(name, host, upload && mine.length ? 'change' : access);
    }
    updateState((s) => {
      s.sandboxes[name].isNetworkClosed = true;
      const sites = s.sandboxes[name].sites || [];
      s.sandboxes[name].sites = [...sites.filter((x) => x.host !== host), { host, access, ...(mine.length ? { inside: mine } : {}) }];
      s.sandboxes[name].refused = (s.sandboxes[name].refused || []).filter((x) => x !== host);
      if (!mine.length) s.sandboxes[name].insideAsked = (s.sandboxes[name].insideAsked || []).filter((x) => x !== host);
      setUsual(s, box.repoPath, host, { host, access, ...(mine.length ? { inside: true } : {}) });
    });
  };
  await (!box.isNetworkClosed || mine.length ? alone(name, change) : change());
  await answer(name);
  if (mine.length) return ui.ok(`${name} can now ${upload ? 'read and change' : 'read'} what is on ${host}. The rest of your network stays closed.`);
  ui.ok(`${name} can now ${upload ? 'download from and upload to' : 'download from'} ${host}. Other sandboxes are not affected.`);
}

export async function closeSite(name, input) {
  const box = readyBox(name);
  const host = parseHost(input);
  if (isPartOfProfile(box, host)) {
    throw new UserError(`${host} comes with every ${getProfile(box.profile).title.toLowerCase()} sandbox and can't be closed on its own.`, { next: 'For a sandbox without it: sandbox terminal --new' });
  }
  const wasOpen = box.sites?.some((s) => s.host === host);
  if (wasOpen) await (box.kitSites?.includes(host) ? sbx.setKitHost(name, host, null) : sbx.closeHost(name, host));
  const forget = () => updateState((s) => {
    const b = s.sandboxes[name];
    b.sites = (b.sites || []).filter((x) => x.host !== host);
    b.refused = [...new Set([...(b.refused || []), host])].slice(-200);
    setUsual(s, box.repoPath, host, null);
  });
  if (box.sites?.some((s) => s.host === host && s.inside)) {
    await alone(name, async () => {
      await sbx.closeOwnNetwork(name, insideOf({ sites: readyBox(name).sites.filter((s) => s.host !== host) }));
      forget();
    });
  } else forget();
  await answer(name);
  ui.ok(wasOpen ? `${host} is closed again for ${name}.` : `${host} stays closed for ${name}.`);
}

// Says yes to what Claude asked for: a project to work in, an app to look at, or a file to read.
async function giveAsked(name, asked) {
  const box = readyBox(name);
  const kind = kindOf(asked);
  if (kind === 'app') return ui.ok(`The app is open in your browser: ${await openApp(name, asked)}`);
  if (kind === 'change') return openSite(name, asked.slice(7), { upload: true, inside: Boolean(box.sites?.find((s) => s.host === asked.slice(7))?.inside) });
  if (kind === 'file') return giveFiles(name, lookUp(asked, box), asked);
  if (kind === 'add') {
    const { shown, text } = await addFiles(name, box, asked);
    await answer(name);
    return ui.ok(`${shown}: ${text}`);
  }
  const folder = findProject(asked.slice(8), box);
  if (!folder) throw new UserError('There is no such project here.');
  return giveProject(name, folder, asked);
}

// Puts a copy of one more project in a sandbox.
export async function giveProject(name, folder, asked = null) {
  const { repo, as, vmPath, isNew } = await addProject(name, folder, asked);
  updateState((s) => {
    const b = s.sandboxes[name];
    b.keptFiles = (b.keptFiles || []).filter((k) => k.asked !== asked);
    // It was there already, under another name: only the answer is new.
    if (asked && !isNew) Object.assign(as ? b.projects.find((p) => p.as === as) : b, { asked, at: new Date().toISOString() });
  });
  await answer(name);
  if (isNew) giveLater(name);
  if (repo.uncommitted) ui.note(`${plural(repo.uncommitted, 'file')} that you did not commit stayed out.`);
  ui.ok(isNew ? `Claude has its own copy of ${clean(repo.repoName)} now. Your project does not change.` : `${clean(repo.repoName)} is in this sandbox already.`);
  return vmPath;
}

export async function takeProjectBack(name, as) {
  const box = readyBox(name);
  const project = (box.projects || []).find((p) => p.as === as);
  if (!project) throw new UserError(`${name} has no such project to take out.`);
  const work = (await unsentWork(name, box)).projects.find((p) => p.as === as);
  if (work.ahead || work.dirty || work.stash) throw new UserError(`${clean(project.repoName)} has work in the sandbox that you did not send, so it stays.`, { next: 'Send it first, or ask Claude to throw it away.' });
  await dropProject(name, as);
  await answer(name);
  ui.ok(`${clean(project.repoName)} is out of the sandbox. Your own project did not change.`);
}

// Beside the attached folders stand links to the files that were copied.
const SHOW_COPIES = 'mkdir -p "$2" && cp -rsf "$1/." "$2/"';
async function takeOff(name, given) {
  await detach(name, given.mounts);
  // Only links and empty folders are left. "--one-file-system" stays out of anything else.
  await sbx.script(name, 'rm -rf --one-file-system -- "$1"', [given.to], { root: true, allowFail: true });
}

// Lets a sandbox read a file or folder of the person. "answer" is the path that Claude asked for, if it did.
export async function giveFiles(name, input, asked) {
  const box = readyBox(name);
  const before = box.files?.find((f) => f.from === realPath(input) && f.mounts?.length);
  if (before) await takeOff(name, before);
  const gave = await giveIn(name, box, input, platform, (mounts) => attach(name, mounts));
  if (gave.mounts.length && gave.isCopied) await sbx.script(name, SHOW_COPIES, [copiesOf(gave.as), gave.to], { root: true });
  updateState((s) => {
    const b = s.sandboxes[name];
    b.files = [...(b.files || []).filter((f) => f.from !== gave.from && (!asked || f.asked !== asked)), { asked: asked || null, from: gave.from, as: gave.as, to: gave.to, ...(gave.mounts.length ? { mounts: gave.mounts } : {}), at: new Date().toISOString() }].slice(-200);
    if (asked) b.keptFiles = (b.keptFiles || []).filter((k) => k.asked !== asked);
  });
  await answer(name);
  for (const { why, files } of gave.left) ui.note(`Left out, because they ${why}: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}`);
  if (gave.isNamesOnly) ui.warn('There are too many files to look in all of them for keys. For some, only the name was checked.');
  ui.ok(`Claude can read ${gave.shown} now (${plural(gave.count, 'file')}, ${gave.size}). It can't change your files.`);
}

// Claude can't read it any more. What it already read, it knows.
export async function takeFilesBack(name, as) {
  const given = readyBox(name).files?.find((f) => f.as === as);
  if (!given || !canTakeBack(given)) throw new UserError(`${name} has nothing like that to take back.`, { next: `See what it can read: sandbox permissions ${name}` });
  if (given.mounts?.length) await takeOff(name, given);
  takeBack(name, given.as);
  updateState((s) => {
    s.sandboxes[name].files = s.sandboxes[name].files.filter((f) => f.as !== as);
    settle(s.sandboxes[name], given.asked);
  });
  await answer(name);
  ui.ok(`Claude can't read ${nameOf(given.from)} any more.`);
}

export async function stopAdding(name, asked) {
  updateState((s) => {
    s.sandboxes[name].adds = (s.sandboxes[name].adds || []).filter((a) => a.asked !== asked);
    settle(s.sandboxes[name], asked);
  });
  await answer(name);
  ui.ok('Claude can\'t add files there any more. What it added stays.');
}

export async function keepFile(name, asked) {
  const box = readyBox(name);
  const kind = kindOf(asked);
  const place = kind === 'project' ? findProject(asked.slice(8), box) : kind === 'file' ? lookUp(asked, box) : kind === 'add' ? lookUp(asked.slice(4), box) : '';
  const isGone = kind !== 'app' && kind !== 'change' && !(place && fs.existsSync(place));
  const isPlain = kind === 'project' && !isGone && !(await isGitProject(place));
  updateState((s) => {
    const b = s.sandboxes[name];
    b.keptFiles = [...(b.keptFiles || []).filter((k) => k.asked !== asked), { asked, at: new Date().toISOString(), isGone, ...(isPlain ? { isPlain } : {}) }].slice(-200);
  });
  await answer(name);
  ui.ok(kind === 'app' ? 'It stays closed.' : kind === 'change' ? `Claude can't send anything to ${clean(asked.slice(7))}.` : isGone || isPlain ? 'Claude knows now that it is not there.' : 'Claude does not get it, and goes on without it.');
}

// A path as people type it, or as a terminal writes it when a file is dragged in.
export function typedPath(typed) {
  const text = typed.trim();
  const bare = /^(['"]).*\1$/.test(text) ? text.slice(1, -1) : process.platform === 'win32' ? text : text.replace(/\\(.)/g, '$1');
  return path.resolve(bare === '~' || bare.startsWith('~/') ? path.join(os.homedir(), bare.slice(1)) : bare);
}

async function pickOne(kind) {
  const picked = await platform[kind === 'folder' ? 'pickFolder' : 'pickFile']('Claude in the sandbox can read everything in what you choose. It cannot change it.', null);
  if (!picked) throw new Cancelled('Nothing was chosen, so nothing was given.');
  return picked;
}

export async function give(args, options) {
  const name = await chooseSandbox(args[0], 'Give a file to which sandbox?');
  const asked = options.answer;
  if (options.project) {
    if (options.back) return takeProjectBack(name, options.back);
    const folder = args[1] ? path.resolve(args[1]) : await pickOne('folder');
    // Claude may be waiting for this one right now.
    const box = readyBox(name);
    const wanted = (await reach(name)).askedFiles.find((f) => f.kind === 'project' && realPath(findProject(f.asked.slice(8), box) || '/') === realPath(folder));
    return void (await giveProject(name, folder, wanted?.asked));
  }
  if (options.back) {
    if (kindOf(options.back) === 'add') return stopAdding(name, options.back);
    if (kindOf(options.back) !== 'app') return takeFilesBack(name, options.back);
    await closeApp(name, options.back);
    return ui.ok('The app is closed for your browser.');
  }
  if (options.no) {
    if (!asked) throw new UserError('Say which request you mean, with --answer.', { code: 2 });
    return keepFile(name, asked);
  }
  if (asked && !args[1] && !options.pick) return giveAsked(name, asked);
  await giveFiles(name, args[1] ? path.resolve(args[1]) : await pickOne(options.pick), asked);
}

// Shows the list, takes one choice, and shows the new list, until the person presses Enter.
export async function changePermissions(name, back = 'finish') {
  for (;;) {
    const r = await reach(name);
    const asked = r.blocked.slice(0, 6);
    show(r);
    const work = await ui.choose(
      'What would you like to change?',
      [
        ...asked.flatMap((b) => [
          ...(b.isOpen ? [] : [{ label: `Open ${b.host} for downloads`, value: () => openSite(name, b.host) }]),
          ...(b.change ? [{ label: `Let Claude read and change things on ${b.host}`, value: () => giveAsked(name, `change:${b.host}`) }] : []),
        ]),
        ...(asked.length
          ? [{
              label: asked.length === 1 ? (asked[0].isOpen ? `Only read on ${asked[0].host}, as now` : `Keep ${asked[0].host} closed`) : asked.some((b) => b.isOpen) ? `No to all ${asked.length}` : `Keep all ${asked.length} closed`,
              value: async () => {
                for (const b of asked) await (b.isOpen ? keepFile(name, `change:${b.host}`) : closeSite(name, b.host));
              },
            }]
          : []),
        ...r.askedFiles.slice(0, 4).flatMap((f) => [
          ...(f.canGive ? [{ label: f.kind === 'project' ? `Give Claude a copy of ${f.shown}` : f.kind === 'app' ? `Open ${f.shown} in your browser` : f.kind === 'add' ? `Let Claude add files to ${f.shown}` : `Let Claude read ${f.shown}`, value: () => giveAsked(name, f.asked) }] : []),
          { label: f.kind === 'app' ? `Keep ${f.shown} closed` : `Keep ${f.shown} to yourself`, value: () => keepFile(name, f.asked) },
        ]),
        {
          label: 'Open another website',
          value: async () => {
            const typed = await ui.ask('Website name, for example pypi.org: ');
            if (typed) await openSite(name, typed);
          },
        },
        {
          label: 'Let Claude read a file or folder',
          value: async () => {
            const typed = await ui.ask('Its path (you can drag it into this window): ');
            if (typed) await giveFiles(name, typedPath(typed));
          },
        },
        {
          label: 'Give Claude a copy of another project',
          value: async () => {
            const typed = await ui.ask('Its folder (you can drag it into this window): ');
            if (typed) await giveProject(name, typedPath(typed));
          },
        },
        ...r.projects.filter((p) => p.as).map((p) => ({ label: `Take out ${p.name}`, value: () => takeProjectBack(name, p.as) })),
        ...r.files.filter((f) => f.canClose).slice(-6).map((f) => ({ label: f.canAdd ? `No more files in ${f.shown}` : `Take back ${f.shown}`, value: () => (f.canAdd ? stopAdding(name, f.as) : takeFilesBack(name, f.as)) })),
        ...r.open.filter((s) => s.canClose).map((s) => ({ label: `Close ${s.host}`, value: () => closeSite(name, s.host) })),
        ...r.refused.slice(-6).map((host) => ({ label: `Open ${host} after all`, value: () => openSite(name, host) })),
      ],
      { back },
    );
    if (!work) return;
    try {
      await work();
    } catch (error) {
      if (!(error instanceof UserError) || error instanceof Cancelled) throw error;
      ui.problem(error);
    }
  }
}

export async function permissions(args, options) {
  const name = await chooseSandbox(args[0], 'Permissions for which sandbox?');
  if (options.json) {
    const r = await reach(name);
    return ui.write(`${JSON.stringify({ ...r, markdown: table(r) }, null, 2)}\n`);
  }
  if (!ui.interactive) return show(await reach(name));
  await changePermissions(name);
}

export async function allow(args, options) {
  if (args.length < 2) {
    if (ui.interactive && !options.upload) return permissions(args, {});
    throw new UserError('Name the sandbox and one website.', { next: 'Example: sandbox allow my-app-k3fz pypi.org', code: 2 });
  }
  await openSite(await chooseSandbox(args[0]), args[1], options);
  if (!options.upload && !options.inside) ui.note('If it still fails, the site may need uploads (for example Git over https). Add --upload only if you trust the site with your code.');
}

export async function block(args) {
  if (args.length !== 2) throw new UserError('Name the sandbox and one website.', { next: 'Example: sandbox block my-app-k3fz pypi.org', code: 2 });
  await closeSite(await chooseSandbox(args[0]), args[1]);
}
