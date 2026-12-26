# Sandboxed

Let an AI coding agent work on your projects without asking for permission at every step, in a sealed-off Linux machine that only has a **copy** of them.

> **Today it only works with Claude Code.** The goal is a sandbox for any coding agent, such as Codex or opencode. [Which agents work](#which-agents-work) says how far that is.

**Any language, any framework.** If your project has a `Dockerfile` or a `compose.yaml`, Claude builds and runs it with that. There is nothing to configure.

**You need** a Mac with an Apple chip or a Windows 11 PC, Claude Code with a Claude plan, a project in Git, and a free Docker account.

**Start:** paste this in Claude Code. When it is done, open a new chat about your project and type `/sandboxed`.

> Set up the sandbox from https://github.com/JacobKjaerulffFurberg/sandboxed on this computer. Clone it, read SETUP.md, and follow it.

- Claude can't see your other files, SSH keys, GitHub login, browser or network.
- It can only reach the websites you choose. When it needs one more, it asks, and you click **Allow** or **Keep closed**.
- It can work on several projects at once, such as an app, its API and a config repository. You get a pull request for each.
- It can ask to read one of your files or folders. You decide, and it can never change them.
- Your projects don't change. The work stays in the sandbox until **you** review it and send it.

![Left, the panel beside the chat: a map with three projects, what is open, and a request from Claude to answer. Right, the review: what changed in each project, and one button to send three pull requests](docs/panel.jpg)

## Is it ready?

### Which agents work

| | |
|---|---|
| **Claude Code** | Works, with a panel beside the chat |
| **Codex, opencode** | Not yet. We made test sandboxes for both. Copying projects, asking for websites and the review worked when we ran the commands by hand, but neither agent has done real work in one |
| **Other agents** | Not tried |

The sandbox itself is Docker, Git and plain commands, so most of it doesn't depend on Claude. What does is in one file, `src/agents/claude.mjs`, and in the panel. Another agent needs a file like that, a sign-in, and a few fixes. It would start in the terminal, without the panel. The plan is in [HARNESSES.md](HARNESSES.md), and help is welcome.

The rest of this page is about Claude Code.

### Which computers work

| | |
|---|---|
| **Mac** with an Apple chip, macOS 14 or newer | Works. This is an early version, used on one Mac so far |
| **Windows 11** on an x64 PC | Works. Tested briefly, on one PC: the setup, the isolation, and work on three projects at once. The panel in Claude was not tried there yet. See [WINDOWS-TEST.md](WINDOWS-TEST.md) |
| **Linux**, or a Mac with an Intel chip | Not supported |

You need Claude Code (in Claude Desktop, a terminal or VS Code) with a Claude plan, and a free Docker account. Docker Sandboxes, which does the sealing off, is [free, also for work](https://docs.docker.com/sandboxes-cli/), and you don't need Docker Desktop.

## Set it up

### The easy way: ask Claude

Open Claude Code on your computer and paste this:

> Set up the sandbox from https://github.com/JacobKjaerulffFurberg/sandboxed on this computer. Clone it, read SETUP.md, and follow it.

Claude shows you what will change and asks before it does anything. You do two things yourself: sign in to Docker (a free account is enough), and sign in to Claude in your first sandbox.

### By hand

```bash
git clone https://github.com/JacobKjaerulffFurberg/sandboxed sandbox
cd sandbox
./install.sh
```

`./install.sh --check` only shows what is missing. It changes nothing.

On **Windows**, use PowerShell, and `install.ps1` in place of `install.sh`:

```powershell
git clone https://github.com/JacobKjaerulffFurberg/sandboxed sandbox
cd sandbox
powershell -ExecutionPolicy Bypass -File install.ps1
```

With `-Check` at the end, it only shows what is missing. If Windows Hypervisor Platform is off, it says how to turn that on. That needs an administrator and a restart, once. Afterwards, open a new terminal: one that was open already doesn't know the `sandbox` command.

### Do you use Docker Sandboxes for other things too?

The setup changes settings that count for **all** Docker sandboxes on your computer: websites are closed by default, and SSH keys and your browser are off. Removing this tool doesn't change them back. To open all websites again for one other sandbox: `sbx policy allow network --sandbox NAME "**"`. If you already chose other website rules for Docker Sandboxes, the setup stops and leaves them alone. We want to make this better: see [IMPROVEMENTS.md](IMPROVEMENTS.md).

### Update, or remove

To update, run `git pull` and then `./install.sh` (on Windows `install.ps1`, as above) in the folder you cloned. To remove it, run `sandbox uninstall`. Both keep your sandboxes.

## Use it

Open a new Claude chat about your project and type:

```
/sandboxed
```

That is all. This chat now works in the sandbox. Type your task, as in any other chat. The first message starts the sandbox, which takes about ten seconds.

A panel opens beside the chat, and stays up to date:

- **A map** of what the sandbox can reach. Blue is a project, green is open and grey is closed. Click a card to switch it.
- **Orange** is something Claude asks for. Answer it, and Claude goes on by itself. When it asks for several things, **Yes to all** is one click. Nothing moves until you have answered them all.
- **Review and send** shows up when there is new work.
- **−** and **+** zoom the map out and in.

You can start to work at once: web search is on, and so are npm and Linux packages. For anything else, such as Python or Java packages, Claude asks. For no websites at all, switch **Basic downloads** off before your first message, or type `/sandboxed strict`.

You don't set anything up in advance. Just say it:

| You say | Then |
|---|---|
| "Look at the screenshot on my desktop" | Claude asks for the file, and can read it after your yes |
| "Read the specs on the shared drive" | The same, without a copy |
| "Also look at shop-api" | Claude asks for that project, and gets a copy of its own to read and work in |
| "Run the app so I can see it" | Claude starts it, and the panel has a button that opens it in your browser |
| "Make a pull request" | The panel shows the work, with one button to send it |

### Work on several projects at once

Say it in your task: "Add gift cards. The API is in shop-api, and the switch is in shop-config."

Claude finds the projects by name beside your project, asks for them, and changes each one on a branch with the same name. It can run the backend and the frontend at the same time. The next new sandbox for this project has the same projects switched on. Click a card to leave one out.

A project must use Git, and only what is committed in it comes along.

**Next time, just type `/sandboxed` again.** A new chat goes on in the sandbox that your project has, so what is installed and allowed there stays. It says what the sandbox was used for last, and brings in your newest commits.

- **Work in there that you did not send?** It stays, and your new commits wait. To bring them in, tell Claude: `Merge my newest commits`.
- **Another chat is at work in it?** Your message waits until that is done, or you press **New sandbox** in the panel.
- **Want a clean one?** Type `/sandboxed new`. Do that too when something in the old one can't be trusted any more.

To delete one, type `/sandboxed delete`, or press **All** in the panel. In a terminal, type `sandbox`. In VS Code or a terminal, the panel is a list.

In a chat that already has messages, `/sandboxed` only opens the panel. Press **Use this chat** to go on in the sandbox. Claude there doesn't know what you talked about before.

**No project at hand?** [example/](example/) has two small ones that belong together, a page in Python and an API in Go. In our test, the app was running 51 seconds after the first message.

### Without a chat, in a terminal

Go to a project folder and run:

```bash
sandbox terminal
```

Type `/exit` to leave. A short menu then lets you send the work, open a blocked website, go back to the same chat, or delete the sandbox. The next day, run the same command and press Enter to go on. It starts with the same things as `/sandboxed`. For no websites at all, use `sandbox terminal --profile strict`.

If Claude ever says that you are not logged in, also in the chat: run `sandbox terminal` in your project folder, and type `/login` there. Later sandboxes are then signed in too.

### Your project's own Docker files

There is nothing to set up for a language or a database. If your project has a `Dockerfile` or a `compose.yaml`, Claude uses that, as you would, with your files as they are.

**Built and started in a sandbox so far**, each from an ordinary Dockerfile:

| | |
|---|---|
| **Frontend** | Next.js, Angular, Vue with pnpm, Svelte with Yarn 4 |
| **JavaScript and TypeScript** | Bun, Deno |
| **Python** | Django with pip, FastAPI with uv, Flask with Poetry, conda |
| **.NET, Java, Kotlin** | ASP.NET, Spring Boot with Maven, Ktor with Gradle |
| **Others** | Go, Rust, C++ with CMake, Ruby on Rails, PHP with Composer, Elixir\*, Dart\*, R |
| **Base images** | Debian, Ubuntu, Alpine, Red Hat UBI, distroless, and images for Intel processors |

\* The tools of Elixir and Dart need `sandbox allow NAME WEBSITE --upload` for their own websites. Claude tells you which. Not every website works yet: Fedora's own images pick from dozens of download servers, and you would have to allow each one.

Yours is not in the list? It will probably work: the sandbox only makes Docker work, and knows nothing about your language.

**No Dockerfile?** Claude can still read and change the code. To run it, ask: `Write a Dockerfile for this project`.

**Several projects don't need a shared compose file.** Each one is built and started from its own folder with its own setup, for example an API and a frontend that each have a `Dockerfile`. They can call each other, and you can open them in your browser. A project without a Docker setup, such as a config repository, is there for Claude to read and change, and for the others to use.

- **You allow the websites it downloads from**, such as Docker Hub and NuGet. Containers and builds can reach what you allowed, and nothing else.
- **Your `.env` is not in there.** Claude makes one with test values if a compose file needs it. An app that can't start without real passwords needs settings for local use.
- **Downloaded once:** the images that a project downloaded are kept on your computer for its next sandbox, for up to 30 days and 30 GB. Docker still asks the server for the newest version. To remove them: `sandbox clean --images`.
- **Space:** in each sandbox, images take the room they need on your disk, up to 60 GB per sandbox. It comes back when you delete the sandbox, not when Claude deletes an image. To choose another limit, set `DOCKER_SANDBOXES_DOCKER_SIZE`, for example to `100g`, before you make a sandbox.
- **See it:** press **All** in the panel. It shows every sandbox, whether it is on, and its memory and disk. You can turn one off or delete it there. If it has work that you did not send, it says what, and asks once more. Old versions of Docker's Linux, about 1.5 GB each, are removed by themselves when no sandbox uses them.
- **Memory:** a sandbox uses what its programs need, up to half of your computer's memory. All of it comes back when the sandbox stops, about 30 seconds after the last use.
- **Images for Intel processors** work on a Mac with an Apple chip too, but slower. Claude adds what is needed for that. Heavy ones, such as SQL Server, may not run.

#### You answer once for each project

A new sandbox of the same project starts with the websites, servers and other projects of the last time. The panel shows them, switched on, before you send your first message. Click one to leave it out, and it is forgotten. **Strict** starts with none of them.

#### APIs that your app calls

A website opens for downloads only. When your app has to send data there, such as a POST to a test API, Claude asks for that too, and you choose **Only read** or **Read and change**.

#### Servers on your company network or VPN

A test API that you only reach with your VPN on? Name it in the chat, and Claude asks for it. The panel says that it is inside your network, and you choose **Only read** or **Read and change**. Only that one server opens. The rest of your network stays closed.

- Your VPN must be on. It was tested with a server on a home network, and not with a company VPN yet.
- Claude gets what your computer gets there without a sign-in. Your passwords and tokens stay out.
- For a server with `http://`, Claude has to give a running container one more setting. It knows how.

In a terminal: `sandbox allow NAME api.mycompany.com --inside`, and `--upload` to let it change things too.

#### What does not work yet

- **Anything that needs a real password or token**, such as Vault, or a package server with a sign-in. Use test values.
- **Commits that have to be signed.**

### Get the work out

When Claude is done, a big green card in the panel says so. Press **Review and send** on it when you are ready. You see what the whole change does, and then each project with its own change. Click a file to read what changed in it. Files that can run code or may hold secrets are named first. Leave a project out with its switch.

Then choose where it goes. Each project gets its own branch, never `main`:

- **Pull request:** the branch goes to your server, such as GitHub, with a pull request.
- **Push branch:** the branch goes to your server, and nothing more. You get a link to make a pull request later.
- **Save here:** a new branch in your project on this computer. Nothing leaves it. Your files don't change. To see the work, type `git switch` and the name of the branch.

A project without a server can only be saved here.

For pull requests:

- **With the GitHub program:** sign in once with `gh auth login`. Then draft pull requests are opened for you, with links to each other.
- **Without it:** your browser opens the page for the pull request, filled in. Press **Create** there.

In a terminal, `sandbox send` does the same. Type `diff` to read the changes, then `send`, `push` or `save`.

### Change what a sandbox can reach, without the panel

```bash
sandbox permissions
```

Type a number to open a website or keep it closed. Claude goes on by itself, also when you do this in a second terminal. Websites open for downloads only, and only for that one sandbox.

If you see a message about `sbx policy approval`, don't use it. It skips the checks and the downloads-only rule.

## Commands

| Command | What it does |
|---|---|
| `sandbox` | Start menu |
| `sandbox terminal` | Open Claude in a sandbox |
| `sandbox list` | Show your sandboxes, unsent work, and the memory and disk they take |
| `sandbox send` | Review the work and send it |
| `sandbox permissions` | See and change what a sandbox can reach |
| `sandbox allow NAME WEBSITE` | Let one sandbox download from one more website |
| `sandbox block NAME WEBSITE` | Close it again |
| `sandbox give NAME FILE` | Let a sandbox read a file or folder. With `--project`, give it a copy of another project |
| `sandbox stop NAME` | Turn a sandbox off now, to free its memory |
| `sandbox clean` | Remove old versions of Docker's Linux for Claude, that no sandbox uses. This also happens by itself. With `--images`, also the kept Docker images |
| `sandbox remove NAME` | Delete a sandbox. Asks first, and warns about unsent work |
| `sandbox doctor` | Test that the isolation works, in about half a minute |
| `sandbox uninstall` | Remove the tool. Keeps your sandboxes |

`NAME` can be just the last four characters, such as `k3fz`.

## Profiles

| | strict | web |
|---|---|---|
| In a chat | `/sandboxed strict`, or switch **Basic downloads** off | `/sandboxed` |
| In a terminal | `sandbox terminal --profile strict` | `sandbox terminal` |
| Websites | Claude only | Claude, npm, Linux packages |
| Uploads to those sites | | Blocked |
| Web search | Off | On |
| Old commits | Left out | Current branch only |
| Node.js | No | Yes |

## Good to know

- **Only committed files are copied.** `.env` files and other ignored files never enter the sandbox. Secrets that you *committed* do.
- **Claude needs another file?** Mention it in the chat, and Claude asks for it. It can be anything of yours, also your whole home folder: then the panel shows a warning first. Did you say no by mistake? Tell Claude that it can have it.
- **What stays out:** keys, passwords and what browsers keep can't be given. In a folder, files that look like that are left out, with `.git`. Your home folder comes without `Library` (on Windows `AppData`) and hidden folders. Claude can ask for one of those by name.
- **Nothing is copied.** Claude reads the file or folder itself, read-only, so size doesn't matter and later changes show within seconds. That goes for shared and network drives too. Click the switch to take something back.
- **Shared drives:** is the drive or your VPN off? The panel says so, and the folder comes back with your next message after it is on again. To eject a USB drive, take the folder back first. Choose a small folder: Claude can read everything in it, and what you put in there later too, also a file with a password.
- **Files for a shared folder:** ask for it, for example `Put the report in /Volumes/team/reports`. You allow that folder once. Claude can then add new documents, data and pictures, but never change or delete a file. It can't add anything to a Git project, or files that can run, such as scripts. Your computer treats them as downloaded files.
- **Uncommitted work inside the sandbox is never sent.** Ask Claude to commit it.
- **Website blocked?** Answer in the `/sandboxed` panel. Allow it only if you know the website and why Claude needs it.
- **Claude did not go on?** It waits nine minutes for an answer. After that, type `Try again` in its chat.
- **"This folder is not a Git project"?** Ask Claude: `Turn this folder into a Git project, with a first commit`.
- **`/sandbox` opens something else?** That is a command of Claude itself, with its own settings. This tool is `/sandboxed`, or `/box` for short.
- **A normal chat again?** Open a new one. A chat that worked in the sandbox stays there, also after a restart. `/clear` starts over in the same sandbox.
- **MCP servers don't work?** They are turned off in every sandbox, because they can lead to your browser and other apps.
- **Accessibility:** every status is a word, never only a colour. The commands have no spinners or arrow-key menus, and every button in the panel has a full name for a screen reader. `--plain` or `NO_COLOR=1` turns colour off.

Read [SECURITY.md](SECURITY.md) for what this does and doesn't protect against.

## Change the tool itself

It is plain Node.js, without any packages to install. The commands are in `src/`, and the panel is in `mod/`.

```bash
npm test                  # a second, no sandboxes
npm run test:panel        # a few seconds, needs Claude Code
npm run test:acceptance   # about a minute, with real sandboxes, only on a Mac
```

The tests don't touch your own setup or your own sandboxes. To try a change for real, run `./install.sh` or `install.ps1` again. On GitHub, the first group also runs on a new Mac and a new Windows computer for every change, without the speed tests.

## Licence

[MIT](LICENSE). This is not an official product of Anthropic or Docker.
