import { run } from './proc.mjs';
import { tool } from './config.mjs';

// Nothing from a repo may start a program on this computer: no hooks, no fsmonitor, no ext:: URLs, and no
// download of missing files, because the repo itself says which program does that.
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', '-c', 'submodule.recurse=false'];
// The last two are for Git on Windows. It would change a path in the sandbox into one on this computer.
const ENV = { GIT_NO_LAZY_FETCH: '1', GIT_LFS_SKIP_SMUDGE: '1', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' };

export const git = (cwd, args, options = {}) =>
  run(tool('git'), [...SAFE, ...(cwd ? ['-C', cwd] : []), ...args], {
    label: `git ${args[0]}`,
    ...options,
    env: { ...ENV, ...options.env },
  });

// For the few settings of Git that are a command line.
export const quote = (text) => `'${text.replaceAll("'", `'\\''`)}'`;
export const gitText = async (cwd, args, options) => (await git(cwd, args, options)).stdout.trim();
export const gitOk = async (cwd, args) => (await git(cwd, args, { allowFail: true })).code === 0;
export const gitList = async (cwd, args, options) => (await git(cwd, args, options)).stdout.split('\0').filter(Boolean);

// A copied project folder brings its own .git/config, and a "filter" in it is a program that "git status" starts.
// Returns the environment that turns those off. Filters from the person's own Git settings are kept.
export async function withoutOwnFilters(cwd) {
  const found = await gitList(cwd, ['config', '--show-scope', '--name-only', '-z', '--get-regexp', '^filter\\.'], { allowFail: true });
  const keys = found.filter((_, i) => i % 2 && ['local', 'worktree'].includes(found[i - 1]));
  const env = { GIT_CONFIG_COUNT: String(keys.length) };
  keys.forEach((key, i) => Object.assign(env, { [`GIT_CONFIG_KEY_${i}`]: key, [`GIT_CONFIG_VALUE_${i}`]: key.endsWith('.required') ? 'false' : '' }));
  return env;
}

// Removes a user name, password or token from a web address. SSH remotes keep "git@": it is a
// login name, not a secret.
export function stripCredentials(url) {
  if (!/^https?:\/\//i.test(url)) return url;
  try {
    const parsed = new URL(url);
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return url.replace(/^(https?:\/\/)[^/@]*@/i, '$1');
  }
}

const PROTECTED = /^(?:main|master|develop|development|trunk|production|prod|head|release|release\/.*|refs\/.*)$/i;

// Returns why a branch may not be pushed to, or null if it is fine.
export async function branchProblem(branch, defaultBranch) {
  if (!branch || /^[-+]/.test(branch)) return 'It is not a valid branch name.';
  // Not "--branch": inside a Git folder that also accepts shortcuts such as @{-1}.
  if (!(await gitOk(null, ['check-ref-format', `refs/heads/${branch}`]))) return 'It is not a valid branch name.';
  if (PROTECTED.test(branch)) return 'It is a protected branch. Sandbox work always goes to its own branch.';
  if (defaultBranch && branch.toLowerCase() === defaultBranch.toLowerCase()) return "It is the project's default branch.";
  return null;
}

// What a server is, from the address of a project there: { kind, host, slug, url, newPull }. "newPull" is the page to make a
// pull request, filled in. Null if we don't know the server. Only GitHub was tried for real.
const SERVERS = [
  ['github', /^(?:https?:\/\/|ssh:\/\/git@|git@)(github\.com|github\.(?!com\b)[\w-]+(?:\.[\w-]+)*)(?:-[\w-]+)?[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i, (url, q) => `${url}/compare/${q.path(q.base)}...${q.path(q.branch)}?${q.of({ quick_pull: 1, title: q.title, body: q.text })}`],
  ['gitlab', /^(?:https?:\/\/|ssh:\/\/git@|git@)(gitlab\.com|(?:[\w-]+\.)*gitlab\.(?!com\b)[\w-]+(?:\.[\w-]+)*)[/:]([\w./-]+?)(?:\.git)?\/?$/i, (url, q) => `${url}/-/merge_requests/new?${q.of({ 'merge_request[source_branch]': q.branch, 'merge_request[target_branch]': q.base, 'merge_request[title]': q.title })}`],
  ['bitbucket', /^(?:https?:\/\/|ssh:\/\/git@|git@)(bitbucket\.org)[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i, (url, q) => `${url}/pull-requests/new?${q.of({ source: q.branch, dest: q.base })}`],
  ['azure', /^https?:\/\/(dev\.azure\.com)\/([\w.%-]+\/[\w.%-]+\/_git\/[\w.%-]+)\/?$/i, (url, q) => `${url}/pullrequestcreate?${q.of({ sourceRef: q.branch, targetRef: q.base })}`],
];
export function serverPage(address) {
  // Azure has its own form for SSH.
  const text = (address || '').replace(/^git@ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/([^/]+)$/i, 'https://dev.azure.com/$1/$2/_git/$3');
  for (const [kind, pattern, page] of SERVERS) {
    const m = pattern.exec(text);
    if (!m) continue;
    const [, host, slug] = m;
    const url = `https://${host.toLowerCase()}/${slug}`;
    const of = (values) => new URLSearchParams(values).toString();
    const inPath = (branch) => branch.split('/').map(encodeURIComponent).join('/');
    return { kind, host: host.toLowerCase(), slug, url, newPull: (base, branch, title, body) => page(url, { base, branch, title, text: body, of, path: inPath }) };
  }
  return null;
}
