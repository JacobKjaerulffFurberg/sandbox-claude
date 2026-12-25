// How work leaves a sandbox: look at it, push it to its own branch, open a pull request. All of it runs on the person's
// computer, so no GitHub login ever enters the VM. Everything that comes from the sandbox is untrusted: it is shown and
// pushed, but never checked out, built or run here. The exact commits that were shown are the ones that are pushed.
import path from 'node:path';
import * as sbx from './sbx.mjs';
import { agent } from './agents/index.mjs';
import { run } from './proc.mjs';
import { getTools, readJson, tool, writeJson } from './config.mjs';
import { busyWith } from './pick.mjs';
import { branchProblem, git, gitList, gitOk, gitText, quote, serverPage, stripCredentials } from './git.mjs';
import { loadState, updateState } from './state.mjs';
import { basesOf, loose, NOBODY, ownChecks, projectsOf, saveProject } from './projects.mjs';
import { unsentWork } from './work.mjs';
import { canHideCode, looksSecret, riskOf } from './risky.mjs';
import { clean, cleanBlock, plural } from './text.mjs';
import { platform } from '../platform/index.mjs';

export const DIFF = ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=none', '--no-renames'];
const SHOWN = { file: 20000, all: 60000 }; // signs of the changes themselves, for the panel
const ALONE = process.stdin.isTTY ? {} : { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }; // nobody could type a password

// Not "refs/remotes/sandbox-NAME": Docker Sandboxes empties that one each time the sandbox stops.
const refsOf = (name) => `refs/sandbox/work/${name}/`;
const fetchOnce = (name, project) =>
  git(project.stagingPath, [
    '-c', 'transfer.fsckObjects=true', 'fetch', '--quiet', '--prune', '--no-tags', '--no-recurse-submodules',
    '--upload-pack', `${quote(tool('sbx'))} exec --no-progress -i ${name} git-upload-pack`, project.vmPath, `+refs/heads/*:${refsOf(name)}*`,
  ], { timeout: 300000 });
// The panel may be getting the same work at this moment. Then one of the two finds the branches changed, and tries again.
const fetchWork = (name, project) => fetchOnce(name, project).catch(() => fetchOnce(name, project));

// The branches with new commits that were not sent yet. One that is part of another is left out.
async function newWork(name, project) {
  const cwd = project.stagingPath;
  const isIn = (one, other) => gitOk(cwd, ['merge-base', '--is-ancestor', one, other]);
  const isOld = async (tip) => (await Promise.all(basesOf(project).map((base) => isIn(tip, base)))).some(Boolean);
  const refs = (await gitText(cwd, ['for-each-ref', '--format=%(refname) %(objectname)', refsOf(name)])).split('\n').filter(Boolean).map((l) => l.split(' '));
  const own = await Promise.all(refs.map(async ([ref, tip]) => ref !== `${refsOf(name)}HEAD` && !(await isOld(tip))));
  const all = refs
    .filter((_, i) => own[i])
    .map(([ref, tip]) => ({ name: ref.slice(refsOf(name).length), tip }))
    // Of two names for the same commit, the one that Claude chose says more.
    .sort((a, b) => (a.name === project.branch) - (b.name === project.branch));
  const fresh = [];
  for (const one of all.filter((b) => !project.sentCommits?.includes(b.tip))) {
    let isPart = fresh.some((other) => other.tip === one.tip);
    for (const other of all) if (!isPart && other.tip !== one.tip) isPart = await isIn(one.tip, other.tip);
    if (!isPart) fresh.push(one);
  }
  return { fresh, hasSent: all.length > 0 };
}

// The project may have been connected to a server after the sandbox was made.
async function originOf(name, project) {
  if (project.origin) return project.origin;
  const url = await gitText(project.repoPath, ['remote', 'get-url', 'origin'], { allowFail: true }).catch(() => '');
  if (!url) return null;
  const origin = stripCredentials(url);
  await git(project.stagingPath, ['remote', 'add', 'origin', origin], { allowFail: true });
  saveProject(name, project.as, { origin });
  return origin;
}

// Where the work of a project goes: a branch on its server and a pull request from there. Without a server, a branch in the
// project on this computer.
async function goalOf(name, project) {
  const origin = await originOf(name, project);
  if (!origin) return { kind: 'project', where: project.repoPath };
  const asked = await git(project.stagingPath, ['ls-remote', '--symref', 'origin', 'HEAD', `refs/heads/${project.baseBranch}`], { timeout: 60000, env: ALONE, allowFail: true });
  if (asked.code !== 0) return { kind: 'server', where: origin, problem: `The server does not answer, or does not let you in: ${clean(asked.stderr.trim().split('\n')[0]).slice(0, 200)}` };
  const main = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(asked.stdout)?.[1] ?? null;
  // A branch that is only on this computer can't be what a pull request goes to.
  const isThere = asked.stdout.split('\n').some((l) => l.endsWith(`\trefs/heads/${project.baseBranch}`));
  return { kind: 'server', where: origin, main, base: isThere || !main ? project.baseBranch : main };
}

const hunks = (text) => text.slice(text.search(/^@@ /m)).trimEnd();
async function lookAt(project, work) {
  const cwd = project.stagingPath;
  // Work that was sent before was seen before, and the person's own commits are not work from here. So it starts at the last
  // of those.
  let [start, least] = [project.baseCommit, Infinity];
  for (const known of [...basesOf(project), ...(project.sentCommits || [])]) {
    if (!(await gitOk(cwd, ['merge-base', '--is-ancestor', known, work.tip]))) continue;
    const count = Number(await gitText(cwd, ['rev-list', '--count', `${known}..${work.tip}`]));
    if (count < least) [start, least] = [known, count];
  }
  const range = `${start}..${work.tip}`;
  const [commits, numbers, log, raw, patch, body, authors] = await Promise.all([
    gitList(cwd, ['log', '-z', '--no-show-signature', '--format=%h  %s', range]),
    gitList(cwd, ['diff', ...DIFF, '--numstat', '-z', range]),
    // Also look at files that were added and removed again: those commits are pushed too.
    gitList(cwd, ['log', '-z', '--no-show-signature', '--no-renames', '--format=', '--name-only', range]),
    gitText(cwd, ['diff', ...DIFF, '--raw', range]),
    git(cwd, ['diff', ...DIFF, '--patch', range]),
    gitText(cwd, ['log', '-1', '--no-show-signature', '--format=%b', work.tip]),
    gitList(cwd, ['log', '-z', '--no-show-signature', '--format=%ae', range]),
  ]);
  const touched = [...new Set(log.map((f) => f.replace(/^\n/, '')))].filter(Boolean);
  const parts = cleanBlock(patch.stdout).split(/^(?=diff --git )/m).filter(Boolean);
  let room = SHOWN.all;
  const files = numbers.map((entry, i) => {
    const [added, removed, ...name] = entry.split('\t');
    const file = name.join('\t');
    const isText = added !== '-';
    const text = isText && parts.length === numbers.length ? hunks(parts[i]) : '';
    const fits = text.startsWith('@@') && text.length <= SHOWN.file && text.length <= room;
    if (fits) room -= text.length;
    return { file: clean(file), added: isText ? Number(added) : null, removed: isText ? Number(removed) : null, canHide: !isText && canHideCode(file), diff: fits ? text : null };
  });
  const links = raw.split('\n').filter((l) => /^:\d+ (?:120000|160000) /.test(l)).map((l) => l.split('\t').at(-1));
  return {
    start,
    isNameless: authors.includes(NOBODY.email),
    commits: commits.map(clean),
    text: commits.length === 1 ? cleanBlock(body) : '',
    files,
    checks: [
      ...touched.filter(looksSecret).map((f) => ({ file: clean(f), why: 'may hold secrets' })),
      ...touched.filter(riskOf).map((f) => ({ file: clean(f), why: riskOf(f) })),
      ...links.map((f) => ({ file: clean(f), why: 'is a link or submodule that points somewhere else' })),
      ...files.filter((f) => f.canHide).map(({ file }) => ({ file, why: 'is not text, so its changes can not be shown' })),
    ],
  };
}

// What Claude wrote about its work with "ask-to-send": a title, the whole change, and what changed in each project.
// Words from before the last time that work was sent ($1, in seconds) are about that work.
const PULL = 'cd "$HOME/.sandbox-pull-request" 2>/dev/null || exit 0; [ "$(stat -c %Y title 2>/dev/null || echo 0)" -ge "$1" ] || exit 0; head -c 500 title; printf "\\0"; head -c 12000 text; printf "\\0"; head -c 8000 projects 2>/dev/null; true';
const wordsOf = async (name, box) => (await sbx.script(name, PULL, [String(Math.ceil((box.sentAt || 0) / 1000))], { allowFail: true })).stdout;
function textAbout(words) {
  const [title = '', text = '', projects = ''] = words.split('\0');
  return { title: clean(title.trim().replace(/\s+/g, ' ')).slice(0, 120), text: cleanBlock(text).trim().slice(0, 6000), about: new Map(projects.split('\n').filter((l) => l.includes(':')).map((l) => [loose(l.slice(0, l.indexOf(':'))), clean(l.slice(l.indexOf(':') + 1).trim()).slice(0, 400)])) };
}
// "@name" would send a message to someone, so it gets an invisible sign in it.
const calm = (text) => text.replace(/@(?=\w)/g, '@\u200b');

// Brings everything about the work out of the sandbox: the commits, what is not committed, and Claude's words about it. The
// panel does this as soon as Claude is done, because the sandbox goes to sleep soon after, and waking it takes seconds.
const notes = (box) => path.join(box.stagingPath, '.git', 'sandbox-work.json'); // the sandbox can read this, not write it
export async function gather(name, box, { timeout, all = false } = {}) {
  const [pending, words] = await Promise.all([unsentWork(name, box, timeout), wordsOf(name, box), ...(all ? projectsOf(box).map((p) => fetchWork(name, p)) : [])]);
  if (!all) {
    // While Claude is at work, there will be more soon.
    if (!pending.ahead || busyWith(box)) return { pending, words };
    await Promise.all(projectsOf(box).filter((p) => pending.projects.some((one) => one.as === p.as && one.ahead)).map((p) => fetchWork(name, p)));
  }
  writeJson(notes(box), { at: Date.now(), pending, words });
  return { pending, words };
}
// The same from before, if the sandbox slept since then: nothing in there can have changed.
async function gathered(name, box) {
  const last = readJson(notes(box), null);
  if (!last || last.at < Math.max(box.endedAt || 0, box.sentAt || 0) || busyWith(box)) return null;
  const now = (await sbx.list()).find((s) => s.name === name);
  return now?.status === 'stopped' && Date.parse(now.last_used_at) <= last.at + 1000 ? last : null;
}

// Everything new in a sandbox, one item for each branch, and what is not committed. "branch" is a name that the person chose.
export async function review(name, box, { branch } = {}) {
  updateState((s) => (s.sandboxes[name].reviewedAt = new Date().toISOString()));
  const { pending, words } = (await gathered(name, box)) ?? (await gather(name, box, { all: true })); // also starts the sandbox
  const said = textAbout(words);
  let hasSent = false;
  const items = (await Promise.all(projectsOf(box).map(async (project) => {
    const work = await newWork(name, project);
    hasSent ||= work.hasSent;
    if (!work.fresh.length) return [];
    const [goal, skipped] = await Promise.all([goalOf(name, project), ownChecks(project.repoPath).catch(() => [])]);
    return Promise.all(work.fresh.map(async (one) => {
      // The sandbox chose this name. With "claude/" (agent.branches) in front it can't be a branch that others use, such as "staging".
      const target = branch || (one.name.startsWith(agent.branches) ? one.name : `${agent.branches}${one.name}`);
      const why = await branchProblem(target, goal.main ?? null);
      const isRewritten = !(await Promise.all(basesOf(project).map((base) => gitOk(project.stagingPath, ['merge-base', '--is-ancestor', base, one.tip])))).some(Boolean);
      const seen = isRewritten ? { commits: [], text: '', files: [], checks: [] } : await lookAt(project, one);
      const first = seen.commits.at(-1)?.replace(/^\S+\s+/, '');
      const list = seen.commits.length > 1 ? seen.commits.toReversed().slice(0, 40).map((c) => `- ${c.replace(/^\S+\s+/, '')}`).join('\n') : '';
      return {
        ...seen,
        id: `${project.as}:${one.name}`,
        as: project.as,
        project: clean(project.repoName),
        from: clean(one.name),
        branch: clean(target),
        target,
        tip: one.tip,
        goal: { kind: goal.kind, where: clean(goal.where), base: goal.base ? clean(goal.base) : null },
        isUpdate: Boolean([...(project.sentBranches || []), project.sentBranch].includes(target)),
        baseToo: goal.kind === 'server' && !project.basePushed,
        title: calm(said.title || (first || 'Work from a sandbox').slice(0, 120)),
        text: calm(said.text || seen.text),
        about: calm([project.repoName, project.as, project.vmPath.split('/').at(-1)].map((one) => said.about.get(loose(one))).find(Boolean) ?? ''),
        list,
        skipped,
        problem: goal.problem
          ? { what: goal.problem, next: `Try it in a terminal, where you can sign in: sandbox send ${name}` }
          : isRewritten
            ? { what: 'This branch does not build on your original commit: its history was rewritten in the sandbox.', next: `Ask Claude to put the work in new commits on top of ${project.baseCommit.slice(0, 9)}.` }
            : why
              ? { what: `"${clean(target)}" can't be used: ${why}`, next: `Choose another name: sandbox send ${name} --branch my-feature` }
              : null,
      };
    }));
  }))).flat();
  const left = pending.projects.filter((p) => p.dirty || p.stash).map((p) => `${clean(p.repoName)}: ${[p.dirty && plural(p.dirty, 'uncommitted file'), p.stash && plural(p.stash, 'stash', 'stashes')].filter(Boolean).join(' and ')}`);
  // What the pull request says: its own change first, and then the whole change that it is a part of.
  const body = ({ about, text, list }) => (items.length > 1 && about ? [about, text && `**The whole change, in ${items.length} projects**\n\n${text}`] : [text || about || list]).filter(Boolean).join('\n\n');
  updateState((s) => (s.sandboxes[name].review = items.map((item) => ({ as: item.as, target: item.target, tip: item.tip, goal: item.goal, title: item.title, text: body(item), canSend: !item.problem }))));
  return { items, left, hasSent };
}

async function pushOne(name, box, item, kind) {
  const project = projectsOf(box).find((p) => p.as === item.as);
  if (kind === 'project') {
    // Only a new branch in the project. No file there changes, and nothing is switched.
    const out = `refs/sandbox/out/${item.target}`;
    await git(project.stagingPath, ['update-ref', out, item.tip]);
    return git(project.repoPath, ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', project.stagingPath, `${out}:refs/heads/${item.target}`], { allowFail: true, timeout: 300000 });
  }
  return git(project.stagingPath, ['push', '--no-verify', '--no-follow-tags', '--recurse-submodules=no', 'origin', `${item.tip}:refs/heads/${item.target}`], { allowFail: true, timeout: 600000, env: ALONE });
}

function whyRefused(name, item, stderr) {
  const text = cleanBlock(stderr).trim();
  const next = /shallow update not allowed/.test(text)
    ? 'Push your own latest commit first, then try again.'
    : /non-fast-forward|fetch first|rejected|checked out/.test(text)
      ? `That branch already has other work. Use a new name: sandbox send ${name} --branch ${item.target}-2`
      : `Check that you can push to this project from this computer. In a terminal, you can also sign in: sandbox send ${name}`;
  return { what: text.split('\n').slice(-6).join('\n') || 'No reason was given.', next };
}

const SIGN = 'Made by Claude Code in a sandbox. Please review before running or merging.';
const signedIn = new Map();
const canUseGh = (host) => {
  const gh = getTools().gh;
  if (!signedIn.has(host)) signedIn.set(host, gh ? run(gh, ['auth', 'status', '--hostname', host], { allowFail: true }).then((r) => r.code === 0) : Promise.resolve(false));
  return signedIn.get(host);
};
// Where the person can make a pull request from a branch themselves.
function pullPage(project, item) {
  const url = serverPage(project.origin)?.newPull(item.goal.base, item.target, item.title, [item.text, SIGN].filter(Boolean).join('\n\n').slice(0, 1500));
  return url ? { url } : {};
}
// A draft pull request with the "gh" program, if the person signed in to it. If not, the page to make one, filled in.
async function openPull(box, item) {
  const page = serverPage(projectsOf(box).find((p) => p.as === item.as).origin);
  if (!page) return {};
  const text = [item.text, SIGN].filter(Boolean).join('\n\n');
  const url = page.newPull(item.goal.base, item.target, item.title, text.slice(0, 1500));
  if (page.kind !== 'github' || !(await canUseGh(page.host))) return { url, canSignIn: page.kind === 'github' };
  const gh = getTools().gh;
  const repo = page.host === 'github.com' ? page.slug : `${page.host}/${page.slug}`;
  const cwd = box.stagingPath;
  const made = await run(gh, ['pr', 'create', '--draft', '--repo', repo, '--head', item.target, '--base', item.goal.base, '--title', item.title, '--body', text], { allowFail: true, cwd });
  // It says so if there is one already, with its address.
  const link = /https:\/\/\S+\/pull\/\d+/.exec(`${made.stdout}\n${made.stderr}`)?.[0];
  return link ? { url: link, isMade: true, isNew: made.code === 0, repo, text } : { url, ghProblem: clean(made.stderr.trim()).slice(0, 300) };
}

// Sends what was reviewed, and nothing else: "tips" are the commits that the person saw. "way" is for projects with a server:
// "pull" for a pull request, "push" for only the branch there, "save" for a branch in the project on this computer.
export const WAYS = ['pull', 'push', 'save'];
export async function deliver(name, tips, way = 'pull') {
  const box = loadState().sandboxes[name];
  const chosen = (box.review || []).filter((item) => tips.includes(item.tip) && item.canSend);
  const results = await Promise.all(chosen.map(async (item) => {
    const project = projectsOf(box).find((p) => p.as === item.as);
    const kind = way === 'save' ? 'project' : item.goal.kind;
    const shown = { project: clean(project.repoName), branch: clean(item.target), kind, ...(kind !== item.goal.kind ? { canPush: true } : {}) };
    const pushed = await pushOne(name, box, item, kind);
    if (pushed.code !== 0) return { ...shown, problem: whyRefused(name, item, pushed.stderr) };
    updateState((s) => {
      const p = item.as ? s.sandboxes[name].projects.find((one) => one.as === item.as) : s.sandboxes[name];
      p.sentCommits = [...new Set([...(p.sentCommits || []), item.tip])];
      if (kind !== item.goal.kind) return; // the server does not have it yet
      p.sentBranches = [...new Set([...(p.sentBranches || []), item.target])];
      p.sentBranch = item.target;
    });
    if (kind === 'server' && way === 'push') return { ...shown, isPushed: true, ...pullPage(project, item) };
    return { ...shown, ...(kind === 'server' ? await openPull(box, item) : {}) };
  }));
  // Pull requests that belong together say so.
  const made = results.filter((r) => r.isMade);
  if (made.length > 1) {
    await Promise.all(made.filter((r) => r.isNew).map((r) => {
      const others = made.filter((o) => o !== r).map((o) => `- ${o.url}`).join('\n');
      return run(getTools().gh, ['pr', 'edit', r.url, '--body', `${r.text}\n\nGoes together with:\n${others}`], { allowFail: true, cwd: box.stagingPath });
    }));
  }
  // Claude's words were about this work, so the next work doesn't get them. The sandbox may sleep, and is not woken for it.
  if (results.some((r) => !r.problem)) updateState((s) => void (s.sandboxes[name].sentAt = Date.now()));
  return results.map(({ repo, text, ...result }) => result);
}

export const openPages = (urls) => Promise.all(urls.map((url) => platform.openPage(url).catch(() => {})));
