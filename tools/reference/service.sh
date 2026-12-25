#!/usr/bin/env bash
# Runs render.ts in the background on the lab machine: low priority, bounded memory, and without a network, since
# documents may link to anything. A user unit will not do: there systemd silently leaves the network in place.
#
#   bash service.sh start [render.ts arguments]    # default: a subset of 300 per app, then everything
#   bash service.sh stop | status | log
set -euo pipefail

LAB=${LAB:-$HOME/tenoffice}
UNIT=${UNIT:-tenoffice-reference}
JOBS=${JOBS:-3}
MEMORY=${MEMORY:-8G}
NICE=${NICE:-15}
SCRIPT=$(cd "$(dirname "$0")" && pwd)/render.ts
LOG=$LAB/logs/reference.log

case ${1:-status} in
start)
	shift
	mkdir -p "$LAB/logs" "$LAB/reference" "$LAB/tmp"
	if [ $# -gt 0 ]; then passes=("$(printf '%q ' "$@")"); else passes=("--subset 300" ""); fi
	command=true
	for pass in "${passes[@]}"; do command+=" && node $(printf %q "$SCRIPT") --jobs $JOBS $pass"; done
	sudo systemd-run --unit="$UNIT" --collect --uid="$(id -u)" --gid="$(id -g)" \
		-p Nice="$NICE" -p MemoryMax="$MEMORY" -p MemorySwapMax=0 -p PrivateNetwork=yes -p PrivateTmp=yes -p NoNewPrivileges=yes \
		-p ProtectSystem=strict -p ReadWritePaths="$LAB" \
		-p StandardOutput="append:$LOG" -p StandardError="append:$LOG" \
		--setenv=HOME="$HOME" --setenv=LAB="$LAB" --setenv=PATH=/usr/local/bin:/usr/bin:/bin \
		bash -c "$command"
	;;
stop) sudo systemctl stop "$UNIT" ;;
status)
	systemctl is-active "$UNIT" || true
	tail -n 3 "$LOG"
	node "$SCRIPT" status
	;;
log) tail -n "${2:-40}" -f "$LOG" ;;
*) sed -n '2,/^set/p' "$0" | sed '$d; s/^# \{0,1\}//' ;;
esac
