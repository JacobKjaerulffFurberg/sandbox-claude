# Ideas for later

## Setup changes all Docker sandboxes on the computer, not only ours

Someone who also uses Docker Sandboxes for other things will notice it. On a new computer, setup changes three settings that count for every sandbox:

| Setting | Docker's own default | After setup |
|---|---|---|
| Websites (`sbx policy init`) | You choose it once | `deny-all` |
| `ssh.agentForwardingEnabled` | On | Off |
| `browser.enabled` | On | Off |

`sandbox uninstall` leaves them like that.

### Why it is not simply "only for ours"

Looked up in `sbx` 0.57.0, on Windows:

- **SSH keys and browser:** these settings are for the whole computer. `sbx create` has no option for one sandbox.
- **Websites:** a rule can be for one sandbox, but "deny" always wins from "allow". So "block everything, except Claude and npm" can't be a rule for one sandbox. It only works when everything is closed by default, and each sandbox opens what it needs.

### What works today

Someone can open all websites again for one other sandbox. Ours stay closed, and `sandbox doctor --quick` still passes:

```bash
sbx policy allow network --sandbox NAME "**"
```

There is no such way for the SSH keys and the browser.

### What to do

1. Say it clearly in the list that setup shows: "This counts for all Docker sandboxes on this computer". Show the command above with it.
2. Let setup remember what each setting was. Then `sandbox uninstall` can offer to put it back (`sbx settings unset KEY`). Don't do that by itself: other sandboxes may count on it by then.
3. Find out if our sandboxes can have a Docker Sandboxes of their own, with its own settings. Not looked at yet.
4. Ask Docker for SSH and browser settings for one sandbox.
