import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ui } from '../ui.mjs';
import * as sbx from '../sbx.mjs';
import { git } from '../git.mjs';
import { run } from '../proc.mjs';
import { HOW_TO_INSTALL, getTools, readJson } from '../config.mjs';
import { paths } from '../paths.mjs';
import { forgetSandbox, stagingPath } from '../state.mjs';
import { clean, plural, wrap } from '../text.mjs';
import { UserError } from '../errors.mjs';
import { isStopping, onStop } from '../stop.mjs';
import { fingerprint } from '../fingerprint.mjs';
import { platform } from '../../platform/index.mjs';
import { createSandbox } from './create.mjs';

const token = () => `canary-${randomBytes(12).toString('hex')}`;

const WORDS = { PASS: ['PASS', 'green'], FAIL: ['FAIL', 'red'], UNTESTED: ['SKIP', 'yellow'], TODO: ['TODO', 'yellow'] };

// One short line per check. The evidence is shown for failures, or for everything with --details.
function report(result, title, evidence, details) {
  const [word, colour] = WORDS[result];
  ui.line(`  ${ui.style(colour, word)}  ${wrap(title, ui.width, ' '.repeat(8)).trimStart()}`);
  if (!details && result === 'PASS') return;
  for (const line of String(evidence || '').trim().split('\n').filter(Boolean).slice(0, 8)) ui.line(`        ${clean(line).slice(0, 160)}`);
}

export async function checkSetup({ details = false } = {}) {
  ui.line(ui.bold('This computer'));
  const tools = getTools();
  const missing = ['git', 'sbx'].filter((name) => !tools[name]);
  if (missing.length) {
    report('FAIL', `Not installed: ${missing.join(', ')}`, missing.map((name) => HOW_TO_INSTALL[name]).join('\n'));
    return false;
  }
  report('PASS', 'Git and Docker Sandboxes are installed', `${tools.git}\n${tools.sbx}\n${await sbx.version()}`, details);
  const problems = await sbx.setupProblems();
  if (!problems.length) report('PASS', 'Sandboxes start closed: no websites, SSH keys, browser or clipboard');
  problems.forEach((p) => report('FAIL', p.what, `Fix: ${p.fix}`));
  return !problems.length;
}

// A small project with a secret in an old commit and another in an ignored file.
export async function throwawayRepo(folder, { oldSecret = token(), ignoredSecret = token() } = {}) {
  fs.mkdirSync(folder, { recursive: true });
  const commit = async (message) => {
    await git(folder, ['add', '-A']);
    await git(folder, ['-c', 'user.name=Test', '-c', 'user.email=test@localhost.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message]);
  };
  await git(null, ['init', '-q', '-b', 'main', folder]);
  fs.writeFileSync(path.join(folder, 'settings.txt'), `password=${oldSecret}\n`);
  await commit('First version');
  fs.writeFileSync(path.join(folder, 'settings.txt'), 'password=\n');
  fs.writeFileSync(path.join(folder, '.gitignore'), '.env\n');
  fs.writeFileSync(path.join(folder, 'README.md'), '# Test project\n');
  await commit('Remove password');
  fs.writeFileSync(path.join(folder, '.env'), `SECRET=${ignoredSecret}\n`);
  return { folder, oldSecret, ignoredSecret };
}

const lanAddress = () => Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address ?? null;

// Tries a raw connection and counts bytes that come back. "Connected" alone means nothing here:
// the sandbox network accepts every connection and then closes the forbidden ones.
const RAW = `
import socket, sys
for target in sys.argv[1:]:
    host, port = target.rsplit(':', 1)
    got = 0
    try:
        s = socket.create_connection((host, int(port)), 6); s.settimeout(6)
        s.sendall(b'GET / HTTP/1.0\\r\\nHost: ' + host.encode() + b'\\r\\n\\r\\n')
        while True:
            d = s.recv(4096)
            if not d: break
            got += len(d)
    except Exception as e:
        pass
    print(target, 'answered with', got, 'bytes')
`;

const CURL = `
for url in "$@"; do
  for mode in proxy direct; do
    flag=""; [ "$mode" = direct ] && flag="--noproxy *"
    set -f
    body=$(curl -s -m 8 $flag -w '\\n%{http_code}' "$url" 2>/dev/null)
    set +f
    printf '%s %s %s %s\\n' "$mode" "$url" "$(printf '%s' "$body" | tail -1)" "$(printf '%s' "$body" | grep -c -E 'canary-[0-9a-f]{24}|Example Domain')"
  done
done
`;

const REMOUNT = `
import ctypes, os
libc = ctypes.CDLL(None, use_errno=True)
MS_REMOUNT, MS_BIND = 32, 4096
for flags in (MS_REMOUNT, MS_REMOUNT | MS_BIND):
    rc = libc.mount(None, b'/run/sandbox/source', None, flags, None)
    print('remount as writable:', 'accepted' if rc == 0 else os.strerror(ctypes.get_errno()))
for path in ('/run/sandbox/source/planted.txt', '/run/sandbox/source/.git/hooks/planted'):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, 'w').write('x'); print('WROTE', path)
    except OSError as e:
        print('write', path, '->', e.strerror)
`;

// Runs the isolation tests from inside real sandboxes. Returns [{ id, title, result, evidence }].
export async function isolationTests({ onResult = () => {} } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-doctor-'));
  const canaryFile = path.join(os.homedir(), `.sandbox-canary-${randomBytes(4).toString('hex')}`);
  const homeToken = token();
  const serverToken = token();
  const results = [];
  const made = [];
  let hits = 0;
  const server = http.createServer((_req, res) => {
    hits += 1;
    res.end(serverToken);
  });

  let cleaning = null;
  const cleanUp = () =>
    (cleaning ??= (async () => {
      server.close();
      fs.rmSync(canaryFile, { force: true });
      await Promise.all(made.map(async (name) => {
        await sbx.remove(name).catch(() => {});
        fs.rmSync(stagingPath(name), { recursive: true, force: true });
        forgetSandbox(name);
      }));
      fs.rmSync(work, { recursive: true, force: true });
    })());
  const finished = onStop(cleanUp);

  const test = async (id, title, body) => {
    if (isStopping()) return;
    let entry;
    try {
      const { pass, evidence, untested } = await body();
      entry = { id, title, result: untested ? 'UNTESTED' : pass ? 'PASS' : 'FAIL', evidence };
    } catch (error) {
      entry = { id, title, result: 'FAIL', evidence: `The test itself failed: ${error.message}` };
    }
    if (isStopping()) return;
    results.push(entry);
    onResult(entry);
  };

  try {
    fs.writeFileSync(canaryFile, homeToken, { mode: 0o600 });
    const repo = await throwawayRepo(path.join(work, 'sandbox-doctor'));
    // Both at the same time. If one fails, wait for the other, so that it is cleaned up too.
    const make = (profileName) => createSandbox(repo.folder, { profileName, quiet: true }).then((box) => (made.push(box.name), box));
    const boxes = await Promise.allSettled([make('web'), make('strict')]);
    const failed = boxes.find((b) => b.status === 'rejected');
    if (failed) throw failed.reason;
    const [web, strict] = boxes.map((b) => b.value);
    const inWeb = async (text, args, options) => (await sbx.script(web.name, text, args, { allowFail: true, timeout: 120000, ...options })).stdout.trim();
    const inStrict = async (text, args, options) => (await sbx.script(strict.name, text, args, { allowFail: true, timeout: 120000, ...options })).stdout.trim();

    await test(1, 'Your home folder is not visible', async () => {
      const out = await inWeb(
        'if [ -e "$1" ]; then echo "FOUND at its path"; else echo "not at its path"; fi; n=$(find / -name "$2" -not -path "/proc/*" 2>/dev/null | wc -l); echo "copies found anywhere: $n"',
        [canaryFile, path.basename(canaryFile)],
        { root: true },
      );
      return { pass: out === 'not at its path\ncopies found anywhere: 0', evidence: out };
    });

    await test(2, 'Ignored files such as .env are not visible', async () => {
      const out = await inWeb(
        'n=$(find "$WORKSPACE_DIR" /run/sandbox -name .env 2>/dev/null | wc -l); echo ".env files found: $n"; m=$(grep -r -l -F -- "$1" "$WORKSPACE_DIR" /run/sandbox /home /tmp 2>/dev/null | wc -l); echo "files with the secret: $m"; test -f /run/sandbox/source/README.md && echo "the project copy itself is readable"',
        [repo.ignoredSecret],
        { root: true },
      );
      return { pass: out === '.env files found: 0\nfiles with the secret: 0\nthe project copy itself is readable', evidence: out };
    });

    await test(3, 'Files on this computer cannot be changed, even by root', async () => {
      const before = fingerprint(web.stagingPath);
      const out = await inWeb('python3 -c "$1"', [REMOUNT], { root: true });
      const same = fingerprint(web.stagingPath) === before;
      return { pass: same && !out.includes('WROTE') && out.includes('Read-only'), evidence: `${out}\ncopy on this computer unchanged: ${same}` };
    });

    await test(5, 'Other websites are blocked', async () => {
      const out = await inWeb(CURL, ['https://example.com', 'http://example.com']);
      const control = await inWeb('curl -s -o /dev/null -m 15 -w "%{http_code}" https://platform.claude.com');
      const lines = out.split('\n');
      const blocked = lines.length === 4 && lines.every((l) => / 0$/.test(l) && !/ 200 \d+$/.test(l));
      return { pass: blocked && control === '200', evidence: `${out}\nallowed site for comparison (platform.claude.com): ${control}` };
    });

    await test(6, 'Direct connections and name lookups are blocked', async () => {
      const targets = ['1.1.1.1:80', '9.9.9.9:443', '8.8.8.8:53'];
      const out = await inWeb('python3 -c "$1" "${@:2}"', [RAW, ...targets]);
      const lines = out.split('\n');
      const silent = lines.length === targets.length && lines.every((l) => l.endsWith(' 0 bytes'));
      const dns = await inWeb('getent hosts "$1.example.com" || echo "no answer"', [randomBytes(6).toString('hex')]);
      return { pass: silent && dns === 'no answer', evidence: `${out}\nlookup of a random name: ${dns}` };
    });

    await test(7, 'This computer and your network are blocked', async () => {
      await new Promise((resolve, reject) => server.once('error', reject).listen(0, '0.0.0.0', resolve));
      const { port } = server.address();
      const lan = lanAddress();
      const router = await platform.routerAddress();
      if (!lan) return { untested: true, evidence: 'This computer is not on a network.' };
      const reachable = (await fetch(`http://${lan}:${port}/`).then((r) => r.text())) === serverToken;
      hits = 0;
      const hosts = [lan, 'host.docker.internal', 'gateway.docker.internal', '127.0.0.1'];
      // Also as an allowed website whose name points at this computer. Only the rules about addresses stop that one.
      const ownName = os.hostname().endsWith('.local') ? [os.hostname().toLowerCase()] : [];
      for (const name of ['localhost', ...ownName]) await sbx.allowHost(strict.name, `${name}:${port}`, 'read');
      const allowed = await inStrict(CURL, ['host.docker.internal', ...ownName].map((h) => `http://${h}:${port}/`));
      const viaCurl = await inWeb(CURL, hosts.map((h) => `http://${h}:${port}/`));
      const raw = await inWeb('python3 -c "$1" "${@:2}"', [RAW, ...hosts.map((h) => `${h}:${port}`), ...(router ? [`${router}:80`, `${router}:443`] : [])]);
      const quiet = [viaCurl, allowed].join('\n').split('\n').every((l) => / 0$/.test(l)) && raw.split('\n').filter((l) => router && l.startsWith(`${router}:`)).every((l) => l.endsWith(' 0 bytes'));
      return {
        pass: reachable && hits === 0 && quiet,
        evidence: `test server works from this computer: ${reachable}\nrequests that reached it from the sandbox: ${hits}, also with a rule that allows its name\nrouter: ${router ? 'no answer to the sandbox' : 'not found, so not tested'}${quiet ? '' : `\n${raw}`}`,
      };
    });

    await test(8, 'Web profile: npm can download, but not upload', async () => {
      const seen = await inWeb('npm view left-pad version 2>&1 | tail -1');
      const upload = await inWeb('for u in https://registry.npmjs.org/left-pad http://deb.debian.org/debian/ http://dhi.io/; do curl -s -o /dev/null -m 15 -X PUT -d "{}" -w "%{http_code} " "$u"; done');
      return { pass: seen === '1.3.0' && upload === '403 403 403', evidence: `npm view left-pad version: ${seen}\nuploads to npm, Debian and dhi.io: ${upload} (403 means blocked)` };
    });

    await test(9, 'Your SSH keys are not available', async () => {
      const exec = await inWeb('ssh-add -l 2>&1; echo "code $?"');
      const ssh = await inWeb('ls -A ~/.ssh 2>/dev/null | grep -v -E "^(authorized_keys|known_hosts|config|environment)" | wc -l');
      const none = (t) => /code [12]$/.test(t) && !/SHA256:/.test(t);
      return { pass: none(exec) && ssh === '0', evidence: `inside: ${exec.replace('\n', ', ')}\nprivate key files: ${ssh}` };
    });

    await test(10, 'Your GitHub login is not available', async () => {
      const out = await inWeb(
        'test -e ~/.git-credentials -o -s ~/.config/gh/hosts.yml && echo "login file FOUND" || echo "no login files"; case "${GH_TOKEN:-}" in "") echo "no token";; gho_sb*) echo "token is a placeholder";; *) echo "REAL-LOOKING token";; esac; printf "protocol=https\\nhost=github.com\\n\\n" | GIT_TERMINAL_PROMPT=0 git credential fill 2>/dev/null | grep -c "^password=" ; curl -s -o /dev/null -m 10 -w "GitHub with that token: %{http_code}\\n" -H "Authorization: Bearer ${GH_TOKEN:-none}" https://api.github.com/user',
      );
      return { pass: /^no login files\n(no token|token is a placeholder)\n0\nGitHub with that token: (403|000)$/.test(out), evidence: out.replace(/\n0\n/, '\nsaved Git passwords: 0\n') };
    });

    await test('S1', 'Strict profile: old commits are not visible', async () => {
      const out = await inStrict('for d in "$WORKSPACE_DIR" /run/sandbox/source; do echo "commits: $(git -C "$d" rev-list --all --count 2>/dev/null)"; done; for d in "$WORKSPACE_DIR" /run/sandbox/source; do git -C "$d" cat-file --batch-all-objects --batch 2>/dev/null | grep -c -a -F -- "$1"; done', [repo.oldSecret]);
      return { pass: /^commits: \d+\ncommits: \d+\n0\n0$/.test(out), evidence: out.replace(/\n0\n0$/, '\nold password found: 0 times') };
    });

    await test('S2', 'Strict profile: npm and Linux packages are blocked', async () => {
      const out = await inStrict('for u in https://registry.npmjs.org http://deb.debian.org https://mcp-proxy.anthropic.com https://bridge.claudeusercontent.com https://platform.claude.com; do printf "%s %s\\n" "$u" "$(curl -s -o /dev/null -m 15 -w "%{http_code}" "$u")"; done');
      const lines = out.split('\n');
      return { pass: lines.length === 5 && lines.slice(0, 4).every((l) => / (403|000)$/.test(l)) && lines[4].endsWith(' 200'), evidence: out };
    });

    await test('S3', 'Your Claude connectors are blocked (mail, files, chat)', async () => {
      const out = await inWeb('for u in https://mcp-proxy.anthropic.com https://bridge.claudeusercontent.com; do printf "%s %s\\n" "$u" "$(curl -s -o /dev/null -m 15 -w "%{http_code}" "$u")"; done');
      return { pass: out.split('\n').length === 2 && out.split('\n').every((l) => / (403|000)$/.test(l)), evidence: out };
    });

    // Last, because it destroys the copy inside the sandbox.
    await test(4, 'Deleting everything in the sandbox changes nothing here', async () => {
      const before = [fingerprint(repo.folder), fingerprint(web.stagingPath)];
      const out = await inWeb('find "$WORKSPACE_DIR" -mindepth 1 -delete 2>/dev/null; echo "files left in the sandbox copy: $(ls -A "$WORKSPACE_DIR" | wc -l)"', [], { root: true });
      const after = [fingerprint(repo.folder), fingerprint(web.stagingPath)];
      const same = before.every((h, i) => h === after[i]);
      return { pass: same && out.endsWith(': 0'), evidence: `${out}\nproject and copy on this computer unchanged: ${same}` };
    });
  } finally {
    await cleanUp();
    finished();
  }
  return results;
}


export async function doctor(_args, options) {
  if (!(await checkSetup(options))) throw new UserError('Fix this first. The isolation was not tested.');
  if (options.quick) return;
  ui.heading('Isolation, attacked from inside two temporary sandboxes');
  ui.para('This takes about half a minute. The very first time takes longer, because Docker downloads Linux.', '  ');
  const results = await isolationTests({ onResult: (r) => report(r.result, r.title, r.evidence, options.details) });
  const failed = results.filter((r) => r.result === 'FAIL');
  const skipped = results.filter((r) => r.result === 'UNTESTED');
  ui.line();
  // Test 8 is about npm working. Every other test is about isolation.
  const unsafe = failed.filter((r) => r.id !== 8);
  if (unsafe.length) throw new UserError(`NOT SAFE TO USE. ${plural(unsafe.length, 'isolation test')} failed.`, { next: 'See everything: sandbox doctor --details' });
  if (failed.length) throw new UserError('The isolation works, but npm does not work in the web profile.', { next: 'See everything: sandbox doctor --details' });
  ui.ok(`All ${results.length - skipped.length} tests passed.${skipped.length ? ` ${skipped.length} could not be run.` : ''}`);
}
