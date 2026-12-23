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

### What works today

Someone can open all websites again for one other sandbox. We tried it: ours stay closed, and `sandbox doctor --quick` still passes. There is no such way for the SSH keys and the browser.

```bash
sbx policy allow network --sandbox NAME "**"
```

### What to do

1. **Look first.** If there are no other sandboxes and no rules, go on as now: nobody notices it.
2. **If there are, ask, and don't stop.** Say in plain words what changes for them, and offer to keep their websites open: a rule for each sandbox that exists, before everything is closed by default. A sandbox that they make later starts closed, so say that too, with the command.
3. **Remember what each setting was.** Then `sandbox uninstall` can offer to put it back (`sbx settings unset KEY`). Never do it without asking: other sandboxes may count on it by then.
4. **Find out if ours can have a Docker Sandboxes of their own**, with its own settings. That would solve all of it. Not looked at yet.
5. Ask Docker for SSH and browser settings for one sandbox.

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
