# Ideas for later

Should installing and using it be simpler? **Yes.** The most important one is first. Nothing here is built yet.

## 1. Leave the other Docker sandboxes of a person alone

Someone who also uses Docker Sandboxes for other things gets one of two problems today:

- **They chose website rules before** (Docker asks for that once, and recommends `balanced`). Then the setup stops, and they can't use this tool without changing it for all their sandboxes by hand.
- **They didn't.** Then the setup changes three settings for every sandbox, and `sandbox uninstall` leaves them like that:

| Setting | Docker's own default | After setup |
|---|---|---|
| Websites (`sbx policy init`) | You choose it once | `deny-all` |
| `ssh.agentForwardingEnabled` | On | Off |
| `browser.enabled` | On | Off |

It also restarts Docker Sandboxes, which stops the ones that run.

### Why it is not simply "only for ours"

Looked up in `sbx` 0.57.0, on Windows:

- **SSH keys and browser:** these settings are for the whole computer. `sbx create` has no option for one sandbox.
- **Websites:** a rule can be for one sandbox, but "deny" always wins from "allow". So "block everything, except Claude and npm" can't be a rule for one sandbox. It only works when everything is closed by default, and each sandbox opens what it needs.
- **Policy profiles:** `sbx create --profile` sounds right, but profiles only come from a company that manages Docker Sandboxes centrally. `sbx policy init deny-all --sandbox NAME` is only for Docker's cloud.

### What works today

Someone can open all websites again for one other sandbox. We tried it: ours stay closed, and `sandbox doctor --quick` still passes. There is no such way for the SSH keys and the browser.

```bash
sbx policy allow network --sandbox NAME "**"
```

### The idea: let the person choose

The setup looks at what is there first:

- **Nothing was chosen yet:** no website rules, no changed settings, and no sandboxes. Then set it up as now, without an extra question.
- **Something was chosen, or there are other sandboxes:** show what they have now, and ask.

```
You already use Docker Sandboxes. These settings count for all your sandboxes:

  Websites    balanced: many common websites are open
  SSH keys    sandboxes can use them
  Browser     sandboxes can open pages in it

  1  Use the safe settings for all sandboxes (recommended)
     Your other sandboxes lose these too. Uninstalling can put them back.
  2  Keep my settings
     Nothing changes for your other sandboxes. But Claude in our sandbox can do the same as they can.
```

The setup can tell the two apart: `sbx settings ls --json` says for each setting if it is `default` or `override`, and `sbx diagnose --json` says if website rules were chosen. Docker leaves SSH keys and the browser **on** by default. So someone with other sandboxes may count on them without ever having chosen them. That is why other sandboxes are a reason to ask too.

What it needs:

1. **Be honest about "keep".** It makes our sandbox weaker: with SSH keys on, a program in it can sign in as the person, for example to push to GitHub. So the panel, `sandbox list` and `sandbox doctor` must say what is open, and not promise that it is closed. The tests for it say "your choice", not `PASS`.
2. **Remember the choice** in this tool's own settings. Today it refuses to start when one of these is on. It should accept only what the person chose to keep, and still stop when something else was opened later.
3. **Let them change it later**, with `sandbox setup` again. For scripts: `--keep-settings` or `--replace-settings`. With only `--yes` and settings that someone chose, stop and ask for one of the two. Never replace them silently.
4. **With "replace", remember what each setting was**, so `sandbox uninstall` can offer to put it back. Also offer to keep the websites open for the sandboxes that exist, with the rule above. One that they make later starts closed, so show the command.

To find out first:

- What `balanced` opens, and if our strict and web profiles still mean something on top of it. We can close websites for one sandbox, but not "all except these".
- If ours can have a Docker Sandboxes of their own, with its own settings. Then nobody has to choose.

And ask Docker for SSH and browser settings for one sandbox.

## 2. Make installing simpler

What took the most steps on a new Windows PC:

- **The Hypervisor Platform.** The person copies a command into a PowerShell for administrators, restarts, and starts the setup again. The setup could offer to do it: Windows then asks for permission itself. After the restart, it only has to be started again.
- **Git clone, then a script.** One line to paste would be enough, or a package for winget and Homebrew. A plugin for Claude Code could be simpler still, because most people only need `/sandbox`.
- **Two sign-ins**, Docker and Claude. Both are needed. Say at the start that they come, so that nobody thinks it is stuck.
- **A new terminal, and a restart of Claude.** Say it as the last line of the setup, and nothing else after it.

## 3. Make using it simpler

- **The same kind of sandbox everywhere.** `/sandbox` makes a `web` one, and `sandbox terminal` a `strict` one, without Node.js. So the same project works in the chat, and can't run in the terminal. Best is `web` in both, with `strict` as a choice.
- **Answer in the same window.** In a terminal, a request from Claude waits for `sandbox permissions` in a second terminal. Say it with a notification, or open that window by itself.
- **Fewer words to know.** `sandbox` alone has a menu for everything. The README can start with that and `/sandbox`, and keep the other commands for later.
