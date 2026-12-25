#!/usr/bin/env bash
# Runs a long job as soon as one of the server's few places for them is free, with low priority, so that checks and tests
# stay quick however many jobs there are. `./dev long <command>` and `./dev node test/x.corpus.ts` come through here.
#
#   tools/queue.sh <command> [arguments]     TENOFFICE_PLACES: how many run at once (4), TENOFFICE_MEMORY: for each (4G)
set -euo pipefail
places=$HOME/tenoffice/tmp/places
mkdir -p "$places"
waiting=
while :; do
  for place in $(seq "${TENOFFICE_PLACES:-4}"); do
    exec 9>>"$places/$place"  # whoever has the lock has the place, until the last process of the job has ended
    if flock -n 9; then
      [ -z "$waiting" ] || echo "started after $((SECONDS - waiting)) s" >&2
      exec nice -n 15 ionice -c 2 -n 7 systemd-run --user --scope --quiet --slice=tenoffice -p "MemoryMax=${TENOFFICE_MEMORY:-4G}" "$@"
    fi
  done
  [ -n "$waiting" ] || { waiting=$SECONDS; echo "all places for long jobs are taken, waiting" >&2; }
  sleep 2
done
