#!/usr/bin/env bash
# Runs a long job as soon as one of the server's few places for them is free, first come, first served, and with low
# priority, so that checks and tests stay quick however many jobs there are. `./dev long <command>` and
# `./dev node test/x.corpus.ts` come through here.
#
#   tools/queue.sh <command> [arguments]     TENOFFICE_MINUTES: after which it is ended, so that the others get their turn (20)
#                                            TENOFFICE_MEMORY: how much it may take (4G)
#   tools/queue.sh                           what is running and waiting
#
# How many run at once is in ~/tenoffice/places (or 4). With TENOFFICE_QUEUE=short there is a second queue, for tests and
# whatever else somebody sits waiting for: it has places of its own (~/tenoffice/places-short, or 4) and normal priority.
set -euo pipefail
queue=${TENOFFICE_QUEUE:-long}
if [ "$queue" = short ]; then suffix=-short priority=(); else suffix='' priority=(nice -n 15 ionice -c 2 -n 7); fi
places=$HOME/tenoffice/tmp/places$suffix
tickets=$places/tickets
mkdir -p "$tickets"

# A ticket is locked by the one who waits with it, and gone or free once that one has started or died.
waits() { ! flock -n "$1" true 2>/dev/null; }

if [ $# = 0 ]; then
  systemctl --user list-units 'tenoffice-job-*' --state=running --no-legend --plain | sed 's/^\S* *\S* *\S* *\S* */running  /; s/\[systemd-run\] //'
  for ticket in ~/tenoffice/tmp/places{,-short}/tickets/*; do
    if [ -e "$ticket" ] && waits "$ticket"; then echo "waiting  $(cat "$ticket")"; fi
  done
  exit
fi

# Others keep their data on the same disk.
has_room() {
  local free; free=$(df --output=avail -BM "$HOME" | tail -1 | tr -dc 0-9)
  [ "$free" -ge 5000 ] || { echo "NOT RUN: $(hostname) has only $free MB of disk left. Remove what you no longer need in ~/tenoffice/tmp" >&2; return 1; }
}
has_room || exit 75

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
  for place in ${first:+$(seq "$(cat ~/tenoffice/places$suffix 2>/dev/null || echo 4)")}; do
    exec 9>>"$places/$place"  # whoever has the lock has the place, until the last process of the job has ended
    if flock -n 9; then
      [ -z "$waiting" ] || echo "started after $((SECONDS - waiting)) s" >&2
      rm -f "$ticket"
      exec 8>&-
      has_room || exit 75
      exec "${priority[@]}" systemd-run --user --scope --collect --quiet --slice=tenoffice --unit="tenoffice-job-$$-$RANDOM" \
        -p "MemoryMax=${TENOFFICE_MEMORY:-4G}" -p "RuntimeMaxSec=${TENOFFICE_MINUTES:-20}m" "$@"
    fi
    exec 9>&-
  done
  if [ -z "$waiting" ]; then
    waiting=$SECONDS; before=0
    for other in "$tickets"/*; do [ "$other" = "$ticket" ] && break; before=$((before + 1)); done
    echo "all places for $queue jobs are taken here, and $before jobs are waiting before this one (./dev queue)" >&2
  fi
  if [ -n "${TENOFFICE_JOB:-}" ] && [ $((SECONDS % 60)) = 0 ] && [ -n "$(find "$TENOFFICE_JOB/seen" -mmin +30)" ]; then
    echo "given up: nobody has looked at it for half an hour" >&2; exit 75
  fi
  sleep 1
done
