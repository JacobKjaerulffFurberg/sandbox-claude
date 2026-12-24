import { run } from './proc.mjs';
import { tool } from './config.mjs';
import { UserError } from './errors.mjs';

const sbx = (args, options) => run(tool('sbx'), args, { label: `sbx ${args.slice(0, 2).join(' ')}`, ...options });
const json = async (args, options) => JSON.parse((await sbx([...args, '--json'], options)).stdout || 'null');

export const version = async () => (await sbx(['version'])).stdout.trim();
export const list = async () => (await json(['ls'])) || [];
export const disk = async () => (await json(['df'])) || {};
// Docker refuses when a sandbox still uses it.
export const removeImage = (id) => sbx(['template', 'rm', '--force', id]);
export const inspect = (name) => json(['inspect', name]);

// This computer and its network, as addresses. Without this, a website that a person allowed could point its name at a program
// on this computer, and read what that answers.
const OWN_NETWORK = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '::/127', 'fc00::/7', 'fe80::/10'];

// Room for Docker images in the sandbox. Docker's own 10 GB is soon full. It takes only what is really used.
const DOCKER_DISK = '60g';

export async function create({ name, source, deny }) {
  const denied = [...deny.map((rule) => rule.host), ...OWN_NETWORK].flatMap((one) => ['--deny-network', one]);
  // A size that the person chose for Docker Sandboxes stays.
  const isChosen = process.env.DOCKER_SANDBOXES_DOCKER_SIZE || (await settings())['sandbox.disk.dockerVolume'];
  const env = isChosen ? {} : { DOCKER_SANDBOXES_DOCKER_SIZE: DOCKER_DISK };
  return sbx(['create', '--clone', '--no-progress', '--no-input', '--skills', 'off', ...denied, '--name', name, 'claude', source], { timeout: 420000, env });
}

export const exec = (name, command, { root = false, input, ...options } = {}) =>
  sbx(['exec', '--no-progress', ...(input === undefined ? [] : ['-i']), ...(root ? ['-u', 'root'] : []), name, ...command], { input, ...options });

// The script is a fixed string. Values are passed as $1, $2 ... and never pasted into it.
export const script = (name, text, args = [], options) => exec(name, ['bash', '-c', text, 'sandbox', ...args], options);

// The number is the same here and in the sandbox. Only this computer can reach it.
export const ports = async (name) => (await json(['port', 'ls', name], { allowFail: true })) || [];
export const publish = (name, port) => sbx(['port', 'publish', name, `127.0.0.1:${port}:${port}`]);
export const unpublish = (name, port) => sbx(['port', 'unpublish', name, `127.0.0.1:${port}:${port}`]);

export const remove = (name) => sbx(['rm', '--force', name], { timeout: 180000 });
export const stop = (name) => sbx(['stop', name]);
export const attach = (name, extra = []) => sbx(['run', '--name', name, ...extra], { inherit: true, allowFail: true });

// True if there is a Claude chat in this sandbox that can be continued.
export const hasChat = async (name) => (await script(name, 'ls "$HOME"/.claude/projects/*/*.jsonl > /dev/null 2>&1', [], { allowFail: true })).code === 0;

export function allowHost(name, host, access) {
  const methods = access === 'read' ? ['--method', 'GET,HEAD'] : [];
  return sbx(['policy', 'allow', 'network', '--sandbox', name, host, ...methods]);
}

// Removes only the rules that opened this website for this one sandbox, then checks that none is left.
export async function closeHost(name, host) {
  const mine = async () =>
    (await policyRules(name)).filter(
      (r) => r.scope === `sandbox:${name}` && r.editable && r.decision === 'allow' && r.resources?.length === 1 && r.resources[0].replace(/:\d+$/, '') === host,
    );
  for (const rule of await mine()) await sbx(['policy', 'rm', 'network', '--force', '--sandbox', name, '--id', rule.id]);
  if ((await mine()).length) throw new UserError(`${host} could not be closed.`, { next: `Look at the rules: sbx policy ls ${name} --wide` });
}

// For sandboxes from before this was part of making one.
export const closeOwnNetwork = (name) => sbx(['policy', 'deny', 'network', '--sandbox', name, OWN_NETWORK.join(',')]);

export const blockUploads = (name, host) =>
  sbx(['policy', 'deny', 'network', '--sandbox', name, '--method', 'POST,PUT,PATCH,DELETE', host]);

export async function checkHost(host, name) {
  const scope = name ? ['--sandbox', name] : [];
  const result = await sbx(['policy', 'check', 'network', ...scope, '--json', host], { allowFail: true });
  return JSON.parse(result.stdout).allowed === true;
}

export async function policyRules(name) {
  return (await json(['policy', 'ls', ...(name ? [name] : [])])).rules || [];
}

export async function blockedHosts(name) {
  const log = await json(['policy', 'log', name, '--limit', '0'], { allowFail: true });
  return (log?.blocked || []).map((b) => ({ host: b.host, count: b.count, first: b.first_seen, last: b.last_seen }));
}

export async function settings() {
  return Object.fromEntries((await json(['settings', 'ls'])).map((s) => [s.key, s.value]));
}

export const mcpServers = async () => (await json(['mcp', 'ls'])) || [];

// Machine-wide settings that must be off: [setting, the problem in plain words, the change in plain words].
export const MUST_BE_OFF = [
  ['ssh.agentForwardingEnabled', 'Sandboxes can use the SSH keys on this computer.', 'Keep your SSH keys away from sandboxes'],
  ['browser.enabled', 'Sandboxes can open pages in your browser.', 'Stop sandboxes from opening your browser'],
  ['claude.chrome', 'Sandboxes can use Claude in Chrome on this computer.', 'Keep Claude in Chrome away from sandboxes'],
  ['clipboard.textPaste', 'Sandboxes can read text from your clipboard.', 'Keep copied text away from sandboxes'],
  ['clipboard.imagePaste', 'Sandboxes can read images from your clipboard.', 'Keep copied images away from sandboxes'],
  ['mounts.allowSensitiveState', "Sandboxes can be given Docker Sandboxes' own files.", "Protect Docker Sandboxes' own files"],
];

// Returns every safety problem on this computer, in plain words.
export async function setupProblems() {
  const [rules, current, servers, open] = await Promise.all([policyRules(), settings(), mcpServers(), checkHost('example.com')]);
  const problems = [];
  const wide = rules.filter((r) => r.scope === 'global' && r.decision === 'allow' && /^(network|http)/.test(r.resource_type));
  if (open) problems.push({ what: 'Sandboxes can reach any website by default.', fix: 'sandbox setup' });
  if (wide.length) {
    problems.push({
      what: `Every sandbox can reach: ${wide.flatMap((r) => r.resources).join(', ')}.`,
      fix: 'sbx policy ls --wide   (then remove the rule: sbx policy rm network --id RULE_ID)',
    });
  }
  for (const [key, what] of MUST_BE_OFF) if (current[key] !== false) problems.push({ what, fix: 'sandbox setup' });
  if (servers.length) {
    problems.push({ what: `${servers.length} MCP server(s) on this computer can be used by sandboxes.`, fix: 'sbx mcp ls   (then remove each one: sbx mcp rm NAME)' });
  }
  return problems;
}

export async function requireSafeSetup() {
  const problems = await setupProblems();
  if (!problems.length) return;
  throw new UserError(`This computer's sandbox settings are not safe enough: ${problems.map((p) => p.what).join(' ')}`, {
    next: [...new Set(problems.map((p) => p.fix))],
  });
}
