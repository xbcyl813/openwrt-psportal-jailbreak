#!/system/bin/sh
# PS Portal wake-to-target daemon.
# Keeps the highest-priority INSTALLED app in the foreground whenever the
# Portal wakes up or Sony's qmaster home (the blue circular "Portal" screen)
# takes over, instead of letting the stock PS5 link screen intercept the wake
# flow. No system APK or component state is modified.
#
# Candidate list comes from the router-generated
# /data/local/tmp/portal-wake-targets.conf ("pkg|component" per line, highest
# priority first). Default auto mode lists PS Portal Console then Vulcan
# Launcher; if only Vulcan is installed it picks Vulcan, and if neither is
# installed it keeps the stock Sony screen. The conf file is re-read on every
# wake event, so installing an app or changing the router setting works without
# re-jailbreaking.
#
# Deployed by psportal-postroot / psportal-sharekey-guard to
# /data/local/tmp/portal-wake-target.sh and detached via `setsid -d`.
# Runs as shell uid; needs only `dumpsys`, `pm path` and `am start`.
#
# Usage:
#   portal-wake-target.sh [targets_conf_path]
#   legacy: portal-wake-target.sh pkg/.Activity   (single explicit target)

LOG=/data/local/tmp/portal-wake-target.log
LOCK=/data/local/tmp/portal-wake-target.pid
CONF_FILE=/data/local/tmp/portal-wake-targets.conf
BLOCK_PREFIXES="com.playstation.qlite.qmaster com.playstation.qlite.updaterui"

arg="${1:-}"
case "$arg" in
	/*) [ -f "$arg" ] && CONF_FILE="$arg" ;;
	*/*) printf '%s|%s\n' "${arg%%/*}" "$arg" > "$CONF_FILE" ;;
esac

if [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK" 2>/dev/null)" 2>/dev/null; then
	exit 0
fi
echo $$ > "$LOCK"
log() { echo "[$(date +%H:%M:%S)] $*" >> "$LOG"; }
echo "[$(date +%H:%M:%S)] started pid=$$ uid=$(id -u) targets=$CONF_FILE" > "$LOG"

# Print the first installed candidate whose package is not in the space-separated
# skip list, as "pkg|component".
select_target() {
	local skip=" $1 " line pkg comp
	[ -f "$CONF_FILE" ] || return 0
	while IFS= read -r line; do
		line=$(printf '%s' "$line" | tr -d '\r')
		case "$line" in ''|\#*) continue ;; esac
		# Android /system/bin/sh (mksh) treats '|' in ${var%%|*} as a ksh
		# glob alternation operator, so split with cut instead of shell
		# parameter expansion.
		pkg=$(printf '%s' "$line" | cut -d '|' -f 1)
		comp=$(printf '%s' "$line" | cut -d '|' -f 2-)
		if [ "$comp" = "$line" ]; then
			comp="$pkg"
			pkg="${comp%%/*}"
		fi
		[ -n "$pkg" ] && [ -n "$comp" ] || continue
		case "$skip" in *" $pkg "*) continue ;; esac
		if pm path "$pkg" >/dev/null 2>&1; then
			printf '%s|%s' "$pkg" "$comp"
			return 0
		fi
	done < "$CONF_FILE"
	return 0
}

last_awake="no"
while :; do
	wake=$(dumpsys power 2>/dev/null | grep -m1 'mWakefulness=' | tr -d '\r')
	awake="no"
	case "$wake" in *Awake*) awake="yes" ;; esac

	top=$(dumpsys activity activities 2>/dev/null | grep -m1 'topResumedActivity=' | tr -d '\r')
	blocked=0
	if [ "$awake" = "yes" ]; then
		for p in $BLOCK_PREFIXES; do
			case "$top" in *"$p"*) blocked=1; break ;; esac
		done
		if [ "$blocked" = "1" ] || [ "$last_awake" = "no" ]; then
			tried=""
			launched=0
			while :; do
				entry=$(select_target "$tried")
				[ -n "$entry" ] || break
				pkg=$(printf '%s' "$entry" | cut -d '|' -f 1)
				comp=$(printf '%s' "$entry" | cut -d '|' -f 2-)
				log "WAKE -> $comp (wake=$wake top=$top)"
				if am start -n "$comp" >/dev/null 2>&1; then
					launched=1
					break
				fi
				log "start failed for $comp; trying next candidate"
				tried="$tried $pkg"
			done
			if [ "$launched" = "0" ]; then
				log "WAKE: no installed/usable target; keeping stock UI"
			fi
			sleep 2
		fi
	fi
	last_awake="$awake"
	sleep 1
done
