// One message from a chat on this computer to Claude in the sandbox, and everything that comes back. The panel starts
// this for each message, so the chat a person types in is the chat with the sandbox. Claude itself, and all it does, is
// inside. What comes out is only text: each line here is cleaned, and none of it is ever run on this computer.
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { ui } from '../ui.mjs';
import * as sbx from '../sbx.mjs';
import { tool } from '../config.mjs';
import { atWork, boxToOpen, endTurn, projectRoots, readyBox, sandboxFor, shortName, takeTurn, taskWords, usedFor } from '../pick.mjs';
import { findSandbox, loadState, saveSandbox, updateState } from '../state.mjs';
import { clean, cleanBlock, plural } from '../text.mjs';
import { UserError, notGit } from '../errors.mjs';
import { onStop } from '../stop.mjs';
import { getProfile } from '../profiles.mjs';
import { createSandbox, leftOut, teachClaude } from './create.mjs';
import { forgetSites, giveProject, openAgain, refreshFiles } from './permissions.mjs';
import { keepLater } from '../images.mjs';
import { catchUp, newerCommits, projectsOf, rememberTogether } from '../projects.mjs';
import { unsentWork } from '../work.mjs';
import { refresh } from './terminal.mjs';

const CHAT = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MOST = 6000; // signs of the output of one step

// Runs inside. A message that was stopped may still be at work there, so that one ends first.
const TALK = `
id=$1; shift
mkdir -p /tmp/sandbox-chat; mine=/tmp/sandbox-chat/$id
old=$(cat "$mine" 2>/dev/null)
if [ -n "$old" ] && grep -q "$id" "/proc/$old/cmdline" 2>/dev/null; then
  kill -INT "$old"; for _ in 1 2 3 4 5 6 7 8 9 10; do [ -d "/proc/$old" ] || break; sleep .3; done; kill -KILL "$old" 2>/dev/null
fi
echo $$ > "$mine"
if ls "$HOME"/.claude/projects/*/"$id".jsonl > /dev/null 2>&1; then set -- --resume "$id" "$@"; else set -- --session-id "$id" "$@"; fi
exec claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages "$@"
`;
const STOP = `
old=$(cat "/tmp/sandbox-chat/$1" 2>/dev/null)
[ -n "$old" ] && grep -q "$1" "/proc/$old/cmdline" 2>/dev/null && kill -INT "$old"
true
`;

// What Claude does, in the words of a person: [kind, what it is about].
export function stepOf(name, input, folder) {
  const near = (file) => (String(file ?? '').startsWith(`${folder}/`) ? file.slice(folder.length + 1) : file);
  const short = (value) => clean(String(value ?? '').trim().split('\n')[0]).slice(0, 300);
  const i = input ?? {};
  if (name === 'Bash') return ['run', short(i.command)];
  if (name === 'Read') return ['read', short(near(i.file_path))];
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return ['edit', short(near(i.file_path ?? i.notebook_path))];
  if (['Grep', 'Glob'].includes(name)) return ['search', short(i.pattern)];
  if (['WebFetch', 'WebSearch'].includes(name)) return ['web', short(i.url ?? i.query)];
  if (['Agent', 'Task'].includes(name)) return ['helper', short(i.description)];
  return ['step', short(name)];
}

// In the chat, "/login" would sign in on this computer, not in the sandbox.
const SIGN_IN = '\n\nThis is about the sandbox. Sign in there once: open a terminal in this project, type `sandbox terminal`, and then `/login`. After that, send your message again.';
const textIn = (content) => (Array.isArray(content) ? content.map((c) => (c?.type === 'text' ? c.text : `(${c?.type ?? 'nothing'})`)).join('\n') : String(content ?? ''));

// Turns what Claude Code prints into the few things that the panel needs. Helpers of Claude are left out: only the
// main chat is shown.
export function reader(folder, emit) {
  let streamed = false; // whether the text of this reply already came in pieces
  return (m) => {
    if (!m || typeof m !== 'object' || m.parent_tool_use_id) return;
    if (m.type === 'stream_event') {
      const { type, delta, content_block: block } = m.event ?? {};
      if (type === 'message_start') streamed = false;
      if (type === 'content_block_start' && block?.type === 'text') emit({ is: 'block' });
      if (type === 'content_block_delta' && delta?.type === 'text_delta') {
        streamed = true;
        emit({ is: 'text', text: cleanBlock(delta.text) });
      }
      if (type === 'message_stop') emit({ is: 'stop' });
    } else if (m.type === 'assistant') {
      for (const c of m.message?.content ?? []) {
        if (c.type === 'tool_use') {
          const [kind, about] = stepOf(c.name, c.input, folder);
          emit({ is: 'step', id: clean(c.id).slice(0, 80), kind, about });
        } else if (c.type === 'text' && !streamed && m.message.model === '<synthetic>') emit({ is: 'block' }, { is: 'text', text: `${cleanBlock(c.text)}${/\/login\b/.test(c.text) ? SIGN_IN : ''}` });
      }
    } else if (m.type === 'user') {
      for (const c of Array.isArray(m.message?.content) ? m.message.content : []) {
        if (c.type === 'tool_result') emit({ is: 'done', id: clean(c.tool_use_id).slice(0, 80), ok: !c.is_error, text: cleanBlock(textIn(c.content)).slice(0, MOST) });
      }
    } else if (m.type === 'result') emit({ is: 'end', ok: !m.is_error });
  };
}

async function readInput() {
  const parts = [];
  for await (const part of process.stdin) parts.push(part);
  try {
    const { text, files = [] } = JSON.parse(Buffer.concat(parts).toString('utf8'));
    return [...files.map(({ type, mediaType, data }) => ({ type, source: { type: 'base64', media_type: mediaType, data } })), ...(text ? [{ type: 'text', text }] : [])];
  } catch {
    throw new UserError('This command is for the sandbox panel. To open Claude in a sandbox yourself, use a terminal.', { next: 'sandbox terminal', code: 2 });
  }
}

// A new chat says which sandbox it wants, and hears what it gets: "--new", "--kind strict" for one of that kind, or a name.
// Without any, it is the last one of the project. The chat only takes it with its first message.
export async function join(args, options) {
  const { chat } = options;
  if (!CHAT.test(chat || '')) throw new UserError('--chat needs the id of a chat.', { code: 2 });
  const wish = options.new ? { isNew: true } : args[0] ? { name: findSandbox(args[0]) } : options.kind ? { kind: getProfile(options.kind).name } : null;
  if (wish?.name) await boxToOpen(wish.name);
  if (wish || options.any) updateState((s) => void (s.wishes = { ...s.wishes, [chat]: wish ?? {} }));
  const roots = await projectRoots(process.cwd());
  const next = sandboxFor(chat, roots, await sbx.list());
  if (!next) return ui.line(roots.length ? 'This chat gets a new sandbox.' : '');
  const { name, box, busy } = next;
  if (busy) return ui.line(`Sandbox ${shortName(name)} is in use by ${atWork(busy)}. Wait for it: just type your task, and it starts when the other one is done. Or press New sandbox in the panel.`);
  ui.line(`Reusing sandbox ${shortName(name)}, ${usedFor(box)}. For a clean one, type /box new`);
}

const howMany = (n) => (n === 1 ? 'newest commit' : `${n} newest commits`);
// What a chat should know about a sandbox that was used before, after the person's newest commits came in.
async function reuse(name, folder, box) {
  const used = usedFor(box);
  const work = await unsentWork(name, box).catch(() => null);
  const roots = await projectRoots(folder);
  const said = [];
  const left = [];
  for (const { as, repoName, repoPath } of projectsOf(box)) {
    const mine = work?.projects.find((p) => p.as === as);
    const isClean = mine && !(mine.ahead + mine.dirty + mine.stash);
    try {
      const { repo, count, isMoved, isSame } = await catchUp(name, as, { folder: !as && roots.includes(repoPath) ? roots[0] : null, canMove: isClean });
      if (isMoved) said.push(count ? `It has your ${howMany(count)} of ${clean(repoName)} now.` : `It has ${clean(repoName)} as it is on ${clean(repo.branch)} now.`);
      if (mine?.ahead) said.push(`It still has ${plural(mine.ahead, 'commit')} in ${clean(repoName)} that you did not send.`);
      else if (mine && !isClean) said.push(`It still has work in ${clean(repoName)} that is not committed.`);
      if (!isMoved && !isSame) said.push(getProfile(box.profile).history === 'none' ? `So your ${count ? howMany(count) : 'newest code'} of ${clean(repoName)} did not come in. Send that work first, or type \`/box new\` in a new chat.` : `So ${clean(repoName)} did not change. To bring in your ${count ? howMany(count) : 'newest code'}, tell Claude: Merge computer/${clean(repo.branch)}`);
      left.push(...leftOut(repo));
    } catch (error) {
      said.push(`Your newest commits of ${clean(repoName)} could not be brought in: ${clean(error.message)}`);
    }
  }
  return [[`Reusing sandbox ${shortName(name)}, ${used}.`, ...said].join(' '), ...left];
}
// The same, in a terminal.
export const reuseInTerminal = async (name, folder) => (await reuse(name, folder, loadState().sandboxes[name])).map((text) => text.replaceAll('`', '"'));

// The sandbox for this message. A chat keeps the one it has. A new chat goes on in the last one of the project, with the
// newest commits, so that what is installed and open there stays. Never while somebody else is at work in it: then it waits,
// until that is done or the person asks for a new one.
async function boxFor(folder, options, text, emit) {
  const { chat } = options;
  const about = taskWords(text);
  const owned = (loadState().chats ?? {})[chat];
  const roots = await projectRoots(folder);
  if (!owned && !roots.length) throw notGit('sandbox terminal ~/code/my-app');
  for (let isWaiting = false; ; await new Promise((r) => setTimeout(r, 1000))) {
    const next = sandboxFor(chat, roots, await sbx.list());
    if (owned && !next?.isMine) throw new UserError('The sandbox of this chat was deleted.', { next: 'Open a new chat, and type /box there.' });
    if (!next) break;
    const { name, box, isMine, busy } = next;
    if (!busy && takeTurn(name, chat, about)) {
      if (isMine) return name;
      updateState((s) => {
        s.chats = { ...s.chats, [chat]: name };
        delete s.wishes?.[chat];
      });
      emit({ is: 'busy', text: `Opening sandbox ${shortName(name)}` });
      const said = await reuse(name, folder, box);
      saveSandbox(name, { about });
      emit({ is: 'block' }, { is: 'text', text: `${said.join('\n\n')}\n\n` });
      return name;
    }
    if (busy && !isWaiting) {
      isWaiting = true;
      emit({ is: 'block' }, { is: 'text', text: `Sandbox ${shortName(name)} is in use by ${atWork(busy)}. Your message starts when that is done.${isMine ? '' : " Don't want to wait? Press **New sandbox** in the panel."}\n\n` });
    }
  }
  emit({ is: 'busy', text: 'Making the sandbox. This takes about 10 seconds' });
  const { name, repoPath, leftOut: left } = await createSandbox(folder, { profileName: options.profile, quiet: true, isQuick: true });
  updateState((s) => {
    s.chats = { ...s.chats, [chat]: name }; // right away, so that a message that is stopped halfway doesn't leave it behind
    delete s.wishes?.[chat];
  });
  takeTurn(name, chat, about);
  saveSandbox(name, { about });
  // The other projects that belong to it, as the person saw them in the panel.
  const others = options.with || [];
  if (others.length) emit({ is: 'busy', text: `Copying ${others.map((other) => clean(path.basename(other))).join(' and ')} too` });
  else rememberTogether(repoPath, []);
  const added = await Promise.allSettled(others.map((other) => giveProject(name, other)));
  added.forEach((one, i) => one.status === 'rejected' && emit({ is: 'busy', text: `${clean(path.basename(others[i]))} could not be added: ${clean(one.reason.message)}` }));
  // The websites and servers of the last time, as the person saw them in the panel too.
  if (options.drop?.length) forgetSites(repoPath, options.drop);
  if (options.open?.length) {
    emit({ is: 'busy', text: `Opening ${plural(options.open.length, 'website')} of last time` });
    for (const { host, why } of await openAgain(name, options.open)) left.push(`${host} is not open, as it was last time: ${clean(why)} Claude asks for it when it needs it.`);
  }
  const box = readyBox(name);
  if (others.length) await teachClaude(name, box, getProfile(box.profile)); // so it knows all of them
  saveSandbox(name, { taughtAt: Date.now() });
  if (left.length) emit({ is: 'block' }, { is: 'text', text: `${left.join('\n\n')}\n\n` });
  return name;
}

export async function talk(args, options) {
  if (!CHAT.test(options.chat || '')) throw new UserError('--chat needs the id of a chat.', { code: 2 });
  const emit = (...events) => events.forEach((event) => process.stdout.write(`${JSON.stringify(event)}\n`));
  ui.useStderr();
  const content = await readInput();
  const name = await boxFor(path.resolve(args[0] || '.'), options, content.findLast((c) => c.type === 'text')?.text, emit);
  try {
    await answer(name, content, options, emit);
  } finally {
    endTurn(name);
  }
}

async function answer(name, content, options, emit) {
  const box = readyBox(name);
  // Today's rules and answers, now and then: a sandbox can be older than this program.
  if (!(Date.now() - box.taughtAt < 10 * 60000)) {
    await refresh(name, box);
    saveSandbox(name, { taughtAt: Date.now() });
  } else await refreshFiles(name);
  // What the person committed since then is there for Claude, but it only comes in when they say so.
  for (const project of projectsOf(readyBox(name))) if (await newerCommits(project)) await catchUp(name, project.as).catch(() => {});
  saveSandbox(name, { openedAt: new Date().toISOString() });
  emit({ is: 'in', name });

  const extra = [...(/^[\w.[\]-]{1,60}$/.test(options.model || '') ? ['--model', options.model] : []), ...(/^(?:low|medium|high|xhigh|max)$/.test(options.effort || '') ? ['--effort', options.effort] : [])];
  const child = spawn(tool('sbx'), ['exec', '--no-progress', '-i', '-w', box.vmPath, name, 'bash', '-c', TALK, 'sandbox', options.chat, ...extra], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const finished = onStop(async () => {
    await sbx.script(name, STOP, [options.chat], { allowFail: true, timeout: 10000 });
    child.kill();
  });
  let ended = false;
  let said = '';
  child.stderr.on('data', (d) => (said = (said + d).slice(-2000)));
  child.stdin.on('error', () => {});
  child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })}\n`);
  const read = reader(box.vmPath, (...events) => {
    ended ||= events.some((e) => e.is === 'end');
    emit(...events);
  });
  for await (const line of readline.createInterface({ input: child.stdout })) {
    if (!line.startsWith('{')) continue;
    try {
      read(JSON.parse(line));
    } catch {
      // Not a line of Claude Code. Anything in the sandbox could print here.
    }
  }
  finished();
  saveSandbox(name, { talkedAt: new Date().toISOString() }); // the panel looks for new work right away
  keepLater(name);
  if (!ended) throw new UserError(`Claude in the sandbox stopped. ${clean(said.trim().split('\n').at(-1)).slice(0, 300)}`, { next: 'Send your message again.' });
}
