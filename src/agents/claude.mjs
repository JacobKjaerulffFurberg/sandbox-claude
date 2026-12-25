// Everything that only fits Claude Code. No other file in src/ may know how it works, so that another AI tool needs one more
// file like this one, and a panel. See HARNESSES.md.
import { clean, cleanBlock } from '../text.mjs';

// Written inside every VM, owned by root. They make Claude calm (no prompts for normal work) and turn off routes back
// to the user's computer. They are NOT the security boundary: Claude has sudo in the VM. The VM itself and the
// host-side network rules are the boundary.

// Every tool that isn't built in to Claude Code. A chat window in Claude Desktop brings the app's own tools (your
// browser, your screen, your terminal) and your account's connectors. Naming them one by one let some through.
export const APP_TOOLS = ['mcp__*'];

// Tools that act outside the VM through the person's Claude account, such as starting a Claude in the cloud.
export const ACCOUNT_TOOLS = ['RemoteTrigger', 'SavePlugin', 'SendToProject', 'SendToProjectContext', 'Artifact', 'ArtifactComments', 'ArtifactData', 'ArtifactCheck'];

export function managedSettings({ name, profile, repoName }) {
  const webTools = ['WebSearch', 'WebFetch'];
  return {
    parentSettingsBehavior: 'merge',
    companyAnnouncements: [
      `Sandbox ${name} (${profile.title}). You are inside a sealed-off Linux machine with a copy of ${repoName}. Commit your work; the person sends it from their own computer`,
    ],
    disableClaudeAiConnectors: true,
    disableRemoteControl: true,
    permissions: {
      // No prompts for everyday work in Desktop chats, without turning on bypass mode in the
      // Desktop app itself.
      allow: ['Bash', 'Read', 'Edit', 'Write', 'NotebookEdit', ...(profile.webTools ? webTools : [])],
      deny: [...APP_TOOLS, ...ACCOUNT_TOOLS, ...(profile.webTools ? [] : webTools)],
    },
  };
}

// An empty list with exclusive control: no MCP servers at all, including Claude in Chrome and ones from the repo.
const NO_MCP = { mcpServers: {} };

const MOST = 6000; // signs of the output of one step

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

const HOME = '/etc/claude-code';

export const claude = {
  name: 'Claude',
  kit: 'claude', // the name of Docker's setup for it
  image: /^docker\.io\/sbx\/claude[:@]/,
  branches: 'claude/', // in front of the name of every branch that a sandbox makes

  // The websites it can't work without. What else Docker's setup opens is closed again. See closeStrangers in create.mjs.
  needs: ['api.anthropic.com', 'platform.claude.com', 'claude.com', 'downloads.claude.ai'],
  mustReach: 'api.anthropic.com',
  answers: 'https://platform.claude.com', // one of them, that says 200 to anybody: "doctor" compares with it
  // Ways from the sandbox to the person's own accounts and computer.
  connectors: [
    { host: 'mcp-proxy.anthropic.com', label: 'Your connected mail, files and chat', why: 'Route to your Claude connectors (mail, files, chat). A hijacked sandbox must not reach them.' },
    { host: 'bridge.claudeusercontent.com', label: 'Claude in Chrome on this computer', why: 'Route to Claude in Chrome on your own computer.' },
  ],
  // It tries these by itself, and works without them. The third one is its own usage log.
  ownCalls: ['raw.githubusercontent.com', 'api.github.com', 'http-intake.logs.us5.datadoghq.com'],

  // What is written in the sandbox for it: [file, what is in it].
  files: ({ name, profile, repoName, guide }) => [
    [`${HOME}/managed-settings.json`, managedSettings({ name, profile, repoName })],
    [`${HOME}/managed-mcp.json`, NO_MCP],
    [`${HOME}/CLAUDE.md`, guide],
  ],

  // In a terminal.
  hasChat: 'ls "$HOME"/.claude/projects/*/*.jsonl > /dev/null 2>&1',
  goOn: ['--', '--continue'],
  tips: { again: ['/clear', 'Start a new chat in this sandbox'], first: ['/login', 'Sign in to Claude, if it says you are not logged in'], leave: ['/exit', 'Leave. Your work stays in the sandbox'] },

  // In the chat. This runs in the sandbox, with the id of the chat in $id and choicesOf() as the rest.
  start: `
if ls "$HOME"/.claude/projects/*/"$id".jsonl > /dev/null 2>&1; then set -- --resume "$id" "$@"; else set -- --session-id "$id" "$@"; fi
exec claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages "$@"
`,
  choicesOf: ({ model, effort }) => [...(/^[\w.[\]-]{1,60}$/.test(model || '') ? ['--model', model] : []), ...(/^(?:low|medium|high|xhigh|max)$/.test(effort || '') ? ['--effort', effort] : [])],
  message({ text, files }) {
    const content = [...files.map(({ type, mediaType, data }) => ({ type, source: { type: 'base64', media_type: mediaType, data } })), ...(text ? [{ type: 'text', text }] : [])];
    return `${JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })}\n`;
  },
  reader,
};
