#!/bin/bash
# Asks the person to open a website, and waits for the answer. Written by sandbox.
# The answer is a small file that only the person's computer writes. It opens nothing by itself: the network
# rules on that computer decide, and this command checks them before it says that a website is open.
# Several websites at once are fine. Ends with 0: open. 1: one stays closed. 2: nobody answered in time.
if [ $# -gt 1 ]; then
  jobs=()
  for one in "$@"; do "$0" "$one" & jobs+=($!); done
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
yes() { echo "$host is open now. Try again. A 403 for one request only means that the person opened it to read, not to change."; exit 0; }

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
