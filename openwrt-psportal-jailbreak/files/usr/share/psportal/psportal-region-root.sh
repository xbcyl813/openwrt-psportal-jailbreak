#!/system/bin/sh
# psportal-region-root.sh -- template for a one-shot root-side region task.
# Rendered by psportal-region on the router and pushed to
# /data/local/tmp/psportal-region-task.sh, then executed once by the bundled
# rc.sh root hook during the next jailbreak. Never accepts arbitrary commands:
# only the fixed 3-byte SKU at offset 0x43-0x45 may change.
SN=/mnt/vendor/persist/.sn.bin
ORIG=/data/local/tmp/psportal-sn.bin.orig
PRETASK=/data/local/tmp/psportal-sn.bin.pretask
SRC=/data/local/tmp/psportal-region-src.bin
RESULT=/data/local/tmp/psportal-region-result
LOG=/data/local/tmp/psportal-region-task.log

MODE=__MODE__
EXPECT_BEFORE=__EXPECT_BEFORE_SHA__
EXPECT_AFTER=__EXPECT_AFTER_SHA__
SOURCE_SHA=__SOURCE_SHA__

: > "$LOG"
chmod 644 "$LOG"
echo FAIL > "$RESULT"
chmod 644 "$RESULT"
log() { echo "[region-root] $*" >> "$LOG"; }

sha() { sha256sum "$1" 2>/dev/null | awk '{print $1}'; }
head_sha() { dd if="$1" bs=1 skip=0 count=67 2>/dev/null | sha256sum | awk '{print $1}'; }
tail_sha() { dd if="$1" bs=1 skip=70 count=58 2>/dev/null | sha256sum | awk '{print $1}'; }
sku() { dd if="$1" bs=1 skip=67 count=3 2>/dev/null; }

fail() {
	log "ERROR: $1"
	echo FAIL > "$RESULT"
	exit 1
}
done_ok() {
	log "$1"
	echo OK > "$RESULT"
	chmod 644 "$RESULT" "$LOG"
	exit 0
}
rollback() {
	log "ROLLBACK triggered: $1"
	if [ -f "$PRETASK" ]; then
		dd if="$PRETASK" of="$SN" bs=128 count=1 conv=notrunc 2>/dev/null
		RB=$(sha "$SN")
		log "rollback_sha=$RB expected=$EXPECT_BEFORE"
		[ "$RB" = "$EXPECT_BEFORE" ] && log "ROLLBACK_OK" || log "ROLLBACK_FAILED"
	else
		log "ROLLBACK_FAILED: pre-task snapshot missing"
	fi
}

log "uid=$(id -u) mode=$MODE"
case "$MODE" in
	apply|restore) ;;
	*) fail "invalid mode '$MODE'" ;;
esac
[ "$(wc -c < "$SN" 2>/dev/null)" = "128" ] || fail "unexpected .sn.bin size"
BEFORE=$(sha "$SN")
log "current_sha=$BEFORE expected_before=$EXPECT_BEFORE"
[ "$BEFORE" = "$EXPECT_BEFORE" ] || fail ".sn.bin changed since staging; refusing to write"

cp -p "$SN" "$PRETASK" || fail "cannot create pre-task snapshot"
CUR_SKU=$(sku "$SN")
log "current_sku=$CUR_SKU"

if [ "$MODE" = "apply" ]; then
	[ "$CUR_SKU" = "JPN" ] || fail "expected JPN before apply, got '$CUR_SKU'"
	if [ ! -f "$ORIG" ]; then
		cp -p "$SN" "$ORIG" || fail "cannot create device original backup"
	fi
	[ "$(sha "$ORIG")" = "$BEFORE" ] || log "NOTE: existing device backup differs from current file"
	printf 'UC4' | dd of="$SN" bs=1 seek=67 count=3 conv=notrunc 2>/dev/null || {
		rollback "dd write error"; fail "dd write error"
	}
else
	[ -f "$SRC" ] || { rollback "restore source missing"; fail "restore source missing"; }
	[ "$(wc -c < "$SRC")" = "128" ] || { rollback "restore source size invalid"; fail "restore source size invalid"; }
	[ "$(sha "$SRC")" = "$SOURCE_SHA" ] || { rollback "restore source SHA256 mismatch"; fail "restore source SHA256 mismatch"; }
	[ "$(sku "$SRC")" = "JPN" ] || { rollback "restore source is not JPN"; fail "restore source is not JPN"; }
	dd if="$SRC" of="$SN" bs=128 count=1 conv=notrunc 2>/dev/null || {
		rollback "dd restore error"; fail "dd restore error"
	}
fi

AFTER=$(sha "$SN")
NEW_SKU=$(sku "$SN")
REF="$PRETASK"
[ "$MODE" = "restore" ] && REF="$SRC"
log "new_sku=$NEW_SKU new_sha=$AFTER expected_after=$EXPECT_AFTER"

if [ "$AFTER" != "$EXPECT_AFTER" ] || \
   [ "$(head_sha "$REF")" != "$(head_sha "$SN")" ] || \
   [ "$(tail_sha "$REF")" != "$(tail_sha "$SN")" ]; then
	rollback "post-write verification mismatch"
	fail "post-write verification failed; rolled back"
fi
[ "$MODE" = "restore" ] && rm -f "$SRC"
rm -f "$PRETASK"
done_ok "TASK_OK: only 3 bytes changed (0x43-0x45), sha256=$AFTER; reboot Portal for country code to take effect"
