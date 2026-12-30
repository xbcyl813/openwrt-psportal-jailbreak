# openwrt-psportal-jailbreak

[简体中文](README.md) | English

> Bringing the [qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) temporary root chain for PlayStation Portal onto an OpenWrt router: no ESP32-C3 or Windows hotspot, no WiFi/SSID created — only the Portal's DNS/NTP is isolated and its WAN access is controlled by MAC.

[![Build openwrt-psportal-jailbreak](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml/badge.svg)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml)
[![Release v0.1.4](https://img.shields.io/badge/release-v0.1.4-blue)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/releases/tag/v0.1.4)

Supports **OpenWrt 24.10.5 (opkg / `.ipk`)** and **25.12.7 (apk / `.apk`)**, with a separate Simplified Chinese language pack `luci-i18n-psportal-jailbreak-zh-cn`. Upstream asset sync history is recorded in [`UPSTREAM.json`](UPSTREAM.json).

---

## Features

- **Single-device, multi-tab management**: LuCI "Network → PS Portal Jailbreak". A Portal MAC is required before enabling (installed with `enabled=0`). The main page handles enabling and network isolation mode; the "Detailed Blocking Rules" tab manages all domain/IP rules; the optional "Region Code & Channels" tab provides a default-off tool for changing the Japanese SKU to the US region; the "TLS Certificate Renewal" tab provides local automatic/manual renewal; the "Runtime Assets" tab centralizes runtime asset status and uploads.
- **Automatic dual-chain selection**: with `auto_chain=1`, the product ID returned by the Portal's update check selects either the 5.x `www/` chain or the 6.x / 7.3.0 `www-fw73/` chain; set `auto_chain=0` to pin one chain.
- **Precise isolation without disrupting the LAN**: adds a same-subnet alias `spoof_ip` on `br-lan` and uses DHCP tag `pspp_tag` to send option 6 (DNS) / 42 (NTP) only to the Portal MAC. The main `dnsmasq` and `uHTTPd` are narrowed by listening IP only (**never stopped**), so other LAN devices and LuCI remain unaffected.
- **Coexistence with `luci-app-switch2-block`**: init order `S95switch2-block` → `S96openwrt-psportal-jailbreak`; `spoof_ip` automatically avoids the other plugin's address, and shared service narrowing settings are not overwritten.
- **Automatic app installation after jailbreak**: over a paired `adbkey` on `TCP:5555`, installs **Vulcan Launcher** (`dev.vulcanlauncher`) and **PS Portal Console** (`cn.axi.psportal`, see [Axixi2233/psportal-console](https://github.com/Axixi2233/psportal-console)). Two independent switches are on by default and at least one must stay on; **the upstream `rc.sh` is not modified**.
- **Share button returns to Vulcan**: the DualSense Share button (`BTN_SELECT`) launches Vulcan from foreground apps such as Console. The device-side `portal-sharekey.sh` matches `Wireless Controller` exactly and reopens `getevent` every 10 seconds; the router-side `psportal-sharekey-guard` redeploys automatically about 10 seconds after a Portal framework soft-restart (Sony Logo → login screen).
- **Wake straight to an installed app (no hardcoded package, single app-name dropdown)**: with `wake_target_enable=1` (default), the device-side `portal-wake-target.sh` watches screen wake-ups and the foreground Activity; as soon as Sony's stock `com.playstation.qlite.qmaster` home (the blue circular Portal screen) appears, it launches the first candidate from the router-generated UCI list that is actually installed and launchable on the device. No system APK or component state is modified. LuCI exposes a single "App to open after wake-up" dropdown with `Disabled (keep stock screen)`, `Auto (detect installed app)` (Console first, then Vulcan), and **every third-party APK installed on the Portal after jailbreaking, shown by its real display name + package**. `psportal-wake-apps` queries `pm list packages -3`, launcher components and each APK's real label via `resources.arsc` / `labelRes` over ADB (e.g. "Portal 控制台", "Vulcan", "月光·阿西西", "遥光"), caching by APK path and `labelRes` in `/tmp/psportal/wake-app-labels.json`. Picking an app writes `wake_target=custom` + `wake_custom_activity`; choosing Disabled writes `wake_target_enable=0`. When the installed list is available, a stale uninstalled target is marked "current setting, not installed" and saving is blocked; when the Portal is offline, verification is skipped with a warning. The page does not query ADB on load — the saved target's display name is restored from the local `/tmp/psportal/wake-app-labels.json` cache; only clicking "Refresh installed APKs" enumerates the device (the button and dropdown enter a busy state during the query), and that button is only usable when the Portal is jailbroken and on the router's network.
- **Live readiness gate**: `psportal-status` evaluates L0–L3 every 6 seconds and atomically writes `/tmp/psportal/portal_state.json`. When ready, `info.json` returns a valid signed 6.0.0 manifest so the Portal considers itself up to date and stops showing update or "no internet connection" prompts. After a Portal reboot, `ready=false` restores the jailbreak page — **the jailbreak must be run again; there is no persistent bypass**.
- **APK delivery from the plugin**: LuCI same-origin `POST /cgi-bin/psportal-deliver`, relayed via `/tmp/psportal` tmpfs, then `adb push` + `pm install -r`. Works over HTTP and HTTPS, 200 MB limit, temporary files on both ends are cleaned up in `finally`, and **APKs never touch overlay flash**.
- **Local TLS leaf renewal**: after caching the public eMudhra signing chain from mitmproxy v12.3.1 once (SHA-256 pinned), the router can re-mint a 365-day leaf fully offline, automatically or on demand, with double backups, SAN/key-pair verification, automatic rollback and manifest refresh — no PC rebuild needed.
- **Mode-aware self-check**: `psportal-check` verifies DNS, ports, service liveness, firewall policy, coexistence, post-install apps, readiness gate, APK delivery and certificate remaining days, and adapts its checks to the selected isolation mode.

---

## Network Isolation: Modes and Blocking Rules

### Two operating modes (`net_mode`)

| Mode | WAN behavior | Use case |
|---|---|---|
| `block_wan` (default) | Drops all WAN forwarding and IPv6 ICMPv6 by MAC (fw4/nftables or fw3/iptables), keeps LAN communication | Strictest protection: absolutely no OTA after jailbreak |
| `dns_redirect` (90DNS-style bypass) | Blocks only Sony / DoH domains and anti-bypass traffic; other domains pass through to WAN | Needed for third-party streaming tools such as Steam Link, Moonlight or RemoteLight |

### Detailed blocking rules ("Detailed Blocking Rules" tab in LuCI)

| Rule category | UCI key | Initial default | Handling |
|---|---|---|---|
| Jailbreak trigger domains | `trigger_domain` | 4 entries: `dwc.dl.playstation.net`, `www.playstation.com`, `telemetry-web.api.playstation.com`, `ca.account.sony.com` | → `spoof_ip` (local answer) |
| Sony / PlayStation blocked domains | `blocked_domain` | 9 entries, including `auth.api.sonyentertainmentnetwork.com`, `gs2.ww.prod.dl.playstation.net.edgesuite.net`, and root suffixes `playstation.net`, `playstation.com`, `sony.com`, `sonyentertainmentnetwork.com` | → `127.0.0.1` (suffix wildcard) |
| Public DoH domains | `doh_domain` | 16 common DoH suffixes (`dns.google`, `cloudflare-dns.com`, `quad9.net`, `doh.pub`, `dns.alidns.com`, etc.) | → `127.0.0.1` (suffix wildcard) |
| Anti-bypass switches | `block_ext_dns` / `block_dot` / `block_ipv6` | all `1` | MAC-based DROP of external port 53, DoT 853, IPv6 ICMPv6 |
| Direct DoH IPs | `doh_ip` | 48 public DoH IPv4/CIDR ranges | MAC-based DROP of TCP/UDP 443 (blocks `https://1.1.1.1/dns-query`) |
| Custom blocked IPs | `block_ip` | empty | MAC-based DROP on all ports (e.g. hardcoded Sony CDN IPs) |

All default lists are explicitly pre-populated in `/etc/config/psportal` and can be edited in the UI; existing configurations are migrated automatically on the first `psportal-setup` run (old `block_domain` becomes `doh_domain`). Rules apply only to the Portal's dedicated DNS channel and `portal_mac`, not to the main `dnsmasq` used by other LAN devices.

### Resilience and Boundaries

- **Sony changing domains does not defeat blocking**: `info.json` is served from a locally signed JWT on the router and never fetched from Sony; `blocked_domain` includes root suffix wildcards such as `playstation.net` / `sony.com`, so new subdomains also resolve to `127.0.0.1`; all 4 trigger domains are answered locally and cannot be used as a dynamic delivery channel. Keep those root suffixes — do not reduce them to specific hostnames.
- **`dns_redirect` is still a blacklist model**: it cannot enumerate every DoH endpoint, dynamic Akamai/AWS CDN IP, unlisted update domain, or IP-literal update endpoint in firmware. Direct-IP endpoints must be added via `list block_ip`, and broad CDN ranges should be avoided (measured: `ca.account.sony.com` and `api.steampowered.com` share IP `23.210.216.138`). For "never update", use the default `block_wan`.
- **Streaming scope**: official PS5 streaming and PSN sign-in depend on PlayStation domains and remain unavailable under `dns_redirect`; the mode mainly targets third-party streaming tools.
- **MAC binding**: all firewall rules are keyed on `portal_mac`. If changing the AP, bridging method, or dock Ethernet port changes the MAC, re-check `portal_mac` and rerun `psportal-setup`.

---

## Installation and Deployment

### 1. Download the release package

Get the platform zip from [Releases](https://github.com/xbcyl813/openwrt-psportal-jailbreak/releases):

- `openwrt-psportal-jailbreak-24.10.5-ipk.zip`
- `openwrt-psportal-jailbreak-25.12.7-apk.zip`

Each zip contains the main package, the Chinese language package, `SHA256SUMS`, `INSTALL.txt`, `psportal-deps`, and `install.sh`.

### 2. Dependencies and installation

Hard package dependencies (`Makefile DEPENDS`):

| Package | Dependencies |
|---|---|
| `openwrt-psportal-jailbreak` | `python3`, `python3-openssl`, `openssl-util`, `uci`, `dnsmasq`, `uhttpd`, `luci-base` |
| `luci-i18n-psportal-jailbreak-zh-cn` | `openwrt-psportal-jailbreak`, `luci-base` |

Dependency checking and automatic installation live outside the package in [`preinstall/psportal-deps`](preinstall/psportal-deps), which additionally covers `adb`, `firewall4` (24.10, fw4/nftables) or `firewall` (fw3/iptables), the Python SSL module (`py3-openssl` alias on 25.12), `openssl-util` / the `openssl` CLI required for local certificate renewal, the runtime commands `uci`/`flock`/`ip`/`adb`/`openssl`, and the three init scripts. After installation it re-verifies both the Python SSL modules and the `openssl` CLI. `install.sh` detects `opkg` / `apk`, installs missing dependencies first, and then installs the packages from the zip. `psportal-check` verifies the `openssl` CLI in its RUNTIME section; either missing Python SSL modules or a missing `openssl` CLI counts as `FAIL`.

Extract on the router and run as root:

```sh
sh install.sh            # check and auto-install missing deps, then install zip packages
sh install.sh --check    # check dependencies only, install nothing
```

`luci-app-switch2-block` is a coexistence plugin, **not a dependency**.

### 3. Provide private assets (not included in public releases)

The public package **does not contain private keys or Android APKs**: `adbkey`, `leaf_key.pem`, `vulcan-launcher.apk`, and optionally `psportal-console.apk`. It includes `server.pem` (certificates only, no private key) and `adbkey.pub`, with `adbPubKey` already injected into both chains' payloads.

Place the private files in a router directory (e.g. `/tmp/psportal-assets`) and run:

```sh
/usr/bin/psportal-assets --dir /tmp/psportal-assets
```

You can also upload them in chunks from the LuCI page. `psportal-assets` verifies the `adbkey`/`adbkey.pub` pair, the `server.pem`/`leaf_key.pem` pair, and APK integrity before writing anything, then injects `adbPubKey` and refreshes `manifest.sha256`.

### 4. Configure and enable

```sh
psportal-setup --mac XX:XX:XX:XX:XX:XX
# Optional: --spoof-ip IP --portal-ip IP --fw-mode nftables_d|firewall_user \
#           --net-mode block_wan|dns_redirect [--no-block-wan]
psportal-check
```

Use the Wi-Fi MAC when the Portal connects over Wi-Fi, or the base Ethernet MAC when using the dock's wired connection. The same can be done from the LuCI page.

### 5. Trigger on the PS Portal

Open **Settings → System → Software Update → View Details → Jailbreak**. After success, wait for ADB to install the apps automatically; in Console, press the DualSense **Share** button (small button to the left of the PS button) to return to Vulcan Launcher.

---

## UI and Configuration

- **LuCI main page**: enable switch, Portal MAC, LAN / dedicated DNS / Portal IP, network isolation mode, `block_wan` (block the PS Portal's WAN access via firewall), `fw_mode` (fw4 firewall rule write method), post-jailbreak auto-install, wake-to-target app (single dropdown: disabled / auto / installed app names) and "Refresh installed APKs" button (queries ADB only when clicked, with a busy state and availability note; page loads restore the current app name from the local cache), runtime asset check in the environment status, APK delivery and self-test.
- **"Detailed Blocking Rules" tab**: all domain/IP lists and anti-bypass switches from the section above, automatically greyed out according to `net_mode` with an indication of the active scope.
- **"Region Code & Channels (Optional)" tab**: the default-off `region_uc4` switch and status/preview/apply/restore tools, described below.
- **"TLS Certificate Renewal" tab**: auto-renew switch and threshold, signing chain installation and manual renewal tools, described below.
- **"Runtime Assets" tab**: view the status (with refresh) of the ADB key pair, TLS leaf certificate/key, Vulcan Launcher APK and optional Portal Console APK, and upload selected runtime assets from your computer; files are installed with correct permissions and the payload public key is refreshed automatically.

### Key UCI options (`/etc/config/psportal`)

- Basics: `enabled`, `portal_mac`, `lan_ip`, `spoof_ip`, `portal_ip`
- Isolation policy: `net_mode`, `block_wan`, `fw_mode`, `block_ext_dns`, `block_dot`, `block_ipv6`
- Rule lists: `trigger_domain`, `blocked_domain`, `doh_domain`, `doh_ip`, `block_ip`
- Chain and assets: `auto_chain`, `www`, `www_legacy`, `jwt`, `cert`, `key`, `adb_key`, `state_dir`, `apk`, `gate_on_ready`
- Certificate renewal: `cert_auto_renew` (default `1`), `cert_renew_days` (default `30`), `cert_chain` (default `/etc/psportal/certs/emudhra_chain.pem`)
- Post-processing: `auto_install_launcher`, `launcher_component`, `console_apk`, `console_package`, `console_activity`, `auto_install_console`, `wake_target_enable` (default `1`), `wake_target` (default `auto`; `console` / `vulcan` / `custom`), `wake_custom_activity` (chosen app's `package/Activity`, written automatically by the single dropdown; legacy `console` / `vulcan` values remain supported in UCI)
- Region code (default `0`): `region_uc4`, `region_backup_dir` (default `/etc/psportal/region-backup`)

Example of adding a hardcoded Sony CDN IP (query the current official resolution using the main LAN DNS, add as needed, then rerun `psportal-setup`):

```sh
nslookup dwc.dl.playstation.net 192.168.10.1
uci add_list psportal.global.block_ip='<official IP or CIDR>'
uci commit psportal && psportal-setup
```

---

## Region Code and 5GHz Channels (Optional, Manual)

The Japanese PS Portal's Wi-Fi country code is determined by the 3-byte region identifier at offset `0x43–0x45` of `/mnt/vendor/persist/.sn.bin` (`JPN → JP`, restricting channels to 36–48/DFS). Changing it to `UC4 → US` per the community dictionary enables channels 149–165 used in mainland China; a reboot is required. This feature is **experimental, disabled by default, and never triggered automatically**:

1. Enable `region_uc4` in the LuCI "Region Code & Channels (Optional)" tab and save. This only unlocks the manual buttons; it does not touch the device.
2. Click "View Status" or "Preview Changes" for a read-only check.
3. Click "Apply UC4 Change" and confirm to run `psportal-region --apply`: verify the target device → three-state idempotency check (skip if already `UC4`, refuse unknown values) → double-ended SHA256-verified backups → stage a fixed root task allowed to modify only `0x43–0x45` and temporarily enable the jailbreak page. Tap "Jailbreak" once on the Portal (or reboot to trigger it automatically); the built-in `rc.sh` root hook executes the task and deletes itself. The page/command then automatically verifies "only 3 bytes changed, other 125 bytes intact" and restores the readiness gate; the root task rolls back automatically on failure.
4. Restore at any time with "Restore Original JPN" or `psportal-region --restore` (also executed via the root hook on the next jailbreak). **Always restore `JPN` before an official system update.** `--cancel` discards a staged task, and `--finish` manually triggers verification and cleanup.

`.sn.bin` resides on the persist partition (`/dev/block/mmcblk0p38` → `/mnt/vendor/persist`), so the change persists across normal reboots and power cycles; nevertheless, restore `JPN` before official system upgrades or a factory reset. LuCI buttons invoke `psportal-region` through an rpcd ACL allowlist — no manual injection or root shell is needed. `psportal-check` only prints the region state as `[INFO]` and does not affect the `PASS/FAIL` count.

Risks: warranty, regional regulations and PSN account implications, and reliance on the current jailbreak's ADB channel. A zero-risk alternative is fixing the main router's 5GHz channel to 36/40/44/48.

---

## TLS Certificate and Local Renewal

`server.pem` is a 365-day P-256 leaf (`CN=dwc.dl.playstation.net`, 9 SANs) signed by the publicly disclosed eMudhra `EM OV TLS CA - G3C` intermediate from mitmproxy v12.3.1, chaining up to the `emSign Root TLS CA - G3` trusted by the PS Portal. **A self-signed certificate cannot replace it.** When the leaf expires, the Portal WebView fails with `ERR_CERT_DATE_INVALID` and the jailbreak page stops loading.

1. **Install the signing chain once**: in LuCI "TLS Certificate Renewal", click "Install Signing Chain", or run `psportal-cert --install-chain`. It fetches the chain from mitmproxy v12.3.1, verifies SHA-256 (`69df0127…c475c7dce9d`), and caches it with its CA private key at `/etc/psportal/certs/emudhra_chain.pem` (0600). Use `--chain <local-file>` for offline import. The signing chain is **never committed to the public repository**.
2. **Automatic renewal**: with `cert_auto_renew=1`, `psportal-cert --watch` checks every 6 hours and regenerates the leaf offline when remaining days ≤ `cert_renew_days` (default 30).
3. **Manual renewal**: click "Renew Certificate Now" in LuCI (with confirmation) or run `psportal-cert --renew --force`; plain `psportal-cert --renew` only acts when near expiry. The previous cert/key pair is backed up to `/etc/psportal/cert-backup/<timestamp>/`, the new leaf is verified for key pairing, all 9 SANs and validity, `manifest.sha256` is refreshed and the service is restarted; any failure rolls back automatically.
4. **Status**: `psportal-cert --status` or the `[INFO]` section of `psportal-check` shows remaining days, chain verification and watcher status; a `[WARN]` is printed when remaining days ≤ threshold (without affecting `PASS/FAIL`).

---

## Network Topology

```mermaid
flowchart LR
    Portal["PS Portal<br/>(this MAC only)"] -->|DHCP option 6/42| DNS["spoof_ip<br/>pspp_server.py<br/>DNS 53 / NTP 123<br/>HTTP 80 / HTTPS 443"]
    Portal -->|other LAN traffic| LAN["br-lan"]
    Portal -.->|block_wan: MAC-level DROP<br/>dns_redirect: Sony domains only| WAN["WAN / Internet"]
    LAN --> Other["other LAN devices<br/>main dnsmasq / LuCI unaffected"]
    DNS -.->|ADB :5555 after temporary root| Portal
```

---

## Common Commands

| Command | Purpose |
|---|---|
| `psportal-setup [--mac ...] [--net-mode ...]` | Configure alias IP, DHCP tag, service narrowing and chosen isolation policy, then enable the service |
| `psportal-teardown` | Remove the above network/firewall configuration and disable the service |
| `psportal-assets --dir DIR` | Verify and install private keys/APKs, inject the public key, refresh the manifest |
| `psportal-status --once\|--watch\|--json` | L0–L3 readiness evaluation; writes `/tmp/psportal/portal_state.json` |
| `psportal-postroot --watch` | Wait for temporary root and auto-install enabled apps over ADB |
| `psportal-sharekey-guard` | Router-side keepalive for the device-side Share button and wake-to-target listeners, syncing candidate targets from UCI |
| `psportal-wake-apps` | Enumerates every third-party APK, launcher component and real display name installed on the Portal over ADB (`resources.arsc` / `labelRes`, cached; JSON for the single LuCI dropdown) |
| `psportal-deliver-apk --ip IP --size N < app.apk` | Deliver and install an APK over stdin (`--token` prints the local token) |
| `psportal-region --status\|--dry-run\|--apply\|--restore\|--finish\|--cancel` | Optional region tool (default off; `--apply` requires `region_uc4=1`; apply/restore run via the bundled root hook on the next jailbreak) |
| `psportal-cert --status\|--install-chain\|--renew\|--auto\|--watch` | Local TLS leaf status, signing chain cache, manual/auto renewal and 6h watcher |
| `psportal-check` | Mode-aware self-check; returns non-zero on failure |
| `logread -f` / `tail -f /tmp/psportal/access.log` | Live system log and access log |

---

## Building

- **GitHub Actions (automatic on release)**: publishing a Release or dispatching the workflow with `release_tag` builds the `24.10.5/ipk` and `25.12.7/apk` matrix with SDK caching, runs `check-psportal-ci.py deps` and `zip` gates, and attaches two platform zips to the Release (without overwriting hand-written release notes).
- **Local Docker**: requires image `openwrt-sdk-builder:latest` and named volume `pspp-openwrt-sdks`; run `bash build.sh` (add `--sync` to sync upstream assets first).

CI gates ensure the public tree and zips contain no `adbkey`, `leaf_key.pem`, Android APKs, or any `PRIVATE KEY` string; `server.pem` contains certificates only.

```text
.
├── openwrt-psportal-jailbreak/   # OpenWrt package sources and LuCI view
│   ├── Makefile                  # main + Chinese package definitions and DEPENDS
│   └── files/                    # init, UCI, scripts, CGI, www chains, certs, lmo
├── preinstall/psportal-deps      # router-side dependency check/auto-install (outside package)
├── scripts/
│   ├── sync-upstream.py          # sync qLiteOut upstream www / JWT
│   ├── prepare-package.py        # stage assets and SHA256 manifest
│   ├── build-lmo.py              # compile Chinese lmo from po/ and check coverage
│   ├── build-sdk.sh              # build ipk / apk with OpenWrt SDK
│   ├── check-psportal-ci.py      # dependency coverage and sensitive-asset gates
│   └── install-psportal-release.sh
├── .github/workflows/build.yml   # release-triggered dual-version build
└── UPSTREAM.json                 # upstream sync provenance
```

---

## Notes

1. **Temporary root lives in memory only**: after a full PS Portal reboot, `TCP:5555` and root access disappear and Settings → Software Update → View Details → Jailbreak must be run again; framework soft-restarts automatically restore Share button listening and wake-to-target redirection via `psportal-sharekey-guard`.
2. **Configure before enabling**: the service refuses to start without a valid `portal_mac`; `postinst` also disables the service by default.
3. **opkg full-package upgrades**: `prerm` resets `enabled` and removes the `br-lan` alias. Back up `/etc/config/psportal` beforehand, restore it afterwards, and rerun `psportal-setup`.
4. **Router clock and certificate validity**: certificate validation requires a correct system time; an unsynchronized clock breaks TLS verification. The leaf is valid for 365 days (currently until 2027-12-24 GMT). Install the signing chain and enable auto-renew at least 30 days ahead; `server.pem` and `leaf_key.pem` must remain a matching pair.
5. **Wake target is independent of the app list refresh**: the chosen wake target is persisted in UCI and survives plugin restarts and page reloads without requiring a list refresh. If that APK is later uninstalled on the Portal, the device-side daemon skips it and keeps the stock screen — refresh the list and pick an installed app instead.
6. This project is intended only for personally owned devices and technical research; comply with local laws and regulations and Sony's terms.

---

## Credits

- [Sy1ens/qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) — original ESP32-C3 / Windows hotspot jailbreak chain
- [Axixi2233/psportal-console](https://github.com/Axixi2233/psportal-console) — PS Portal Console
- [xbcyl813/openwrt-nx2-zeldanotes](https://github.com/xbcyl813/openwrt-nx2-zeldanotes) — reference for online builds and dependency auto-healing
