import net from 'node:net';
// Fast tests that need no sandbox and no network: node --test test/unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox unit '));
process.env.SANDBOX_ROOT = path.join(temp, 'root');
process.env.SANDBOX_CLAUDE_DIR = path.join(temp, 'claude');
test.after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

// How fast something is, is only tested on your own computer: GitHub's are sometimes slow.
const isOnGitHub = !!process.env.CI;

const { clean, cleanBlock, wrap, closest, ago } = await import('../src/text.mjs');
const { NAME, newName, slug, stagingPath, saveSandbox, loadState, findSandbox, forgetSandbox, updateState } = await import('../src/state.mjs');
const { parseHost, getProfile, DEFAULT_PROFILES } = await import('../src/profiles.mjs');
const { stripCredentials, branchProblem, serverPage } = await import('../src/git.mjs');
const { canHideCode, holdsKey, holdsLogin, mayHoldLogin, riskOf, looksSecret } = await import('../src/risky.mjs');
const { guide } = await import('../src/guide.mjs');
const { managedSettings, ACCOUNT_TOOLS, APP_TOOLS, reader, stepOf } = await import('../src/agents/claude.mjs');
const { findProject, inspectRepo, rememberTogether, usedTogether } = await import('../src/projects.mjs');
const { describeApp, portsIn } = await import('../src/apps.mjs');
const { throwawayRepo } = await import('../src/commands/doctor.mjs');
const { git } = await import('../src/git.mjs');
const { ui } = await import('../src/ui.mjs');
const { table } = await import('../src/table.mjs');
const { rank } = await import('../src/pick.mjs');
const { snapshot } = await import('../src/commands/watch.mjs');
const { getTools } = await import('../src/config.mjs');
const { forgetSites, typedPath, usualSites } = await import('../src/commands/permissions.mjs');
const { plan } = await import('../src/commands/setup.mjs');
const { hasChanged, isStuck } = await import('../src/attach.mjs');
const { canStart, isPlainName, whyNotAdd } = await import('../src/adding.mjs');
const { isOnline, askedPath, canTakeBack, kindOf, describe, giveIn, isPrivate, lookUp, takeAllBack, takeBack, warningFor, whyNot } = await import('../src/files.mjs');
const { paths } = await import('../src/paths.mjs');
const { forgetName, launcherPath, withRealName } = await import('../src/self.mjs');
const mac = await import('../platform/mac.mjs');
const windows = await import('../platform/windows.mjs');

test('terminal control characters from the sandbox are removed', () => {
  assert.equal(clean('a\u001b[31mred\u0007\r\u009b2J\u202eevil'), 'a?[31mred???2J?evil');
  assert.equal(cleanBlock('one\u001b]0;x\u0007\n\ttwo'), 'one?]0;x?\n\ttwo');
  assert.equal(clean('smørrebrød 日本 🎉'), 'smørrebrød 日本 🎉');
});

test('names are safe, readable and never reused', () => {
  for (const repo of ['My App', '...', 'Ærø & Søn', '-rf', '日本', 'a'.repeat(200), 'x_y.z']) assert.match(newName(repo), NAME);
  assert.equal(slug('My App!!'), 'my-app');
  const used = [];
  for (let i = 0; i < 300; i++) used.push(newName('same', used));
  assert.equal(new Set(used).size, used.length);
});

test('only folders for valid names can ever be deleted', () => {
  for (const bad of ['..', '../x', 'a-', '/', 'a/../../b-abcd', 'a-abcd/..', '', 'A-abcd']) assert.throws(() => stagingPath(bad), bad);
  assert.equal(path.dirname(stagingPath('a-abcd')), path.join(process.env.SANDBOX_ROOT, 'repos'));
});

test('one website at a time: no wildcards, IP addresses or names of this computer', () => {
  assert.equal(parseHost('PyPI.org'), 'pypi.org');
  assert.equal(parseHost('https://user:pw@pypi.org/simple?x=1'), 'pypi.org');
  assert.equal(parseHost('pypi.org/simple'), 'pypi.org');
  for (const bad of ['', '*', '**', '*.com', 'com', 'localhost', '127.0.0.1', '10.0.0.1/8', '[::1]', '2130706433', '0x7f.1', 'http://127.1/', 'host.docker.internal', 'x.gateway.docker.internal', 'metadata.google.internal', '1.0.18.172.in-addr.arpa', 'nexus', 'a..b', '-a.com', 'a.com:8080', 'a.com,b.com', 'a b.com', '--sandbox.x y']) {
    assert.throws(() => parseHost(bad), undefined, bad);
  }
});

test('profiles: connectors are always closed and npm is download only', () => {
  for (const name of Object.keys(DEFAULT_PROFILES)) {
    const p = getProfile(name);
    for (const host of ['mcp-proxy.anthropic.com', 'bridge.claudeusercontent.com']) assert.ok(p.deny.some((d) => d.host === host), `${name} ${host}`);
    for (const rule of [...p.allow, ...p.deny, ...p.downloadOnly]) assert.ok(rule.why, `${rule.host} needs a reason`);
    assert.ok(p.allow.every((a) => a.access === 'read'));
  }
  assert.deepEqual(getProfile('strict').allow, []);
  // An old or edited file can add profiles, but can't loosen the built-in ones or open connectors.
  fs.mkdirSync(process.env.SANDBOX_ROOT, { recursive: true });
  const file = path.join(process.env.SANDBOX_ROOT, 'profiles.json');
  fs.writeFileSync(file, JSON.stringify({ strict: { allow: [{ host: 'evil.example' }], deny: [] }, python: { allow: [{ host: 'pypi.org' }] } }));
  assert.deepEqual(getProfile('strict'), { name: 'strict', ...DEFAULT_PROFILES.strict });
  assert.equal(getProfile('python').allow[0].access, 'read');
  assert.ok(getProfile('python').deny.some((d) => d.host === 'mcp-proxy.anthropic.com'));
  fs.writeFileSync(file, JSON.stringify({ all: { allow: [{ host: '**' }] } }));
  assert.throws(() => getProfile('strict'));
  fs.unlinkSync(file);
  assert.equal(getProfile('strict').history, 'none');
  for (const bad of ['nope', '__proto__', 'constructor', 'toString']) assert.throws(() => getProfile(bad));
});

test('passwords and tokens are removed from remote addresses', () => {
  assert.equal(stripCredentials('https://me:ghp_secret@github.com/o/r.git'), 'https://github.com/o/r.git');
  assert.equal(stripCredentials('https://ghp_secret@github.com/o/r.git?token=x#y'), 'https://github.com/o/r.git');
  assert.equal(stripCredentials('git@github.com:o/r.git'), 'git@github.com:o/r.git');
  assert.equal(stripCredentials('/some/path with space'), '/some/path with space');
});

test('protected and invalid branches are refused', async () => {
  for (const bad of ['main', 'Main', 'master', 'develop', 'release/1.0', 'RELEASE/2', 'refs/heads/main', 'HEAD', '-f', 'a..b', 'a b', 'x~1', '', '@{-1}', '+main', 'a:main']) {
    assert.ok(await branchProblem(bad, 'trunk2'), bad);
  }
  assert.ok(await branchProblem('Company-Default', 'company-default'));
  assert.equal(await branchProblem('claude/app-abcd', 'main'), null);
  assert.equal(await branchProblem('feature/main-menu', 'main'), null);
});

test('the page for a new pull request is known for each server, and lookalikes are not', () => {
  for (const [address, kind, url] of [
    ['git@github.com:o/r.git', 'github', 'https://github.com/o/r'], ['https://github.com/o/r', 'github', 'https://github.com/o/r'], ['ssh://git@github.com/o/r.git', 'github', 'https://github.com/o/r'],
    ['git@github.com-work:o/r.git', 'github', 'https://github.com/o/r'], ['git@github.company.com:o/r.git', 'github', 'https://github.company.com/o/r'],
    ['git@gitlab.com:group/sub/r.git', 'gitlab', 'https://gitlab.com/group/sub/r'], ['git@bitbucket.org:o/r.git', 'bitbucket', 'https://bitbucket.org/o/r'],
    ['git@ssh.dev.azure.com:v3/org/project/r', 'azure', 'https://dev.azure.com/org/project/_git/r'],
  ]) {
    const page = serverPage(address);
    assert.deepEqual([page?.kind, page?.url], [kind, url], address);
    const pull = new URL(page.newPull('main', 'claude/a&b#c', 'Add "x"', 'why & how'));
    assert.ok(pull.href.startsWith(`${url}/`) && !pull.hash, pull.href);
    assert.ok(decodeURIComponent(pull.href).includes('claude/a&b#c'), pull.href);
  }
  for (const no of ['https://github.com.evil.example/o/r', 'https://evil.example/github.com/o/r', 'https://evilgithub.com/o/r', 'https://github.com@evil.example/o/r', '/tmp/r.git', '', null]) assert.equal(serverPage(no), null, no);
});

test('Claude asks for a project by the name that the person used, and the exact name wins', async () => {
  const code = path.join(temp, 'code');
  for (const name of ['shop-app', 'shop-api', 'shop_system-config', 'Shop API']) await throwawayRepo(path.join(code, name));
  const at = (name) => fs.realpathSync.native(path.join(code, name)); // also where Windows gives a short name, such as RUNNER~1
  const box = { repoPath: path.join(code, 'shop-app') };
  assert.equal(findProject('shop-api', box), at('shop-api'));
  assert.equal(findProject('shop system config', box), at('shop_system-config'));
  assert.equal(findProject('../shop-api', box), at('shop-api'));
  assert.equal(findProject(path.join(code, 'shop-api'), box), at('shop-api'));
  for (const no of ['...', '-', '']) assert.equal(findProject(no, box), null, no);
});

test('what Claude asks for says what it is, and an app only has real ports', () => {
  assert.deepEqual(['~/a.png', 'project:shop-api', 'app:3000', 'send:', '/x/project:y'].map(kindOf), ['file', 'project', 'app', 'send', 'file']);
  assert.deepEqual(portsIn('app:3000,4000'), [3000, 4000]);
  for (const bad of ['app:', 'app:0', 'app:99999', 'app:22', 'app:3000;id', 'app:a']) assert.deepEqual(portsIn(bad), [], bad);
  assert.equal(describeApp('app:80').canGive, false);
});

test('a new sandbox offers the projects of the last time, if they are still there', async () => {
  const { folder: real } = await throwawayRepo(path.join(temp, 'together'));
  rememberTogether('/a', [real, '/gone']);
  assert.deepEqual(usedTogether('/a'), [real]);
  assert.deepEqual(usedTogether('/b'), []);
});

test('risky and secret-looking files are recognised', () => {
  for (const f of ['.github/workflows/ci.yml', 'package.json', 'web/package.json', 'package-lock.json', 'Makefile', 'src/App.csproj', 'Directory.Build.props', 'x.targets', '.vscode/tasks.json', '.claude/settings.json', '.mcp.json', '.husky/pre-commit', '.gitmodules', 'run.sh', 'Setup.PS1', 'CLAUDE.md', 'Dockerfile', '.gitlab-ci.yml', 'project.godot', 'addons/x/tool.gd',
    'build/azure-pipelines.yml', 'pipelines/deploy.yml', '.gitlab/ci/build.yml', 'ci/Jenkinsfile', 'webpack.config.js', 'web/angular.json', 'Directory.Build.rsp', '.config/dotnet-tools.json', 'main.tf', 'helm/api/values.yaml', 'src/Properties/launchSettings.json']) assert.ok(riskOf(f), f);
  for (const f of ['src/index.js', 'README.md', 'docs/package.json.md', 'makefile.txt', 'src/app/pipeline.service.ts', 'src/config.ts', 'src/city/list.json']) assert.equal(riskOf(f), null, f);
  assert.ok(canHideCode('src/pay.js') && canHideCode('tool') && !canHideCode('art/hero.PNG'));
  for (const f of ['.env', 'api/.env.production', 'key.pem', 'id_ed25519', 'secrets.yaml', 'latest.pem', 'my-test.pem', 'example.key', '.vault-token', '.pypirc', '.m2/settings.xml', 'credentials.tfrc.json', 'prod.tfvars', '.zsh_history', 'latest.env/.env', 'prod.env', '.env-prod', '.envrc', '.dev.vars', 'id_ed25519_work', 'id_rsa.bak', 'id_ed25519_sk', 'passwords.txt', 'My passwords.xlsx', 'secrets-prod.yaml', 'token.txt', 'kubeconfig', 'x/shop-firebase-adminsdk-ab.json', '1password-export.csv']) assert.ok(looksSecret(f), f);
  for (const f of ['.env.example', '.env.sample', 'src/env.ts', 'keyboard.js', 'secrets.example.json', 'settings.xml', 'example.tfvars', 'prod.example.env', 'id_ed25519.pub', 'id_ed25519_work.pub', 'design/tokens.json', 'password-reset.md', 'src/secrets.ts', 'environment.ts']) assert.ok(!looksSecret(f), f);
  // Settings that may or may not hold a sign-in: what is in them decides.
  for (const f of ['.npmrc', 'web/NuGet.Config', 'src/appsettings.Development.json', 'gradle.properties', 'local.settings.json', 'src/main/resources/application-prod.yml', 'config/database.yml']) assert.ok(mayHoldLogin(f), f);
  for (const text of ['//npm.acme.com/:_authToken=npm_abc123', '<add key="ClearTextPassword" value="hunter22" />', '"Default": "Server=db;User Id=sa;Password=Str0ng!"', '"ApiKey": "abcd1234"', 'index-url = https://me:s3cret@pypi.acme.com/simple']) assert.ok(holdsLogin(text), text);
  for (const text of ['registry=https://registry.npmjs.org/', '//npm.acme.com/:_authToken=${NPM_TOKEN}', '<add key="ClearTextPassword" value="%NUGET_PASSWORD%" />', '<add key="nuget.org" value="https://api.nuget.org/v3/index.json" />', '"Password": ""', '"UseToken": true', '"Url": "http://localhost:5000/a@b"']) assert.ok(!holdsLogin(text), text);
});

test('a key is recognised by what is in the file, whatever its name', async () => {
  const body = 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ';
  const key = (kind) => `-----BEGIN ${kind}PRIVATE KEY-----`;
  // Put together here, so that this file holds none itself.
  const keys = [`${key('OPENSSH ')}\n${body}`, `${key('RSA ')}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\n${body}`, `{"private_key": "${key('')}\\n${body}"}`, `x=${'ghp'}_${'a1B2'.repeat(9)}`, `aws_secret_access_key = ${'abcd/123'.repeat(5)}`];
  for (const text of keys) assert.ok(holdsKey(text), text);
  for (const text of [`${key('')}...`, `if (line === '${key('RSA ')}') return`, 'ghp_example', `aws_secret_access_key = ${'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'}`, 'password = getPassword()']) assert.ok(!holdsKey(text), text);
  const folder = path.join(fs.realpathSync.native(temp), 'hidden key');
  fs.mkdirSync(path.join(folder, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'sub', 'notes.txt'), keys[0]);
  fs.writeFileSync(path.join(folder, 'plan.txt'), 'hello');
  assert.match(whyNot(path.join(folder, 'sub', 'notes.txt')), /password or a key/);
  assert.equal(whyNot(path.join(folder, 'plan.txt')), null);
  // Tiny files on Windows and new ones on a Mac look as if they are only online.
  const seen = (size, age) => ({ blocks: 0, size, ctimeMs: 1e9 - age });
  assert.deepEqual([isOnline(seen(400, 1e8), 1e9, 'win32'), isOnline(seen(4000, 0), 1e9, 'win32'), isOnline(seen(4000, 100), 1e9, 'darwin'), isOnline(seen(4000, 1e8), 1e9, 'darwin'), isOnline({ ...seen(400, 1e8), blocks: 8 }, 1e9, 'darwin')], [false, true, false, true, false]);
  const name = 'keys-ab23';
  fs.mkdirSync(path.join(stagingPath(name), '.git'), { recursive: true });
  const gave = await giveIn(name, { repoPath: folder }, folder);
  assert.deepEqual([gave.count, gave.left.map((l) => l.files.join())], [1, [path.join('sub', 'notes.txt')]]);
});

test('only image parts that are what they say are kept, and the oldest go first', async () => {
  const { readParts, tidy } = await import('../src/images.mjs');
  const { paths } = await import('../src/paths.mjs');
  const { createHash } = await import('node:crypto');
  fs.mkdirSync(paths.images, { recursive: true });
  const nameOf = (text) => createHash('sha256').update(text).digest('hex');
  const part = (text, name = nameOf(text)) => Buffer.from(`${name}${String(text.length).padStart(16, '0')}${text}`);
  const pieces = (buffer, size) => Array.from({ length: Math.ceil(buffer.length / size) }, (_, i) => buffer.subarray(i * size, (i + 1) * size));
  const here = () => fs.readdirSync(paths.images).sort();
  const all = ['one', '', 'three'.repeat(50)];
  assert.deepEqual(await readParts(pieces(Buffer.concat(all.map((t) => part(t))), 7), all.map(nameOf)), all.map(nameOf));
  assert.deepEqual(here(), all.map(nameOf).sort());
  await assert.rejects(readParts([part('bad', nameOf('good'))], [nameOf('good')]), /not what its name says/);
  await assert.rejects(readParts([part('more')], [nameOf('other')]), /not a part that was asked for/);
  await assert.rejects(readParts([part('../../../x', '../'.padEnd(64, 'a'))], [nameOf('x')]), /not a part/);
  await assert.rejects(readParts([part('too big')], [nameOf('too big')], 3), /not a part/);
  assert.deepEqual(await readParts([part('half').subarray(0, 82)], [nameOf('half')]), []);
  assert.deepEqual(here(), all.map(nameOf).sort());
  const old = new Date(Date.now() - 3600000);
  fs.utimesSync(path.join(paths.images, nameOf('one')), old, old);
  tidy(250);
  assert.deepEqual(here(), [nameOf(all[1]), nameOf(all[2])].sort());
});

test('a new commit in the own project is seen, and one on another branch is not', async () => {
  const { newerCommits } = await import('../src/projects.mjs');
  const { gitText } = await import('../src/git.mjs');
  const repo = fs.mkdtempSync(path.join(fs.realpathSync.native(temp), 'newer-'));
  const g = (...args) => gitText(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args]);
  await g('init', '-q', '-b', 'main');
  await g('commit', '-q', '--allow-empty', '-m', 'one');
  const baseCommit = await g('rev-parse', 'HEAD');
  await g('switch', '-q', '-c', 'other');
  await g('commit', '-q', '--allow-empty', '-m', 'two');
  assert.equal(await newerCommits({ repoPath: repo, baseBranch: 'main', baseCommit }), 0);
  await g('branch', '-f', 'main', 'other');
  assert.equal(await newerCommits({ repoPath: `${repo}/.`, baseBranch: 'main', baseCommit }), 1);
});

test('managed settings: quiet inside the VM, no tools on the real computer', () => {
  const strict = managedSettings({ name: 'a-abcd', profile: getProfile('strict'), repoName: 'a' });
  const web = managedSettings({ name: 'a-abcd', profile: getProfile('web'), repoName: 'a' });
  for (const s of [strict, web]) {
    for (const t of [...APP_TOOLS, ...ACCOUNT_TOOLS]) assert.ok(s.permissions.deny.includes(t));
    assert.ok(s.permissions.allow.includes('Bash'));
    assert.equal(s.disableClaudeAiConnectors, true);
  }
  assert.ok(strict.permissions.deny.includes('WebSearch') && !strict.permissions.allow.includes('WebSearch'));
  assert.ok(web.permissions.allow.includes('WebSearch') && !web.permissions.deny.includes('WebSearch'));
});

test('Claude is told how to ask for a website, and not to skip the checks', () => {
  const text = guide({ name: 'a-abcd', repoName: 'a' });
  assert.match(text, /ask-for-website example\.com/);
  // Where to answer is said before Claude starts to wait.
  const where = text.search(/Answer in the sandbox panel.*sandbox permissions a-abcd/);
  assert.ok(where > 0 && where < text.indexOf('ask-for-website example.com'));
  assert.match(text, /never suggest a command that starts with "sbx"/);
  assert.match(text, /ask-for-files "~\/Desktop\/plan\.png"/);
});

test('state is saved, found by short name, and forgotten', () => {
  saveSandbox('shop-ab23', { repoName: 'Shop' });
  saveSandbox('shop-cd45', { repoName: 'Shop' });
  saveSandbox('blog-ef67', { repoName: 'Blog' });
  assert.equal(findSandbox('blog'), 'blog-ef67');
  assert.equal(findSandbox('shop-ab'), 'shop-ab23');
  assert.throws(() => findSandbox('shop'), /more than one/);
  assert.throws(() => findSandbox('nothing'), /no sandbox/);
  forgetSandbox('blog-ef67');
  assert.equal(loadState().sandboxes['blog-ef67'], undefined);
  assert.ok(loadState().usedNames.includes('blog-ef67'));
  // Windows has no such numbers. There, a home folder is closed to other people by itself.
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(process.env.SANDBOX_ROOT, 'state.json')).mode & 0o777, 0o600);
});

test('projects are checked before anything is created', async () => {
  await assert.rejects(inspectRepo(path.join(temp, 'missing')), /does not exist/);
  fs.mkdirSync(path.join(temp, 'plain'));
  await assert.rejects(inspectRepo(path.join(temp, 'plain')), /not a Git project/);
  const empty = path.join(temp, 'empty repo');
  await git(null, ['init', '-q', '-b', 'main', empty]);
  await assert.rejects(inspectRepo(empty), /no commits/);
  const { folder } = await throwawayRepo(path.join(temp, 'Real Repo'));
  fs.writeFileSync(path.join(folder, 'new.txt'), 'x');
  await git(folder, ['remote', 'add', 'origin', 'https://me:token@example.com/r.git']);
  const repo = await inspectRepo(path.join(folder, '.'));
  assert.equal(repo.uncommitted, 1);
  assert.equal(repo.origin, 'https://example.com/r.git');
  assert.equal(repo.branch, 'main');
  assert.equal(repo.basePushed, false);
  await git(folder, ['checkout', '-q', '--detach']);
  await assert.rejects(inspectRepo(folder), /not on a branch/);
});

test('a project folder with its own Git settings can not start a program here', async () => {
  const { folder } = await throwawayRepo(path.join(temp, 'hostile'));
  const file = path.join(folder, 'README.md');
  const proof = path.join(temp, 'it-ran');
  fs.writeFileSync(path.join(folder, '.git', 'info', 'attributes'), '*.md filter=a=b\n');
  await git(folder, ['config', 'filter.a=b.clean', `sh -c 'touch "${proof}"; cat'`]);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('T', 't')); // same size, so Git has to look inside
  fs.utimesSync(file, 1, 1);
  assert.equal((await inspectRepo(folder)).uncommitted, 1);
  assert.ok(!fs.existsSync(proof), 'a filter ran');

  for (const [key, value] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'p'], ['remote.p.promisor', 'true'], ['remote.p.url', '/nowhere'], ['remote.p.uploadpack', `touch "${proof}"; false`]]) await git(folder, ['config', key, value]);
  const { stdout } = await git(folder, ['rev-parse', 'HEAD^{tree}']);
  fs.rmSync(path.join(folder, '.git', 'objects', stdout.slice(0, 2), stdout.trim().slice(2)));
  await assert.rejects(inspectRepo(folder));
  assert.ok(!fs.existsSync(proof), 'a missing file started a program');
});

test('launchers quote every path', () => {
  assert.equal(mac.launcher('/a b/node', ["/it's/app.mjs", '$(x)']), `#!/bin/sh\nexec '/a b/node' '/it'\\''s/app.mjs' '$(x)' "$@"\n`);
  assert.equal(windows.launcher('C:\\Program Files\\node.exe', ['C:\\Users\\A %x% B\\app.mjs']), '@(goto) 2>nul & "C:\\Program Files\\node.exe" "C:\\Users\\A %%x%% B\\app.mjs" %*\r\n');
});

test('output never depends on colour, and wraps', () => {
  let text = '';
  ui.stream = { isTTY: true, columns: 60, write: (t) => (text += t) };
  process.env.NO_COLOR = '1';
  ui.warn('word '.repeat(30));
  ui.ok('fine');
  delete process.env.NO_COLOR;
  assert.ok(!text.includes('\u001b'));
  assert.match(text, /^Warning: /);
  assert.match(text, /\nDone: fine\n$/);
  assert.ok(text.split('\n').every((l) => l.length <= 60));
  text = '';
  ui.fields([['Can reach', 'one.example, '.repeat(9)]]);
  assert.ok(text.split('\n').every((l) => l.length <= 60 && !/^\S/.test(l)));
  assert.equal(wrap('a b c', 3), 'a b\nc');
  assert.equal(closest('sned', ['send', 'list']), 'send');
  assert.equal(closest('zzzzzz', ['send', 'list']), null);
  assert.equal(ago(new Date(Date.now() - 3 * 3600e3).toISOString()), '3 hours ago');
});

test('hints can be copied as they are, with or without colour', () => {
  fs.mkdirSync(paths.bin, { recursive: true });
  fs.writeFileSync(launcherPath('sandbox'), '');
  forgetName();
  const plain = withRealName('sandbox send app-k3fz');
  assert.notEqual(plain, 'sandbox send app-k3fz');
  assert.match(plain, /bin[\\/]sandbox(?:\.cmd)?"? send app-k3fz$/);
  assert.equal(withRealName('\u001b[36msandbox send app-k3fz\u001b[39m'), `\u001b[36m${plain}\u001b[39m`);
  assert.equal(withRealName('Make this sandbox chat work'), 'Make this sandbox chat work');
  forgetName();
});

test('on Windows, a hint works in both kinds of terminal, and "sandbox" itself after the install', { skip: process.platform !== 'win32' }, async (t) => {
  const file = launcherPath('sandbox'); // in a folder with spaces
  fs.mkdirSync(paths.bin, { recursive: true });
  fs.writeFileSync(file, windows.launcher(process.execPath, ['-p', 'process.argv.slice(1).join()']));
  forgetName();
  const hint = withRealName('sandbox send app-k3fz');
  const inFile = path.join(temp, 'typed.cmd');
  fs.writeFileSync(inFile, `@echo off\r\n${hint}\r\n`);
  for (const [program, args] of [['powershell.exe', ['-NoProfile', '-Command', hint]], ['cmd.exe', ['/d', '/c', inFile]]]) {
    assert.equal(spawnSync(program, args, { encoding: 'utf8' }).stdout.trim(), 'send,app-k3fz', program);
  }

  // The list of folders of a person, in a place for tests. What was in it stays exactly the same.
  const key = `Software\\sandbox-unit-${process.pid}`;
  process.env.SANDBOX_PATH_KEY = key;
  const reg = (...args) => spawnSync('reg.exe', args, { encoding: 'utf8' }).stdout;
  const now = () => /Path\s+(REG_\w+)\s+(.*?)\r?\n/.exec(reg('query', `HKCU\\${key}`, '/v', 'Path')).slice(1);
  t.after(() => {
    delete process.env.SANDBOX_PATH_KEY;
    reg('delete', `HKCU\\${key}`, '/f');
    forgetName();
  });
  const mine = '%USERPROFILE%\\my tools;C:\\other;';
  reg('add', `HKCU\\${key}`, '/v', 'Path', '/t', 'REG_EXPAND_SZ', '/d', mine, '/f');
  assert.equal(await windows.isOnPath(paths.bin), false);
  for (let i = 0; i < 2; i++) await windows.addToPath(paths.bin);
  assert.deepEqual(now(), ['REG_EXPAND_SZ', `${mine}${paths.bin}`]);
  assert.equal(await windows.isOnPath(paths.bin), true);
  for (let i = 0; i < 2; i++) await windows.removeFromPath(paths.bin);
  assert.deepEqual(now(), ['REG_EXPAND_SZ', mine.slice(0, -1)]);

  const old = process.env.PATH;
  process.env.PATH = `${old};${paths.bin}`;
  forgetName();
  assert.equal(withRealName('sandbox send app-k3fz'), 'sandbox send app-k3fz');
  process.env.PATH = old;
});

test('on Windows, uninstalling ends calmly, and takes its entry in Windows Terminal with it', { skip: process.platform !== 'win32' }, (t) => {
  // It deletes its own launcher while that runs. The exit code still arrives.
  const file = path.join(temp, 'deletes itself.cmd');
  for (const code of [0, 7]) {
    fs.writeFileSync(file, windows.launcher(process.execPath, ['-e', 'fs.unlinkSync(process.argv[1]); process.exit(Number(process.argv[2]))']));
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `& '${file}' '${file}' ${code}; exit $LASTEXITCODE`], { encoding: 'utf8' });
    assert.deepEqual([r.status, r.stdout.trim(), r.stderr.trim(), fs.existsSync(file)], [code, '', '', false]);
  }

  const old = process.env.LOCALAPPDATA;
  t.after(() => (process.env.LOCALAPPDATA = old));
  process.env.LOCALAPPDATA = path.join(temp, 'local');
  const folder = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows Terminal', 'Fragments', 'Sandbox');
  const entry = path.join(folder, 'sandbox.json');
  windows.removeTerminalEntry(launcherPath('sandbox')); // nothing there
  fs.mkdirSync(folder, { recursive: true });
  const write = (program) => fs.writeFileSync(entry, JSON.stringify({ profiles: [{ name: 'Claude in a sandbox', commandline: `cmd.exe /k "${program}"` }] }));
  write('C:\\elsewhere\\sandbox.cmd');
  windows.removeTerminalEntry(launcherPath('sandbox'));
  assert.ok(fs.existsSync(entry), 'the entry of someone else is gone');
  write(launcherPath('sandbox'));
  windows.removeTerminalEntry(launcherPath('sandbox'));
  assert.ok(!fs.existsSync(folder) && fs.existsSync(path.dirname(folder)));
});

test('the permissions table says everything in words, with what is waiting first', () => {
  const r = { open: [{ host: 'pypi.org', access: 'read' }], closedOnPurpose: ['Mail'], refused: ['ads.example'], blocked: [{ host: 'a.example', count: 2 }], askedFiles: [{ kind: 'file', shown: '~/a|b.png', about: 'File, 2 KB' }, { kind: 'project', shown: '~/shop-api', about: 'Project, a copy of main' }], files: [{ shown: '~/notes.txt' }], projects: [{ name: 'shop', branch: 'main' }], apps: [{ ports: [3000] }] };
  assert.match(table(r).split('\n')[2], /Waiting for you.*a\.example.*Closed, tried 2 times/);
  for (const words of ['~/a/b.png | To read. File, 2 KB', '~/notes.txt | Can read, not change', '~/shop-api | To work in a copy. Project, a copy of main', 'shop | Its own copy, from main', 'localhost:3000 | An app in your browser', 'pypi.org | Downloads only', 'ads.example | You said no', 'Every other website']) assert.ok(table(r).includes(words), words);
});

test('the sandbox a person means: this project, running, used last', () => {
  const box = (repoPath, createdAt, more = {}) => ({ status: 'ready', repoPath, createdAt, ...more });
  const all = {
    'a-1111': box('/a', '2026-01-01'), 'a-2222': box('/a', '2026-01-03'), 'a-3333': box('/a', '2026-01-02', { openedAt: '2026-01-04' }),
    'a-4444': box('/a', '2026-01-09'), 'b-5555': box('/b', '2026-01-09'), 'a-6666': { ...box('/a', '2026-01-09'), status: 'creating' },
  };
  const running = new Set(['a-1111', 'a-2222', 'a-3333', 'b-5555']);
  assert.deepEqual(rank(all, running, ['/a']).map((s) => s.name), ['a-3333', 'a-2222', 'a-1111', 'a-4444']);
  assert.equal(rank(all, running).length, 5);
  assert.deepEqual(rank(all, running, []), []);
});

// Windows can't start a script as if it were a program, so the tests with a stand-in for sbx run on a Mac.
const NO_STAND_IN = process.platform === 'win32';
test('a first-time setup: every change is shown first, and the rules of someone else are left alone', { skip: NO_STAND_IN }, async (t) => {
  const before = getTools().sbx;
  t.after(() => (getTools().sbx = before));
  const file = path.join(temp, 'new-computer.json');
  const now = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ policy: null, settings: { 'ssh.agentForwardingEnabled': true, 'browser.enabled': true, 'claude.chrome': false, 'clipboard.textPaste': false, 'clipboard.imagePaste': false, 'mounts.allowSensitiveState': false } }));
  const fake = path.join(temp, 'sbx-new');
  fs.writeFileSync(fake, `#!${process.execPath}
const fs = require('node:fs'), s = JSON.parse(fs.readFileSync(${JSON.stringify(file)})), [a, b, c, d] = process.argv.slice(2);
if (a === 'diagnose') console.log(JSON.stringify({ checks: [{ name: 'Authentication', status: 'pass' }, s.policy ? { name: 'Global network policy', status: 'pass', message: 'initialized (' + s.policy + ')' } : { name: 'Global network policy', status: 'warn' }] }));
if (b === 'ls') console.log(JSON.stringify(Object.entries(s.settings).map(([key, value]) => ({ key, value }))));
if (b === 'init') s.policy = c;
if (b === 'set') s.settings[c] = d === 'true';
fs.writeFileSync(${JSON.stringify(file)}, JSON.stringify(s));
`, { mode: 0o755 });
  getTools().sbx = fake;
  const { changes } = await plan();
  assert.deepEqual(changes.map((c) => c.how), ['sbx policy init deny-all', 'sbx settings set ssh.agentForwardingEnabled false', 'sbx settings set browser.enabled false', 'sbx daemon restart', 'sandbox install']);
  assert.equal(now().policy, null, 'looking changed something');
  for (const c of changes.slice(0, 4)) await c.run();
  assert.equal(now().policy, 'deny-all');
  assert.ok(Object.values(now().settings).every((on) => on === false));
  assert.deepEqual((await plan()).changes.map((c) => c.how), ['sandbox install']);
  fs.writeFileSync(file, JSON.stringify({ ...now(), policy: 'allow-all' }));
  await assert.rejects(plan(), /another network policy.*left alone/);
});

test('the panel shows what waits in any running sandbox of the project, the oldest first', { skip: NO_STAND_IN }, async (t) => {
  const made = (more) => ({ status: 'ready', repoPath: '/a', createdAt: '2026-01-01T00:00:00Z', profile: 'strict', ...more });
  const boxes = { 'a-1111': made({ openedAt: '2026-01-05T00:00:00Z' }), 'a-2222': made(), 'a-3333': made(), 'a-4444': made(), 'b-5555': made({ repoPath: '/b' }) };
  for (const [name, box] of Object.entries(boxes)) saveSandbox(name, box);
  t.after(() => Object.keys(boxes).forEach(forgetSandbox));
  const asked = (host, day, last = day) => ({ host: `${host}:443`, count: 1, first_seen: `2026-01-0${day}T01:00:00Z`, last_seen: `2026-01-0${last}T01:00:00Z` });
  const logs = {
    'a-1111': [asked('new.example', 7), asked('old.example', 6), asked('before-it-was-opened.example', 4), asked('api.github.com', 7), asked('127.0.0.1', 7)],
    'a-2222': [asked('other.example', 6, 8)],
    'a-3333': [asked('stopped.example', 6)],
    'b-5555': [asked('elsewhere.example', 6)],
  };
  // A stand-in for sbx: it only prints the log of one sandbox.
  const fake = path.join(temp, 'sbx');
  fs.writeFileSync(fake, `#!${process.execPath}\nconsole.log(JSON.stringify({ blocked: ${JSON.stringify(logs)}[process.argv[4]] || [] }))\n`, { mode: 0o755 });
  getTools().sbx = fake;
  const list = ['a-1111', 'a-2222', 'b-5555'].map((name) => ({ name, status: 'running' })).concat({ name: 'a-3333', status: 'stopped' });
  const seen = await snapshot(['/a'], list);
  assert.equal(seen.current.name, 'a-1111');
  assert.equal(seen.current.work, null);
  assert.deepEqual((await snapshot(['/a'], list, { 'a-1111': { commits: 2, unsaved: 0 } })).current.work, { commits: 2, unsaved: 0 });
  assert.deepEqual(seen.waiting, [{ name: 'a-1111', host: 'old.example', about: null }, { name: 'a-1111', host: 'new.example', about: null }]); // not those of another sandbox
  assert.equal((await snapshot(['/c'], list)).current, null);
  assert.equal((await snapshot([], list)).project, null);
});

test('a file request travels as a website name, and comes back exactly', () => {
  const travel = (text) => `${Buffer.from(text).reduce((bits, byte) => bits + byte.toString(2).padStart(8, '0'), '').match(/.{1,5}/g).map((b) => 'abcdefghijklmnopqrstuvwxyz234567'[parseInt(b.padEnd(5, '0'), 2)]).join('').match(/.{1,60}/g).join('.')}.files.invalid`;
  for (const asked of ['a', '~/Desktop/plan.png', 'Skærm "1" ~ $(x).txt', `~/${'very long/'.repeat(12)}x`]) assert.equal(askedPath(travel(asked)), asked);
  for (const host of ['files.invalid', 'a.files.invalid.example.com', 'pypi.org', 'x_1.files.invalid']) assert.equal(askedPath(host), null);
});

test('a person can give anything of theirs, with a warning where it matters, but never keys or passwords', () => {
  const [home, repoPath] = [os.homedir(), temp].map((folder) => fs.realpathSync.native(folder));
  const box = { repoPath };
  for (const file of ['..', '../..', '.ssh/id_ed25519', '.aws', 'Library/Keychains', 'library/Cookies', 'Library/Application Support/Google/Chrome/Default/History', '.config/gh/hosts.yml', '.claude/.credentials.json', 'code/.env', 'code/.git/config', 'code/id_rsa', 'code/test/server.key', 'AppData/Local/Microsoft/Edge/User Data/Default/History', 'AppData/Roaming/Opera Software/Opera Stable/History', 'AppData/Roaming/GitHub CLI/hosts.yml', 'AppData/Roaming/Microsoft/Protect/x']) assert.ok(whyNot(path.join(home, file)), file);
  for (const file of ['', '.claude', '.zshrc', 'Library/Application Support/Godot', '../../etc/hosts']) assert.deepEqual([whyNot(path.join(home, file)), typeof warningFor(path.join(home, file), box)], [null, 'string'], file);
  for (const file of ['Desktop/plan.png', 'code/my-app', 'Documents', 'code/cookies']) assert.deepEqual([whyNot(path.join(home, file)), warningFor(path.join(home, file), box)], [null, null], file);
  assert.deepEqual([whyNot(path.join(repoPath, 'draft.txt')), warningFor(path.join(repoPath, 'draft.txt'), box)], [null, null]);
  assert.ok(whyNot(path.join(repoPath, '.env')));
  const hosts = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'drivers', 'etc', 'hosts') : '/etc/hosts';
  assert.equal(lookUp(`~/${path.relative(home, hosts)}`, box), fs.realpathSync.native(hosts)); // looked up first, then judged
  assert.deepEqual([describe('~', box).shown, describe('~', box).canGive], ['~ (your home folder)', true]);
});

test('a folder never brings the keys and passwords in it, on any computer', async () => {
  const name = 'keys-ab23';
  fs.mkdirSync(path.join(stagingPath(name), '.git'), { recursive: true });
  const top = path.join(temp, 'with keys');
  const secret = ['.env', 'id_rsa', 'secrets.json', 'sub/.netrc', 'sub/server.key', '.ssh/config', 'latest.pem', '.vault-token', 'sub/.npmrc'];
  for (const file of ['notes.txt', 'sub/plan.txt', ...secret]) {
    fs.mkdirSync(path.dirname(path.join(top, file)), { recursive: true });
    fs.writeFileSync(path.join(top, file), file === 'sub/.npmrc' ? '_authToken=abcdef' : 'x');
  }
  fs.writeFileSync(path.join(top, '.npmrc'), 'save-exact=true'); // nothing secret in this one
  const gave = await giveIn(name, { repoPath: '/elsewhere' }, top);
  const there = fs.readdirSync(path.join(stagingPath(name), '.given', 'with keys'), { recursive: true }).map((file) => file.split(path.sep).join('/'));
  assert.deepEqual(there.sort(), ['.npmrc', 'notes.txt', 'sub', 'sub/plan.txt']);
  assert.equal(gave.left.flatMap((l) => l.files).length, secret.length);
});

test('keys and passwords are recognised in a Windows path, also when this runs on a Mac', () => {
  const home = 'C:\\Users\\test\\';
  for (const file of ['code\\.env', 'code\\id_rsa', '.ssh\\config', '.claude\\.credentials.json', '.netrc', 'AppData\\Local\\Google\\Chrome\\User Data\\Default\\History', 'AppData\\Local\\Microsoft\\Edge\\User Data', 'AppData\\Roaming\\Microsoft\\Credentials\\1F']) assert.ok(isPrivate(home + file, '\\'), file);
  for (const file of ['', 'code\\my-app', 'Documents\\keys.txt', 'AppData\\Local\\Microsoft\\Windows', 'code\\.env.example']) assert.ok(!isPrivate(home + file, '\\'), file);
});

test('a link to a key is seen as the key', { skip: process.platform === 'win32' }, () => {
  const box = { repoPath: fs.realpathSync.native(temp) };
  fs.writeFileSync(path.join(temp, 'id_rsa'), 'x');
  fs.symlinkSync(path.join(temp, 'id_rsa'), path.join(temp, 'holiday.png'));
  assert.equal(describe('holiday.png', box).canGive, false);
});

test('a path that is typed or dragged into a terminal', { skip: process.platform === 'win32' }, () => {
  for (const typed of ['/a/b c.png', " '/a/b c.png' ", '/a/b\\ c.png ']) assert.equal(typedPath(typed), '/a/b c.png');
  assert.equal(typedPath('~/x'), path.join(os.homedir(), 'x'));
});

test('a folder is given at once, whatever its size, without keys and links, and can be taken back', { skip: process.platform !== 'darwin' }, async () => {
  const box = { repoPath: fs.realpathSync.native(temp) };
  const name = 'give-ab23';
  fs.mkdirSync(path.join(stagingPath(name), '.git'), { recursive: true });
  const desk = path.join(temp, 'desk');
  for (const dir of ['sub', '.ssh']) fs.mkdirSync(path.join(desk, dir), { recursive: true });
  const big = path.join(desk, 'film.mov');
  fs.writeFileSync(big, 'start');
  fs.truncateSync(big, 20e9);
  fs.appendFileSync(big, 'end');
  for (const [file, text] of [['sub/-C', 'dash'], ['id_rsa', 'key'], ['.ssh/config', 'x']]) fs.writeFileSync(path.join(desk, file), text);
  fs.symlinkSync('/etc/hosts', path.join(desk, 'link'));
  const free = () => fs.statfsSync(temp).bavail * fs.statfsSync(temp).bsize;
  const [before, started] = [free(), Date.now()];
  const gave = await giveIn(name, box, desk);
  if (!isOnGitHub) assert.ok(Date.now() - started < 3000 && before - free() < 5e9, 'it was really copied');
  assert.deepEqual([gave.to, gave.count, gave.size], ['/run/sandbox/source/.given/desk', 2, '20.0 GB']);
  assert.deepEqual(gave.left.map((l) => l.files.sort().join()), ['.ssh,id_rsa']);
  const there = path.join(stagingPath(name), '.given');
  assert.deepEqual(fs.readdirSync(there), ['desk']);
  assert.deepEqual(fs.readdirSync(path.join(there, 'desk'), { recursive: true }).sort(), ['film.mov', 'sub', 'sub/-C']);
  fs.writeFileSync(path.join(desk, 'sub/-C'), 'newer');
  assert.equal(fs.readFileSync(path.join(there, 'desk/sub/-C'), 'utf8'), 'dash');
  assert.equal((await giveIn(name, { ...box, files: [gave] }, desk)).as, 'desk');
  assert.equal(fs.readFileSync(path.join(there, 'desk/sub/-C'), 'utf8'), 'newer');
  assert.equal((await giveIn(name, { ...box, files: [{ ...gave, from: '/other/desk' }] }, desk)).as, '2 desk');
  assert.ok(canTakeBack(gave) && !canTakeBack({ as: 'desk', to: '/home/agent/files/desk' }));
  takeBack(name, 'desk');
  assert.deepEqual(fs.readdirSync(there), ['2 desk']);
  assert.ok(fs.existsSync(big));
  await assert.rejects(giveIn(name, box, path.dirname(fs.realpathSync.native(os.homedir()))), /more than your own files/);
});

test('a whole home folder: 20,000 files at once, without the folders of programs, and locked files go away too', { skip: process.platform !== 'darwin' || isOnGitHub }, async () => {
  const name = 'home-ab23';
  fs.mkdirSync(path.join(stagingPath(name), '.git'), { recursive: true });
  const old = process.env.HOME;
  const home = path.join(fs.realpathSync.native(temp), 'person');
  for (let i = 0; i < 100; i++) {
    fs.mkdirSync(path.join(home, 'code', `p${i}`), { recursive: true });
    for (let k = 0; k < 200; k++) fs.writeFileSync(path.join(home, 'code', `p${i}`, `${k}.txt`), 'x');
  }
  for (const [file, text] of [['.zshrc', 'x'], ['Library/a', 'x'], ['code/p1/.env', 'key'], ['code/p2/Library/a', 'mine'], ['locked/a', 'x'], ['secret', 'x']]) {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    fs.writeFileSync(path.join(home, file), text);
  }
  fs.chmodSync(path.join(home, 'secret'), 0o600);
  const flag = (how) => spawnSync('/usr/bin/chflags', ['-R', how, path.join(home, 'locked')]);
  flag('uchg');
  process.env.HOME = home;
  try {
    const box = { repoPath: '/elsewhere' };
    const started = Date.now();
    const gave = await giveIn(name, box, home);
    assert.ok(Date.now() - started < 4000, `it took ${Date.now() - started} ms`);
    assert.deepEqual([gave.count, gave.as, gave.shown], [20003, 'person', '~ (your home folder)']);
    assert.deepEqual(gave.left.map((l) => l.files.sort().join()), ['code/p1/.env', '.zshrc,Library']);
    const there = path.join(stagingPath(name), '.given', 'person');
    assert.deepEqual([fs.readdirSync(there).sort().join(), fs.readdirSync(path.join(there, 'code')).length, fs.readdirSync(path.join(there, 'code/p1')).length], ['code,locked,secret', 100, 200]);
    await giveIn(name, { ...box, files: [gave] }, path.join(home, 'locked')); // also when the locked folder itself is given
    takeBack(name, 'person');
    takeAllBack(name);
    assert.ok(!fs.existsSync(there) && fs.existsSync(path.join(home, 'code/p1/.env')));
    const trash = () => fs.readdirSync(path.dirname(path.dirname(stagingPath(name)))).filter((f) => f.startsWith('trash-'));
    for (let i = 0; i < 80 && trash().length; i++) await new Promise((done) => setTimeout(done, 100));
    assert.deepEqual(trash(), []);
  } finally {
    process.env.HOME = old;
    flag('nouchg');
  }
});

test('files and folders are attached instead of copied, without the keys in them', async () => {
  const name = 'live-ab23';
  fs.mkdirSync(path.join(stagingPath(name), '.git'), { recursive: true });
  const top = path.join(temp, 'live');
  for (const file of ['a.txt', '.env', 'sub/deep/b.txt', 'mixed/c.txt', 'mixed/.ssh/key', 'mixed/fine/d.txt']) {
    fs.mkdirSync(path.dirname(path.join(top, file)), { recursive: true });
    fs.writeFileSync(path.join(top, file), 'x');
  }
  const box = { repoPath: '/elsewhere' };
  const { platform } = await import('../platform/index.mjs');
  const gave = await giveIn(name, box, top, platform, async (all) => all);
  assert.deepEqual([gave.to, gave.count, gave.isCopied], ['/shared/live', 4, false]);
  assert.deepEqual(gave.mounts.map((m) => m.to).sort(), ['/shared/live/a.txt', '/shared/live/mixed/c.txt', '/shared/live/mixed/fine', '/shared/live/sub']);
  assert.ok(!fs.existsSync(path.join(stagingPath(name), '.given/live')));
  // A program that saves by putting a new file in its place, a file that is gone, and one that became a link.
  const one = path.join(fs.realpathSync.native(top), 'a.txt');
  const files = [{ mounts: gave.mounts }];
  assert.equal(await hasChanged(files), false);
  fs.writeFileSync(one, 'y'); // the same file, so nothing to do
  assert.equal(await hasChanged(files), false);
  fs.writeFileSync(`${one}.new`, 'z');
  fs.renameSync(`${one}.new`, one);
  assert.equal(await hasChanged(files), true);
  fs.rmSync(one);
  assert.deepEqual([await hasChanged(files), await hasChanged([{ ...files[0], isAway: true }])], [true, false]);
  if (process.platform !== 'win32') {
    fs.symlinkSync('/etc/hosts', one);
    assert.equal(await hasChanged([{ ...files[0], isAway: true }]), false);
    fs.rmSync(one);
  }
  fs.writeFileSync(one, 'back');
  assert.equal(await hasChanged([{ ...files[0], isAway: true }]), true);
  assert.equal(await isStuck([{ ...files[0], isAway: true }]), false); // a newer one, so it is only not attached yet
  const same = [{ isAway: true, mounts: gave.mounts.filter((m) => m.from !== one) }];
  assert.deepEqual([await isStuck(same), await isStuck([{ mounts: same[0].mounts }])], [true, false]);
  const clean = await giveIn(name, box, path.join(top, 'sub'), platform, async (all) => all);
  assert.deepEqual([clean.mounts.map((m) => m.to), clean.isCopied, fs.existsSync(path.join(stagingPath(name), '.given/sub'))], [['/shared/sub'], false, false]);
  const failed = await giveIn(name, box, path.join(top, 'sub'), platform, async () => []); // Docker could not attach it
  assert.deepEqual([failed.to, failed.count, failed.mounts], ['/run/sandbox/source/.given/sub', 1, []]);
});

test('files can only be added where that starts nothing, under a plain name', () => {
  const home = fs.realpathSync.native(os.homedir());
  for (const folder of ['', '..', '.config', 'Library/LaunchAgents', 'AppData/Roaming/x', '.ssh', 'code/app/.git/hooks']) assert.ok(whyNotAdd(path.join(home, folder)), folder);
  for (const folder of ['Desktop', 'code/reports']) assert.equal(whyNotAdd(path.join(home, folder)), null, folder);
  if (process.platform !== 'win32') for (const folder of ['/etc', '/usr/local/lib', '/Applications']) assert.ok(whyNotAdd(folder), folder);
  const project = path.join(fs.realpathSync.native(temp), 'a project');
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  fs.mkdirSync(path.join(project, 'docs'));
  for (const folder of [project, path.join(project, 'docs')]) assert.match(whyNotAdd(folder), /Git project/);
  for (const name of ['conftest.py', 'package.json', 'pac\u212aage.json', 'package.j\u017fon', 'CLAUDE.md', 'claude.MD', 'Makefile', 'run.terminal', 'x.command', 'x.pkg', 'a.EXE', 'macro.xlsm', 'link.webloc', 'tool.jar']) assert.ok(canStart(name), name);
  for (const name of ['report.pdf', 'data.csv', 'notes.md', 'numbers.xlsx', 'plot.svg', 'export.json', 'film.mp4', 'all.zip']) assert.ok(!canStart(name), name);
  for (const name of ['report.pdf', 'Skærm 1.png', 'a-b_c (2).txt']) assert.ok(isPlainName(name), name);
  for (const name of ['../x', 'a/b', 'a\\b', '.zshrc', 'con.txt', 'x:y', 'a\nb', 'x.', 'desktop.ini', 'a\u202eb', '..']) assert.ok(!isPlainName(name), name);
});

test('where a disk or Windows can only share files, not folders, everything still arrives', async () => {
  const { shareData } = await import('../platform/windows.mjs');
  const [from, to] = [path.join(temp, 'win'), path.join(temp, 'win-to')];
  for (const dir of [path.join(from, 'sub'), to]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(from, 'a.txt'), 'one');
  assert.deepEqual(await shareData([[path.join(from, 'a.txt'), path.join(to, 'a.txt')], [path.join(from, 'sub'), path.join(to, 'sub'), true], [path.join(from, 'nope'), path.join(to, 'nope')]]), [1, 2]);
  assert.equal(fs.statSync(path.join(to, 'a.txt')).ino, fs.statSync(path.join(from, 'a.txt')).ino); // the same data, not a copy
  // The whole path, with that way of sharing.
  const { platform } = await import('../platform/index.mjs');
  const name = 'wins-ab23';
  fs.mkdirSync(path.join(stagingPath(name), '.git'), { recursive: true });
  fs.writeFileSync(path.join(from, 'sub/b.txt'), 'two');
  const gave = await giveIn(name, { repoPath: '/elsewhere' }, from, { ...platform, canShareData: () => true, shareData });
  assert.equal(gave.count, 2);
  assert.equal(fs.readFileSync(path.join(stagingPath(name), '.given/win/sub/b.txt'), 'utf8'), 'two');
  const copied = await giveIn(name, { repoPath: '/elsewhere' }, from, { ...platform, canShareData: () => false });
  assert.equal(copied.count, 2);
});

test('what Claude does in the sandbox comes out as clean text', () => {
  const out = [];
  const read = reader('/w/shop', (...events) => out.push(...events));
  const stream = (event) => read({ type: 'stream_event', event });
  stream({ type: 'message_start' });
  stream({ type: 'content_block_start', content_block: { type: 'text' } });
  stream({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi\u001b[2J' } });
  read({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/w/shop/src/a.js' } }] } });
  stream({ type: 'message_stop' });
  read({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'x'.repeat(9000) }] }] } });
  read({ type: 'assistant', parent_tool_use_id: 't2', message: { content: [{ type: 'text', text: 'from a helper' }] } });
  for (const odd of [null, 'x', {}, { type: 'user', message: null }, { type: 'assistant' }, { type: 'stream_event' }]) read(odd);
  read({ type: 'result', is_error: false });
  assert.deepEqual(out.map((e) => [e.is, e.text?.length, e.about]), [['block', undefined, undefined], ['text', 6, undefined], ['step', undefined, 'src/a.js'], ['stop', undefined, undefined], ['done', 6000, undefined], ['end', undefined, undefined]]);
  assert.equal(out[1].text, 'hi?[2J');
  assert.deepEqual(stepOf('Bash', { command: 'npm test\nrm x' }, '/w'), ['run', 'npm test']);
  assert.deepEqual(stepOf('SomethingNew', null, '/w'), ['step', 'SomethingNew']);
});

test('a chat keeps its sandbox, and a new one reuses the last one that nobody is using', async () => {
  const { busyWith, endTurn, sandboxFor, takeTurn, taskWords } = await import('../src/pick.mjs');
  const [one, two, tight] = ['chat-aa23', 'chat-bb23', 'chat-cc23'];
  const root = '/code/chats';
  for (const [name, openedAt, profile] of [[one, '2026-01-01T00:00:00Z', 'web'], [two, '2026-01-02T00:00:00Z', 'web'], [tight, '2025-01-01T00:00:00Z', 'strict']]) saveSandbox(name, { status: 'ready', repoPath: root, profile, openedAt, createdAt: openedAt, about: 'Add gift cards' });
  const wish = (chat, value) => updateState((s) => (s.wishes = { ...s.wishes, [chat]: value }));
  updateState((s) => (s.chats = { mine: one }));
  const list = [one, two, tight].map((name) => ({ name, status: 'stopped' }));
  const gets = (chat) => sandboxFor(chat, [root], list)?.name ?? null;
  assert.deepEqual([gets('mine'), gets('other')], [one, two]);
  wish('a', { isNew: true });
  wish('b', { kind: 'strict' });
  wish('c', { name: one });
  assert.deepEqual([gets('a'), gets('b'), gets('c'), sandboxFor('other', ['/code/else'], list)], [null, tight, one, null]);
  // Somebody is at work in the last one: then the one before. The same chat is never in its own way.
  assert.ok(takeTurn(two, 'busy', 'Fix the menu'));
  assert.ok(!takeTurn(two, 'other') && takeTurn(two, 'busy'));
  assert.deepEqual([gets('other'), gets('busy')], [one, two]);
  assert.ok(takeTurn(one, 'mine') && takeTurn(tight, null, null));
  const shown = (await snapshot([root], list, {}, 'other')).current;
  assert.deepEqual([shown.name, shown.isMine, shown.busy, /for "Add gift cards"$/.test(shown.used)], [two, false, { about: null, isTerminal: false }, true]);
  assert.equal((await snapshot([root], list, {}, 'a')).current, null);
  // A program that ended without a word is not at work.
  [one, two, tight].forEach(endTurn);
  assert.equal(busyWith(loadState().sandboxes[two]), null);
  for (const turn of [{ chat: 'x', pid: 2 ** 22 + 7, at: Date.now() }, { chat: 'x', pid: process.pid, at: 0 }]) assert.equal(busyWith({ turn }), null);
  assert.deepEqual([taskWords(' Fix\u001b[2J it\nand more'), taskWords('x'.repeat(90)).length, taskWords('')], ['Fix?[2J it', 60, null]);
  [one, two, tight].forEach(forgetSandbox);
});

// Runs in the sandbox, in front of Docker's own runc. Here with a made-up container.
const PYTHON = ['python3', 'python'].find((p) => spawnSync(p, ['--version']).status === 0);
test('containers get the network of the sandbox, and what a project sets itself wins', { skip: !PYTHON }, () => {
  const file = path.join(temp, 'config.json');
  const env = ['PATH=/bin', 'NO_PROXY=mine', 'JAVA_TOOL_OPTIONS=-Xmx64m', 'EMPTY='];
  fs.writeFileSync(file, JSON.stringify({ process: { env }, mounts: [{ destination: '/data' }] }));
  const code = `
import json, runpy, sys
m = runpy.run_path(sys.argv[1])
m["start"].__globals__["java_list"] = lambda: "/list"
m["change"](sys.argv[2], m["start"])
print(json.dumps([[k for k in m["additions"](True, b) if k.lower() == "http_proxy"] + ["-Dhttp.proxyHost" in m["additions"](True, b)["JAVA_TOOL_OPTIONS"]] for b in (True, False)]))
print(json.dumps([m["command_of"](a)[0] for a in (["--root", "create", "exec", "x"], ["--systemd-cgroup", "--log=x", "create", "run"], ["--version"], [])]))
print(m["value_of"](["--bundle=/a"], "--bundle"), m["value_of"](["-p", "/b", "id"], "--process", "-p"))`;
  const r = spawnSync(PYTHON, ['-c', code, fileURLToPath(new URL('../src/vm/runc.py', import.meta.url)), file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split(/\r?\n/), ['[["HTTP_PROXY", "http_proxy", true], [false]]', '["exec", "create", null, null]', '/a /b']);
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const now = Object.fromEntries(spec.process.env.map((e) => [e.slice(0, e.indexOf('=')), e.slice(e.indexOf('=') + 1)]));
  assert.equal(now.NO_PROXY, 'mine');
  assert.equal(now.EMPTY, '');
  assert.match(now.no_proxy, /localhost/);
  assert.match(now.HTTPS_PROXY, /^http:/);
  assert.match(now.JAVA_TOOL_OPTIONS, /proxyHost.* -Xmx64m$/);
  assert.deepEqual(spec.mounts.map((m) => m.destination), ['/data', '/dev/sandbox-trusted.crt', '/dev/sandbox-trusted.p12']);
});

test('Claude uses the Docker files of a project, and there is no special kind for one language', () => {
  assert.match(guide({ name: 'a-abcd', repoName: 'a' }), /docker compose up -d/);
  // Projects often have only their own Dockerfile, and no compose file that starts them all.
  assert.match(guide({ name: 'a-abcd', repoName: 'a' }), /docker build -t shop-api \. && docker run -d --name shop-api --network apps/);
  assert.deepEqual(Object.keys(DEFAULT_PROFILES), ['strict', 'web']);
});

test('old images are only the ones Docker made for Claude, that nothing uses, and never the newest', async () => {
  const { sortImages, sizeWords, memoryWords } = await import('../src/usage.mjs');
  const image = (id, day, containers, ...names) => ({ id, created_at: `2026-12-${day}`, containers, names, size: 1000, unique_size: 900 });
  const claude = 'docker.io/sbx/claude@sha256:aa';
  const kit = 'docker.io/library/sandbox-kit-assembled:bb';
  const all = [
    image('oldest', '01', 0, claude), image('used', '02', 1, kit, claude), image('newest', '09', 0, kit),
    image('saved', '01', 0, 'docker.io/library/my-own:v1'), image('both', '01', 0, claude, 'docker.io/library/my-own:v2'), image('nameless', '01', 0),
  ];
  assert.deepEqual(sortImages(all).old.map((i) => i.id), ['oldest']);
  assert.equal(sortImages(all).size, 5400);
  assert.deepEqual([sizeWords(0), sizeWords(5), sizeWords(412e6), sizeWords(12.6e9), sizeWords(563e9), memoryWords(24 * 1024 ** 3)], ['0 MB', 'under 1 MB', '412 MB', '12.6 GB', '563 GB', '24.0 GB']);
});

test("commits get the person's own name, and the review knows which of their own checks do not run", async () => {
  const { authorOf, inspectRepo, NOBODY, ownChecks } = await import('../src/projects.mjs');
  const { folder } = await throwawayRepo(path.join(temp, 'own-name'));
  const set = (key, value) => git(folder, ['config', key, value]);
  await set('user.name', 'Ada Lovelace');
  await set('user.email', 'ada@acme.example');
  assert.deepEqual(await authorOf(folder), { name: 'Ada Lovelace', email: 'ada@acme.example' });
  await set('user.email', '--global');
  assert.deepEqual(await authorOf(folder), NOBODY);
  assert.deepEqual(await ownChecks(folder), []);
  const hook = (file, text) => { fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), text, { mode: 0o755 }); };
  hook('.git/hooks/pre-push', '#!/bin/sh\ncommand -v git-lfs || exit 2\ngit lfs pre-push "$@"\n');
  assert.deepEqual(await ownChecks(folder), []);
  hook('.git/hooks/pre-push', '#!/bin/sh\nfind-secrets\n');
  assert.deepEqual(await ownChecks(folder), ['pre-push']);
  hook('.husky/pre-commit', 'npm test\n');
  await set('core.hooksPath', '.husky/_');
  assert.deepEqual(await ownChecks(folder), ['pre-commit']);
  // A password that was committed is told before the project is copied.
  fs.writeFileSync(path.join(folder, 'NuGet.Config'), '<add key="ClearTextPassword" value="made-up-1" />');
  await git(folder, ['add', 'NuGet.Config']);
  await git(folder, ['-c', 'user.name=T', '-c', 'user.email=t@localhost.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'x']);
  assert.deepEqual((await inspectRepo(folder)).secrets, ['NuGet.Config']);
});

test('a person reads what a website is, and what is not in the sandbox', async () => {
  const { whatIs } = await import('../src/sites.mjs');
  const { leftOut } = await import('../src/commands/create.mjs');
  assert.match(whatIs('production.cloudfront.docker.com'), /Docker Hub/);
  assert.match(whatIs('westeurope.data.mcr.microsoft.com'), /Microsoft/);
  for (const host of ['pypi.org.evil.example', 'evil-pypi.org', 'a.pypi.org', 'x.y.data.mcr.microsoft.com']) assert.equal(whatIs(host), null, host);
  assert.deepEqual(leftOut({ repoName: 'shop', uncommitted: 0, secrets: [] }), []);
  const [files, secrets] = leftOut({ repoName: 'shop', uncommitted: 2, secrets: ['a.pem'] });
  assert.match(files, /^2 files in shop .* are not in the sandbox/);
  assert.match(secrets, /`a\.pem`, which may hold secrets/);
  const said = [];
  reader('/x', (...events) => said.push(...events))({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } });
  assert.match(said.at(-1).text, /box terminal/);
});

test('one server inside the network can be opened, and everything around it stays closed', async () => {
  const { closedWithout, isInside, isNever, hasInsideName, OWN_NETWORK } = await import('../src/network.mjs');
  const has = (list, address) => {
    const rules = new net.BlockList();
    for (const one of list) { const [start, size] = one.split('/'); rules.addSubnet(start, Number(size), net.isIPv6(start) ? 'ipv6' : 'ipv4'); }
    return rules.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');
  };
  assert.deepEqual(closedWithout([]), OWN_NETWORK);
  const open = ['10.20.30.40', '172.16.0.1', '192.168.255.255', 'fd12:3456::9'];
  const closed = closedWithout(open);
  for (const one of open) assert.ok(!has(closed, one), one);
  for (const one of ['10.20.30.41', '10.20.30.39', '10.20.30.0', '10.0.0.0', '10.255.255.255', '172.16.0.0', '172.16.0.2', '172.31.255.255', '192.168.255.254', '192.168.0.1', 'fd12:3456::8', 'fd12:3456::a', 'fc00::1', '127.0.0.1', '169.254.169.254', '::1', 'fe80::1', '100.64.0.1']) assert.ok(has(closed, one), one);
  for (const one of ['11.0.0.1', '172.32.0.1', '8.8.8.8', '2606:4700::1']) assert.ok(!has(closed, one) && !isInside(one), one);
  for (const one of ['127.0.0.1', '169.254.169.254', '::1', '0.0.0.0']) assert.ok(isNever(one), one);
  assert.ok(hasInsideName('nexus.acme.corp') && !hasInsideName('api.acme.com'));
  assert.equal(parseHost('https://Nexus.acme.corp/nuget'), 'nexus.acme.corp');
});

test('a project remembers what was open in its sandboxes, and starts with what is open today', () => {
  const box = (repoPath, sites) => ({ repoPath, profile: 'web', status: 'ready', sites });
  saveSandbox('usual-aaaa', box('/code/usual', [{ host: 'registry.npmjs.org', access: 'read' }, { host: 'pypi.org', access: 'read' }, { host: 'api.acme.corp', access: 'full', inside: ['10.1.2.3'] }]));
  saveSandbox('other-aaaa', box('/code/other', [{ host: 'x.example', access: 'read' }]));
  assert.deepEqual(usualSites('/code/usual'), [{ host: 'pypi.org', access: 'read' }, { host: 'api.acme.corp', access: 'full', inside: true }]);
  forgetSites('/code/usual', ['pypi.org']);
  for (const name of ['usual-aaaa', 'other-aaaa']) forgetSandbox(name);
  assert.deepEqual(usualSites('/code/usual').map((s) => s.host), ['api.acme.corp']);
  assert.deepEqual(usualSites('/code/other'), []);
});

test('websites that Docker opens by itself are closed, unless they are on our lists', async () => {
  const { strangers } = await import('../src/commands/create.mjs');
  const { openedByKit } = await import('../src/sbx.mjs');
  const rule = (resources, more) => ({ scope: 'sandbox:a-abcd', decision: 'allow', editable: false, resource_type: 'network', resources, ...more });
  const opened = openedByKit([
    rule(['api.anthropic.com:443', 'platform.claude.com:443', 'mcp-proxy.anthropic.com:443', 'deb.debian.org:80']),
    rule(['github.com:443', '*.example.org:443', 'github.com:80']),
    rule(['mine.example'], { editable: true }), // opened by the person
    rule(['shut.example'], { decision: 'deny' }),
    rule(['other.example'], { scope: 'sandbox:b-abcd' }),
    rule(['**'], { resource_type: 'filesystem:read' }),
  ], 'a-abcd');
  for (const kind of ['strict', 'web']) assert.deepEqual(strangers(opened, getProfile(kind)), ['github.com', '*.example.org']);
  // Open for good means that uploads work too. So npm is still a stranger, and gets its own rule.
  assert.deepEqual(strangers(['registry.npmjs.org'], getProfile('web')), ['registry.npmjs.org']);
});

test('only src/agents knows how Claude Code works', async () => {
  const { agent } = await import('../src/agents/index.mjs');
  const src = path.join(import.meta.dirname, '..', 'src');
  // What puts the panel in Claude Code, where that is, and which files of a project change what an AI does.
  const mayKnow = ['commands/install.mjs', 'paths.mjs', 'risky.mjs'];
  for (const file of fs.readdirSync(src, { recursive: true }).map((f) => f.replaceAll('\\', '/'))) {
    if (!/\.(mjs|sh|py)$/.test(file) || file.startsWith('agents/') || mayKnow.includes(file)) continue;
    const found = fs.readFileSync(path.join(src, file), 'utf8').match(/\.claude\b(?!\.)|anthropic|claude\.com|claudeusercontent|claude-code|mcp__|stream-json|--resume/i);
    assert.equal(found, null, `${file} has ${found}`);
  }
  // The same guide for every tool, and it has nothing in it that only Claude Code has.
  const text = guide({ name: 'a-abcd', repoName: 'a' });
  assert.ok(agent.files({ name: 'a-abcd', profile: getProfile('web'), repoName: 'a', guide: text }).some(([, value]) => value === text));
  assert.match(text, /AGENTS\.md/);
});

test('two answers at once change the rules of one sandbox one after the other', async () => {
  const { alone } = await import('../src/state.mjs');
  const seen = [];
  const slow = (one) => alone('shop-k3fz', async () => {
    seen.push(`${one} in`);
    await new Promise((done) => setTimeout(done, 30));
    seen.push(`${one} out`);
    if (one === 'b') throw new Error('no');
  }).catch(() => {});
  await Promise.all(['a', 'b', 'c'].map(slow));
  assert.equal(seen.length, 6);
  for (let i = 0; i < 6; i += 2) assert.equal(seen[i].split(' ')[0], seen[i + 1].split(' ')[0]);
});
