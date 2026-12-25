#!/usr/bin/env bash
# Runs render.ts in the background on the lab machine: in one of the places for long jobs (tools/queue.sh), with bounded
# memory, and without a network, since documents may link to anything.
#
#   bash service.sh start [render.ts arguments]    # waits for a place, then renders everything that is missing
#   bash service.sh stop | status | log
set -euo pipefail

LAB=${LAB:-$HOME/tenoffice}
UNIT=${UNIT:-tenoffice-reference}
JOBS=${JOBS:-2}
MEMORY=${MEMORY:-4G}
CPU=${CPU:-400%}
TOOLS=$LAB/opt/bin:$LAB/opt/node/bin:/usr/local/bin:/usr/bin:/bin
HERE=$(cd "$(dirname "$0")" && pwd)
LOG=$LAB/logs/reference.log
WORK=$LAB/tmp/$UNIT

case ${1:-status} in
start)
	shift
	mkdir -p "$LAB/logs" "$LAB/reference"
	exec systemd-run --user --unit="$UNIT" --collect \
		-p StandardOutput="append:$LOG" -p StandardError="append:$LOG" \
		--setenv=LAB="$LAB" --setenv=UNIT="$UNIT" --setenv=JOBS="$JOBS" --setenv=MEMORY="$MEMORY" --setenv=CPU="$CPU" --setenv=TENOFFICE_MINUTES=20000 --setenv=PATH="$TOOLS" \
		bash "$HERE/../queue.sh" bash "$HERE/service.sh" run "$@"
	;;
run) # what start puts into the queue: it keeps the place until the rendering has ended
	shift
	rm -rf "$WORK" # what a stopped run left behind
	mkdir -p "$WORK"
	# A system unit, since in a user unit systemd silently leaves the network in place. It gets the priorities that queue.sh
	# has given this script: "idle" or "best-effort: prio 7".
	read -r class _ priority <<<"$(ionice)"
	sudo systemd-run --wait --unit="$UNIT" --collect --uid="$(id -u)" --gid="$(id -g)" \
		-p Nice="$(nice)" -p IOSchedulingClass="${class%:}" -p IOSchedulingPriority="${priority:-7}" -p MemoryMax="$MEMORY" -p MemorySwapMax=0 -p CPUQuota="$CPU" -p CPUWeight=10 -p OOMPolicy=continue \
		-p PrivateNetwork=yes -p PrivateTmp=yes -p NoNewPrivileges=yes -p ProtectSystem=strict -p ReadWritePaths="$LAB" \
		-p StandardOutput="append:$LOG" -p StandardError="append:$LOG" \
		--setenv=HOME="$HOME" --setenv=LAB="$LAB" --setenv=PATH="$TOOLS" \
		node "$HERE/render.ts" --jobs "$JOBS" --temporary "$WORK" "$@"
	;;
stop)
	systemctl --user stop "$UNIT" 2>/dev/null || true
	sudo systemctl stop "$UNIT" 2>/dev/null || true
	;;
status)
	echo "in the queue or running: $(systemctl --user is-active "$UNIT"), rendering: $(systemctl is-active "$UNIT")"
	tail -n 3 "$LOG"
	PATH=$TOOLS node "$HERE/render.ts" status
	;;
log) tail -n "${2:-40}" -f "$LOG" ;;
*) sed -n '2,/^set/p' "$0" | sed '$d; s/^# \{0,1\}//' ;;
esac
