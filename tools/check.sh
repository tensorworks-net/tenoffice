#!/usr/bin/env bash
# Type-checks the whole project, one at a time on a server. Those who wait share an answer: whoever gets the turn takes
# that of the last run if it began after they asked, for it has seen their changes. `./dev check` comes through here.
set -uo pipefail
asked=$(date +%s%N)
answers=~/tenoffice/tmp/check; answer=$answers/$(basename "$PWD")   # each copy of the tree has its own
mkdir -p "$answers"
exec 9>/tmp/tenoffice.check
flock 9
if { read -r began code < "$answer"; } 2>/dev/null && [ "$began" -gt "$asked" ]; then
  tail -n +2 "$answer"
  exit "$code"
fi
began=$(date +%s%N)
tsc -p tsconfig.json --incremental --tsBuildInfoFile .tsbuildinfo > "$answer.new" 9>&-
code=$?
cat "$answer.new"
# What was killed or crashed is no answer for others.
if [ "$code" = 0 ] || { [ "$code" -lt 3 ] && grep -q 'error TS' "$answer.new"; }; then
  { echo "$began $code"; cat "$answer.new"; } > "$answer.next" && mv "$answer.next" "$answer"
fi
exit "$code"
