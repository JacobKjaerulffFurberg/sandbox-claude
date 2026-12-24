# Sandbox for Claude Code

Claude works freely, without permission prompts, in a sealed-off Linux machine that only has a **copy** of your project. After the setup, a new sandbox is ready in about ten seconds.

- Claude can't see your other files, SSH keys, GitHub login, browser or network.
- It can only reach the websites you choose. When it needs one more, it asks, and you click **Allow** or **Keep closed**.
- It can work on several projects at once, such as an app, its API and a config repository. You get a pull request for each.
- It can ask to read one of your files or folders. You decide, and it can never change them.
- Your projects don't change. The work stays in the sandbox until **you** review it and send it.

![Left, the panel beside the chat: a map with three projects, what is open, and a request from Claude to answer. Right, the review: what changed in each project, and one button to send three pull requests](docs/panel.jpg)

## Is it ready?

| | |
|---|---|
| **Mac** with an Apple chip, macOS 14 or newer | Works. This is an early version, used on one Mac so far |
| **Windows 11** on an x64 PC | Works. Tested briefly, on one PC: the setup, the isolation, and work on three projects at once. The panel in Claude was not tried there yet. See [WINDOWS-TEST.md](WINDOWS-TEST.md) |
| **Linux**, or a Mac with an Intel chip | Not supported |

You need Claude Code (in Claude Desktop, a terminal or VS Code) with a Claude plan, and a free Docker account. Docker Sandboxes, which does the sealing off, is [free, also for work](https://docs.docker.com/sandboxes-cli/), and you don't need Docker Desktop.

## Set it up

### The easy way: ask Claude

Open Claude Code on your computer and paste this. Put the address of this page where it says ADDRESS:

> Set up the sandbox from ADDRESS on this computer. Clone it, read SETUP.md, and follow it.

Claude shows you what will change and asks before it does anything. You do two things yourself: sign in to Docker (a free account is enough), and sign in to Claude in your first sandbox.

### By hand

Click **Code** at the top of this page, copy the address, and use it in place of ADDRESS:

```bash
git clone ADDRESS sandbox
cd sandbox
./install.sh
```

`./install.sh --check` only shows what is missing. It changes nothing.

On **Windows**, use PowerShell, and `install.ps1` in place of `install.sh`:

```powershell
git clone ADDRESS sandbox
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
/sandbox
```

That is all. This chat now works in the sandbox. Type your task, as in any other chat. The first message starts the sandbox, which takes about ten seconds.

A panel opens beside the chat, and stays up to date:

- **A map** of what the sandbox can reach. Blue is a project, green is open and grey is closed. Click a card to switch it.
- **Orange** is something Claude asks for. Answer it, and Claude goes on by itself. When it asks for several things, **Yes to all** is one click.
- **Review and send** shows up when there is new work.
- **−** and **+** zoom the map out and in.

You can start to work at once: `npm install` and web search are on. For no websites at all, switch **npm and Debian** off before your first message, or type `/sandbox strict`.

You don't set anything up in advance. Just say it:

| You say | Then |
|---|---|
| "Look at the screenshot on my desktop" | Claude asks for the file, and can read it after your yes |
| "Also look at shop-api" | Claude asks for that project, and gets a copy of its own to read and work in |
| "Run the app so I can see it" | Claude starts it, and the panel has a button that opens it in your browser |
| "Make a pull request" | The panel shows the work, with one button to send it |

### Work on several projects at once

Say it in your task: "Add gift cards. The API is in shop-api, and the switch is in shop-config."

Claude finds the projects by name beside your project, asks for them, and changes each one on a branch with the same name. It can run the backend and the frontend at the same time. The next new sandbox for this project has the same projects switched on. Click a card to leave one out.

A project must use Git, and only what is committed in it comes along.

If the project already has a sandbox, the chat goes on in that one. For a new one, open a new chat and type `/sandbox new`. To see or delete your sandboxes, type `sandbox` in a terminal. In VS Code or a terminal, the panel is a list.

In a chat that already has messages, `/sandbox` only opens the panel. Press **Use this chat** to go on in the sandbox. Claude there doesn't know what you talked about before.

**Try it:** ask Claude `Get me a joke with: curl https://icanhazdadjoke.com`. The request shows up in the panel.

### Without a chat, in a terminal

Go to a project folder and run:

```bash
sandbox terminal
```

Type `/exit` to leave. A short menu then lets you send the work, open a blocked website, go back to the same chat, or delete the sandbox. The next day, run the same command and press Enter to go on. Need npm? Use `sandbox terminal --profile web`.

If Claude ever says you are not logged in, type `/login` there. Later sandboxes are then signed in too.

### Get the work out

When Claude is done, the panel shows the work by itself: what the whole change does, and then each project with its own change. Click a file to read what changed in it. Files that can run code or may hold secrets are named first. Leave a project out with its switch.

Then press **Send**. Each project gets its own branch, never `main`, and a pull request:

- **With the GitHub program:** sign in once with `gh auth login`. Then draft pull requests are opened for you, with links to each other.
- **Without it:** your browser opens the page for the pull request, filled in. Press **Create** there.
- **A project without a server** gets a new branch on your computer. Your files don't change. To see the work, type `git switch` and the name of the branch.

In a terminal, `sandbox send` does the same. Type `diff` to read the changes, or `send` to send them.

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
| `sandbox clean` | Remove old versions of Docker's Linux for Claude, that no sandbox uses |
| `sandbox remove NAME` | Delete a sandbox. Asks first, and warns about unsent work |
| `sandbox doctor` | Test that the isolation works, in about half a minute |
| `sandbox uninstall` | Remove the tool. Keeps your sandboxes |

`NAME` can be just the last four characters, such as `k3fz`.

## Profiles

| | strict | web |
|---|---|---|
| In a chat | `/sandbox strict`, or switch **npm and Debian** off | `/sandbox` |
| In a terminal | `sandbox terminal` | `sandbox terminal --profile web` |
| Websites | Claude only | Claude, npm, Linux packages |
| Uploads to those sites | | Blocked |
| Web search | Off | On |
| Old commits | Left out | Current branch only |
| Node.js | No | Yes |

## Your project's own Docker files

There is nothing to set up for a language or a database. If your project has a `Dockerfile` or a `compose.yaml`, Claude uses that, as you would, with your files as they are.

**Several projects don't need a shared compose file.** Each one is built and started from its own folder with its own setup, for example an API and a frontend that each have a `Dockerfile`. They can call each other, and you can open them in your browser. A project without a Docker setup, such as a config repository, is there for Claude to read and change, and for the others to use.

- **You allow the websites it downloads from**, such as Docker Hub and NuGet. Containers and builds can reach what you allowed, and nothing else.
- **Your `.env` is not in there.** Claude makes one with test values if a compose file needs it. An app that can't start without real passwords needs settings for local use.
- **Space:** images are downloaded for each sandbox, and take the room they need on your disk, up to 60 GB per sandbox. It comes back when you delete the sandbox, not when Claude deletes an image. To choose another limit, set `DOCKER_SANDBOXES_DOCKER_SIZE`, for example to `100g`, before you make a sandbox.
- **See it and clean up:** press **All** in the panel. It shows every sandbox, whether it is on, and its memory and disk. You can turn one off or delete it there.
- **Memory:** a sandbox uses what its programs need, up to half of your computer's memory. All of it comes back when the sandbox stops, about 30 seconds after the last use.
- **Doesn't work:** images that exist only for another kind of processor, such as SQL Server on a Mac with an Apple chip.

## Good to know

- **Only committed files are copied.** `.env` files and other ignored files never enter the sandbox. Secrets that you *committed* do.
- **Claude needs another file?** Mention it in the chat, and Claude asks for it. It can be anything of yours, also your whole home folder: then the panel shows a warning first. Did you say no by mistake? Tell Claude that it can have it.
- **What stays out:** keys, passwords and what browsers keep can't be given. In a folder, files that look like that are left out, with links and `.git`. Your home folder comes without `Library` (on Windows `AppData`) and hidden folders. Claude can ask for one of those by name.
- **Big folders are fine.** On a Mac, giving a file takes almost no time and no space, also for a 20 GB file or 100,000 small ones. Claude sees the files as they were at that moment. On Windows, a file of more than 1 GB was given in a second too, if it is on the same disk as your home folder. But there, Claude can also see what you change in that file later. Click the switch to take them back.
- **Uncommitted work inside the sandbox is never sent.** Ask Claude to commit it.
- **Website blocked?** Answer in the `/sandbox` panel. Allow it only if you know the website and why Claude needs it.
- **Claude did not go on?** It waits nine minutes for an answer. After that, type `Try again` in its chat.
- **"This folder is not a Git project"?** Ask Claude: `Turn this folder into a Git project, with a first commit`.
- **Claude Code has its own `/sandbox` command.** With this tool installed, `/sandbox` opens the panel. In a terminal, the built-in one is still in the list that shows up while you type.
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

The tests don't touch your own setup or your own sandboxes. To try a change for real, run `./install.sh` or `install.ps1` again. On GitHub, the first group also runs on a new Mac and a new Windows computer for every change.

## Licence

[MIT](LICENSE). This is not an official product of Anthropic or Docker.
