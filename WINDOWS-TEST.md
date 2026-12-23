# Windows test plan

**The Windows version has never been run.** Use a test PC and a throwaway project. Write down what happens at each step.

Claude can help. Clone this project on the PC, open Claude Code in that folder, and paste:

> Read WINDOWS-TEST.md and go through it with me, one step at a time. Ask me before you install or change anything. Write what happened at each step in a new file, windows-result.md, with the full text of every error. Leave out my name and my folder names.

## Before you start

- Windows 11 on an x64 PC
- An administrator, if Windows Hypervisor Platform is off
- Claude Desktop

## Steps

| # | Do this | It should |
|---|---|---|
| 1 | Run `powershell -ExecutionPolicy Bypass -File install.ps1 -Check` | List what is missing and change nothing |
| 2 | Run it without `-Check` | Ask before each group of changes, then run the isolation tests |
| 3 | Look at the isolation tests | Every line says `PASS` |
| 4 | Restart Claude Desktop, open a new chat about a throwaway project in a folder with a space and an `æ`, `ø` or `å` in its path, and type `/sandbox` | A panel opens beside the chat |
| 5 | Ask Claude to run `uname -a`, `whoami` and `pwd` | It says Linux and `agent` |
| 6 | Say: `look at the folder TEST on my desktop` (make one first, with a file of more than 1 GB), and press **Let it read** | Claude can read it at once, and the disk is not fuller |
| 7 | Ask Claude to change a file in there, as root | It can't, and your file is the same |
| 8 | Press **Stop** while Claude works, then send another message | It stops, and then goes on |
| 9 | Do the same with a folder that is not a Git project | The panel says what to type |
| 10 | Open **Claude in a sandbox** in Windows Terminal | The start menu appears |
| 11 | Commit a file with Windows line endings, make a sandbox, and run `git status` in it | No unexpected changes |
| 12 | Say: `also look at` and the name of another project | The panel asks, and Claude has a copy of it after your yes |
| 13 | Ask for a change in both projects, then press **Review and send** and **Send** | You see both changes, and each arrives on its own branch |
| 14 | Ask Claude to run an app and show it, and press **Open it** | It opens in your browser, and still works after a minute |
| 15 | Run the setup again, then `sandbox uninstall` | No duplicates, and your own settings are still there |

## Most likely to fail

- Files are shared as a second name for the same file (a hard link). So test 7 matters: the folder must be read-only in the VM.
- Git for Windows is missing.
- The project path in the VM. On Windows it can't be the same as on the PC.
- `git -c core.hooksPath=/dev/null` with Git for Windows.
