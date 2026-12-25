import fs from 'node:fs';
import path from 'node:path';
import { ui } from '../ui.mjs';
import * as sbx from '../sbx.mjs';
import { git } from '../git.mjs';
import { paths, realPath } from '../paths.mjs';
import { getProfile } from '../profiles.mjs';
import { agent } from '../agents/index.mjs';
import { guide } from '../guide.mjs';
import { COMMANDS, answersFor, saveAnswers } from '../ask.mjs';
import { projectRoots } from '../pick.mjs';
import { copyRepo, factsOf, inspectRepo, projectsOf } from '../projects.mjs';
import { cleanLater, giveLater } from '../images.mjs';
import { forgetSandbox, loadState, newName, saveSandbox, stagingPath } from '../state.mjs';
import { clean, plural } from '../text.mjs';
import { Cancelled, UserError } from '../errors.mjs';
import { isStopping, onStop } from '../stop.mjs';
import { platform } from '../../platform/index.mjs';

// Returns true if it said anything.
function explain(repo) {
  if (repo.uncommitted) {
    ui.warn(`${plural(repo.uncommitted, 'file')} with uncommitted changes will be left out. Only committed files are copied.`);
  }
  if (repo.secrets.length) {
    const shown = repo.secrets.slice(0, 5).map(clean).join(', ');
    ui.warn(`Claude will be able to read these files, which may hold secrets: ${shown}${repo.secrets.length > 5 ? ` and ${repo.secrets.length - 5} more` : ''}`);
  }
  if (repo.submodules) ui.note('This project uses Git submodules. Their files are not included.');
  if (repo.lfs) ui.note('This project uses Git LFS. Large files appear as small placeholder files.');
  if (!repo.origin) ui.note('This project is not connected to a server such as GitHub. Work is sent to a new branch in the project on this computer.');
  return Boolean(repo.uncommitted || repo.secrets.length || repo.submodules || repo.lfs || !repo.origin);
}

// The same, for the chat: what is not there, and what may be there by mistake.
export function leftOut(repo) {
  const some = repo.secrets.slice(0, 5).map((file) => `\`${clean(file).replaceAll('`', '')}\``).join(', ');
  return [
    repo.uncommitted ? `${plural(repo.uncommitted, 'file')} in ${clean(repo.repoName)} with changes that you did not commit ${repo.uncommitted === 1 ? 'is' : 'are'} not in the sandbox. Need ${repo.uncommitted === 1 ? 'it' : 'them'}? Commit first. The next new chat brings ${repo.uncommitted === 1 ? 'it' : 'them'} in.` : '',
    repo.secrets.length ? `Claude can read ${some}${repo.secrets.length > 5 ? ` and ${repo.secrets.length - 5} more` : ''}, which may hold secrets, because ${repo.secrets.length === 1 ? 'it is' : 'they are'} in Git.` : '',
  ].filter(Boolean);
}

const INSTALL_NODE = `
export DEBIAN_FRONTEND=noninteractive
for try in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  if apt-get update -qq && apt-get install -y -qq --no-install-recommends -o DPkg::Lock::Timeout=60 nodejs npm; then break; fi
  sleep 2
done
test -x /usr/bin/npm
`;

// Starts that in the background. Until it is ready, "node", "npm" and "npx" are small programs that wait for it.
const NODE_SOON = `
umask 022
for name in node npm npx; do
  cat > /usr/local/bin/$name <<'WAIT'
#!/bin/bash
# Written by sandbox: Node.js may still be on its way. This waits for it.
for _ in $(seq 480); do [ -e /var/lib/sandbox-node ] && break; sleep .5; done
real=/usr/bin/$(basename "$0")
[ -x "$real" ] && exec "$real" "$@"
echo 'Node.js could not be installed. Try: sudo apt-get update && sudo apt-get install -y nodejs npm' >&2
exit 127
WAIT
  chmod 755 /usr/local/bin/$name
done
setsid nohup bash -c "$1"$'\n''touch /var/lib/sandbox-node' sandbox > /var/log/sandbox-node.log 2>&1 < /dev/null &
`;

const PREPARE = `
set -e
test "$(git -C "$WORKSPACE_DIR" rev-parse --show-toplevel)" = "$WORKSPACE_DIR"
cd "$WORKSPACE_DIR"
git config user.name "$3"
git config user.email "$4"
git switch --quiet --create "$1"
test "$(git rev-parse HEAD)" = "$2"
printf '%s' "$WORKSPACE_DIR"
`;

const WRITE_ROOT_FILE = 'umask 022; mkdir -p "$(dirname "$1")" && cat > "$1" && chown root:root "$1" && chmod "$2" "$1" && cat "$1"';

async function writeRootFile(name, file, value, mode = '644') {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const { stdout } = await sbx.script(name, WRITE_ROOT_FILE, [file, mode], { root: true, input: text });
  if (stdout.trim() !== text.trim()) throw new Error(`${path.posix.basename(file)} was not written correctly in the sandbox.`);
}

// What the AI knows about its sandbox, and how it asks for a website or a file. Also run when an older sandbox is opened.
// AGENTS.md is the name that most AI tools look for. Where a tool looks is in its file in agents/.
export async function teach(name, box, profile) {
  const text = guide({ name, repoName: box.repoName, projects: projectsOf(box), hasNode: profile.node });
  await Promise.all([
    writeRootFile(name, '/etc/sandbox/AGENTS.md', text),
    ...agent.files({ name, profile, repoName: box.repoName, guide: text }).map(([file, value]) => writeRootFile(name, file, value)),
    ...Object.entries(COMMANDS).map(([command, program]) => writeRootFile(name, `/usr/local/bin/${command}`, program, '755')),
    saveAnswers(name, answersFor(box, profile)),
  ]);
}

// Docker's setup for the AI tool opens websites by itself, and a new version can open more. What is not on our lists is
// closed again. Returns those websites: the person can still open one, see setKitHost.
export function strangers(opened, profile) {
  const known = new Set([...agent.needs, ...[...profile.deny, ...profile.downloadOnly].map((rule) => rule.host)]);
  return opened.filter((host) => !known.has(host));
}

// Looks at the finished sandbox from the outside. If any wall is missing, creation fails.
export async function checkWalls(name, staging, profile, kitSites = []) {
  // "*.example.org" is tested with a name that it would open.
  const closed = ['example.com', ...profile.deny.map((d) => d.host), ...kitSites.filter((host) => !profile.allow.some((a) => a.host === host)).map((host) => host.replace(/^\*+/, 'any'))];
  const [info, works, ...open] = await Promise.all([sbx.inspect(name), ...[agent.mustReach, ...closed].map((host) => sbx.checkHost(host, name))]);
  const mounts = [...(info.host_mounts || []), ...(info.runtime_mounts || [])];
  const only = mounts.length === 1 && mounts[0].read_only === true && realPath(mounts[0].host_path) === realPath(staging);
  if (!only) throw new Error('The sandbox can see folders it should not see.');
  if ((info.mcp_servers || []).length) throw new Error('The sandbox is connected to MCP servers on this computer.');
  if (open[0]) throw new Error('The sandbox can reach websites that are not on its list.');
  closed.forEach((host, i) => {
    if (open[i]) throw new Error(`The sandbox can still reach ${host}.`);
  });
  if (!works) throw new Error(`The sandbox cannot reach ${agent.name}.`);
}

async function undo(name) {
  const problems = [];
  const exists = await sbx.list().then((all) => all.some((s) => s.name === name)).catch(() => true);
  if (exists) await sbx.remove(name).catch((e) => problems.push(e.message));
  try {
    fs.rmSync(stagingPath(name), { recursive: true, force: true });
  } catch (e) {
    problems.push(e.message);
  }
  if (problems.length) ui.warn(`Cleaning up was not complete. Remove it with: sandbox remove ${name}`);
  else forgetSandbox(name);
}

// "isQuick": for a chat. Node.js is then installed while Claude already works.
export async function createSandbox(input, { profileName = 'web', quiet = false, isQuick = false, name = null } = {}) {
  const profile = getProfile(profileName);
  const repo = await inspectRepo(input);
  const from = repo.repoPath;
  // Claude Desktop can give each chat a Git worktree. Those all belong to one project, and share its branches.
  repo.repoPath = (await projectRoots(from)).at(-1) ?? from;
  repo.repoName = path.basename(repo.repoPath);
  await sbx.requireSafeSetup();

  if (!quiet) {
    ui.line(ui.bold(`New ${profile.name} sandbox for ${clean(repo.repoName)}`));
    ui.para(profile.summary);
    ui.line();
    if (explain(repo)) ui.line();
  }

  const { usedNames } = loadState();
  if (name && usedNames.includes(name)) throw new Error(`The name ${name} was already used.`);
  name ??= newName(repo.repoName, usedNames);
  const staging = stagingPath(name);
  const branch = `${agent.branches}${name}`;
  let cleaning = null;
  const cleanUp = () => (cleaning ??= undo(name));
  const finished = onStop(cleanUp);

  const sites = [...profile.allow, ...profile.downloadOnly.map((d) => ({ ...d, access: 'read' }))].map(({ host, access }) => ({ host, access }));
  const warnings = [];
  let kitSites = [];
  const step = quiet ? async (_, work) => work() : ui.steps(profile.node ? 6 : 5);
  try {
    saveSandbox(name, { status: 'creating', repoPath: repo.repoPath, repoName: repo.repoName, createdAt: new Date().toISOString() });

    await step('Copy your committed files', async () => {
      fs.mkdirSync(paths.repos, { recursive: true, mode: 0o700 });
      await copyRepo({ ...repo, repoPath: from }, staging, profile);
    });

    await step('Start a sealed-off Linux machine', () => sbx.create({ name, source: staging, deny: profile.deny }));

    await step('Set which websites it can reach', async () => {
      kitSites = strangers(sbx.openedByKit(await sbx.policyRules(name), name), profile);
      const wanted = new Map(profile.allow.map((rule) => [rule.host, rule.access]));
      for (const host of kitSites) await sbx.setKitHost(name, host, wanted.get(host) ?? null);
      for (const rule of profile.downloadOnly) await sbx.blockUploads(name, rule.host);
      for (const [host, access] of wanted) if (!kitSites.includes(host)) await sbx.allowHost(name, host, access);
    });

    if (profile.node) {
      await step('Install Node.js', async () => {
        const result = await sbx.script(name, isQuick ? NODE_SOON : INSTALL_NODE, isQuick ? [INSTALL_NODE] : [], { root: true, allowFail: true, timeout: 240000 });
        if (result.code !== 0) warnings.push('Node.js could not be installed. The sandbox works without it; Claude can try again inside.');
      });
    }

    const vmPath = await step(`Set up ${agent.name} inside it`, async () => {
      const found = (await sbx.script(name, PREPARE, [branch, repo.commit, repo.author.name, repo.author.email])).stdout.split('\n').at(-1);
      if (!path.posix.isAbsolute(found.replace(/^[A-Za-z]:/, ''))) throw new Error('The project folder in the sandbox was not found.');
      await teach(name, { repoName: repo.repoName, vmPath: found, sites }, profile);
      return found;
    });

    await step('Check that it is sealed off', () => checkWalls(name, staging, profile, kitSites));

    const box = {
      status: 'ready',
      profile: profile.name,
      history: profile.history,
      stagingPath: staging,
      vmPath,
      branch,
      ...factsOf(repo),
      sites,
      kitSites,
      isNetworkClosed: true,
      sentCommits: [],
    };
    saveSandbox(name, box);
    giveLater(name);
    cleanLater(); // this one may have brought a newer Linux
    warnings.forEach((w) => ui.warn(w));
    return { name, ...box, repoPath: repo.repoPath, repoName: repo.repoName, leftOut: leftOut(repo) };
  } catch (error) {
    if (!quiet && !isStopping()) ui.line('Cleaning up ...');
    await cleanUp();
    throw error;
  } finally {
    finished();
  }
}

export async function pickRepo() {
  const last = Object.values(loadState().sandboxes).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  let start = last ? path.dirname(last.repoPath) : null;
  for (;;) {
    const folder = await platform.pickFolder('Choose the Git project Claude should work on. Only committed files are copied.', start);
    if (!folder) throw new Cancelled('No folder was chosen. Nothing was created.');
    try {
      await inspectRepo(folder);
      return folder;
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      const again = await platform.dialog('Sandbox', [error.message, ...error.next.slice(0, 1)].join('\n\n'), 'Choose another');
      if (!again) throw new Cancelled('No project was chosen. Nothing was created.');
      start = path.dirname(folder);
    }
  }
}

export async function create(args, options) {
  const input = args[0] || ((await git(process.cwd(), ['rev-parse', '--show-toplevel'], { allowFail: true })).code === 0 ? process.cwd() : await pickRepo());
  const box = await createSandbox(input, { profileName: options.profile });
  if (options.json) {
    console.log(JSON.stringify(box, null, 2));
    return;
  }
  ui.line();
  ui.ok(`${box.name} is ready.`);
  ui.next([
    ['Open Claude in it', `sandbox terminal ${box.name}`],
  ]);
}
