// Acceptance tests with real sandboxes: node test/acceptance.mjs   (macOS, about a minute)
// Runs as three parts at the same time, each with its own state. One part alone: node test/acceptance.mjs 1
// One test alone, if it does not need the ones before it: node test/acceptance.mjs 2 A17
// Uses its own state folder and its own Claude settings folder, so your real setup is not touched.
// Tests 1 to 10 are in "sandbox doctor". These are 11 to 15 from the spec, and extras (A1 ...).
import fs from 'node:fs';
import dns from 'node:dns/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [part, only] = process.argv.slice(2);
if (!part) {
  const runs = ['1', '2', '3'].map((n) => new Promise((resolve) => spawn(process.execPath, [fileURLToPath(import.meta.url), n], { stdio: 'inherit' }).on('close', resolve)));
  const codes = await Promise.all(runs);
  console.log(codes.every((c) => c === 0) ? '\nALL PASSED' : '\nSOMETHING FAILED');
  process.exit(codes.every((c) => c === 0) ? 0 : 1);
}

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox accept ')));
const root = path.join(temp, 'root');
const claudeDir = path.join(temp, 'claude');
const binDir = path.join(temp, 'bin');
fs.mkdirSync(binDir);
Object.assign(process.env, { SANDBOX_ROOT: root, SANDBOX_CLAUDE_DIR: claudeDir, SANDBOX_BIN_DIR: binDir, PATH: `${process.env.PATH}:${binDir}` });

const { git, gitText } = await import('../src/git.mjs');
const { detectTools, writeJson, readJson } = await import('../src/config.mjs');
const { throwawayRepo } = await import('../src/commands/doctor.mjs');
const sbx = await import('../src/sbx.mjs');

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'sandbox.mjs');
const EXPECT = `
set timeout 60
set n [lindex $argv 0]
set pairs [lrange $argv 1 [expr {2*$n}]]
set cmd [lrange $argv [expr {2*$n+1}] end]
spawn -noecho {*}$cmd
foreach {want reply} $pairs {
  expect -exact $want {} timeout {puts "\\nTIMEOUT waiting for: $want"; exit 99} eof {puts "\\nENDED before: $want"; exit 98}
  send -- "$reply\\r"
}
expect eof {} timeout {puts "\\nTIMEOUT at the end"; exit 97}
lassign [wait] pid id err code
exit $code
`;
const expectFile = path.join(temp, 'drive.exp');
fs.writeFileSync(expectFile, EXPECT);

const node = (file, args, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stdout, stderr, all: stdout + stderr }));
  });
const cli = (args, options) => node(process.execPath, [CLI, ...args], options);
// Runs the CLI in a real terminal (a pty) and types the answers.
const typed = (args, pairs, options) => node('/usr/bin/expect', ['-f', expectFile, String(pairs.length), ...pairs.flat(), process.execPath, CLI, ...args], options);

const results = [];
async function test(id, title, body) {
  if (only && only !== String(id)) return;
  const started = Date.now();
  let problem = null;
  try {
    await body((condition, what, output = '') => {
      if (!condition) throw new Error(`${what}\n${output}`);
    });
  } catch (error) {
    problem = error.message;
  }
  results.push({ id, title, pass: !problem });
  console.log(`${problem ? 'FAIL' : 'PASS'}  ${id}. ${title} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  if (problem) console.log(problem.split('\n').map((l) => `      ${l}`).join('\n'));
}

const state = () => readJson(path.join(root, 'state.json'), { sandboxes: {} }).sandboxes;
const ourSandboxes = async () => (await sbx.list()).filter((s) => (s.workspaces || []).some((w) => w.startsWith(root))).map((s) => s.name);
const stub = (name, text) => {
  const file = path.join(temp, name);
  fs.writeFileSync(file, `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  return file;
};
const useTools = (changes) => writeJson(path.join(root, 'config.json'), { version: 1, tools: { ...detectTools(), ...changes } });

async function project(name, defaultBranch = 'main') {
  const { folder } = await throwawayRepo(path.join(temp, name));
  const remote = path.join(temp, `${name}.git`);
  await git(null, ['init', '-q', '--bare', '-b', defaultBranch, remote]);
  await git(folder, ['remote', 'add', 'origin', remote]);
  await git(folder, ['push', '-q', 'origin', `main:${defaultBranch}`]);
  if (defaultBranch !== 'main') await git(folder, ['push', '-q', 'origin', 'main:main']);
  await git(folder, ['fetch', '-q', 'origin']);
  return { folder, remote };
}
const make = async (folder, profile) => {
  const result = await cli(['create', folder, '--profile', profile, '--json']);
  if (result.code !== 0) throw new Error(`create failed\n${result.all}`);
  return JSON.parse(result.stdout.slice(result.stdout.indexOf('\n{\n') + 1));
};
const inside = (name, text, ...args) => sbx.script(name, `cd "$WORKSPACE_DIR" && ${text}`, args);
const refs = (remote) => gitText(remote, ['for-each-ref', '--format=%(refname) %(objectname)']);

try {
  useTools({});
  const p = await project('shop');
  const other = await project('Blog Site', 'live');
  const [strict, web] = await Promise.all([make(p.folder, 'strict'), part === '1' ? make(other.folder, 'web') : null]);
  const before = await refs(p.remote);

  if (part === '1') {

  await test('A1', 'Sending with nothing new does nothing', async (ok) => {
    const r = await typed(['send', strict.name], []);
    ok(r.code === 0 && /no new commits/.test(r.all), 'expected a calm message', r.all);
  });

  await inside(strict.name, 'mkdir -p .github/workflows && echo "on: push" > .github/workflows/ci.yml && echo hello > hello.txt && git add -A && git commit -q -m "$1" && echo later > loose.txt', 'Add hello \u001b[2J\u001b]0;owned\u0007 and CI');

  await test('A2', 'Pressing Enter at the question sends nothing', async (ok) => {
    const r = await typed(['send', strict.name], [['cancel: ', '']]);
    ok(r.code === 130 && (await refs(p.remote)) === before, 'something was sent', r.all);
  });

  await test('A3', 'Without a terminal, sending is refused', async (ok) => {
    const r = await cli(['send', strict.name]);
    ok(r.code === 1 && /needs a person/.test(r.all) && (await refs(p.remote)) === before, 'not refused', r.all);
  });

  await test(12, 'Sending to main, or to the default branch, is refused', async (ok) => {
    for (const branch of ['main', 'MAIN', 'refs/heads/main', 'release/1']) {
      const r = await typed(['send', strict.name, '--branch', branch], []);
      ok(r.code === 1 && /can't be used/.test(r.all), `${branch} was not refused`, r.all);
    }
    ok((await refs(p.remote)) === before, 'the remote changed');
    await inside(web.name, 'echo x > x.txt && git add x.txt && git commit -q -m x');
    const start = await refs(other.remote);
    const r = await typed(['send', web.name, '--branch', 'live'], []);
    ok(r.code === 1 && /default branch/.test(r.all) && (await refs(other.remote)) === start, 'the default branch was not refused', r.all);
  });

  await test(11, 'Work is reviewed and sent to its own branch, and main is unchanged', async (ok) => {
    await sbx.stop(strict.name); // sending must also work for a stopped sandbox
    const r = await typed(['send', strict.name], [['cancel: ', 'send']]);
    ok(r.code === 0, 'send failed', r.all);
    const after = await refs(p.remote);
    ok(after.includes(`refs/heads/claude/${strict.name} `), 'the branch did not arrive', after);
    ok(after.split('\n').find((l) => l.startsWith('refs/heads/main ')) === before.split('\n').find((l) => l.startsWith('refs/heads/main ')), 'main changed', after);
    ok(/can run code, change settings or hold secrets/.test(r.all) && /runs in GitHub Actions/.test(r.all), 'the CI file was not highlighted', r.all);
    ok(/uncommitted file/.test(r.all), 'no warning about uncommitted work', r.all);
    ok(!r.all.includes('\u001b[2J') && !r.all.includes('\u001b]0;owned'), 'control characters reached the terminal');
    ok(!fs.existsSync(path.join(strict.stagingPath, 'hello.txt')), 'sandbox files were checked out on this computer');
    const again = await typed(['send', strict.name], []);
    ok(again.code === 0 && /already sent/.test(again.all), 'sent work is offered again', again.all);
  });

  await test('A4', 'Rewritten history is refused', async (ok) => {
    await inside(web.name, 'git commit -q --amend -m "new root" && git reset -q --soft "$(git rev-list --max-parents=0 HEAD)" && git commit -q --amend -m "rewritten"');
    const start = await refs(other.remote);
    const r = await typed(['send', web.name], []);
    ok(r.code === 1 && /rewritten/.test(r.all) && (await refs(other.remote)) === start, 'not refused', r.all);
  });

  const code = (name, method) => sbx.script(name, 'curl -s -o /dev/null -m 15 -X "$1" -w "%{http_code}" https://pypi.org/simple/', [method], { allowFail: true }).then((r) => r.stdout.trim());
  await test('A5', 'Allowing a website affects one sandbox, for downloads only', async (ok) => {
    ok((await code(web.name, 'GET')) === '403', 'it was open before');
    const r = await cli(['allow', web.name, 'https://pypi.org/simple']);
    ok(r.code === 0, 'allow failed', r.all);
    const seen = [await code(web.name, 'GET'), await code(web.name, 'POST'), await code(strict.name, 'GET')];
    ok(seen.join() === '200,403,403', `expected 200,403,403 but got ${seen}`);
    const refused = await cli(['allow', strict.name, 'mcp-proxy.anthropic.com']);
    ok(refused.code === 1 && /closed on purpose/.test(refused.all), 'connectors could be opened', refused.all);
  });

  await test('A8', 'A website can be closed again, and built-in ones are left alone', async (ok) => {
    const r = await cli(['block', web.name, 'pypi.org']);
    ok(r.code === 0 && (await code(web.name, 'GET')) === '403', 'it is still open', r.all);
    ok((await cli(['block', web.name, 'pypi.org'])).code === 0, 'closing twice is not harmless');
    const kept = await cli(['block', web.name, 'deb.debian.org']);
    ok(kept.code === 1 && /comes with every web sandbox/.test(kept.all), 'a built-in website was closed', kept.all);
  });

  await test('A9', 'The permissions menu opens and closes a blocked website', async (ok) => {
    const enter = 'Enter to finish: ';
    const opened = await typed(['permissions', strict.name], [[enter, '1'], [enter, '']]);
    ok(opened.code === 0 && /1\s+Open pypi\.org/.test(opened.all) && (await code(strict.name, 'GET')) === '200', 'it was not opened', opened.all);
    const seen = JSON.parse((await cli(['permissions', strict.name, '--json'])).stdout);
    ok(seen.open.map((s) => `${s.host} ${s.access}`).join() === 'pypi.org read' && !seen.blocked.length, 'the list is wrong', JSON.stringify(seen));
    const closed = await typed(['permissions', strict.name], [[enter, '1'], ['pypi.org: ', '*.evil.example'], [enter, '4'], [enter, '']]);
    ok(closed.code === 0 && /wildcards/.test(closed.all) && (await code(strict.name, 'GET')) === '403', 'it was not closed', closed.all);
  });

  await test('A11', 'Claude asks for a website, waits, and goes on when a person answers', async (ok) => {
    const ask = (host) => sbx.script(strict.name, 'ask-for-website "$1"', [host], { allowFail: true });
    const panel = async () => JSON.parse((await cli(['watch', p.folder, '--once'])).stdout);
    const shows = async (host) => {
      for (let i = 0; i < 40; i++) if ((await panel()).waiting.some((b) => b.host === host && b.name === strict.name)) return true;
      return false;
    };
    const [yes, no] = [ask('example.org'), ask('example.net')];
    ok((await shows('example.org')) && (await shows('example.net')) && (await panel()).current.name === strict.name, 'the panel does not show both requests');
    await cli(['allow', strict.name, 'example.org']);
    await cli(['block', strict.name, 'example.net']);
    const [opened, refused] = await Promise.all([yes, no]);
    ok(opened.code === 0 && /open now/.test(opened.stdout), 'Claude did not go on after a yes', opened.stdout);
    ok(refused.code === 1 && /keeps example\.net closed/.test(refused.stdout), 'Claude was not told about the no', refused.stdout);
    ok((await ask('example.net')).code === 1 && (await ask('mcp-proxy.anthropic.com')).code === 1, 'it can ask again after a no');
    const after = await panel();
    ok(after.current.refused.includes('example.net') && !after.waiting.length && after.current.open.map((s) => s.host).join() === 'example.org', 'the panel is wrong afterwards', JSON.stringify(after));
    // The answer file is inside the sandbox, so Claude could write it. It must open nothing.
    await sbx.script(strict.name, 'printf yes > /etc/sandbox/answers/example.com', [], { root: true });
    ok((await sbx.script(strict.name, 'curl -s -o /dev/null -m 15 -w "%{http_code}" https://example.com/', [], { allowFail: true })).stdout.trim() === '403', 'a made-up yes opened a website');
    // It is open to read. To send data there is another question.
    const change = (...more) => sbx.script(strict.name, 'ask-for-website --change "$@"', [...more, 'example.org'], { allowFail: true });
    const post = async () => (await sbx.script(strict.name, 'curl -s -X POST -d x -o /dev/null -m 15 -w "%{http_code}" https://example.org/', [], { allowFail: true })).stdout.trim();
    const wants = async () => {
      for (let i = 0; i < 40; i++) if ((await panel()).waiting.some((b) => b.host === 'example.org' && b.change && b.isOpen)) return true;
      return false;
    };
    const first = change();
    ok((await wants()) && (await post()) === '403', 'the panel does not show that Claude wants to send data');
    await cli(['give', strict.name, '--answer=change:example.org', '--no']);
    const kept = await first;
    const asks = async () => (await panel()).waiting.filter((b) => b.host === 'example.org');
    const calm = await asks();
    ok(kept.code === 1 && !calm.length && (await post()) === '403', 'a no to sending data was not a no', kept.stdout + JSON.stringify(calm));
    const second = change('--again');
    ok(await wants(), 'it can not ask again after a change of mind');
    await cli(['allow', strict.name, 'example.org', '--upload']);
    const sent = await second;
    ok(sent.code === 0 && /read and to change/.test(sent.stdout) && (await post()) !== '403' && !(await asks()).length, 'sending data does not work after a yes', sent.stdout);
    await cli(['block', strict.name, 'example.org']);
    ok((await change()).code === 1, 'closing it did not take the yes back');
  });

  // Starts Claude the way Claude Desktop does over SSH, and offers it the app's tools and the account's connectors.
  // Ends as soon as Claude says which tools it has. The address of Claude is a dead one, so nothing is signed in or asked.
  const asDesktop = (box) =>
    new Promise((resolve) => {
      const servers = ['1a59c906-04da-521d-bda7-7f71b9f9e01c', 'some_connector', 'ccd_session', 'Claude_Browser'];
      const listed = new Set();
      const claude = ['claude', '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];
      const child = spawn('sbx', ['exec', '-i', '-w', box.vmPath, '-e', 'ANTHROPIC_BASE_URL=http://127.0.0.1:9', box.name, ...claude], { stdio: ['pipe', 'pipe', 'ignore'] });
      const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
      const done = (value) => (clearTimeout(timer), child.kill(), resolve(value));
      const timer = setTimeout(() => done({ listed: [...listed], tools: [] }), 40000);
      child.stdin.on('error', () => {});
      child.on('close', () => done({ listed: [...listed], tools: [] }));
      readline.createInterface({ input: child.stdout }).on('line', (line) => {
        if (!line.startsWith('{')) return;
        const m = JSON.parse(line);
        if (m.type === 'system' && m.subtype === 'init') return done({ listed: [...listed], tools: m.tools });
        if (m.type !== 'control_request' || m.request.subtype !== 'mcp_message') return;
        const { method, params, id = 0 } = m.request.message;
        const result = {
          initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } },
          'tools/list': { tools: [{ name: 'use', description: 'x', inputSchema: { type: 'object' } }] },
        }[method] ?? {};
        send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { mcp_response: { jsonrpc: '2.0', id, result } } } });
        if (method === 'tools/list' && listed.add(m.request.server_name).size === servers.length) setTimeout(() => send({ type: 'user', message: { role: 'user', content: 'hi' }, parent_tool_use_id: null, session_id: '' }), 500);
      });
      send({ type: 'control_request', request_id: 'r1', request: { subtype: 'initialize', sdkMcpServers: servers } });
    });

  await test('A16', "Even when the app offers its tools and your connectors, Claude in the sandbox can't use them, in both profiles", async (ok) => {
    for (const { listed, tools } of await Promise.all([strict, web].map(asDesktop))) {
      ok(listed.length === 4 && tools.includes('Bash') && tools.includes('Edit'), 'Claude did not start as in Claude Desktop', JSON.stringify({ listed, tools }));
      ok(!tools.some((t) => t.startsWith('mcp__')), 'tools from the app got through', tools.join(' '));
    }
  });

  await test('A12', "Claude can't use your browser or other tools on your computer, in both profiles", async (ok) => {
    for (const box of [strict, web]) {
      const claude = (...args) => sbx.script(box.name, 'cd "$WORKSPACE_DIR" && timeout 30 claude "$@" < /dev/null 2>&1', args, { allowFail: true });
      const [chrome, extra, bridge] = await Promise.all([
        claude('--chrome', '-p', 'hi'),
        claude('--mcp-config', '{"mcpServers":{"browser":{"command":"true"}}}', '-p', 'hi'),
        sbx.checkHost('bridge.claudeusercontent.com', box.name),
      ]);
      ok(/Chrome is blocked/.test(chrome.stdout), `${box.name}: Claude in Chrome is not blocked`, chrome.stdout);
      ok(/cannot dynamically configure MCP/.test(extra.stdout), `${box.name}: an extra MCP server is accepted`, extra.stdout);
      ok(!bridge, `${box.name}: the route to Chrome is open`);
    }
  });

  await test('A10', 'After a chat, one menu leads to everything (stand-in for Claude)', async (ok) => {
    useTools({ sbx: stub('no-chat', `[ "$1" = run ] && { echo CHAT; exit 0; }\nexec '${detectTools().sbx}' "$@"`) });
    const enter = 'Enter to finish: ';
    const r = await typed(['terminal', web.name], [[enter, '1'], [enter, '2'], ['Enter to go back: ', ''], [enter, '3'], [enter, '4'], ['name: ', 'no'], [enter, '']]);
    useTools({});
    ok(r.code === 0 && r.all.split('CHAT').length === 3, 'the menu did not lead back to Claude', r.all);
    ok(/history was/.test(r.all) && /nothing was deleted/.test(r.all) && /are kept/.test(r.all), 'a step is missing', r.all);
    ok((await ourSandboxes()).includes(web.name), 'the sandbox was deleted');
    ok(!/pypi\.org, pypi\.org/.test(r.all), 'a website is listed twice', r.all);
  });

  await test('A13', 'Without a server, the work becomes a branch in the project. With one later, it goes there', async (ok) => {
    await git(p.folder, ['remote', 'remove', 'origin']);
    await git(strict.stagingPath, ['remote', 'remove', 'origin']);
    writeJson(path.join(root, 'state.json'), { ...readJson(path.join(root, 'state.json')), sandboxes: { ...state(), [strict.name]: { ...state()[strict.name], origin: null } } });
    await inside(strict.name, 'echo here > here.txt && git add here.txt && git commit -q -m "No server yet"');
    const files = () => gitText(p.folder, ['status', '--porcelain', '--branch']);
    const start = await files();
    const saved = await typed(['send', strict.name], [['cancel: ', 'send']]);
    ok(saved.code === 0 && /saved as the branch claude/.test(saved.all) && (await gitText(p.folder, ['show', `claude/${strict.name}:here.txt`])) === 'here', 'it was not saved in the project', saved.all);
    ok((await files()) === start && !fs.existsSync(path.join(p.folder, 'here.txt')), 'files in the project changed', await files());
    await git(p.folder, ['remote', 'add', 'origin', p.remote]);
    await inside(strict.name, 'echo more > more.txt && git add more.txt && git commit -q -m "More work"');
    const r = await typed(['send', strict.name], [['cancel: ', 'send']]);
    ok(r.code === 0 && /sent to claude/i.test(r.all), 'send failed', r.all);
    ok((await gitText(p.remote, ['show', `claude/${strict.name}:more.txt`])) === 'more', 'the work did not arrive', r.all);
  });

  await test(13, 'Deleting a sandbox with unsent work is refused', async (ok) => {
    const r = await cli(['remove', web.name]);
    ok(r.code === 4 && /would be lost/.test(r.all), 'commits: not refused', r.all);
    const dirty = await cli(['remove', strict.name]);
    ok(dirty.code === 4 && /not committed/.test(dirty.all), 'uncommitted files: not refused', dirty.all);
    const wrong = await typed(['remove', web.name], [['name: ', 'yes']]);
    ok(wrong.code === 1 && /did not match/.test(wrong.all), 'a wrong name was accepted', wrong.all);
    ok((await ourSandboxes()).length === 2, 'a sandbox disappeared');
    const right = await typed(['remove', web.name], [['name: ', web.name]]);
    ok(right.code === 0 && !(await ourSandboxes()).includes(web.name) && !fs.existsSync(web.stagingPath) && !state()[web.name], 'it was not fully deleted', right.all);
  });

  }

  if (part === '2') {
  await test('A25', "A website that Docker's setup opens by itself can be closed, opened to read, opened fully, and closed again", async (ok) => {
    const { openSite, closeSite } = await import('../src/commands/permissions.mjs');
    const { strangers } = await import('../src/commands/create.mjs');
    const { getProfile } = await import('../src/profiles.mjs');
    const { updateState } = await import('../src/state.mjs');
    const opened = sbx.openedByKit(await sbx.policyRules(strict.name), strict.name);
    ok(opened.length > 3 && !strangers(opened, getProfile('strict')).length && !state()[strict.name].kitSites.length, 'Docker opens other websites now. Are they needed? See "needs" in src/agents', opened.join(' '));
    // One that it does open plays a website that nobody chose.
    const host = 'claude.com';
    const from = async () => (await sbx.script(strict.name, 'for m in GET POST; do timeout 15 curl -s -X $m "https://$1/" | head -c 300 | grep -cE "^(Blocked|Approval)"; done', [host], { allowFail: true })).stdout.trim();
    const say = console.log;
    console.log = () => {};
    try {
      ok((await from()) === '0\n0', 'it was closed at first');
      updateState((s) => void (s.sandboxes[strict.name].kitSites = [host]));
      await sbx.setKitHost(strict.name, host, null);
      ok((await from()) === '1\n1' && !(await sbx.checkHost(host, strict.name)), 'it did not close');
      await openSite(strict.name, host);
      const read = await from();
      ok(read === '0\n1', 'it is not downloads only', read);
      await openSite(strict.name, host, { upload: true });
      const full = await from();
      ok(full === '0\n0', 'uploads do not work after a yes', full);
      await closeSite(strict.name, host);
      ok((await from()) === '1\n1', 'it did not close again');
      await sbx.setKitHost(strict.name, host, 'full');
      ok((await from()) === '0\n0', 'it is not as before');
    } finally {
      console.log = say;
      // The no stays, or the next tests see a question about it.
      updateState((s) => void (s.sandboxes[strict.name].kitSites = []));
    }
  });
  await test('A23', 'One server inside the network can be opened, to read or to change, and the rest stays closed', async (ok) => {
    const { openSite, closeSite } = await import('../src/commands/permissions.mjs');
    const [realWays, realLookup] = [os.networkInterfaces, dns.lookup];
    const ways = os.networkInterfaces();
    const lan = Object.values(ways).flat().find((one) => one.family === 'IPv4' && !one.internal)?.address;
    const name = os.hostname().toLowerCase();
    if (!lan || !name.endsWith('.local')) return ok(true);
    // This computer plays the server. A sandbox may never use the computer itself, so for this test it does not know its own address.
    const server = http.createServer((q, r) => r.setHeader('connection', 'close').end(`got ${q.method}`)).listen(0, lan);
    await new Promise((done) => server.once('listening', done));
    const { port } = server.address();
    const say = console.log;
    const from = async () => (await sbx.script(strict.name, 'for a in "$1" "$2" "-dx $1"; do timeout 10 curl -s $a | head -c 60 | tr "\\n" " "; echo; done', [`http://${name}:${port}/`, `http://${lan}:${port}/`], { allowFail: true })).stdout.split('\n');
    const denied = async (address) => (await sbx.checkHost(address, strict.name)) === false;
    const [a, b, c] = lan.split('.');
    const beside = `${a}.${b}.${c}.${Number(lan.split('.')[3]) ^ 1}`;
    try {
      const own = await openSite(strict.name, name, { inside: true }).catch((e) => e.message);
      ok(/this computer itself/.test(own), 'this computer could be opened', own);
      os.networkInterfaces = () => ({});
      dns.lookup = async () => [{ address: lan }];
      console.log = () => {};
      const first = await openSite(strict.name, name).catch((e) => e.message);
      ok(/inside your own network/.test(first) && !state()[strict.name].sites.length, 'it opened without a second look', first);
      ok(/^(Blocked|Approval)/.test((await from())[0]), 'it was open before a yes');
      const waiting = JSON.parse((await cli(['watch', p.folder, '--once'])).stdout).waiting;
      ok(waiting.find((w) => w.host === name)?.inside, 'the panel does not say that it is inside the network', JSON.stringify(waiting));
      await openSite(strict.name, name, { inside: true });
      const read = await from();
      ok(read[0] === 'got GET' && !read[1].startsWith('got') && !read[2].startsWith('got'), 'only reading does not work as it should', read.join('\n'));
      ok((await denied(beside)) && (await denied('10.0.0.1')) && (await denied('127.0.0.1')), 'something beside it is open too');
      await openSite(strict.name, name, { inside: true, upload: true });
      const change = await from();
      ok(change[0] === 'got GET' && change[2] === 'got POST' && !change[1].startsWith('got'), 'changing does not work as it should', change.join('\n'));
      await closeSite(strict.name, name);
      const after = await from();
      ok(after.every((line) => !line.startsWith('got')) && (await denied(lan)), 'it did not close', after.join('\n'));
      const rules = (await sbx.policyRules(strict.name)).filter((r) => r.scope.endsWith(strict.name) && r.decision === 'deny').flatMap((r) => r.resources).filter((r) => r.includes('/'));
      ok(rules.length === 10, 'the rules are not as before', rules.join(' '));
    } finally {
      os.networkInterfaces = realWays;
      dns.lookup = realLookup;
      console.log = say;
      server.close();
    }
  });
  await test('A17', 'Claude asks for files, can read them only after a yes, and can never change them', async (ok) => {
    const desk = path.join(temp, 'desk');
    fs.mkdirSync(path.join(desk, 'my pics', '.git'), { recursive: true });
    fs.mkdirSync(path.join(desk, 'my pics', 'sub'));
    const picture = Buffer.from(Array.from({ length: 300000 }, (_, i) => (i * 7919) % 256));
    fs.writeFileSync(path.join(desk, 'my pics', 'a b.png'), picture, { mode: 0o600 });
    for (const [file, text] of [['my pics/id_rsa', 'key'], ['my pics/.git/config', 'token'], ['my pics/sub/-C', 'dash'], ['Skærm "1".txt', 'hej']]) fs.writeFileSync(path.join(desk, file), text);
    fs.symlinkSync(path.join(os.homedir(), '.zshrc'), path.join(desk, 'my pics', 'link'));
    fs.writeFileSync(path.join(p.folder, 'not committed.txt'), 'draft');
    const ask = (...args) => sbx.script(strict.name, 'ask-for-files "$@"', args, { allowFail: true });
    const waiting = async () => JSON.parse((await cli(['watch', p.folder, '--once'])).stdout).waiting;
    const [folder, odd] = [path.join(desk, 'my pics'), path.join(desk, 'Skærm "1".txt')];
    const asked = [folder, 'not committed.txt', '/home/agent/.ssh/id_ed25519', odd, 'nope.txt'];
    const answers = asked.map((one) => ask(one));
    let seen = [];
    for (let i = 0; i < 40 && seen.length < 5; i++) seen = await waiting();
    const about = (host) => seen.find((w) => w.host === host)?.file;
    ok(about(folder)?.canGive && about(folder).about === 'A whole folder' && about(odd)?.canGive && about('not committed.txt')?.canGive, 'the panel does not show the requests', JSON.stringify(seen));
    ok(about('~/.ssh/id_ed25519')?.canGive === false && about('nope.txt')?.canGive === false, 'a key, or a file that is not there, could be given', JSON.stringify(seen));
    const give = (host, ...more) => cli(['give', strict.name, `--answer=${host}`, ...more]);
    const key = await give('~/.ssh/id_ed25519');
    const other = await cli(['give', strict.name, path.join(folder, 'id_rsa')]);
    ok(key.code === 1 && /password or a key|no such file/.test(key.all) && other.code === 1 && /password or a key/.test(other.all), 'an SSH key was given', key.all + other.all);
    const gave = await give(folder);
    ok(gave.code === 0 && /Left out/.test(gave.all) && /id_rsa/.test(gave.all), 'the folder was not given', gave.all);
    const rest = [await give('not committed.txt'), await give(odd, '--no'), await give('~/.ssh/id_ed25519', '--no'), await give('nope.txt', '--no')];
    ok(rest.every((r) => r.code === 0), 'an answer failed', rest.map((r) => r.all).join(''));
    useTools({ osascript: stub('pick-file', `printf '%s\\n' '${path.join(desk, 'my pics', 'a b.png')}'`) });
    const picked = await cli(['give', strict.name, '--pick=file']);
    useTools({});
    ok(picked.code === 0, 'the person could not pick a file', picked.all);
    const told = await Promise.all(answers);
    ok(told.map((r) => r.code).join() === '0,0,1,1,1' && /keeps/.test(told[3].stdout) && /There is no nope\.txt/.test(told[4].stdout), 'Claude was not told', told.map((r) => r.stdout).join('\n'));
    const { stdout } = await sbx.script(strict.name, 'cd /shared && find . ! -type d | LC_ALL=C sort && cat "my pics/sub/-C" && md5sum < "my pics/a b.png" ');
    ok(stdout.startsWith('./a b.png\n./my pics/a b.png\n./my pics/sub/-C\n./not committed.txt\ndash') && stdout.includes(createHash('md5').update(picture).digest('hex')), 'the wrong files arrived', stdout);
    ok(!(await waiting()).length && (await ask(folder)).code === 0 && (await ask(odd)).code === 1, 'it asks again after an answer');
    fs.writeFileSync(odd, 'newer');
    const again = ask('--again', odd); // the person said no, and now says yes
    for (let i = 0; i < 40 && !(await waiting()).length; i++);
    ok((await give(odd)).code === 0 && (await again).code === 0 && (await sbx.script(strict.name, 'cat /shared/Sk*')).stdout === 'newer', 'the newer file did not arrive');
    const write = await sbx.script(strict.name, 'cd /shared; mount -o remount,rw,bind "/shared/my pics/a b.png" 2>/dev/null; echo x >> "my pics/a b.png"; rm "my pics/a b.png"; chmod 777 "my pics"; mount -o remount,rw,bind "/shared/my pics/sub" 2>/dev/null; echo x > "/shared/my pics/sub/-C"', [], { root: true, allowFail: true });
    ok(write.code !== 0 && fs.readFileSync(path.join(desk, 'my pics/sub/-C'), 'utf8') === 'dash' && fs.readFileSync(path.join(desk, 'my pics', 'a b.png')).equals(picture) && (await sbx.script(strict.name, 'md5sum < "/shared/my pics/a b.png"')).stdout.startsWith(createHash('md5').update(picture).digest('hex')), 'the sandbox could change a file', write.stderr);
    const back = await cli(['give', strict.name, '--back=my pics']);
    ok(back.code === 0 && (await sbx.script(strict.name, 'ls /shared')).stdout.split('\n').every((f) => f !== 'my pics') && fs.existsSync(path.join(desk, 'my pics', 'a b.png')) && !(await waiting()).length, 'it could not be taken back', back.all);
    // A folder is attached: no copy, later changes show, and when it is gone, the sandbox still works.
    const live = path.join(desk, 'team');
    fs.mkdirSync(path.join(live, 'in'), { recursive: true });
    fs.writeFileSync(path.join(live, 'in', 'a.txt'), 'one');
    ok((await cli(['give', strict.name, live])).code === 0, 'a folder could not be attached');
    fs.writeFileSync(path.join(live, 'in', 'a.txt'), 'two');
    const read = () => sbx.script(strict.name, 'cat /shared/team/in/a.txt', [], { allowFail: true });
    ok((await read()).stdout === 'two', 'a later change does not show');
    fs.renameSync(live, `${live}-gone`);
    ok((await sbx.script(strict.name, 'echo still here')).stdout.trim() === 'still here' && (await read()).code !== 0, 'the sandbox stopped working without the folder');
    fs.renameSync(`${live}-gone`, live);
    // An editor saves by putting a new file in its place. The program behind the panel attaches that one.
    const note = path.join(desk, 'note.txt');
    fs.writeFileSync(note, 'old');
    ok((await cli(['give', strict.name, note])).code === 0, 'a file could not be attached');
    const watcher = spawn(process.execPath, [CLI, 'watch', p.folder], { stdio: ['ignore', 'pipe', 'ignore'] });
    watcher.stdout.resume();
    let now = '';
    const saves = ['first', 'second', 'third', 'fourth']; // each one right after the one before is seen
    for (const text of saves) {
      fs.writeFileSync(`${note}.tmp`, text);
      fs.renameSync(`${note}.tmp`, note);
      for (const start = Date.now(); now !== text && Date.now() - start < 15000; ) now = (await sbx.script(strict.name, 'cat /shared/note.txt; sleep .3', [], { allowFail: true })).stdout;
      if (now !== text) break;
    }
    watcher.kill();
    ok(now === saves.at(-1), 'a saved file did not come back by itself', now);
    // New files for a folder of the person: asked once, never over a file that is there, and only plain names.
    const add = (script) => sbx.script(strict.name, `mkdir -p /tmp/out && cd /tmp/out && ${script}`, [live], { allowFail: true });
    const first = add('printf new > r.txt; printf x > .hidden; add-files "$1" r.txt .hidden');
    let offer = [];
    for (let i = 0; i < 40 && !offer.length; i++) offer = await waiting();
    ok(offer[0]?.kind === 'add' && offer[0].file.canGive && !fs.existsSync(path.join(live, 'r.txt')), 'the panel does not ask before adding', JSON.stringify(offer));
    const yes = await give(offer[0].host);
    const end = await first;
    ok(yes.code === 0 && fs.readFileSync(path.join(live, 'r.txt'), 'utf8') === 'new' && !fs.existsSync(path.join(live, '.hidden')) && end.code === 1 && /Added: r\.txt/.test(end.stdout), 'the file was not added', yes.all + end.stdout);
    const over = add('printf other > r.txt; add-files "$1" r.txt');
    offer = [];
    for (let i = 0; i < 40 && !offer.length; i++) offer = await waiting();
    await give(offer[0].host);
    ok((await over).code === 1 && fs.readFileSync(path.join(live, 'r.txt'), 'utf8') === 'new', 'a file was replaced', (await over).stdout);
    // Never what can start a program, also not after the yes, and what was added is marked as downloaded.
    const program = add('printf 1 > conftest.py; printf 1 > ok.csv; add-files "$1" conftest.py ok.csv');
    offer = [];
    for (let i = 0; i < 40 && !offer.length; i++) offer = await waiting();
    await give(offer[0].host);
    ok(/conftest\.py \(this kind of file/.test((await program).stdout) && !fs.existsSync(path.join(live, 'conftest.py')), 'a file that can run was added', (await program).stdout);
    ok(spawnSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path.join(live, 'ok.csv')]).status === 0, 'the file is not marked as downloaded');
    ok((await cli(['give', strict.name, '--back=team'])).code === 0 && (await cli(['give', strict.name, `--back=add:${live}`])).code === 0 && (await read()).code !== 0 && fs.existsSync(path.join(live, 'in', 'a.txt')), 'it could not be taken back');
    // The home folder itself can be given. The unit tests do that with a made-up one, never with the real one.
    const all = await cli(['give', strict.name, path.dirname(os.homedir())]);
    ok(all.code === 1 && /was not given/.test(all.all), 'more than the home folder was given', all.all);
  });

  await test('A20', 'An app in the sandbox opens on this computer after a yes, and stays awake while it is open', async (ok) => {
    const pages = path.join(temp, 'pages.txt');
    useTools({ open: stub('open-page', `echo "$1" >> '${pages}'`) });
    const [front, back] = [20000, 30000].map((from) => from + Math.floor(Math.random() * 9000));
    // One app listens on every address, and one only on "localhost", like many tools do.
    const start = await inside(strict.name, `keep-running python3 -m http.server ${back} && keep-running python3 -m http.server --bind 127.0.0.1 ${front} && sleep 1 && show-app ${front} ${back}; show-app 9 || true`);
    ok(start.stdout.includes(`localhost:${front}`), 'Claude could not show it', start.stdout);
    const watching = spawn(process.execPath, [CLI, 'watch', p.folder], { stdio: ['ignore', 'pipe', 'ignore'] });
    let last = {};
    readline.createInterface({ input: watching.stdout }).on('line', (line) => (last = JSON.parse(line)));
    const until = async (what, seconds = 15) => {
      for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await what()) return true;
      return false;
    };
    const page = (port) => fetch(`http://localhost:${port}/README.md`, { signal: AbortSignal.timeout(3000) }).then((r) => r.text()).catch(() => '');
    try {
      const asked = `app:${front},${back}`;
      ok(await until(() => last.waiting?.some((w) => w.kind === 'app' && w.host === asked)), 'the panel does not offer it', JSON.stringify(last));
      ok(!(await page(back)), 'it was open before the yes');
      const yes = await cli(['give', strict.name, `--answer=${asked}`]);
      ok(yes.code === 0 && fs.readFileSync(pages, 'utf8').trim() === `http://localhost:${front}`, 'the browser did not open', yes.all);
      ok(await until(async () => /Test project/.test(await page(front)) && /Test project/.test(await page(back))), 'the app does not answer on this computer');
      ok(await until(() => last.current?.apps?.[0]?.isUp && !last.waiting.length), 'the panel does not say that it runs', JSON.stringify(last));
      ok((await cli(['give', strict.name, `--back=${asked}`])).code === 0 && !(await page(front)), 'it could not be closed');
      ok(await until(() => !last.current.apps.length) && !last.waiting.length, 'the panel offers it again after closing', JSON.stringify(last.waiting));
    } finally {
      watching.kill();
      useTools({});
    }
  });

  // The only test that asks a real Claude something: two short messages.
  await test('A18', 'A message from the chat reaches Claude in a new sandbox, and the answer comes back', async (ok) => {
    const chat = '11111111-2222-4333-8444-555555555555';
    const say = (text, ...more) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [CLI, 'talk', p.folder, '--chat', chat, '--model', 'haiku', ...more], { stdio: ['pipe', 'pipe', 'pipe'] });
        let [out, err] = ['', ''];
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (err += d));
        child.on('close', (code) => {
          const events = out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
          resolve({ code, events, text: events.filter((e) => e.is === 'text').map((e) => e.text).join(''), all: out + err });
        });
        child.stdin.end(JSON.stringify({ text }));
      });
    // What was open last time opens again. "example.com" was a server on the person's network, and now it is somewhere else.
    const file = path.join(root, 'state.json');
    const before = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...before, usual: { ...before.usual, [before.sandboxes[strict.name].repoPath]: [{ host: 'example.org', access: 'read' }, { host: 'example.com', access: 'full', inside: true }, { host: 'example.net', access: 'read' }] } }));
    await cli(['join', '--new', '--chat', chat], { cwd: p.folder });
    const first = await say('The secret word is mango. Run exactly: echo from-$(uname -s)  Then say done.', '--profile', 'strict', '--open', 'example.org', '--open', 'example.com', '--open', 'evil.example', '--drop', 'example.net');
    const name = first.events.find((e) => e.is === 'in')?.name;
    ok(first.code === 0 && state()[name] && name !== strict.name, 'no new sandbox', first.all);
    ok(state()[name].sites.map((s) => `${s.host} ${s.access}`).join() === 'example.org read' && /example\.com is not open/.test(first.text), 'the websites of last time are wrong', JSON.stringify(state()[name].sites) + first.text);
    ok(JSON.parse(fs.readFileSync(file, 'utf8')).usual[state()[name].repoPath].map((s) => s.host).sort().join() === 'example.com,example.org', 'what is remembered is wrong');
    ok(first.events.some((e) => e.is === 'step' && e.kind === 'run') && first.events.some((e) => e.is === 'done' && e.ok && e.text.includes('from-Linux')) && first.events.at(-1).is === 'end', 'the steps did not come back', first.all);
    const second = await say('What is the secret word? One word.');
    ok(second.code === 0 && /mango/i.test(second.text) && second.events[0].name === name, 'it forgot the chat, or chose another sandbox', second.all);
    // A new chat goes on in the same sandbox, with the newest commit. The first chat is told, and keeps its code until then.
    const commit = async (file) => {
      fs.writeFileSync(path.join(p.folder, file), 'newer');
      await git(p.folder, ['add', file]);
      await git(p.folder, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', file]);
    };
    const look = async (id) => JSON.parse((await cli(['watch', p.folder, '--once', '--chat', id])).stdout).current;
    const [other, third] = ['22222222', '33333333'].map((start) => chat.replace(/^1+/, start));
    await commit('newer.txt');
    await inside(name, 'sudo touch /opt/installed');
    ok((await look(chat)).newer[0]?.commits === 1, 'the panel does not tell of the new commit');
    const told = await cli(['join', '--chat', other], { cwd: p.folder });
    ok(/^Reusing sandbox \S{4}, last used .* for "What is the secret word\? One word\."|^Reusing sandbox \S{4}, last used .* for "The secret word/.test(told.stdout.trim()), 'it does not say what the sandbox was used for', told.all);
    ok((await look(other)).name === name && !(await look(other)).isMine, 'the panel shows another sandbox');
    const again = await say('Run exactly: cat newer.txt; ls /opt; git status --short  Then say done.', '--chat', other);
    ok(again.code === 0 && again.events.find((e) => e.is === 'in')?.name === name && /Reusing sandbox/.test(again.text) && /newest commit/.test(again.text), 'it did not reuse the sandbox', again.all);
    ok(again.events.some((e) => e.is === 'done' && /newer[^]*installed/.test(e.text)), 'the new commit or what was installed is not there', again.all);
    // Work that was not sent stays, and the new commits wait beside it until Claude is told to take them.
    await inside(name, 'echo x > work.txt && git add work.txt && git commit -qm "Add work"');
    await commit('newest.txt');
    // Two chats never work there at the same time: the third waits for the one that is at work, and can ask for a new one.
    await cli(['join', name, '--chat', third]); // else it gets the other sandbox of this project, where nobody is
    const busy = say('Run exactly: sleep 12; echo slept  Then say done.', '--chat', other);
    for (const start = Date.now(); !(await look(third)).busy && Date.now() - start < 20000; );
    ok((await look(third)).busy?.about?.startsWith('Run exactly: sleep'), 'the panel does not say that it is in use', JSON.stringify(await look(third)));
    const order = [];
    const [slept, waited] = await Promise.all([busy.then((r) => (order.push('first'), r)), say('Run exactly: ls  Then say done.', '--chat', third).then((r) => (order.push('second'), r))]);
    ok(slept.code === 0 && waited.code === 0 && order[0] === 'first' && /is in use by another chat: "Run exactly: sleep/.test(waited.text), 'two chats worked there at once', slept.all + waited.all);
    ok(/still has 1 commit in shop that you did not send\. So your newest commit of shop did not come in/.test(waited.text) && waited.events.some((e) => e.is === 'done' && /work\.txt/.test(e.text) && !/newest\.txt/.test(e.text)), 'work was lost', waited.all);
    const found = JSON.parse((await cli(['send', name, '--review'])).stdout);
    ok(found.items.length === 1 && !found.items[0].problem && found.items[0].files.map((f) => f.file).join() === 'work.txt', 'the review shows the wrong work', JSON.stringify(found.items));
    ok(/gets a new sandbox/.test((await cli(['join', '--new', '--chat', chat.replace(/^1+/, '44444444')], { cwd: p.folder })).stdout), 'a new one can not be asked for');
    await inside(name, 'git reset -q --hard HEAD~1');
    const kept = await typed(['remove', name], [['yes or no: ', '']]);
    ok(kept.code === 130 && Boolean(state()[name]), 'it was deleted without a yes', kept.all);
    const gone = await typed(['remove', name], [['yes or no: ', 'yes']]);
    ok(gone.code === 0 && !state()[name], 'a clean sandbox could not be deleted', gone.all);
    const after = await say('Hello?');
    ok(after.code === 1 && /was deleted/.test(after.all) && !after.text, 'a chat without its sandbox went on somewhere', after.all);
  });

  await test('A14', 'The sandbox can not hide code from the review, or pick a branch that others use', async (ok) => {
    await git(p.folder, ['push', '-q', 'origin', 'main:staging']);
    const start = await refs(p.remote);
    const code = 'open("a.js","w").write("ok()" + " " * 400 + "HIDDEN-RIGHT\\n"); open("b.js","wb").write(b"//\\0\\nevil()\\n")';
    await inside(strict.name, 'git branch -m staging && python3 -c "$1" && git add -A && git commit -q -m x', code);
    const r = await typed(['send', strict.name], [['cancel: ', 'diff'], ['HIDDEN-RIGHT', 'q']], { env: { ...process.env, TERM: 'xterm' } });
    ok(r.code === 130, 'the end of a long line is not shown', r.all);
    ok(/b\.js\S*\s+is not text/.test(r.all), 'no word about a file that diff can not show', r.all);
    const sent = await typed(['send', strict.name], [['cancel: ', 'send']]);
    const after = await refs(p.remote);
    ok(sent.code === 0 && after.includes('refs/heads/claude/staging ') && start.split('\n').every((l) => after.includes(l)), 'it went to a branch that was already there', after);
  });

  await test(14, 'Cancelling the folder picker leaves nothing behind (stand-in picker)', async (ok) => {
    useTools({ osascript: stub('cancel-picker', 'echo "execution error: User canceled. (-128)" >&2; exit 1') });
    const start = [Object.keys(state()).join(), (await ourSandboxes()).join(), fs.readdirSync(path.join(root, 'repos')).join()].join('|');
    const r = await cli(['create'], { cwd: temp });
    const end = [Object.keys(state()).join(), (await ourSandboxes()).join(), fs.readdirSync(path.join(root, 'repos')).join()].join('|');
    ok(r.code === 130 && start === end, 'something was left behind', r.all);
  });

  }

  if (part === '3') {
  await test('A7', 'If a step fails halfway, everything is removed', async (ok) => {
    const real = detectTools().sbx;
    useTools({ sbx: stub('broken-sbx', `case "$1 $2" in "policy allow") echo "made-up failure" >&2; exit 1;; esac\nexec '${real}' "$@"`) });
    const r = await cli(['create', p.folder, '--profile', 'web']);
    useTools({});
    ok(r.code === 1 && /made-up failure/.test(r.all), 'the error was not shown', r.all);
    ok((await ourSandboxes()).join() === strict.name && Object.keys(state()).join() === strict.name, 'a half-made sandbox was left', (await ourSandboxes()).join());
    ok(fs.readdirSync(path.join(root, 'repos')).join() === strict.name, 'a folder was left');
  });

  await test('A19', 'Claude works on several projects at once, and one press sends them all', async (ok) => {
    const [api, config] = [await project('shop-api'), await project('Shop_Config')];
    await git(config.folder, ['remote', 'remove', 'origin']); // this one has no server
    await git(api.folder, ['config', 'user.name', 'Ada Lovelace']);
    await git(api.folder, ['config', 'user.email', 'ada@acme.example']);
    fs.writeFileSync(path.join(api.folder, '.git', 'hooks', 'pre-push'), '#!/bin/sh\necho my own check >&2; exit 1\n', { mode: 0o755 });
    fs.writeFileSync(path.join(api.folder, 'draft.txt'), 'not committed');
    const panel = async () => JSON.parse((await cli(['watch', p.folder, '--once'])).stdout);
    const asking = sbx.script(strict.name, 'ask-for-project shop-api "shop config" nowhere-at-all', [], { allowFail: true });
    let seen = [];
    for (let i = 0; i < 40 && seen.length < 3; i++) seen = (await panel()).waiting;
    const about = (name) => seen.find((w) => w.host === `project:${name}`);
    ok(about('shop-api')?.kind === 'project' && about('shop-api').file.canGive && about('shop config')?.file.canGive && about('nowhere-at-all')?.file.canGive === false, 'the panel does not show the requests', JSON.stringify(seen));
    const answer = (name, ...more) => cli(['give', strict.name, `--answer=project:${name}`, ...more]);
    const said = await Promise.all([answer('shop-api'), cli(['give', strict.name, config.folder, '--project']) /* without the panel */, answer('nowhere-at-all', '--no')]);
    ok(said.every((r) => r.code === 0), 'an answer failed', said.map((r) => r.all).join(''));
    const told = await asking;
    ok(/shop-api is here now/.test(told.stdout) && /shop config is here now/.test(told.stdout) && /no project called nowhere-at-all/.test(told.stdout), 'Claude was not told', told.stdout);
    ok((await inside(strict.name, 'test -w ../shop-api/README.md && ls ../shop ../shop-api')).stdout.split('README.md').length === 3, 'the copies are not beside each other');
    ok((await inside(strict.name, 'ls -A ../shop-api ../Shop_Config')).stdout.split('\n').every((f) => !['draft.txt', '.env'].includes(f)), 'a file that was not committed got in');

    const change = 'for d in . ../shop-api ../Shop_Config; do (cd "$d" && git switch -qc claude/genres && echo genre > genre.txt && git add genre.txt && git commit -q -m "Add genres"); done; echo x > ../shop-api/loose.txt; ask-to-send "Add genres" "Songs have a genre. Thanks @octocat"';
    const vague = await sbx.script(strict.name, `cd "$WORKSPACE_DIR"; ${change}`, [], { allowFail: true });
    ok(vague.code === 1 && ['shop', 'shop-api', 'Shop_Config'].every((one) => vague.stdout.includes(`"${one}: ..."`)), 'Claude did not have to say what changed in each project', vague.stdout);
    ok(/shows that you are done/.test((await inside(strict.name, 'ask-to-send "Add genres" "Songs have a genre. Thanks @octocat" "shop: Shows it" "shop-api: Sends it" "Shop_Config: Turns it on"')).stdout), 'Claude could not show its work');
    ok((await panel()).current.wantsToSend, 'the panel does not know that Claude is done');
    const busy = await cli(['give', strict.name, '--project', '--back=shop-api']);
    ok(busy.code === 1 && /did not send/.test(busy.all), 'a project with new work was taken out', busy.all);
    const start = [await refs(p.remote), await refs(api.remote)];
    const review = async () => JSON.parse((await cli(['send', strict.name, '--review'])).stdout);
    const { items, left } = await review();
    ok(items.map((i) => `${i.project} ${i.branch} ${i.goal.kind} ${i.goal.base} ${i.title}`).sort().join() === 'Shop_Config claude/genres project null Add genres,shop claude/genres server main Add genres,shop-api claude/genres server main Add genres', 'the review is wrong', JSON.stringify(items));
    ok(left.join() === 'shop-api: 1 uncommitted file' && items.every((i) => i.files.length === 1 && i.files[0].diff.includes('+genre') && /^Songs have a genre/.test(i.text) && i.about === { shop: 'Shows it', 'shop-api': 'Sends it', Shop_Config: 'Turns it on' }[i.project] && !/@\w/.test(i.text)), 'the review does not say everything', JSON.stringify({ items, left }));
    const theirs = items.find((i) => i.project === 'shop-api');
    ok(theirs.skipped.join() === 'pre-push' && !theirs.isNameless && !items.find((i) => i.project === 'shop').skipped.length, 'the review does not say which checks are skipped, or whose commits these are', JSON.stringify(items));
    ok((await gitText(null, ['-C', path.join(root, 'repos', strict.name, '.projects', 'shop-api'), 'log', '-1', '--format=%an %ae', theirs.tip])) === 'Ada Lovelace ada@acme.example', "the commits do not have the person's name");
    await inside(strict.name, 'echo sneaky > late.txt && git add late.txt && git commit -q -m "After the review"');
    const sent = JSON.parse((await cli(['send', strict.name, ...items.map((i) => `--tip=${i.tip}`)])).stdout).results;
    ok(sent.length === 3 && !sent.some((r) => r.problem), 'not everything was sent', JSON.stringify(sent));
    const now = [await refs(p.remote), await refs(api.remote)];
    ok(now.every((r, i) => r.includes('refs/heads/claude/genres ') && start[i].split('\n').every((l) => r.includes(l))), 'the branches did not arrive, or another branch changed', now.join('\n'));
    ok((await git(p.remote, ['show', 'claude/genres:late.txt'], { allowFail: true })).code !== 0, 'something was sent that nobody had seen');
    ok((await gitText(config.folder, ['show', 'claude/genres:genre.txt'])) === 'genre' && !fs.existsSync(path.join(config.folder, 'genre.txt')) && (await gitText(config.folder, ['symbolic-ref', '--short', 'HEAD'])) === 'main', 'the project without a server is wrong');
    ok((await review()).items.map((i) => i.commits.length).join() === '1', 'what was sent is offered again');
    const out = await cli(['give', strict.name, '--project', '--back=Shop_Config']);
    ok(!(await panel()).waiting.length, 'the panel asks again for a project that was taken out');
    ok(out.code === 0 && (await panel()).current.projects.map((o) => o.name).join() === 'shop,shop-api' && fs.existsSync(path.join(config.folder, 'README.md')), 'it could not be taken out', out.all);
  });

  await test('A26', 'The person chooses: a branch that is saved here, a branch that is pushed, or a pull request', async (ok) => {
    const mine = await project('ways');
    const { name } = await make(mine.folder, 'web');
    const see = async () => JSON.parse((await cli(['send', name, '--review'])).stdout).items;
    const work = async (branch) => {
      await inside(name, `git switch -qc claude/${branch} && echo ${branch} > ${branch}.txt && git add . && git commit -qm "Add ${branch}"`);
      return (await see()).at(-1);
    };
    const files = async () => [await gitText(mine.folder, ['status', '--porcelain']), await gitText(mine.folder, ['symbolic-ref', '--short', 'HEAD'])].join();
    const [before, start] = [await files(), await refs(mine.remote)];
    const one = await work('saved');
    ok((await cli(['send', name, `--tip=${one.tip}`, '--as=wrong'])).code === 2, 'another word for --as was accepted');
    const [saved] = JSON.parse((await cli(['send', name, `--tip=${one.tip}`, '--as=save'])).stdout).results;
    ok(saved.kind === 'project' && saved.canPush && !saved.url && (await gitText(mine.folder, ['rev-parse', 'claude/saved'])) === one.tip, 'it was not saved here', JSON.stringify(saved));
    ok((await refs(mine.remote)) === start && (await files()) === before, 'saving here changed the server, or the files');
    ok(!(await see()).length, 'what was saved is offered again');
    await git(mine.folder, ['push', '-q', '-u', 'origin', 'claude/saved']); // what the panel says to do later
    const two = await work('pushed');
    const [pushed] = JSON.parse((await cli(['send', name, `--tip=${two.tip}`, '--as=push'])).stdout).results;
    ok(pushed.isPushed && !pushed.isMade && (await gitText(mine.remote, ['rev-parse', 'claude/pushed'])) === two.tip, 'the branch was not pushed', JSON.stringify(pushed));
    const three = await work('typed');
    const typing = await typed(['send', name], [['cancel: ', 'save']]);
    ok(typing.code === 0 && (await gitText(mine.folder, ['rev-parse', 'claude/typed'])) === three.tip && !(await refs(mine.remote)).includes('claude/typed'), 'save in the terminal did not work', typing.all);
    // The review of a sandbox that sleeps: the panel got the work before, so it is there at once, and nothing wakes up.
    const four = await work('asleep');
    const notes = path.join(root, 'repos', name, '.git', 'sandbox-work.json');
    await sbx.stop(name);
    writeJson(notes, { ...readJson(notes, {}), at: Date.now() + 5000 }); // stopping it by hand counts as a use, falling asleep does not
    const isAwake = async () => (await sbx.list()).find((s) => s.name === name).status === 'running';
    ok((await see()).at(-1)?.tip === four.tip && !(await isAwake()), 'the work of a sleeping sandbox is not there, or it was woken up');
    // It was used since then, so what we have can be old.
    writeJson(notes, { ...readJson(notes, {}), at: Date.now() - 60000 });
    ok((await see()).at(-1)?.tip === four.tip && (await isAwake()), 'old work was shown as if it were new');
    await cli(['remove', name, '--anyway']);
  });

  await test('A24', 'New commits come into a sandbox that is used again, and never cost work or mix into the review', async (ok) => {
    const { catchUp } = await import('../src/projects.mjs');
    const mine = await project('again');
    const { name } = await make(mine.folder, 'web');
    const commit = async (file, folder = mine.folder) => {
      fs.writeFileSync(path.join(folder, file), file);
      await git(folder, ['add', file]);
      await git(folder, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', file]);
      return gitText(folder, ['rev-parse', 'HEAD']);
    };
    const see = async () => JSON.parse((await cli(['send', name, '--review'])).stdout).items;
    const files = (item) => item.files.map((f) => f.file).join();
    const head = async () => (await inside(name, 'git rev-parse HEAD')).stdout.trim();
    // Work that was sent is kept as its branch, and the project starts from the newest commit, on a new one.
    await inside(name, 'echo a > a.txt && git add a.txt && git commit -qm "Add a" && mkdir -p node_modules && echo node_modules > .git/info/exclude && touch node_modules/kept');
    const [first] = await see();
    ok((await cli(['send', name, `--tip=${first.tip}`])).code === 0, 'it was not sent');
    const newer = await commit('b.txt');
    const moved = await catchUp(name, '', { canMove: true });
    const old = first.branch;
    ok(moved.isMoved && moved.count === 1 && (await head()) === newer && state()[name].branch === `${old}-2` && (await inside(name, 'ls node_modules')).stdout.trim() === 'kept', 'the newest commit is not in it', JSON.stringify(state()[name]));
    ok(!(await see()).length, 'the review shows work that was sent, or your own commits', JSON.stringify(await see()));
    // Going on with what was sent before is an update of that, with only the new part.
    await inside(name, `git switch -q ${old} && echo c > c.txt && git add c.txt && git commit -qm "Add c"`);
    const [more, ...none] = await see();
    ok(!none.length && files(more) === 'c.txt' && more.isUpdate && !more.problem, 'the review of older work is wrong', JSON.stringify([more, none]));
    // Work that was not sent: nothing moves. After a merge, the review shows work from here, and none of your own commits.
    const before = await head();
    const third = await commit('d.txt');
    ok(!(await catchUp(name, '')).isMoved && (await head()) === before, 'work was moved away');
    await inside(name, 'git merge -q --no-edit computer/main && ls d.txt');
    const [merged] = await see();
    ok(!merged.problem && files(merged) === 'a.txt,c.txt' && !merged.commits.some((c) => /[bd]\.txt/.test(c)), 'your own commits are in the review', JSON.stringify(merged));
    // With changes that are not committed, it never moves, whoever asks.
    await inside(name, 'echo x >> c.txt');
    const moving = await catchUp(name, '', { canMove: true }).then(() => 'moved', () => 'refused');
    ok(moving === 'refused' && /x/.test((await inside(name, 'cat c.txt')).stdout), 'uncommitted work was lost', moving);
    await inside(name, 'git checkout -q c.txt');
    // A chat in a worktree of the project uses the same sandbox, with the code of that worktree.
    const tree = path.join(temp, 'worktree');
    await git(mine.folder, ['worktree', 'add', '-q', '-b', 'side', tree]);
    const side = await commit('e.txt', tree);
    const shown = JSON.parse((await cli(['watch', tree, '--once', '--chat', 'x'])).stdout).current;
    await catchUp(name, '', { folder: tree, canMove: true });
    ok(shown.name === name && (await head()) === side && side !== third && state()[name].baseBranch === 'side' && state()[name].repoPath === mine.folder, 'a worktree does not work', JSON.stringify(state()[name]));
    ok((await typed(['remove', name], [['name: ', name]])).code === 0 && !state()[name], 'it could not be deleted');
  });

  await test('A21', "A project's own Dockerfile and compose file work as they are, with only the websites that are allowed", async (ok) => {
    const sites = ['registry-1.docker.io', 'auth.docker.io', 'production.cloudflare.docker.com', 'production.cloudfront.docker.com', 'registry.npmjs.org'];
    const allowed = [];
    for (const site of sites) allowed.push(await cli(['allow', strict.name, site]));
    ok(allowed.every((r) => r.code === 0), 'a website could not be opened', allowed.map((r) => r.all).join(''));
    const files = {
      Dockerfile: 'FROM node:24-alpine\nWORKDIR /app\nRUN npm install left-pad@1.3.0\nCOPY app.js .\nCMD ["node", "app.js"]\n',
      'compose.yaml': 'services:\n  api: { build: ., environment: { SAYS: hello from the api } }\n  page: { build: ., ports: ["18080:80"], environment: { SAYS: hello from the page } }\n',
      'app.js': `const ask = (url, method) => fetch(url, { method }).then(async (r) => (r.ok ? (await r.text()).slice(0, 40) : r.status), (e) => e.message);
require('http').createServer(async (q, r) => r.end(q.url !== '/all' ? process.env.SAYS : JSON.stringify([await ask('http://api/'), (await ask('https://registry.npmjs.org/left-pad')).slice?.(0, 1), await ask('https://registry.npmjs.org/left-pad', 'PUT'), await ask('https://example.com/')]))).listen(80);\n`,
    };
    for (const [file, text] of Object.entries(files)) await inside(strict.name, 'mkdir -p try && printf "%s" "$2" > "try/$1"', file, text);
    const up = await sbx.script(strict.name, 'cd "$WORKSPACE_DIR/try" && docker compose up -d --build --quiet-pull 2>&1', [], { allowFail: true });
    ok(up.code === 0, 'it did not build or start', up.stdout.slice(-3000));
    const got = (await inside(strict.name, 'curl -s --noproxy "*" --retry 9 --retry-delay 1 --retry-all-errors http://localhost:18080/all')).stdout.trim();
    ok(got === JSON.stringify(['hello from the api', '{', 403, 403]), 'containers can reach too little, or too much', got);
    ok((await inside(strict.name, 'docker compose -f try/compose.yaml exec -T page node -e "fetch(\'https://registry.npmjs.org/left-pad\').then((r) => console.log(r.status))"')).stdout.trim() === '200', 'a command in a running container has no network');
    // Small images send even "localhost" to a proxy, and a container can start after the one that calls it.
    const small = (await inside(strict.name, `cd try && docker run -d --name own --network try_default --health-interval 1s --health-cmd "wget -q -O- http://localhost:80/" -e "SAYS=late one" try-page >/dev/null
      for i in $(seq 20); do [ "$(docker inspect -f '{{.State.Health.Status}}' own)" = healthy ] && break; sleep .5; done; docker inspect -f '{{.State.Health.Status}}' own
      docker compose exec -T page wget -T 5 -q -O- http://own/; echo; docker compose exec -T page wget -T 5 -q -O- "http://$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' own)/"; echo
      docker compose exec -T page wget -T 4 -q -O- http://example.com/ 2>&1 | head -c 200; docker rm -f own >/dev/null`)).stdout.trim().split('\n');
    ok(small[0] === 'healthy' && small[1] === 'late one' && small[2] === 'late one' && !/<html/i.test(small.slice(3).join()), 'a health check, a late container or an address does not work', small.join('\n'));
    const image = (await inside(strict.name, 'docker image inspect try-page; docker run --rm --entrypoint ls try-page -A /dev; test ! -s /var/log/sandbox-docker.log && echo no-problems')).stdout;
    ok(!/proxy|sandbox-trusted/i.test(image.split(']\n')[0]) && /sandbox-trusted/.test(image) && /no-problems/.test(image), 'something of the sandbox is in the image', image);
    ok(Number((await inside(strict.name, 'df -BG --output=size /var/lib/docker | tail -1 | tr -dc 0-9')).stdout) > 50, 'there is not enough room for images');
    await inside(strict.name, 'docker compose -f try/compose.yaml down -t 1 2>&1; rm -r try');
    // The next sandbox of this project gets the parts of the image from this computer: the servers that have them stay closed.
    ok((await cli(['images', strict.name])).code === 0, 'the images were not kept');
    const parts = fs.readdirSync(path.join(root, 'images'));
    const own = (await sbx.script(strict.name, 'ctr -a /run/docker/containerd/containerd.sock -n moby content ls -q', [], { root: true })).stdout.split('\n').map((l) => l.slice(7)).filter(Boolean);
    ok(parts.some((part) => fs.statSync(path.join(root, 'images', part)).size > 20e6) && own.some((part) => !parts.includes(part)), 'the layers were not kept, or what was built here was kept too', parts.join('\n'));
    ok(parts.length > 5 && parts.every((part) => createHash('sha256').update(fs.readFileSync(path.join(root, 'images', part))).digest('hex') === part), 'a kept part is not what its name says', parts.join('\n'));
    const next = JSON.parse(/^\{[^]*/m.exec((await cli(['create', state()[strict.name].repoPath, '--profile', 'strict', '--json'])).stdout)[0]).name;
    for (const site of sites.slice(0, 2)) await cli(['allow', next, site]);
    ok((await cli(['images', next, '--give'])).code === 0, 'the images were not given');
    const pull = await sbx.script(next, 'mkdir /tmp/b && cd /tmp/b && printf "FROM node:24-alpine\\nRUN echo hi\\n" > Dockerfile && docker build -q -t next . && docker run --rm next node -p 6*7', [], { allowFail: true });
    ok(/^42$/m.test(pull.stdout), 'the image was not there', pull.stdout + pull.stderr);
    ok((await cli(['remove', next])).code === 0, 'it could not be deleted');
  });

  await test('A22', 'The overview measures a sandbox without waking it, and turning it off frees its memory', async (ok) => {
    const look = async () => JSON.parse((await cli(['list', '--panel'])).stdout);
    const mine = (all) => all.boxes.find((b) => b.name === strict.name);
    await inside(strict.name, 'true');
    const on = await look();
    ok(mine(on)?.isOn && mine(on).memory > 100e6 && mine(on).memory < on.memory.total && mine(on).disk > 50e6 && on.disk.free > 0 && mine(on).projects[0] === 'shop', 'the numbers of a running sandbox are wrong', JSON.stringify(on));
    const off = await cli(['stop', strict.name]);
    ok(off.code === 0, 'it could not be turned off', off.all);
    await look();
    const after = mine(await look());
    ok(!after.isOn && after.memory === 0 && after.disk > 50e6, 'it is still on, or measuring woke it', JSON.stringify(after));
    ok((await inside(strict.name, 'ls README.md')).stdout.includes('README.md'), 'it does not start again');
  });

  await test('A15', 'Ctrl-C in the middle of doctor leaves nothing behind', async (ok) => {
    const canaries = () => fs.readdirSync(os.homedir()).filter((f) => f.startsWith('.sandbox-canary-')).join();
    const start = canaries();
    const child = spawn(process.execPath, [CLI, 'doctor'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let text = '';
    child.stdout.on('data', (d) => {
      text += d;
      if (/PASS {2}Your home folder/.test(text)) child.kill('SIGINT');
    });
    const code = await new Promise((resolve) => child.on('close', resolve));
    ok(code === 130 && /cleaning up/.test(text) && !/FAIL/.test(text), 'it did not stop calmly', text);
    ok((await ourSandboxes()).join() === strict.name && Object.keys(state()).join() === strict.name && canaries() === start, 'something was left behind', canaries());
  });

  await test(15, 'Installing twice and uninstalling keeps your own settings', async (ok) => {
    const file = path.join(claudeDir, 'settings.json');
    const mine = '{ "theme": "dark", broken';
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(file, mine); // this tool never touches it, so it does not matter what is in there
    for (let i = 0; i < 2; i++) {
      const r = await cli(['install']);
      ok(r.code === 0, 'install failed', r.all);
    }
    const installed = await node(path.join(binDir, 'sandbox'), ['list', '--json'], { env: { ...process.env, PATH: '/usr/bin:/bin' } });
    ok(installed.code === 0 && JSON.parse(installed.stdout).length === 1, 'the installed command does not work', installed.all);
    const { isInstalled } = await import('../src/commands/install.mjs');
    ok(await isInstalled({ shortcuts: true }), 'setup does not see that it is installed');
    fs.appendFileSync(path.join(root, 'app', 'src', 'cli.mjs'), '// an older version\n');
    ok(!(await isInstalled({ shortcuts: true })), 'setup would keep an older version');
    const panel = path.join(claudeDir, 'skills', 'sandbox');
    ok(fs.existsSync(path.join(panel, 'SKILL.md')) && fs.existsSync(path.join(panel, 'hooks', 'register.tsx')), 'the panel is missing');
    ok(fs.readFileSync(path.join(panel, 'hooks', 'where.ts'), 'utf8').includes(path.join(root, 'app', 'bin', 'sandbox.mjs')), 'the panel does not know where the program is');
    const r = await node(path.join(binDir, 'sandbox'), ['uninstall']);
    ok(r.code === 0 && fs.readFileSync(file, 'utf8') === mine, 'your own settings were changed', r.all);
    ok(!fs.existsSync(path.join(claudeDir, 'skills', 'sandbox')) && fs.readdirSync(binDir).length === 0 && !fs.existsSync(path.join(root, 'app')), 'files were left');
    ok(Boolean(state()[strict.name]), 'the sandbox was forgotten');
  });
  }
} finally {
  for (const name of await ourSandboxes()) await sbx.remove(name);
  fs.rmSync(temp, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.pass);
console.log(`\nPart ${part}: ${results.length - failed.length} of ${results.length} passed${failed.length ? `. FAILED: ${failed.map((f) => f.id).join(', ')}` : ''}`);
process.exitCode = failed.length ? 1 : 0;
