// The Git projects in one sandbox: the one it was made for, and more that the person added later, such as the API behind an
// app. Each is a copy of its own, with its own branch. Nothing in the real projects changes.
// Copies are made in two steps: a clean clone on this computer, in the folder that the sandbox can read, and from there one
// in the sandbox, where Claude works. So links, uncommitted files and the settings of the real project stay out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as sbx from './sbx.mjs';
import { tool } from './config.mjs';
import { git, gitList, gitOk, gitText, quote, stripCredentials, withoutOwnFilters } from './git.mjs';
import { getProfile } from './profiles.mjs';
import { loadState, settle, stagingPath, updateState } from './state.mjs';
import { holdsLogin, looksSecret, mayHoldLogin } from './risky.mjs';
import { clean, plural } from './text.mjs';
import { UserError, notGit } from './errors.mjs';
import { realPath } from './paths.mjs';
import { tilde } from './self.mjs';

const COPIES = '.projects'; // in the folder that the sandbox can read
const INSIDE = `/run/sandbox/source/${COPIES}`; // the same folder, as the sandbox sees it

// The name that commits get when Git on this computer doesn't know who the person is.
export const NOBODY = { name: 'Claude (sandbox)', email: 'sandbox@localhost.invalid' };
// Commits from the sandbox have the person's own name, as when they work with Claude outside of it. Claude adds itself below.
export async function authorOf(repoPath) {
  const [name, email] = await Promise.all(['user.name', 'user.email'].map((key) => gitText(repoPath, ['config', '--get', key], { allowFail: true })));
  return name && clean(name) === name && !/^-|[<>]/.test(name) && /^[^\s<>@-][^\s<>@]*@[^\s<>@]+$/.test(email) ? { name, email } : NOBODY;
}

// The person's own checks before a commit or a push, such as a search for passwords. They never run on work from a sandbox:
// a sandbox could change what they do. So the review says it.
export async function ownChecks(repoPath) {
  const [set, common] = await Promise.all([
    gitText(repoPath, ['config', '--type=path', '--get-all', 'core.hooksPath'], { allowFail: true }),
    gitText(repoPath, ['rev-parse', '--git-common-dir']),
  ]);
  const own = set.split('\n').filter((f) => f && f !== '/dev/null').at(-1); // the last one is ours: see git.mjs
  // Husky points at a folder of its own in there, that is always full.
  const folder = own ? path.resolve(repoPath, own.replace(/(\.husky)[\\/]_[\\/]?$/, '$1')) : path.resolve(repoPath, common, 'hooks');
  return ['pre-commit', 'pre-push'].filter((name) => {
    try {
      const file = path.join(folder, name);
      if (process.platform !== 'win32' && !own?.includes('.husky')) fs.accessSync(file, fs.constants.X_OK);
      const text = fs.readFileSync(file, 'utf8');
      return !/git[- ]lfs/.test(text) || text.split('\n').filter((l) => l.trim() && !l.startsWith('#')).length > 3; // Git LFS puts one there itself
    } catch {
      return false;
    }
  });
}

// Checks a project and collects everything worth telling the person before it is copied.
export async function inspectRepo(input) {
  const folder = path.resolve(input);
  if (!fs.existsSync(folder)) throw new UserError(`This folder does not exist: ${folder}`, { code: 2 });
  const top = await git(folder, ['rev-parse', '--show-toplevel'], { allowFail: true });
  if (top.code !== 0 || !top.stdout.trim()) throw notGit('sandbox create ~/code/my-app');
  const repoPath = realPath(top.stdout.replace(/\r?\n$/, ''));
  if (repoPath === realPath(os.homedir())) throw new UserError('Your whole home folder is a Git project. Choose a smaller project instead.');
  if (!(await gitOk(repoPath, ['rev-parse', '--verify', 'HEAD^{commit}']))) {
    throw new UserError('This project has no commits yet, so there is nothing to copy.', { next: 'Make a first commit, then try again.' });
  }
  const branch = await gitText(repoPath, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFail: true });
  if (!branch) throw new UserError('This project is not on a branch right now.', { next: 'Switch to a branch first, for example: git switch main' });

  const [commit, status, origin, files] = await Promise.all([
    gitText(repoPath, ['rev-parse', 'HEAD']),
    gitList(repoPath, ['status', '--porcelain', '-z', '--untracked-files=normal', '--ignore-submodules=dirty'], { env: await withoutOwnFilters(repoPath) }),
    gitText(repoPath, ['remote', 'get-url', 'origin'], { allowFail: true }),
    gitList(repoPath, ['ls-tree', '-r', '--name-only', '-z', 'HEAD']),
  ]);
  // Settings that were committed with a password or token in them, such as the address of a private package server.
  const settings = files.filter((f) => !looksSecret(f) && mayHoldLogin(f)).slice(0, 50);
  const withLogin = (await Promise.all(settings.map(async (f) => holdsLogin(await gitText(repoPath, ['show', `HEAD:${f}`], { allowFail: true })) && f))).filter(Boolean);
  const author = await authorOf(repoPath);
  const onRemote = origin ? await gitText(repoPath, ['for-each-ref', '--count=1', '--contains', commit, '--format=%(refname)', 'refs/remotes/origin']) : '';
  return {
    repoPath,
    repoName: path.basename(repoPath),
    branch,
    commit,
    uncommitted: status.length,
    origin: origin ? stripCredentials(origin) : null,
    basePushed: Boolean(onRemote),
    secrets: [...files.filter(looksSecret), ...withLogin],
    author,
    submodules: files.includes('.gitmodules'),
    lfs: files.includes('.gitattributes') && /filter=lfs/.test(await gitText(repoPath, ['show', 'HEAD:.gitattributes'])),
  };
}

// The clean copy on this computer. Only the current branch: other branches and tags may hold things you did not mean to share.
export async function copyRepo(repo, target, profile) {
  const depth = profile.history === 'none' ? ['--depth', '1'] : [];
  await git(null, ['clone', '--quiet', '--no-local', '--no-hardlinks', '--single-branch', '--no-tags', '--template=', ...depth, '--branch', repo.branch, '--', repo.repoPath, target], { timeout: 600000 });
  if ((await gitText(target, ['rev-parse', 'HEAD'])) !== repo.commit) throw new Error('Your project changed while it was being copied. Try again.');
  if (repo.origin) await git(target, ['remote', 'set-url', 'origin', repo.origin]);
  else await git(target, ['remote', 'remove', 'origin']);
}

// What we keep of a project, to be able to send its work later.
export const factsOf = (repo) => ({ baseBranch: repo.branch, baseCommit: repo.commit, basePushed: repo.basePushed, origin: repo.origin });

// How many commits a project got since its copy was made. Looked up only now and then: the panel asks every two seconds.
const counted = new Map();
export async function newerCommits({ repoPath, baseBranch, baseCommit }) {
  const key = `${repoPath} ${baseCommit}`;
  const last = counted.get(key);
  if (last && Date.now() - last.at < 15000) return last.count;
  const count = Number(await gitText(repoPath, ['rev-list', '--count', `${baseCommit}..refs/heads/${baseBranch}`], { allowFail: true }).catch(() => 0)) || 0;
  counted.set(key, { at: Date.now(), count });
  return count;
}

// Every commit of the person that the work in a sandbox can start from: the one it was made from, and newer ones since then.
export const basesOf = (project) => [...new Set([project.baseCommit, ...(project.bases || [])])];

const MOVE = `
set -e
cd "$1"
test -z "$(git status --porcelain --untracked-files=normal)"
git switch --quiet --no-track -C "$2" "$3"
test "$(git rev-parse HEAD)" = "$3"
`;
// Brings the person's newest commits into a sandbox, as the branch "computer/main". With "canMove", the project there also
// starts from them. That is only for a project where nothing waits to be sent. What was sent before stays there, as a branch.
// Returns null if there is nothing new, or what came: { repo, count, isMoved }.
export async function catchUp(name, as, { folder = null, canMove = false } = {}) {
  const box = loadState().sandboxes[name];
  const project = projectsOf(box).find((p) => p.as === as);
  const repo = await inspectRepo(folder ?? project.repoPath);
  const isSame = repo.commit === project.baseCommit && repo.branch === project.baseBranch;
  // The person may be looking at the work that came from here.
  if (isSame || project.sentCommits?.includes(repo.commit)) return { repo, count: 0, isMoved: false, isSame: true };
  // Without old commits, Git can't bring the two together.
  const isShort = getProfile(box.profile).history === 'none';
  const count = Number(await gitText(repo.repoPath, ['rev-list', '--count', `${project.baseCommit}..${repo.commit}`], { allowFail: true })) || 0;
  if (isShort && !canMove) return { repo, count, isMoved: false };
  const isThere = basesOf(project).includes(repo.commit);
  if (!isThere || canMove) {
    const ref = `refs/remotes/computer/${repo.branch}`;
    await git(project.stagingPath, ['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', ...(isShort ? ['--depth', '1'] : []), '--', repo.repoPath, `+refs/heads/${repo.branch}:${ref}`], { timeout: 600000 });
    if ((await gitText(project.stagingPath, ['rev-parse', ref])) !== repo.commit) throw new Error('Your project changed while it was being copied. Try again.');
    // A branch that was sent stays what it is, so new work gets another name.
    const taken = [...(project.sentBranches || []), project.sentBranch];
    let branch = project.branch;
    for (let n = 2; taken.includes(branch); n++) branch = `${box.branch.replace(/-\d$/, '')}-${n}`;
    // Not through the folder that the sandbox can read: it sees new files there only after a while.
    await git(project.stagingPath, ['push', '--quiet', '--no-verify', '--no-follow-tags', '--recurse-submodules=no', '--receive-pack', `${quote(tool('sbx'))} exec --no-progress -i ${name} git -c receive.shallowUpdate=true receive-pack`, project.vmPath, `+${ref}:${ref}`], { timeout: 600000 });
    if (canMove) await sbx.script(name, MOVE, [project.vmPath, branch, repo.commit], { timeout: 600000 });
    const bases = [...new Set([repo.commit, ...basesOf(project)])];
    saveProject(name, as, canMove ? { ...factsOf(repo), origin: project.origin ?? repo.origin, branch, bases } : { bases });
  }
  return { repo, count, isMoved: canMove };
}

// All projects of a sandbox. "as" is the folder in the sandbox. The first is the one that it was made for, with "as" empty.
export const projectsOf = (box) => [{ ...box, as: '' }, ...(box.projects || [])];
export const saveProject = (name, as, values) =>
  updateState((s) => Object.assign(as ? s.sandboxes[name].projects.find((p) => p.as === as) : s.sandboxes[name], values));

const isFolder = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;
export const loose = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// The system asks the person before a program looks in these.
const PRIVATE = new Set(['library', 'desktop', 'documents', 'downloads', 'pictures', 'movies', 'music', 'applications', 'public', 'appdata', 'node_modules']);
const foldersIn = (folder) => {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).filter((f) => f.isDirectory() && !f.name.startsWith('.')).map((f) => f.name);
  } catch {
    return [];
  }
};

// Where a project is that Claude asks for. Claude only knows the name that the person used. So this looks beside the projects
// it already has, then beside every other project, and then a little deeper in the home folder. Null if it is nowhere.
export function findProject(asked, box) {
  if (/^~|[\\/]/.test(asked)) {
    const file = asked.startsWith('~') ? path.join(os.homedir(), asked.slice(1)) : path.resolve(box.repoPath, asked);
    if (isFolder(file)) return realPath(file);
    asked = path.basename(asked);
  }
  const parents = (projects) => projects.map((p) => path.dirname(p.repoPath));
  const near = [...new Set([...parents(projectsOf(box)), ...parents(Object.values(loadState().sandboxes).flatMap(projectsOf)), os.homedir()])];
  const isIt = [(name) => name === asked, (name) => loose(name) === loose(asked)];
  const search = (folders) => {
    const seen = folders.map((folder) => [folder, foldersIn(folder)]);
    for (const same of isIt) for (const [folder, names] of seen) {
      const found = names.filter(same).map((name) => path.join(folder, name));
      const best = found.find((one) => fs.existsSync(path.join(one, '.git'))) ?? found[0];
      if (best) return [realPath(best), []];
    }
    return [null, seen.flatMap(([folder, names]) => names.filter((n) => !PRIVATE.has(n.toLowerCase())).map((n) => path.join(folder, n)))];
  };
  if (!loose(asked)) return null;
  let [found] = search(near);
  let folders = [os.homedir()];
  for (let depth = 0; !found && depth < 3 && folders.length; depth++) [found, folders] = search(folders.filter((f) => !fs.existsSync(path.join(f, '.git'))).slice(0, 2000));
  return found;
}

// What the panel says about a project that Claude asks for. It looks again only now and then: this runs every two seconds.
const known = new Map();
export async function describeProject(asked, box) {
  const key = `${box.repoPath} ${asked}`;
  const last = known.get(key);
  if (last && Date.now() - last.at < 15000) return last.said;
  const said = await lookAt(asked, box);
  known.set(key, { at: Date.now(), said });
  return said;
}
async function lookAt(asked, box) {
  const folder = findProject(asked, box);
  if (!folder) return { shown: clean(asked), about: 'There is no such project here', canGive: false };
  const shown = clean(tilde(folder));
  try {
    const repo = await inspectRepo(folder);
    if (projectsOf(box).some((p) => p.repoPath === repo.repoPath)) return { shown, about: 'It is in this sandbox already', canGive: true };
    return {
      shown: clean(tilde(repo.repoPath)),
      about: `Project, a copy of ${clean(repo.branch)}`,
      canGive: true,
      warning: [
        repo.uncommitted ? `${plural(repo.uncommitted, 'file')} that you did not commit ${repo.uncommitted === 1 ? 'stays' : 'stay'} out.` : '',
        repo.secrets.length ? `Claude can read ${repo.secrets.slice(0, 2).map(clean).join(' and ')}${repo.secrets.length > 2 ? ` and ${repo.secrets.length - 2} more` : ''}, which may hold secrets.` : '',
      ].filter(Boolean).join(' ') || undefined,
    };
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    return { shown, about: `Can't be added. ${error.exitCode === 2 ? 'It is not a Git project.' : error.message}`, canGive: false };
  }
}
export const isGitProject = async (folder) => (await git(folder, ['rev-parse', '--verify', 'HEAD^{commit}'], { allowFail: true })).code === 0;

// The folder of the first project has the name of the sandbox. A link with its real name makes "../shop-app" work too.
const MAKE_ROOM = 'set -e; install -d -o agent -g agent "$1"; [ -e "$3" ] || [ -L "$3" ] || ln -s "$2" "$3"';
const CLONE = `
set -e
git clone --quiet --no-hardlinks "$1" "$2"
cd "$2"
git config user.name "$5"
git config user.email "$6"
git switch --quiet --create "$3"
test "$(git rev-parse HEAD)" = "$4"
`;

// Puts a copy of one more project in a sandbox. Returns { as, vmPath, repo, isNew }.
export async function addProject(name, input, asked = null) {
  const box = loadState().sandboxes[name];
  const repo = await inspectRepo(input);
  const there = projectsOf(box).find((p) => p.repoPath === repo.repoPath);
  if (there) return { as: there.as, vmPath: there.vmPath, repo, isNew: false };
  const base = clean(repo.repoName).replace(/^\.+/, '') || 'project';
  const staging = stagingPath(name);
  if (!fs.existsSync(path.join(staging, '.git'))) throw new UserError(`The files of ${name} are gone.`, { next: `Remove it: sandbox remove ${name}` });
  const up = path.posix.dirname(box.vmPath);
  // Takes the name in one step, so that two projects at once never get the same one.
  const as = updateState((s) => {
    const b = s.sandboxes[name];
    const taken = [box.repoName, path.posix.basename(box.vmPath), ...(b.projects || []).map((p) => p.as), ...(b.adding || [])];
    let free = base;
    for (let n = 2; taken.includes(free); n++) free = `${base}-${n}`;
    b.adding = [...(b.adding || []), free];
    return free;
  });
  const target = path.join(staging, COPIES, as);
  const vmPath = path.posix.join(up, as);
  try {
    fs.rmSync(target, { recursive: true, force: true }); // from an attempt that was broken off
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    await copyRepo(repo, target, getProfile(box.profile));
    await sbx.script(name, MAKE_ROOM, [vmPath, box.vmPath, path.posix.join(up, box.repoName)], { root: true });
    await sbx.script(name, CLONE, [`${INSIDE}/${as}`, vmPath, box.branch, repo.commit, repo.author.name, repo.author.email], { timeout: 600000 });
  } catch (error) {
    fs.rmSync(target, { recursive: true, force: true });
    await sbx.script(name, 'rm -rf "$1"', [vmPath], { root: true, allowFail: true });
    updateState((s) => (s.sandboxes[name].adding = s.sandboxes[name].adding.filter((a) => a !== as)));
    throw error;
  }
  updateState((s) => {
    const b = s.sandboxes[name];
    b.adding = b.adding.filter((a) => a !== as);
    b.projects = [...(b.projects || []), { as, repoPath: repo.repoPath, repoName: repo.repoName, stagingPath: target, vmPath, branch: box.branch, ...factsOf(repo), sentCommits: [], asked, at: new Date().toISOString() }];
    remember(s, name);
  });
  return { as, vmPath, repo, isNew: true };
}

// A new sandbox for the same project starts with the same ones, unless the person switches them off.
const remember = (s, name) => (s.together = { ...s.together, [s.sandboxes[name].repoPath]: (s.sandboxes[name].projects || []).map((p) => p.repoPath) });
export const rememberTogether = (repoPath, folders) => updateState((s) => (s.together = { ...s.together, [repoPath]: folders }));
export const usedTogether = (repoPath) => (loadState().together?.[repoPath] || []).filter((folder) => fs.existsSync(path.join(folder, '.git')));

// Takes a project out again. The caller has checked that no work is lost.
export async function dropProject(name, as) {
  const project = loadState().sandboxes[name].projects.find((p) => p.as === as);
  await sbx.script(name, 'rm -rf "$1"', [project.vmPath], { root: true });
  fs.rmSync(path.join(stagingPath(name), COPIES, project.as), { recursive: true, force: true });
  updateState((s) => {
    s.sandboxes[name].projects = s.sandboxes[name].projects.filter((p) => p.as !== as);
    settle(s.sandboxes[name], project.asked);
    remember(s, name);
  });
  return project;
}
