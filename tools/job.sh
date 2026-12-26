#!/usr/bin/env bash
# Runs a command that outlives the connection of whoever started it. `./dev` comes through here for all that waits in a queue.
#
#   tools/job.sh <id> <command> [arguments]
#
# The first time it starts the command, with its output in ~/tenoffice/logs/jobs/<id>. Then it shows the output and returns
# the exit code. Called again with the same id, after a lost connection, it goes on from there. A job that waits for its turn
# and that nobody has looked at for half an hour is given up (queue.sh).
set -uo pipefail
all=$HOME/tenoffice/logs/jobs job=$HOME/tenoffice/logs/jobs/$1
shift
mkdir -p "$all"
if mkdir "$job" 2>/dev/null; then
  find "$all" -mindepth 1 -maxdepth 1 -mtime +3 -exec rm -rf {} +
  printf '%s\n' "$*" > "$job/command"
  touch "$job/seen"
  TENOFFICE_JOB=$job setsid bash -c '
    "$@" > "$0/out" 2> "$0/err"
    echo $? > "$0/code.new"; mv "$0/code.new" "$0/code"
  ' "$job" "$@" > /dev/null 2>&1 < /dev/null &
fi
exec python3 -I "$(dirname "$0")/follow.py" "$job"
