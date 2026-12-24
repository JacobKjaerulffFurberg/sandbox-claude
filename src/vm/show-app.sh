#!/bin/bash
# Offers the person to open an app that runs here in their own browser. Written by sandbox. It does not wait.
# The first number is the page. The others are what the page needs, such as an API.
for port in "$@"; do
  if ! [[ $port =~ ^[1-9][0-9]{3,4}$ ]] || [ "$port" -lt 1024 ] || [ "$port" -gt 65535 ]; then
    echo "Give port numbers from 1024 to 65535, the page first, for example: show-app 3000 4000"
    exit 1
  fi
  if ! ss -Hltn "sport = :$port" | grep -q .; then
    echo "Nothing listens on port $port. Start the project with its own Docker setup and that port open (-p $port:8080), or without one: keep-running npm run dev. Then try again."
    exit 1
  fi
done
if [ $# -lt 1 ] || [ $# -gt 5 ]; then
  echo "Give one to five port numbers, the page first, for example: show-app 3000 4000"
  exit 1
fi
code=$(printf 'app:%s' "$(IFS=,; echo "$*")" | base32 -w0 | tr -d '=' | tr 'A-Z' 'a-z')
curl -s -m 10 -o /dev/null "http://$code.files.invalid/"
echo "The person can open it now with a button in the sandbox panel. In their browser it is http://localhost:$1. Tell them that, and don't wait for it. It stays up for as long as the panel is open and the app runs."
