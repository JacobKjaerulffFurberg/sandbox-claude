# Setup guide for Claude

You are helping someone set up a sandbox for Claude Code on their own computer. Follow these steps in order. Use plain, short sentences: the person may not be technical.

## Rules

- Show the person the list of changes and get a clear yes **in the chat** before you run anything with `--yes`.
- Never ask for a password, token or API key, and never type one. The person signs in themselves.
- Never weaken the setup to get past an error. Don't use `allow-all`, a `**` rule or `sbx policy reset`.
- If Docker Sandboxes already has a different network policy, stop and show it. That is the person's decision.
- Change only what these commands change.

## Steps (Mac)

1. In this folder, run `./install.sh --check`. It changes nothing, and lists everything that will be installed and changed. It ends with exit code 3 when something is left to do, which is normal.
2. If Homebrew is missing, ask the person to install it from https://brew.sh. It needs their Mac password.
3. Show the person that list in short, simple words. Ask for a yes.
4. After the yes, run `./install.sh --yes`. The first time it can take several minutes, because it downloads programs and Linux. Use your longest timeout, or run it in the background, so that it isn't stopped halfway.
5. If it says they are not signed in to Docker, ask them to run `sbx login` in a terminal. It opens their browser, and a free account is enough. Then repeat step 4.
6. The setup ends with isolation tests. If a line says `FAIL`, run `sandbox doctor --details`, show the person the result, and tell them **not to use the sandbox** yet.

Step 4 is safe to repeat. It only does what is missing.

To update later, run `git pull` in this folder, and then the same steps.

## Then tell the person

- Restart Claude. Then open a new chat about a project and type `/sandbox`. That chat now works in a sandbox: they type their task there. A panel opens beside it. It shows on a map what the sandbox can reach, and has buttons to answer when Claude asks for a website, a file or another project.
- To work on several projects at once, they name them in the task. Claude asks for each one.
- To get work out, press **Review and send** in the panel. If they use GitHub, they can sign in once with `gh auth login`. Then the pull requests are opened for them. Without it, their browser opens the page for it, filled in.
- Or open a terminal in a project folder and run `sandbox terminal`. If Claude says they are not logged in, type `/login` there.
- Without the panel, answer Claude's requests with `sandbox permissions` in a second terminal.
- You can't send the work for them: a person has to look at it first. In a terminal, they do it with `sandbox send`.
- To undo everything, run `sandbox uninstall`.

## Windows

The Windows version is written but **has never been run**. Say this first. If the person still wants to try, follow WINDOWS-TEST.md.
