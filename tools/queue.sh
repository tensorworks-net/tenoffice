#!/usr/bin/env bash
# Runs a long job as soon as one of the server's few places for them is free, first come, first served, and with low
# priority, so that checks and tests stay quick however many jobs there are. `./dev long <command>` and
# `./dev node test/x.corpus.ts` come through here.
#
#   tools/queue.sh <command> [arguments]     TENOFFICE_MINUTES: after which it is ended, so that the others get their turn (20)
#                                            TENOFFICE_MEMORY: how much it may take (4G)
#   tools/queue.sh                           what is running and waiting
#
# How many run at once is in ~/tenoffice/places (or 4).
set -euo pipefail
places=$HOME/tenoffice/tmp/places
tickets=$places/tickets
mkdir -p "$tickets"

# A ticket is locked by the one who waits with it, and gone or free once that one has started or died.
waits() { ! flock -n "$1" true 2>/dev/null; }

if [ $# = 0 ]; then
  systemctl --user list-units 'tenoffice-job-*' --state=running --no-legend --plain | sed 's/^\S* *\S* *\S* *\S* */running  /; s/\[systemd-run\] //'
  for ticket in "$tickets"/*; do if [ -e "$ticket" ] && waits "$ticket"; then echo "waiting  $(cat "$ticket")"; fi; done
  exit
fi

ticket=$tickets/$(date +%s%N)-$$
exec 8>"$ticket"
flock 8
echo "$*" >&8
trap 'rm -f "$ticket"' EXIT
waiting=
while :; do
  first=yes
  for other in "$tickets"/*; do
    [ "$other" = "$ticket" ] && break
    if waits "$other"; then first=; break; fi
    rm -f "$other"
  done
  for place in ${first:+$(seq "$(cat ~/tenoffice/places 2>/dev/null || echo 4)")}; do
    exec 9>>"$places/$place"  # whoever has the lock has the place, until the last process of the job has ended
    if flock -n 9; then
      [ -z "$waiting" ] || echo "started after $((SECONDS - waiting)) s" >&2
      rm -f "$ticket"
      exec 8>&-
      exec nice -n 15 ionice -c 2 -n 7 systemd-run --user --scope --collect --quiet --slice=tenoffice --unit="tenoffice-job-$$-$RANDOM" \
        -p "MemoryMax=${TENOFFICE_MEMORY:-4G}" -p "RuntimeMaxSec=${TENOFFICE_MINUTES:-20}m" "$@"
    fi
    exec 9>&-
  done
  if [ -z "$waiting" ]; then
    waiting=$SECONDS; before=0
    for other in "$tickets"/*; do [ "$other" = "$ticket" ] && break; before=$((before + 1)); done
    echo "all places for long jobs are taken here, and $before jobs are waiting before this one. The other server may have room (TENOFFICE_HOST=server1 or server2, ./dev queue), and what needs no documents of the corpus need not wait: ./dev light <command>" >&2
  fi
  sleep 1
done
