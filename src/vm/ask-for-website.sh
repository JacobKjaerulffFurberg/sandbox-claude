#!/bin/bash
# Asks the person to open a website, and waits for the answer. Written by sandbox.
# The answer is a small file that only the person's computer writes. It opens nothing by itself: the network
# rules on that computer decide, and this command checks them before it says that a website is open.
# Several websites at once are fine. Ends with 0: open. 1: one stays closed. 2: nobody answered in time.
# With --change, it asks to send data there too, such as a POST to an API.
change=
[ "${1:-}" = --change ] && change=--change && shift
again=
[ "${1:-}" = --again ] && again=--again && shift
if [ $# -gt 1 ]; then
  jobs=()
  for one in "$@"; do "$0" $change $again "$one" & jobs+=($!); done
  worst=0
  for job in "${jobs[@]}"; do wait "$job"; code=$?; [ $code -gt $worst ] && worst=$code; done
  exit $worst
fi
host=$(printf '%s' "${1:-}" | tr 'A-Z' 'a-z' | sed -E 's#^[a-z]+://##; s#[/:?].*$##')
if ! printf '%s' "$host" | grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$'; then
  echo "Give one website name, for example: ask-for-website pypi.org"
  exit 1
fi
answer="/etc/sandbox/answers/$host"

# This question travels as the name of a website that does not exist, as in ask-for-files.
if [ -n "$change" ]; then
  code=$(printf 'change:%s' "$host" | base32 -w0 | tr -d '=' | tr 'A-Z' 'a-z')
  [ ${#code} -gt 230 ] && echo "That name is too long." && exit 1
  answer="/etc/sandbox/answers/files-$(printf 'change:%s' "$host" | sha256sum | cut -c1-20)"
  finish() {
    case $1 in
      yes*) echo "$host is open now, to read and to change. Try again."; exit 0 ;;
      no*) echo "The person does not let you send data to $host. Go on without it. Only if they change their mind: ask-for-website --change --again $host"; exit 1 ;;
    esac
  }
  before=$(cat "$answer" 2>/dev/null)
  [ -z "$again" ] && finish "$before"
  curl -s -m 10 -o /dev/null "http://$(printf '%s' "$code" | fold -w 60 | paste -sd .).files.invalid/"
  echo "Waiting for an answer about sending data to $host in the sandbox panel, or from: sandbox permissions"
  end=$((SECONDS + 540))
  while [ $SECONDS -lt $end ]; do
    now=$(cat "$answer" 2>/dev/null)
    [ "$now" != "$before" ] && finish "$now"
    sleep 1
  done
  echo "No answer yet for $host. Tell the person that you are waiting for it and where to answer, and stop."
  exit 2
fi

# Prints "closed", "open", or nothing if the website did not answer. A closed website is refused either at the
# connection, or with a page from the sandbox network after it.
try() {
  local reply first count
  reply=$(curl -s -i -m 15 "https://$host/" | head -c 4000 | tr -d '\000\r')
  first=$(printf '%s\n' "$reply" | sed -n '1s#^HTTP/[0-9.]* \([0-9]*\).*#\1#p')
  count=$(printf '%s\n' "$reply" | grep -c '^HTTP/')
  if [ "$first" = 403 ] || printf '%s\n' "$reply" | grep -Eq "^(Approval required|Blocked by [a-z ]+) for $host:"; then
    echo closed
  elif [ "$first" = 200 ] && [ "$count" -ge 2 ]; then
    echo open
  fi
}
said() { [ "$(cat "$answer" 2>/dev/null)" = "$1" ]; }
no() { echo "The person keeps $host closed. Do not ask again. Go on without it."; exit 1; }
yes() { echo "$host is open now. Try again. A 403 for a request that sends something, such as a POST, means that it is open to read, not to change. If the task needs that: ask-for-website --change $host"; exit 0; }

[ "$(try)" = open ] && yes
said no && no
echo "Waiting for an answer about $host in the sandbox panel, or from: sandbox permissions"
end=$((SECONDS + 540))
failed=0
while [ $SECONDS -lt $end ]; do
  said no && no
  if said yes; then
    result=$(try)
    [ "$result" = open ] && yes
    [ -z "$result" ] && failed=$((failed + 1))
    if [ $failed -ge 5 ]; then
      echo "The person opened $host, but nothing answers at https://$host/. Try the exact address that you need, with its port, or with http://. If that fails too, the name is wrong, or it is a server inside the person's network and their VPN is off."
      exit 0
    fi
  fi
  sleep 1
done
echo "No answer yet for $host. Tell the person that you are waiting for it and where to answer, and stop."
exit 2
