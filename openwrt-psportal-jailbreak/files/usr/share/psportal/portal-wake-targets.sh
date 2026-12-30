#!/bin/sh
# Router-side helper: resolve the priority list of wake-to-target candidates
# from UCI. Sourced by psportal-postroot and psportal-sharekey-guard.
#
# Output lines are "package|component", highest priority first. The device-side
# portal-wake-target.sh picks the first candidate actually installed on the
# Portal, so a user who only installed Vulcan Launcher gets Vulcan, a user with
# PS Portal Console gets Console, and a user with neither keeps Sony's stock
# screen. Nothing is hardcoded to either app.

wake_target_mode() {
	local mode
	mode=$(uci -q get psportal.global.wake_target 2>/dev/null || :)
	case "$mode" in
		auto|console|vulcan|custom) printf '%s\n' "$mode" ;;
		*) printf 'auto\n' ;;
	esac
}

wake_target_candidates() {
	local mode console_activity launcher_component custom capkg lapkg cappkg
	mode=$(wake_target_mode)
	console_activity=$(uci -q get psportal.global.console_activity 2>/dev/null || :)
	[ -n "$console_activity" ] || console_activity="cn.axi.psportal/.PortalLauncherActivity"
	launcher_component=$(uci -q get psportal.global.launcher_component 2>/dev/null || :)
	[ -n "$launcher_component" ] || launcher_component="dev.vulcanlauncher/dev.vulcanlauncher.MainActivity"
	custom=$(uci -q get psportal.global.wake_custom_activity 2>/dev/null || :)
	capkg="${console_activity%%/*}"
	lapkg="${launcher_component%%/*}"

	case "$mode" in
		console)
			printf '%s|%s\n' "$capkg" "$console_activity"
			;;
		vulcan)
			printf '%s|%s\n' "$lapkg" "$launcher_component"
			;;
		custom)
			case "$custom" in
				[A-Za-z0-9_.-]*/[A-Za-z0-9_.$]*)
					printf '%s|%s\n' "${custom%%/*}" "$custom"
					;;
			esac
			;;
		auto)
			printf '%s|%s\n' "$capkg" "$console_activity"
			printf '%s|%s\n' "$lapkg" "$launcher_component"
			;;
	esac
}
