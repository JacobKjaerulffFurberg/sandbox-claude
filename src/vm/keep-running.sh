#!/bin/bash
# Starts a program that goes on after your answer, such as a backend or a frontend. Written by sandbox. It does not wait.
if [ $# -lt 1 ]; then
  echo 'Give a command, in the folder where it should run: cd ../shop-api && keep-running npm run dev'
  exit 1
fi
log="/tmp/$(basename "$PWD")-$$.log"
[ $# -eq 1 ] && set -- bash -c "$1"
setsid nohup "$@" > "$log" 2>&1 < /dev/null &
echo "Started in $PWD, as process $!. What it prints is in $log"
