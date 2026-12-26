# Windows test plan

**It works, but was only tested briefly:** on 2026-12-23, on one x64 PC with Windows 11 (build 26300), Docker Sandboxes 0.57.0, Git 2.56 and Node.js 26. The steps that say "Not tried" still need a person. Use a throwaway project.

Claude can help. Clone this project on the PC, open Claude Code in that folder, and paste:

> Read WINDOWS-TEST.md and go through it with me, one step at a time. Ask me before you install or change anything. Write what happened at each step in a new file, windows-result.md, with the full text of every error. Leave out my name and my folder names.

## Before you start

- Windows 11 on an x64 PC
- An administrator, if Windows Hypervisor Platform is off
- Claude Desktop

## Steps

| # | Do this | It should | Result |
|---|---|---|---|
| 1 | Run `powershell -ExecutionPolicy Bypass -File install.ps1 -Check` | List what is missing and change nothing | PASS |
| 2 | Run it without `-Check` | Ask before each group of changes, then run the isolation tests | PASS with `-Yes`. The questions were not tried |
| 3 | Look at the isolation tests | Every line says `PASS` | PASS, all 13 |
| 4 | Restart Claude Desktop, open a new chat about a throwaway project in a folder with a space and an `æ`, `ø` or `å` in its path, and type `/sandboxed` | A panel opens beside the chat | Not tried. A sandbox for such a path works |
| 5 | Ask Claude to run `uname -a`, `whoami` and `pwd` | It says Linux and `agent` | PASS, run without Claude |
| 6 | Say: `look at the folder TEST on my desktop` (make one first, with a file of more than 1 GB), and press **Let it read** | Claude can read it at once, and the disk is not fuller | PASS with `sandbox give`: 1.2 GB in a second. The button was not tried |
| 7 | Ask Claude to change a file in there, as root | It can't, and your file is the same | PASS, run without Claude, also after a remount |
| 8 | Press **Stop** while Claude works, then send another message | It stops, and then goes on | Not tried |
| 9 | Do the same with a folder that is not a Git project | The panel says what to type | Not tried |
| 10 | Open **Claude in a sandbox** in Windows Terminal | The start menu appears | The entry is made. Opening it was not tried |
| 11 | Commit a file with Windows line endings, make a sandbox, and run `git status` in it | No unexpected changes | PASS |
| 12 | Say: `also look at` and the name of another project | The panel asks, and Claude has a copy of it after your yes | PASS with the commands. The panel was not tried |
| 13 | Ask for a change in both projects, then press **Review and send** and **Send** | You see both changes, and each arrives on its own branch | PASS with three projects and the commands. The panel was not tried |
| 14 | Ask Claude to run an app and show it, and press **Open it** | It opens in your browser, and still works after a minute | The app and its API answer on the PC. The minute was not tried |
| 15 | Run the setup again, then `sandbox uninstall` | No duplicates, and your own settings are still there | PASS for `sandbox install` twice and `sandbox uninstall`, in a home folder made for the test |
| 16 | Press **All** in the panel while a sandbox runs, then **Turn off** | Its memory is a number, not "unknown", and goes away when it is off | Not tried |
| 17 | Ask Claude to run a project with its own `Dockerfile` | It asks for the websites it needs, builds, and shows the app | Not tried |

`sandbox terminal` was tried too: Claude Code starts in it, up to the point where you sign in.

## Good to know

- **Not tried on Windows yet:** files and folders are attached instead of copied since 2026-12-25. Try a folder on `C:`, one on a network drive (`Z:\specs`) and one written as `\\server\share\specs`, and `add-files` for a shared folder. If Docker can't attach one, the files are given in the old way, and then a file on another disk of more than 200 MB is left out.
- In the old way, a given file on the same disk is a second name for the same file (a hard link). The sandbox can't change it, but it can see what you change in it later.
- **Stop** (step 8) is the most likely to fail. Windows ends a program at once, so the part that stops Claude in the sandbox may not get its turn.
- Two things are not in the steps, and not tried either: the windows to choose a file or folder, and pushing to GitHub.
