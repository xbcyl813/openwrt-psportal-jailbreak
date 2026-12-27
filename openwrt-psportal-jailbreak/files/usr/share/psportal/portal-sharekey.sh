#!/system/bin/sh
# PS Portal DualSense Share (BTN_SELECT) -> Vulcan launcher whenever the
# foreground is not already Vulcan (Console, Sony qmaster / welcome screen, etc.).
#
# Upstream psportal-console's PortalHotkeyService only handles the
# Volume+ + Volume- chord, and its double-back action launches Sony's
# qmaster home rather than Vulcan. DualSense Share maps to Android
# KEYCODE_BUTTON_SELECT (Linux BTN_SELECT = 0x13a), which the console
# ignores. This tiny device-side listener fills that gap without
# modifying the upstream APK or rc.sh.
#
# Deployed by psportal-postroot to /data/local/tmp/portal-sharekey.sh and
# detached via `setsid -d` into its own session. Runs as shell uid (which is
# in the input group), so /dev/input/eventN is readable without root.
# Re-deployed on every fresh root cycle because Portal reboots kill it.
LOG=/data/local/tmp/portal-sharekey.log
LOCK=/data/local/tmp/portal-sharekey.pid

if [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK" 2>/dev/null)" 2>/dev/null; then
    exit 0
fi
echo $$ > "$LOCK"
log() { echo "[$(date +%H:%M:%S)] $*" >> "$LOG"; }
echo "[$(date +%H:%M:%S)] started pid=$$ uid=$(id -u)" > "$LOG"

# The controller exposes two input devices: "Wireless Controller" (keys)
# and "Wireless Controller Motion Sensors" (ABS only). Match the exact name
# so we never attach to the motion-sensor device.
resolve_dev() {
    getevent -p 2>/dev/null | awk '/^add device/{d=$NF} /name: +"Sony Interactive Entertainment Wireless Controller"$/{print d; exit}'
}

last_dev=""
while :; do
    dev=$(resolve_dev)
    if [ -z "$dev" ]; then
        sleep 2
        continue
    fi
    if [ "$dev" != "$last_dev" ]; then
        log "watching $dev"
        last_dev="$dev"
    fi
    # getevent holds an open fd to the input node. On a DualSense reconnect
    # Android recreates the node (often reusing the same eventN number but a
    # new inode), so the old fd becomes "/dev/input/eventN (deleted)" and
    # silently stops receiving events. Reopen on a short timer so the
    # listener self-heals within ~11 s while still reacting instantly to keys.
    timeout 10 getevent -l "$dev" 2>/dev/null | while IFS= read -r line; do
        case "$line" in
            *EV_KEY*BTN_SELECT*DOWN*) ;;
            *) continue ;;
        esac
        top=$(dumpsys activity activities 2>/dev/null | grep -m1 'topResumedActivity=' | tr -d '\r')
        [ -n "$top" ] || continue
        case "$top" in
            *dev.vulcanlauncher*) continue ;;
        esac
        log "SHARE -> Vulcan ($top)"
        am start -n dev.vulcanlauncher/.MainActivity >/dev/null 2>&1
        sleep 1
    done
    sleep 1
done
