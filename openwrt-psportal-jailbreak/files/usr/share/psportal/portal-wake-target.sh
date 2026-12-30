#!/system/bin/sh
# PS Portal wake-to-target daemon.
# Keeps the configured app (default: PS Portal Console) in the foreground
# whenever the Portal wakes up or Sony's qmaster home (the blue circular
# "Portal" screen) takes over, instead of letting the stock PS5 link screen
# intercept the wake flow. No system APK or component state is modified.
#
# Deployed by psportal-postroot to /data/local/tmp/portal-wake-target.sh and
# detached via `setsid -d` into its own session. Runs as shell uid; needs only
# `dumpsys` and `am start`, both available to uid 2000(shell). Re-deployed on
# every fresh root cycle because Portal reboots kill device-side daemons.

LOG=/data/local/tmp/portal-wake-target.log
LOCK=/data/local/tmp/portal-wake-target.pid
TARGET="${1:-cn.axi.psportal/.PortalLauncherActivity}"
BLOCK_PREFIXES="com.playstation.qlite.qmaster com.playstation.qlite.updaterui"

if [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK" 2>/dev/null)" 2>/dev/null; then
    exit 0
fi
echo $$ > "$LOCK"
log() { echo "[$(date +%H:%M:%S)] $*" >> "$LOG"; }
echo "[$(date +%H:%M:%S)] started pid=$$ uid=$(id -u) target=$TARGET" > "$LOG"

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
            log "WAKE -> $TARGET (wake=$wake top=$top)"
            am start -n "$TARGET" >/dev/null 2>&1
            sleep 2
        fi
    fi
    last_awake="$awake"
    sleep 1
done
