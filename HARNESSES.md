# Using another AI tool than Claude Code

Status on 2026-12-25: steps 1 and 2 of the plan are built. The tool still only works with Claude Code, but what is special about Claude is in one file now: `src/agents/claude.mjs`.

## In short

- **The idea doesn't depend on Claude.** A sealed-off machine, a copy of each project, asking before anything opens, and one review before work is sent: that is Docker, Git and plain commands.
- **Another AI tool needs one more file in `src/agents/`,** and a few small things from the plan below. Only the panel has to be written again for another app.
- **Every tool gets the same check of its websites.** Docker's setup for a tool opens websites by itself. What isn't on our list is closed when the sandbox is made, and you can still open it when the AI asks.

## What we tried before the change

A scratch copy of the code, with only the name of the tool changed in `src/sbx.mjs`, and a new sandbox for each tool. No one was signed in, so **no other AI has done real work in a sandbox yet.** We ran the commands by hand.

| | Codex | opencode |
|---|---|---|
| The sandbox is made | Only after removing our check that Claude can be reached | Yes |
| Copy of the project, own branch, commit | Works | Works |
| `ask-for-website`: the request shows up on this side | Works | Works |
| `ask-to-send` and the review | Works | Works |
| A website that isn't on the list (`example.com`) is closed | Yes | Yes |
| **Websites that the tool's own Docker kit opens** | **12, with `github.com` and `api.github.com`** | **29, with GitHub, npm and several other AI services** |
| **Our instructions reach the AI** | **No** | **No** |
| Docker containers in the sandbox | Work | **Broken:** they don't start. A build without `RUN` steps worked, and we didn't try one with them |
| Docker's gateway for MCP tools | Set up for the AI | Set up for the AI |

What that means:

1. **The network rules were the serious one** (fixed, see below). Our rules close what *Claude's* kit opens. Other kits open more, and nothing warns about it: `checkWalls` passed for opencode. We made these with our "strict" setting, and the rules still allowed GitHub, where data can be uploaded. (We read the rules, and didn't try an upload.)
2. **The AI wasn't told where it is.** We wrote the instructions only to `/etc/claude-code/`. Codex and opencode read a file called `AGENTS.md`. So they wouldn't know about `ask-for-website` or `ask-to-send`.
3. **`src/vm/runc.py` needs Python,** and opencode's machine has none. `src/apps.mjs` starts Python in the sandbox too, so `show-app` should fail there as well (seen in the code, not tried).
4. **The MCP gateway is only switched off for Claude.** There is still one guard for every tool: we refuse to start when MCP servers are set up in Docker Sandboxes on this computer.

After the change we made both again. The check closed 9 websites for Codex ("strict") and 26 for opencode ("web"). GitHub was closed for downloads and uploads, npm in "web" worked for downloads only, and OpenAI's own server could be reached.

## Where the code still depends on Claude Code

| Part | Where |
|---|---|
| Everything about how Claude works: its name for Docker, websites, settings, how a chat starts, and how its answers are read | `src/agents/claude.mjs`. This is the file to copy for another tool |
| The panel and `/sandboxed` | `mod/`, `src/commands/install.mjs`, `src/paths.mjs`. It holds no rules of its own: it only runs `sandbox` commands and shows the answer. We leave it as it is |
| The word "Claude" in messages | Most files. Only text |

A test (`only src/agents knows how Claude Code works`) fails when this spreads again.

## What is independent already

- Copies of projects, several projects at once, the review, sending, and pull requests
- Asking for websites, folders and projects. In the sandbox these are plain commands that any AI with a shell can run
- Attached folders, servers in a company network, refusing keys and passwords
- Showing apps (needs Python in the sandbox), keeping Docker images, using one sandbox again, memory and disk
- `sandbox watch` and `sandbox list --panel` print JSON. Any app can draw a panel from that

## The plan

1. **Done: one file for Claude, and one check of the websites for every tool.** A closed website that Docker's setup wrote with a `*` can't be opened for one name in it yet. Claude's setup has none.
2. **Done: one guide for every tool,** `/etc/sandbox/AGENTS.md` in the sandbox. Claude gets the same text where it looks for it. Each tool looks in its own place (Codex in `~/.codex/`, opencode in `~/.config/opencode/`), so its file in `src/agents/` says where. Docker puts its own `AGENTS.md` there too: ours must be added to it.
3. **Make the Docker helper and `show-app` work without Python,** or install Python where it is missing. Turn off the MCP gateway in the settings of that tool too.
4. **Add a second tool, in the terminal only:** `sandbox terminal --agent codex`. It needs a real sign-in for that tool.
5. **The chat for that tool.** Codex has `codex exec --json` and `resume`, opencode has `opencode run --format json` and `--session`. Both are listed in their help. We haven't used them.
6. **A panel for another app,** only when someone needs it. Until then, `sandbox permissions` and `sandbox send` do the same in a terminal.

Steps 3 to 6 can wait until there is a real second tool to use.

## What stays tied to something

- **Docker Sandboxes (`sbx`) and Git.** That is fine, and chosen. Docker Sandboxes makes the machine, holds the network rules and keeps the sign-in out of the sandbox. Most calls go through `src/sbx.mjs`. `images`, `adding`, `outbox`, `apps`, `talk` and `setup` also start it themselves, and those should move there first. Another base would be a new project for that file, and the safety tests must pass again.
- **The AI tool must be one that Docker has a kit for,** or one we make a kit for. On 2026-12-25 `sbx` lists: claude, codex, copilot, cursor, devin, docker-agent, droid, kiro, opencode, and shell (no AI).
- **The sign-in.** Docker's proxy adds it, so the AI never holds the real key. We only know this from use with Claude.

## Not tested

- Any other AI doing a real task in a sandbox, and its sign-in
- Kits other than Codex and opencode
- Any of this on Windows
