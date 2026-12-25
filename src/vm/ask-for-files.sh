#!/bin/bash
# Asks the person to let you read a file or folder of theirs ("ask-for-files"), or to give you a copy of another project to
# work in ("ask-for-project"), and waits. Written by sandbox. Several names at once are fine.
# Nothing here can reach that computer. The question travels as the name of a website that does not exist: the
# network on that computer refuses it, and the sandbox panel there reads the name. Only that computer can give you anything.
# Ends with 0: you have it now. 1: the person said no. 2: nobody answered in time.
kind=
[ "$(basename "$0")" = ask-for-project ] && kind=project:
again=
[ "${1:-}" = --again ] && again=--again && shift
if [ $# -gt 1 ]; then
  jobs=()
  for one in "$@"; do "$0" $again "$one" & jobs+=($!); done
  worst=0
  for job in "${jobs[@]}"; do wait "$job"; code=$?; [ $code -gt $worst ] && worst=$code; done
  exit $worst
fi
path=${1:-}
# "~" means the home folder of the person, but the shell has already filled in the one of this machine.
case $path in "$HOME") path='~' ;; "$HOME"/*) path="~/${path#"$HOME"/}" ;; esac
[ "${#path}" -gt 1 ] && path=${path%/}
if [ -z "$path" ]; then
  echo 'Say what you need, for example: ask-for-files "~/Desktop/plan.png"  or: ask-for-project shop-api'
  exit 1
fi
here="$(dirname "$WORKSPACE_DIR")/$(basename "$path")"
[ -n "$kind" ] && [ -e "$here/.git" ] && echo "It is here already: $here" && exit 0
code=$(printf '%s' "$kind$path" | base32 -w0 | tr -d '=' | tr 'A-Z' 'a-z')
if [ ${#code} -gt 230 ]; then
  echo "That path is too long. Ask for the folder it is in."
  exit 1
fi
answer="/etc/sandbox/answers/files-$(printf '%s' "$kind$path" | sha256sum | cut -c1-20)"

finish() {
  case $1 in
    no\ *) echo "The person keeps $path to themselves. Go on without it. Only if they change their mind: $(basename "$0") --again \"$path\""; exit 1 ;;
    plain\ *) echo "$path is not a Git project, so there is no copy to work in. To read it: ask-for-files \"$path\""; exit 1 ;;
    gone\ *)
      if [ -n "$kind" ]; then echo "The person has no project called $path near this one. Ask them where it is, then use the full path."
      else echo "There is no $path on their computer. Ask them for the right name, or ask for the folder it is in."; fi
      exit 1 ;;
    yes\ *)
      if [ -n "$kind" ]; then echo "$path is here now: ${1#yes * }  It is your own copy, so you can change it. If it has an AGENTS.md or a CLAUDE.md, read that first."
      else echo "You can read it here: ${1#yes * }"; fi
      exit 0 ;;
  esac
}
before=$(cat "$answer" 2>/dev/null)
case $before in gone\ * | plain\ *) again=1 ;; esac # it may be there by now
[ -z "$again" ] && finish "$before"
curl -s -m 10 -o /dev/null "http://$(printf '%s' "$code" | fold -w 60 | paste -sd .).files.invalid/"
echo "Waiting for an answer about $path in the sandbox panel, or from: sandbox permissions"
end=$((SECONDS + 540))
while [ $SECONDS -lt $end ]; do
  now=$(cat "$answer" 2>/dev/null)
  [ "$now" != "$before" ] && finish "$now"
  sleep 1
done
echo "No answer yet for $path. Tell the person that you are waiting for it and where to answer, and stop."
exit 2
