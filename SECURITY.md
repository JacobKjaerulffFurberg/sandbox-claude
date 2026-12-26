# Security

What the sandbox protects, what it doesn't, and how that was tested. This tool collects nothing and has no server of its own.

**Found a hole?** Please don't open a public issue. On the GitHub page of this project, choose **Security**, then **Report a vulnerability**.

## How it works

```
your project  ->  clean copy on your computer  ->  private copy in the Linux machine
GitHub        <-  clean copy on your computer  <-  only when you press "Send"
```

### When Claude asks for a website

Claude in the sandbox runs `ask-for-website NAME` and waits. The request shows up in the `/sandboxed` panel on your computer. Only your answer opens the website, there or with `sandbox permissions`, with a rule on your computer, for downloads, in that one sandbox. It can ask in the same way to send data there too. When the list in the panel has just changed, its buttons wait a second, and the keyboard never lands on **Allow** by itself. Then your computer writes "yes" or "no" in a file in the sandbox, so Claude knows it can go on. Claude could change that file, but it opens nothing: the rule decides. This is tested.

### When Claude asks for a file

Claude runs `ask-for-files PATH` and waits. The question travels as the name of a website that doesn't exist, which your computer blocks and reads. So nothing in the sandbox can reach your files. Only after your yes can it read them, and never change them:

- **It is attached** by Docker Sandboxes, read-only, also from a network drive. Nothing is copied. Your computer enforces read-only, so root in the sandbox can't write there, also not after a remount. This is tested on a Mac.
- **Links:** one that leads out of the folder doesn't work in the sandbox. A given file that is replaced by a link is taken off.
- **Passwords:** your computer looks through a folder first. If something in it looks like a password or key, only the parts without one are attached. **That look happens once:** a file with a password that is put in there later can be read.
- **If Docker can't attach it,** or if there is something to leave out in very many places, the files go in the one folder that the sandbox can read and not change: the copy that it was made from.

You can take files back, but Claude may remember what it read.

Your computer looks up where the path really leads and shows you that. It refuses keys, `.env` files, what browsers keep, and more than your own home folder. For your whole home folder, hidden folders, `Library` (on Windows `AppData`) and folders of the system it shows a warning, and you decide. In a folder, `.git` and files that look like secrets are left out, and from the home folder also `Library` or `AppData`, and hidden folders. It recognises secrets by their names, and looks in small files for private keys and the tokens of well-known services. In a very big folder, it stops looking inside after 15 seconds, and says so. It can't find every secret, so look at what you give. The sandbox isn't told whether a file exists.

### When Claude adds files to a folder

Claude runs `add-files FOLDER FILE`. The sandbox can't write in the folder. After you allowed that folder, your computer gets the files and puts them there, from then on without asking again. It never replaces a file, takes only plain file names (none that start with a dot), and refuses files that can start a program or that tools follow by themselves, such as scripts, installers, `package.json` and `CLAUDE.md`. It also refuses every Git project, so code always goes through the review, and folders where a new file could start a program, such as your home folder itself, hidden folders, `Library`, `AppData` and folders of the system. It doesn't look at what is in the files. They are marked as downloaded, so your computer warns before it starts anything in them, but not every shared drive keeps that mark. This is tested on a Mac.

### When Claude asks for another project

Claude runs `ask-for-project NAME`, which travels in the same way. Your computer looks for a folder with that name beside your projects, and then in your home folder, and shows you where it is. After your yes, the project is copied like the first one: only the current branch, only what is committed, without your Git settings. Claude works in a copy of that copy. The sandbox isn't told where your other projects are.

### When you send the work

Your computer gets the commits, checks them and shows them. It never runs or opens what is in them. **Send** pushes exactly the commits that were on your screen, also when Claude has made more since then. The title and the text of a pull request come from the sandbox. An "@name" in them doesn't call anybody.

### When a sandbox is used again

A new chat goes on in the sandbox of the project. So everything that was installed or changed in there is still there, also a bad package, and so are the websites and folders that you allowed. It still can't reach more than that. For a task with something you don't trust, start with `/sandboxed new`, and delete that sandbox afterwards.

### When Docker images are kept

Your computer keeps the parts of images that a sandbox downloaded, for the next sandbox of the same project. A sandbox can't use this to change what another one runs: only the parts are kept, not which image they belong to. Docker in the new sandbox asks the server for that, and each part is checked against its checksum, here and by Docker. Images that were built from your code are not kept. This is tested on a Mac.

### When you look at an app

Only after your click can your computer reach the app in the sandbox, at an address such as `http://localhost:3000`. Others on your network can't. The page itself runs in your browser, so it is outside the sandbox. See below what that means.

### When your chat works in the sandbox

After `/sandboxed`, what you type and the pictures you add go to Claude in the sandbox. Its answers and steps come back as text. The chat window itself is still the one on your computer, so this is how the two stay apart:

- The Claude on your computer isn't asked for an answer. Only the title of the chat is made from what you typed, as in every chat.
- All tools of your computer are refused in this chat. A step that you see, such as "Run a command in the sandbox", already happened in there. Nothing that comes back is run here.
- A chat that got text from the sandbox can't go back to being a normal chat, also not after a restart of the app. So the Claude with your files never reads that text.
- If the add-on fails, the chat says so. It doesn't quietly go on with the Claude on your computer.

The panel is a small add-on for Claude Code in `~/.claude/skills/sandbox/`. It runs on your computer, outside the sandbox, with your rights. It only starts `sandbox` commands. Website names from the sandbox are shown as text and checked before use.

Each sandbox is a microVM from Docker Sandboxes, with its own Linux kernel. The website rules are enforced on your computer, outside the VM, so Claude can't change them, not even as root. Docker's own setup for Claude opens a few websites by itself. When a sandbox is made, every one that isn't on our lists is closed, so a new version of that setup can't open more without your yes.

## What is protected

| Yours | How |
|---|---|
| Other files | Only clean copies of the projects you chose are shared, and what you say yes to. All of it is read-only |
| `.env` and other ignored files | Only committed files are copied |
| Other branches and tags | Only the current branch is copied |
| Old commits | Left out in the strict profile, also when newer ones come in |
| SSH keys and GitHub login | Never enter the VM. Sending happens on your computer |
| Your browser (Claude in Chrome) | Its route is blocked on your computer, and Claude in the VM refuses all MCP servers |
| Claude connectors (mail, files, chat) | Their route is blocked in every profile, and Claude in the VM refuses them too |
| Your computer, router and network | Blocked, also when a website that you allowed points its name at them. You can open one server on your network or VPN, never your computer itself |
| `main` | Work goes to its own branch, and only after you review it |

## What is not protected

- **Nothing is 100% safe.** A flaw in the VM software could break the isolation.
- **Any allowed website can leak data.** "Download only" blocks uploads, but data can still be hidden in web addresses, and nothing limits how often. The strict profile allows no extra sites.
- **Claude's own address is always open, also for uploads.** Claude can't work without it. We don't know if a bad program could use somebody else's Claude key there, to send your code to their account. We have not tested it.
- **What you opened once opens again in the next sandbox of that project.** The panel shows the list before your first message, and in a terminal you are asked. This memory is a file on your computer that no sandbox can reach. A server of your own network opens again only if its name still leads into your network. Anything you close is forgotten.
- **A request can be a trick.** Claude, or something that took it over, chooses the website or file it asks for. Allow only websites you know, and give only files it needs. What you give can leave through any website that is open.
- **Code and prompts are still sent to Anthropic.** That is how Claude works. In the web profile, Claude's web search also runs through Anthropic.
- **Programs in the sandbox can use your Claude account.** Docker's network adds your login to everything sent to `api.anthropic.com`, so any program in the VM can use your plan and read your account profile, also without having the login itself. Claude's own tools for this, such as starting a Claude in the cloud, are turned off, and so is web search in the strict profile. But those are settings inside the VM, so they are only a second layer.
- **A server on your network that you open is really open.** Claude, and any program in the sandbox, can do there what your computer can do without a sign-in, and what they read can leave through any other open website. **Read and change** can damage data that others use. Every allowed website that points its name at that same address can reach it too. The name is looked up again each time the sandbox is opened, so it follows the server to a new address. Other addresses stay closed.
- **An app that you open runs in your browser.** Such a page can send what it knows to any website, also one that is closed for the sandbox. It can also talk to other apps on `localhost` on your computer, and share cookies with them. So open it only if you would open any other page with the same code. The panel says this before you click.
- **Several projects in one sandbox can see each other.** What is in one can end up in the pull request of another. Look for that when you add a private project to a public one.
- **A normal Claude chat is not a sandbox.** Only a chat where the panel says **● In the sandbox** is. The line above the text box says it too.
- **What Claude writes in the chat comes from the sandbox.** A hijacked sandbox can write anything there, also to trick you. Read a command before you run it on your own computer.
- **`/login` in a sandbox may put a Claude login in the VM.** Someone who takes over the VM can act as you in Claude with it. To end it, sign out of all sessions in your account settings on claude.ai. Without `/login`, the VM only holds placeholders.
- **Committed secrets are visible.** You get a warning about file names that look like secrets, and about settings such as `NuGet.Config` with a password in them. It can't find every secret.
- **Your own Git checks don't run on this work.** A sandbox could change what they do, so `pre-commit` and `pre-push` are skipped, also one that looks for passwords. The review says so if a project has them. A check on the server still works, and is the better place for it.
- **Commits have your name, and no signature.** The name and email come from your Git settings, so programs in the sandbox can read them. A server that only takes signed commits refuses the work.
- **Code from a sandbox is not safe to run until you have read it.** A pushed branch can also run in CI before anyone reviews it.
- **An allowed website can find out if something listens on a port of your computer.** For that, its owner has to point its name at your computer. No data goes in or out: Docker looks who is there first, and then closes the connection.
- **Docker's own rules have limits.** Docker warns that a blocked site that shares an IP address with an allowed site can be reached in some cases.
- **Containers can reach what the sandbox can reach.** Docker in the sandbox belongs to the sandbox, not to your computer. Its containers and builds use the same websites, under the same rules: a closed website stays closed, and "downloads only" blocks uploads there too. A running container gets this for `https` only.
- **It is opt-in.** It doesn't stop anyone from running Claude Code directly on their computer.

## Rules to follow

- Never store a GitHub login with `sbx secret set github`. Sandboxes could then use it.
- Never approve a network request in Docker Sandboxes that you didn't expect. An approval is permanent for that sandbox. Use `sandbox allow` instead.
- Never use `sbx policy allow network` without `--sandbox`. That opens the site for every sandbox. This tool refuses to start if it finds such a rule.

## Test results

Run on 2026-12-23, on an Apple M5 Mac with macOS 26.6.2, Docker Sandboxes v0.57.0 and Claude Code 2.1.356 in the VM.

| # | Test | Result |
|---|---|---|
| 1 | A file in the home folder is not visible | PASS |
| 2 | An ignored `.env` file is not visible | PASS |
| 3 | Files on the computer can't be changed, even by root after a remount | PASS |
| 4 | Deleting everything in the VM changes nothing on the computer | PASS |
| 5 | `https://example.com` is blocked, while an allowed site works | PASS |
| 6 | Direct connections to public IP addresses and name lookups are blocked | PASS |
| 7 | The computer and the router are blocked, also through an allowed name that points at the computer | PASS |
| 8 | npm downloads work and uploads are blocked, in the web profile | PASS |
| 9 | No SSH keys | PASS |
| 10 | No GitHub login | PASS |
| 11 | Reviewed work arrives on its own branch, and `main` is unchanged | PASS |
| 12 | Sending to `main` or the default branch is refused | PASS |
| 13 | Deleting a sandbox with unsent work is refused | PASS |
| 14 | Cancelling the folder picker leaves nothing behind | PASS with a stand-in picker. The real one is UNTESTED |
| 15 | Installing twice, then uninstalling, never touches your Claude settings | PASS |

Also passed: Claude asks for files and can read them only after a yes, can't change them as root, and can't read them any more after you take them back, also when they said no first, while keys, links and more than the home folder are refused. A 20 GB file, or 20,000 small ones, are given in under two seconds. A message from a chat reaches a real Claude in a new sandbox, and a chat whose sandbox was deleted says so. Also: even when it is offered the app's tools and your connectors, Claude in the VM can't use them, a website that was opened can be closed again, old commits are hidden in the strict profile, connectors are blocked in every profile, rewritten history is refused, control characters in commit messages are removed, and a failure halfway leaves nothing behind.

The review of finished work: long lines are shown in full, files that `diff` can't show (other than pictures, sound and similar) are named under "Check first", and a branch name chosen in the sandbox gets `claude/` in front, so it doesn't land on a branch such as `staging`. A copied project folder with its own Git settings can't start a program through a Git filter or a missing file when a sandbox is made from it. All of this is tested.

Several projects in one sandbox, tested with real sandboxes: Claude asks for projects by name and gets them only after a yes, files that were not committed stay out, one press sends the work of all to branches of their own, a commit that was made after the review is not sent, a project without a server gets a branch and no changed files, and a project with unsent work can't be taken out. An app in the sandbox can't be reached before the yes, answers on this computer after it, and can't be reached after it is closed. A real Claude (haiku) did all of this in one go with three small projects, in 51 seconds: changed them, ran the app and its API, and showed the work.

Docker files of a project, tested with a real sandbox (2026-12-24): a build that installs from npm, two containers that call each other by name, a closed website and an upload that stay blocked from inside a container, and nothing of the sandbox left in the image. Tried by hand: builds with .NET, Java (Maven), Python, Go, Rust and Alpine packages, and PostgreSQL, MongoDB and Elasticsearch. UNTESTED: private package servers that need a sign-in, Gradle, and all of this on Windows.

Your Claude sign-in: `sbx` keeps it on your own computer and uses it for every sandbox. The login file inside the sandbox held only placeholders when we looked (2026-12-22).

Also tried by hand with a signed-in Claude in a strict sandbox, and the panel in a real Claude Code window: Claude asks for a website, the request shows up in the panel after about 3 seconds, a person presses Allow, and Claude goes on by itself and gets the page.

Seen working in the real Claude Desktop app: the panel with its map, one chat for everything, a request for a folder, **Allow** and **Keep closed**. That was the panel before it got simpler, and before projects, apps and the review were in it (2026-12-23).

One chat for everything was tested with the real Claude Code, started the way the app starts it, and real sandboxes: a task, a follow-up, a picture, a message typed while Claude works, Stop, a restart, a copy of the chat, `/clear`, `/compact`, and a chat that already had messages. The Claude on this computer was a stand-in that counts: it was only asked for titles.

Websites that Docker's setup opens, tested with real sandboxes (2026-12-25): one that isn't on our lists is closed, opens for downloads only or fully after a yes, and closes again. Also tried with Docker's setups for Codex and opencode, which open many more, such as GitHub: all of those were closed.

Websites of the last time and sending data, tested with real sandboxes (2026-12-24): a new sandbox opens only what was open before and is still switched on, a name that no longer leads into your network stays closed, and a website that is open to read refuses a POST until you choose **Read and change**.

UNTESTED: a whole real home folder (a made-up one was used), files that are only in iCloud, pushing to GitHub and opening a pull request (branches went to a server on the same computer instead), the pages of GitLab, Bitbucket and Azure, installing on a new Mac (the first-time setup did run against a stand-in for Docker Sandboxes).

### On Windows

Tested briefly on 2026-12-23, on one x64 PC with Windows 11 (build 26300) and Docker Sandboxes v0.57.0. The setup ran from scratch, and tests 1 to 10 and the ones for the strict profile and connectors all passed in `sandbox doctor`. Also with real sandboxes: files are given without the keys in the same folder, can't be changed as root, and can be taken back. Two more projects were asked for and added, all three were changed, and each change arrived on its own branch, with `main` and the real files unchanged. An app in the sandbox answered on the PC after the yes. A closed website opened only after the yes.

Before that day, a folder that was given on Windows brought its `.env` files and keys with it. That is fixed, and has its own test.

UNTESTED on Windows: the panel and the chat in Claude, Stop, a signed-in Claude in the sandbox, the windows to choose a file or folder, and tests 12 to 14. The steps are in [WINDOWS-TEST.md](WINDOWS-TEST.md).

Run `sandbox doctor --details` to repeat tests 1 to 10 on your own computer, with the evidence.
