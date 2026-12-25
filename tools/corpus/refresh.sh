#!/usr/bin/env bash
# Everything after a change to sources.json, on the lab machine: fetch (again, if a source failed), index, and let the
# reference job go on with the new list. It may take hours, so it runs in the background, in a place for long jobs:
#
#   bash refresh.sh          # start it
#   tail -f ~/tenoffice/logs/fetch.log
set -euo pipefail

LAB=${LAB:-$HOME/tenoffice}
UNIT=${UNIT:-tenoffice-refresh}
ATTEMPTS=${ATTEMPTS:-3}
HERE=$(cd "$(dirname "$0")" && pwd)

if [ "${1:-}" != run ]; then
	mkdir -p "$LAB/logs" "$LAB/tmp"
	exec systemd-run --user --unit="$UNIT" --collect \
		-p StandardOutput="append:$LAB/logs/fetch.log" -p StandardError="append:$LAB/logs/fetch.log" \
		--setenv=LAB="$LAB" --setenv=TMPDIR="$LAB/tmp" --setenv=PATH=/usr/local/bin:/usr/bin:/bin \
		bash "$HERE/../queue.sh" bash "$HERE/refresh.sh" run
fi

for ((attempt = 1; attempt <= ATTEMPTS; attempt++)); do
	node "$HERE/fetch.ts" && break
	sleep 60
done
node "$HERE/index.ts" >"$LAB/logs/index.log"
bash "$HERE/../reference/service.sh" stop
bash "$HERE/../reference/service.sh" start
echo "refresh finished"
