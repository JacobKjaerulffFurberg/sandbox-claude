#!/bin/bash
# Sets up the sandbox on a Mac. Shows what it will change and asks first.
#   ./install.sh           set everything up, or update to this version
#   ./install.sh --check   only show what is missing, change nothing
#   ./install.sh --yes     do not ask (only after someone has read the --check list)
set -euo pipefail
cd "$(dirname "$0")"

check=no; yes=no
for arg in "$@"; do
  case "$arg" in
    --check) check=yes ;;
    --yes) yes=yes ;;
    --no-shortcuts | --no-test) ;;
    *) echo "Unknown option: $arg. Use --check, --yes, --no-shortcuts or --no-test." >&2; exit 2 ;;
  esac
done
stop() { echo "Error: $1" >&2; shift; for line in "$@"; do echo "  $line" >&2; done; exit 3; }

[ "$(uname -s)" = Darwin ] || stop "This script is for a Mac. On Windows, use install.ps1."
[ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] || stop "This needs a Mac with an Apple chip (M1 or newer)."
[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 14 ] || stop "This needs macOS 14 or newer."

PATH="/opt/homebrew/bin:$PATH"
git_ok() { xcode-select -p >/dev/null 2>&1 || [ -x /opt/homebrew/bin/git ]; }
node_ok() { command -v node >/dev/null && [ "$(node -p 'parseInt(process.versions.node)')" -ge 20 ]; }

missing=()
git_ok || missing+=(git)
node_ok || missing+=(node)
command -v sbx >/dev/null || missing+=(docker/tap/sbx)

if [ ${#missing[@]} -gt 0 ]; then
  command -v brew >/dev/null || stop "Homebrew is not installed. A person has to install it, because it asks for your Mac password." "Get it from https://brew.sh, then run this again."
  echo "Will be installed with Homebrew: ${missing[*]}"
  echo "After that, these change on this computer, if they are not like this yet:"
  echo "  - All websites are blocked for sandboxes by default"
  echo "  - Sandboxes can't use your SSH keys, browser or copied text (Docker Sandboxes restarts)"
  echo "  - /sandboxed in Claude, and sandbox in the terminal"
  [ "$check" = no ] || { echo "Nothing was changed. To set it up, run this again without --check."; exit 3; }
  if [ "$yes" = no ]; then
    [ -t 0 ] || stop "This needs a yes before it installs anything." "If you agree with the list above, run: ./install.sh --yes"
    read -r -p "Install these? Type yes or no: " answer
    case "$answer" in y | yes | Y | Yes | YES) ;; *) echo "Cancelled. Nothing was changed."; exit 130 ;; esac
  fi
  # Only newer versions of Homebrew ask you to trust a tap, and have this command.
  case " ${missing[*]} " in *" docker/tap/sbx "*) ! brew help trust >/dev/null 2>&1 || brew trust --tap docker/tap ;; esac
  brew install "${missing[@]}"
fi

exec node bin/sandbox.mjs setup "$@"
