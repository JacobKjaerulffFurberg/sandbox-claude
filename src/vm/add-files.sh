#!/bin/bash
# Puts files of yours in a folder on the person's computer, such as a shared drive. Written by sandbox.
# Nothing here can reach that computer. It says, in the name of a website that does not exist, for which folder something is
# ready. The person allows that folder once, and then their computer comes to get the files. It never replaces one.
# Ends with 0: they are there. 1: not, and it says why. 2: nobody answered in time.
folder=${1:-}
case $folder in "$HOME") folder='~' ;; "$HOME"/*) folder="~/${folder#"$HOME"/}" ;; esac
[ "${#folder}" -gt 1 ] && folder=${folder%/}
shift
if [ -z "$folder" ] || [ $# -eq 0 ]; then
  echo 'Say where, and then which files, for example: add-files "/Volumes/team/reports" out/report.pdf'
  exit 1
fi
for one in "$@"; do [ -f "$one" ] || { echo "There is no file $one here. Only files can be added: pack a folder first."; exit 1; }; done
code=$(printf 'add:%s' "$folder" | base32 -w0 | tr -d '=' | tr 'A-Z' 'a-z')
[ ${#code} -gt 230 ] && echo "That path is too long." && exit 1
key=files-$(printf 'add:%s' "$folder" | sha256sum | cut -c1-20)
answer=/etc/sandbox/answers/$key
ready=$HOME/.sandbox-add/$key
rm -rf "$ready" && mkdir -p "$ready" && cp -L -- "$@" "$ready/" || exit 1
before=$(cat "$answer" 2>/dev/null)
curl -s -m 10 -o /dev/null "http://$(printf '%s' "$code" | fold -w 60 | paste -sd .).files.invalid/"
echo "Waiting for $folder. The first time, the person allows it in the sandbox panel, or with: sandbox permissions"
end=$((SECONDS + 540))
while [ $SECONDS -lt $end ]; do
  now=$(cat "$answer" 2>/dev/null)
  if [ "$now" != "$before" ]; then
    case $now in
      yes\ *) echo "${now#yes * }"; exit 0 ;;
      part\ *) echo "${now#part * }"; exit 1 ;;
      gone\ *) echo "There is no folder $folder on their computer. Ask them for the right name."; exit 1 ;;
      no\ *) echo "The person does not want files there. Go on without it."; exit 1 ;;
    esac
  fi
  sleep 1
done
echo "No answer yet for $folder. Tell the person that you are waiting for it and where to answer, and stop."
exit 2
