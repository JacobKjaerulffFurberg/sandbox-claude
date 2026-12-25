#!/bin/bash
# Shows the person your commits, so that they can send them as pull requests. Written by sandbox. It does not wait.
# $1 is the title and $2 says what the whole change is. After that, "NAME: what changed there" for each project.
if [ -z "${2:-}" ]; then
  echo 'Give a title and a short description: ask-to-send "Add genres" "What changed, why, and how to test it"'
  exit 1
fi
title=$1 text=$2
shift 2
up=$(dirname "$WORKSPACE_DIR")
changed=() missing=()
for git in "$up"/*/.git; do
  folder=$(dirname "$git")
  [ -L "$folder" ] && continue
  [ -n "$(git -C "$folder" status --porcelain 2>/dev/null)" ] && echo "Not committed, so it will not be sent: some files in $folder"
  [ "$(git -C "$folder" rev-list --count HEAD --not --remotes 2>/dev/null || echo 0)" -gt 0 ] || continue
  name=$(basename "$folder")
  # The first project has a link with its real name.
  for link in "$up"/*; do [ -L "$link" ] && [ "$(readlink "$link")" = "$folder" ] && name=$(basename "$link"); done
  changed+=("$name")
  for one in "$@"; do case ${one%%:*} in "$name" | "$(basename "$folder")") continue 2 ;; esac; done
  missing+=("$name")
done
if [ ${#changed[@]} -gt 1 ] && [ ${#missing[@]} -gt 0 ]; then
  printf 'Several projects changed. Also say in one short sentence what changed in each: ask-to-send "TITLE" "THE WHOLE CHANGE"'
  printf ' "%s: ..."' "${changed[@]}"
  echo
  exit 1
fi
to="$HOME/.sandbox-pull-request"
mkdir -p "$to"
printf '%s' "$title" > "$to/title"
printf '%s' "$text" > "$to/text"
for one in "$@"; do printf '%s\n' "${one//$'\n'/ }"; done > "$to/projects"
curl -s -m 10 -o /dev/null "http://$(printf 'send:' | base32 -w0 | tr -d '=' | tr 'A-Z' 'a-z').files.invalid/"
echo "The sandbox panel shows that you are done. The person presses Review and send there, reads your work and sends it. Tell them that, and don't wait for it."
