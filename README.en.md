# openwrt-psportal-jailbreak

[简体中文](README.md) | English

> Bringing the [qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) temporary root chain for PlayStation Portal onto an OpenWrt router: no ESP32-C3 or Windows hotspot, no WiFi/SSID created — only the Portal's DNS/NTP is isolated and its WAN access is controlled by MAC.

[![Build openwrt-psportal-jailbreak](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml/badge.svg)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml)
[![Release v0.1.5](https://img.shields.io/badge/release-v0.1.5-blue)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/releases/tag/v0.1.5)

Supports **OpenWrt 24.10.5 (opkg / `.ipk`)** and **25.12.7 (apk / `.apk`)**, with a separate Simplified Chinese language pack `luci-i18n-psportal-jailbreak-zh-cn`. Upstream asset sync history is recorded in [`UPSTREAM.json`](UPSTREAM.json).

---

## 1. Features

### 1.1 Network Isolation and Blocking

**Overall behavior**: assigns DNS/NTP and controls WAN access for the Portal MAC only, creates no WiFi/SSID, and leaves other LAN devices and LuCI untouched. Trigger domains, Sony/DoH domains, direct DoH IPs and custom blocked IPs are pre-populated and editable as needed, and coexist with `luci-app-switch2-block`.

**Defaults and constraints**: disabled on install until a Portal MAC is entered; offers "Block all WAN" (default, prevents OTA after jailbreak) and "Block Sony/DoH only" (allows third-party streaming tools online).

### 1.2 Jailbreak Chain and Readiness Gate

**Overall behavior**: automatically selects the chain matching the firmware version reported by the Portal's update check, or pins a single chain manually. Once ready, the router serves a locally signed update manifest so the Portal considers itself up to date and stops showing update or "no internet connection" prompts.

**Defaults and constraints**: a full Portal reboot requires jailbreaking again; there is no persistent bypass.

### 1.3 Runtime Assets and APK Delivery

**Overall behavior**: ADB keys, TLS leaf certificate/key and Android APKs are supplied by the user and verified for pairing and integrity before installation; none of them are included in public packages. The "Runtime Assets" tab manages them one row per asset under Keys and APKs, combining status, file upload and — for APKs — upstream version notices with online install/update; an APK can be installed online even if no local copy has been uploaded yet. The router periodically checks upstream releases for both PS Portal Console and Vulcan Launcher, verifies the release digest and APK identifiers, backs up the old APK and replaces the router copy, and also installs on the device when the Portal is ready. APKs can also be delivered and installed from LuCI through tmpfs (200 MB limit), never touching router overlay flash.

**Defaults and constraints**: online install/update is always an explicit user action; the backend only notifies and never modifies the upstream jailbreak script. The two independent post-jailbreak auto-install switches for Vulcan Launcher and PS Portal Console both default to off — neither APK is required, and both can be installed at any time after jailbreaking from the "Runtime Assets" tab. Enabling either switch verifies that its configured GitHub upstream release is still valid before saving and before post-root installation; an invalid upstream is refused or skipped, and if no APK has been uploaded it is fetched from the verified upstream.

### 1.4 Wake-to-Target and Share Button

**Overall behavior**: no hardcoded package, no modification of system APKs or component state, and no change to the Portal button's PSN sign-in behavior. On screen wake-up, when the stock Sony home screen appears, the device launches the first candidate from the router's UCI list that is actually installed and launchable. The DualSense Share button returns to Vulcan from foreground apps such as Console, and its listener is restored automatically after a framework soft-restart.

**Configuration**: one "App to open after wake-up" dropdown covers `Disabled (keep stock screen)`, `Auto (Console first, then Vulcan)`, and every third-party APK installed after jailbreaking, shown by its real display name. Installed APKs are queried over ADB automatically on page load; the "Refresh installed APKs" button to the right of the dropdown re-queries at any time, with a busy state during the query, and its availability note ("The refresh button is only available when the Portal host is jailbroken and connected to the router network.") is merged into the setting description.

**Defaults and constraints**: the target is stored in UCI and survives plugin restarts and page reloads; an uninstalled target cannot be saved, and at runtime the device falls back to the stock screen.

### 1.5 Region Code and Channels (Optional)

**Overall behavior**: view status and preview changes read-only before applying manually. Applying makes double-ended SHA256-verified backups, changes only 3 region bytes, runs via the temporary root hook on the next jailbreak, and verifies the result with automatic rollback on failure. Restore is available at any time and is required before official system updates.

**Defaults and constraints**: disabled by default, never triggered automatically.

### 1.6 Local TLS Renewal

**Overall behavior**: after installing and verifying the signing chain once, the router can re-mint the leaf certificate fully offline, automatically or on demand, with backups, key/SAN verification, manifest refresh and automatic rollback — no PC rebuild needed.

### 1.7 Self-Check

**Overall behavior**: read-only checks of DNS, ports, service liveness, firewall policy, coexistence, post-install apps, readiness gate, APK delivery, certificate validity and wake target, adapted to the selected isolation mode, with PASS/FAIL/WARN/INFO output.

**Defaults and constraints**: runs at any time regardless of unsaved form drafts; reflects the currently applied router state.

---

## 2. Network Isolation: Modes and Blocking Rules

### 2.1 Two operating modes (`net_mode`)

| Mode | WAN behavior | Use case |
|---|---|---|
| `block_wan` (default) | Drops all WAN forwarding and IPv6 ICMPv6 by MAC (fw4/nftables or fw3/iptables), keeps LAN communication | Strictest protection: absolutely no OTA after jailbreak |
| `dns_redirect` (90DNS-style bypass) | Blocks only Sony / DoH domains and anti-bypass traffic; other domains pass through to WAN | Needed for third-party streaming tools such as Steam Link, Moonlight or RemoteLight |

### 2.2 Detailed blocking rules ("Detailed Blocking Rules" tab in LuCI)

| Rule category | UCI key | Initial default | Handling |
|---|---|---|---|
| Jailbreak trigger domains | `trigger_domain` | 4 entries: `dwc.dl.playstation.net`, `www.playstation.com`, `telemetry-web.api.playstation.com`, `ca.account.sony.com` | → `spoof_ip` (local answer) |
| Sony / PlayStation blocked domains | `blocked_domain` | 9 entries, including `auth.api.sonyentertainmentnetwork.com`, `gs2.ww.prod.dl.playstation.net.edgesuite.net`, and root suffixes `playstation.net`, `playstation.com`, `sony.com`, `sonyentertainmentnetwork.com` | → `127.0.0.1` (suffix wildcard) |
| Public DoH domains | `doh_domain` | 16 common DoH suffixes (`dns.google`, `cloudflare-dns.com`, `quad9.net`, `doh.pub`, `dns.alidns.com`, etc.) | → `127.0.0.1` (suffix wildcard) |
| Anti-bypass switches | `block_ext_dns` / `block_dot` / `block_ipv6` | all `1` | MAC-based DROP of external port 53, DoT 853, IPv6 ICMPv6 |
| Direct DoH IPs | `doh_ip` | 48 public DoH IPv4/CIDR ranges | MAC-based DROP of TCP/UDP 443 (blocks `https://1.1.1.1/dns-query`) |
| Custom blocked IPs | `block_ip` | empty | MAC-based DROP on all ports (e.g. hardcoded Sony CDN IPs) |

All default lists are explicitly pre-populated in `/etc/config/psportal` and can be edited in the UI; existing configurations are migrated automatically on the first `psportal-setup` run (old `block_domain` becomes `doh_domain`). Rules apply only to the Portal's dedicated DNS channel and `portal_mac`, not to the main `dnsmasq` used by other LAN devices.

### 2.3 Resilience and Boundaries

- **Sony changing domains does not defeat blocking**: `info.json` is served from a locally signed JWT on the router and never fetched from Sony; `blocked_domain` includes root suffix wildcards such as `playstation.net` / `sony.com`, so new subdomains also resolve to `127.0.0.1`; all 4 trigger domains are answered locally and cannot be used as a dynamic delivery channel. Keep those root suffixes — do not reduce them to specific hostnames.
- **`dns_redirect` is still a blacklist model**: it cannot enumerate every DoH endpoint, dynamic Akamai/AWS CDN IP, unlisted update domain, or IP-literal update endpoint in firmware. Direct-IP endpoints must be added via `list block_ip`, and broad CDN ranges should be avoided (measured: `ca.account.sony.com` and `api.steampowered.com` share IP `23.210.216.138`). For "never update", use the default `block_wan`.
- **Streaming scope**: official PS5 streaming and PSN sign-in depend on PlayStation domains and remain unavailable under `dns_redirect`; the mode mainly targets third-party streaming tools.
- **MAC binding**: all firewall rules are keyed on `portal_mac`. If changing the AP, bridging method, or dock Ethernet port changes the MAC, re-check `portal_mac` and rerun `psportal-setup`.

---

## 3. Installation and Deployment

### 3.1 Download the release package

Get the platform zip from [Releases](https://github.com/xbcyl813/openwrt-psportal-jailbreak/releases):

- `openwrt-psportal-jailbreak-24.10.5-ipk.zip`
- `openwrt-psportal-jailbreak-25.12.7-apk.zip`

Each zip contains the main package, the Chinese language package, `SHA256SUMS`, `INSTALL.txt`, `psportal-deps`, and `install.sh`.

### 3.2 Dependencies and installation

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

### 3.3 Provide private assets (not included in public releases)

The public package **does not contain private keys or Android APKs**: `adbkey`, `leaf_key.pem`, `vulcan-launcher.apk`, and optionally `psportal-console.apk`. It includes `server.pem` (certificates only, no private key) and `adbkey.pub`, with `adbPubKey` already injected into both chains' payloads.

Place the private files in a router directory (e.g. `/tmp/psportal-assets`) and run:

```sh
/usr/bin/psportal-assets --dir /tmp/psportal-assets
```

You can also upload them in chunks from the LuCI page. `psportal-assets` verifies the `adbkey`/`adbkey.pub` pair, the `server.pem`/`leaf_key.pem` pair, and APK integrity before writing anything, then injects `adbPubKey` and refreshes `manifest.sha256`.

### 3.4 Configure and enable

```sh
psportal-setup --mac XX:XX:XX:XX:XX:XX
# Optional: --spoof-ip IP --portal-ip IP --fw-mode nftables_d|firewall_user \
#           --net-mode block_wan|dns_redirect [--no-block-wan]
psportal-check
```

Use the Wi-Fi MAC when the Portal connects over Wi-Fi, or the base Ethernet MAC when using the dock's wired connection. The same can be done from the LuCI page.

### 3.5 Trigger on the PS Portal

Open **Settings → System → Software Update → View Details → Jailbreak**. After success, install Vulcan Launcher and/or PS Portal Console from the "Runtime Assets" tab as needed, or enable the corresponding optional post-jailbreak auto-install switch on the main page (requires a valid upstream source); in Console, press the DualSense **Share** button (small button to the left of the PS button) to return to Vulcan Launcher.

---

## 4. UI and Configuration

### 4.1 LuCI main page

Enable switch, Portal MAC, LAN / dedicated DNS / Portal IP, network isolation mode, `block_wan` (block the PS Portal's WAN access via firewall), `fw_mode` (fw4 firewall rule write method), optional post-jailbreak auto-install (both off by default; upstream source verified when enabled), wake-to-target app (single dropdown: disabled / auto / installed app names, with the "Refresh installed APKs" button to its right; ADB is queried automatically on page load and re-queried when clicked, with a busy state and the availability note merged into the setting description), 4 key runtime asset checks and readiness details in the environment status (`ADB: Ready | Launcher: Installed | Console: Installed | HOME: Active | Hotkey: Active`), APK delivery and a self-test that runs at any time regardless of unsaved form drafts.

### 4.2 "Detailed Blocking Rules" tab

All domain/IP lists and anti-bypass switches from the section above, automatically greyed out according to `net_mode` with an indication of the active scope.

### 4.3 "Region Code & Channels (Optional)" tab

The default-off `region_uc4` switch and status/preview/apply/restore tools, described below.

### 4.4 "TLS Certificate Renewal" tab

Auto-renew switch and threshold, signing chain installation and manual renewal tools, described below.

### 4.5 "Runtime Assets" tab

Summarizes only the 4 required key assets (`Installed keys 4/4`; APKs are optional post-jailbreak installs) and manually refreshes asset and upstream status. Key assets have 4 rows (ADB private/public key, TLS leaf key/certificate chain) with status and upload; APK assets have 2 rows (Vulcan Launcher, Portal Console) combining status, upstream version notice, upload and online install/update, with direct online install even when no local copy has been uploaded and a disabled "Update" button once up to date. Files are installed with correct permissions and the payload public key is refreshed automatically.

### 4.6 Key UCI options (`/etc/config/psportal`)

- Basics: `enabled`, `portal_mac`, `lan_ip`, `spoof_ip`, `portal_ip`
- Isolation policy: `net_mode`, `block_wan`, `fw_mode`, `block_ext_dns`, `block_dot`, `block_ipv6`
- Rule lists: `trigger_domain`, `blocked_domain`, `doh_domain`, `doh_ip`, `block_ip`
- Chain and assets: `auto_chain`, `www`, `www_legacy`, `jwt`, `cert`, `key`, `adb_key`, `state_dir`, `apk`, `gate_on_ready`
- Certificate renewal: `cert_auto_renew` (default `1`), `cert_renew_days` (default `30`), `cert_chain` (default `/etc/psportal/certs/emudhra_chain.pem`)
- Post-processing: `auto_install_launcher` / `auto_install_console` (both default `0`, optional; upstream source verified when enabled), `launcher_component`, `console_apk`, `console_package`, `console_activity`, `console_update_check` / `vulcan_update_check` (both default `1`, check/notify only), `console_update_interval` (hours, default `12`), `console_update_repo` (default `Axixi2233/psportal-console`), `vulcan_update_repo` (default `krishnanunnir/vulcan-launcher`), `wake_target_enable` (default `1`), `wake_target` (default `auto`; `console` / `vulcan` / `custom`), `wake_custom_activity` (chosen app's `package/Activity`, written automatically by the single dropdown; legacy `console` / `vulcan` values remain supported in UCI)
- Region code (default `0`): `region_uc4`, `region_backup_dir` (default `/etc/psportal/region-backup`)

Example of adding a hardcoded Sony CDN IP (query the current official resolution using the main LAN DNS, add as needed, then rerun `psportal-setup`):

```sh
nslookup dwc.dl.playstation.net 192.168.10.1
uci add_list psportal.global.block_ip='<official IP or CIDR>'
uci commit psportal && psportal-setup
```

---

## 5. Region Code and 5GHz Channels (Optional, Manual)

### 5.1 Region identifier and prerequisites

The Japanese PS Portal's Wi-Fi country code is determined by the 3-byte region identifier at offset `0x43–0x45` of `/mnt/vendor/persist/.sn.bin` (`JPN → JP`, restricting channels to 36–48/DFS). Changing it to `UC4 → US` per the community dictionary enables channels 149–165 used in mainland China; a reboot is required. This feature is **experimental, disabled by default, and never triggered automatically**.

### 5.2 Apply and restore steps

1. Enable `region_uc4` in the LuCI "Region Code & Channels (Optional)" tab and save. This only unlocks the manual buttons; it does not touch the device.
2. Click "View Status" or "Preview Changes" for a read-only check.
3. Click "Apply UC4 Change" and confirm to run `psportal-region --apply`: verify the target device → three-state idempotency check (skip if already `UC4`, refuse unknown values) → double-ended SHA256-verified backups → stage a fixed root task allowed to modify only `0x43–0x45` and temporarily enable the jailbreak page. Tap "Jailbreak" once on the Portal (or reboot to trigger it automatically); the built-in `rc.sh` root hook executes the task and deletes itself. The page/command then automatically verifies "only 3 bytes changed, other 125 bytes intact" and restores the readiness gate; the root task rolls back automatically on failure.
4. Restore at any time with "Restore Original JPN" or `psportal-region --restore` (also executed via the root hook on the next jailbreak). **Always restore `JPN` before an official system update.** `--cancel` discards a staged task, and `--finish` manually triggers verification and cleanup.

### 5.3 Persistence, permissions and risks

`.sn.bin` resides on the persist partition (`/dev/block/mmcblk0p38` → `/mnt/vendor/persist`), so the change persists across normal reboots and power cycles; nevertheless, restore `JPN` before official system upgrades or a factory reset. LuCI buttons invoke `psportal-region` through an rpcd ACL allowlist — no manual injection or root shell is needed. `psportal-check` only prints the region state as `[INFO]` and does not affect the `PASS/FAIL` count.

Risks: warranty, regional regulations and PSN account implications, and reliance on the current jailbreak's ADB channel. A zero-risk alternative is fixing the main router's 5GHz channel to 36/40/44/48.

---

## 6. TLS Certificate and Local Renewal

### 6.1 Certificate chain and expiry impact

`server.pem` is a 365-day P-256 leaf (`CN=dwc.dl.playstation.net`, 9 SANs) signed by the publicly disclosed eMudhra `EM OV TLS CA - G3C` intermediate from mitmproxy v12.3.1, chaining up to the `emSign Root TLS CA - G3` trusted by the PS Portal. **A self-signed certificate cannot replace it.** When the leaf expires, the Portal WebView fails with `ERR_CERT_DATE_INVALID` and the jailbreak page stops loading.

### 6.2 Install the signing chain once

In LuCI "TLS Certificate Renewal", click "Install Signing Chain", or run `psportal-cert --install-chain`. It fetches the chain from mitmproxy v12.3.1, verifies SHA-256 (`69df0127…c475c7dce9d`), and caches it with its CA private key at `/etc/psportal/certs/emudhra_chain.pem` (0600). Use `--chain <local-file>` for offline import. The signing chain is **never committed to the public repository**.

### 6.3 Automatic renewal

With `cert_auto_renew=1`, `psportal-cert --watch` checks every 6 hours and regenerates the leaf offline when remaining days ≤ `cert_renew_days` (default 30).

### 6.4 Manual renewal

Click "Renew Certificate Now" in LuCI (with confirmation) or run `psportal-cert --renew --force`; plain `psportal-cert --renew` only acts when near expiry. The previous cert/key pair is backed up to `/etc/psportal/cert-backup/<timestamp>/`, the new leaf is verified for key pairing, all 9 SANs and validity, `manifest.sha256` is refreshed and the service is restarted; any failure rolls back automatically.

### 6.5 Status

`psportal-cert --status` or the `[INFO]` section of `psportal-check` shows remaining days, chain verification and watcher status; a `[WARN]` is printed when remaining days ≤ threshold (without affecting `PASS/FAIL`).

---

## 7. Network Topology

### 7.1 Traffic and isolation paths

```mermaid
flowchart LR
    Portal["PS Portal<br/>(this MAC only)"] -->|DHCP option 6/42| DNS["spoof_ip<br/>pspp_server.py<br/>DNS 53 / NTP 123<br/>HTTP 80 / HTTPS 443"]
    Portal -->|other LAN traffic| LAN["br-lan"]
    Portal -.->|block_wan: MAC-level DROP<br/>dns_redirect: Sony domains only| WAN["WAN / Internet"]
    LAN --> Other["other LAN devices<br/>main dnsmasq / LuCI unaffected"]
    DNS -.->|ADB :5555 after temporary root| Portal
```

---

## 8. Common Commands

### 8.1 Command reference

| Command | Purpose |
|---|---|
| `psportal-setup [--mac ...] [--net-mode ...]` | Configure alias IP, DHCP tag, service narrowing and chosen isolation policy, then enable the service |
| `psportal-teardown` | Remove the above network/firewall configuration and disable the service |
| `psportal-assets --dir DIR` | Verify and install private keys/APKs, inject the public key, refresh the manifest |
| `psportal-status --once\|--watch\|--json` | L0–L3 readiness evaluation; writes `/tmp/psportal/portal_state.json` |
| `psportal-postroot --watch` | Wait for temporary root and auto-install enabled apps over ADB (requires a valid upstream source; both off by default) |
| `psportal-sharekey-guard` | Router-side keepalive for the device-side Share button and wake-to-target listeners, syncing candidate targets from UCI |
| `psportal-wake-apps` | Enumerates every third-party APK, launcher component and real display name installed on the Portal over ADB (reads `<application android:label>` / launcher activity label from binary `AndroidManifest.xml`, resolving resource references via `resources.arsc`, cached; JSON for the single LuCI dropdown) |
| `psportal-deliver-apk --ip IP --size N < app.apk` | Deliver and install an APK over stdin (`--token` prints the local token) |
| `psportal-region --status\|--dry-run\|--apply\|--restore\|--finish\|--cancel` | Optional region tool (default off; `--apply` requires `region_uc4=1`; apply/restore run via the bundled root hook on the next jailbreak) |
| `psportal-cert --status\|--install-chain\|--renew\|--auto\|--watch` | Local TLS leaf status, signing chain cache, manual/auto renewal and 6h watcher |
| `psportal-apk-update --app console\|vulcan\|all --status\|--check\|--verify-source\|--apply\|--watch` | Console / Vulcan upstream release tracking (notify only); `--verify-source` checks whether the configured upstream release is still valid (used by auto-install switches); `--apply` verifies the release SHA-256 digest and APK identifiers, backs up and replaces the router APK, and installs on the device when ready (`psportal-console-update` remains a Console compatibility wrapper) |
| `psportal-check` | Mode-aware self-check; returns non-zero on failure |
| `logread -f` / `tail -f /tmp/psportal/access.log` | Live system log and access log |

---

## 9. Building

### 9.1 GitHub Actions (automatic on release)

Publishing a Release or dispatching the workflow with `release_tag` builds the `24.10.5/ipk` and `25.12.7/apk` matrix with SDK caching, runs `check-psportal-ci.py deps` and `zip` gates, and attaches two platform zips to the Release (without overwriting hand-written release notes).

### 9.2 Local Docker

Requires image `openwrt-sdk-builder:latest` and named volume `pspp-openwrt-sdks`; run `bash build.sh` (add `--sync` to sync upstream assets first).

### 9.3 CI gates and directory layout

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

## 10. Notes

### 10.1 Temporary root lives in memory only

After a full PS Portal reboot, `TCP:5555` and root access disappear and Settings → Software Update → View Details → Jailbreak must be run again; framework soft-restarts automatically restore Share button listening and wake-to-target redirection via `psportal-sharekey-guard`.

### 10.2 Configure before enabling

The service refuses to start without a valid `portal_mac`; `postinst` also disables the service by default.

### 10.3 opkg full-package upgrades

`prerm` resets `enabled` and removes the `br-lan` alias. Back up `/etc/config/psportal` beforehand, restore it afterwards, and rerun `psportal-setup`.

### 10.4 Router clock and certificate validity

Certificate validation requires a correct system time; an unsynchronized clock breaks TLS verification. The leaf is valid for 365 days (currently until 2027-12-24 GMT). Install the signing chain and enable auto-renew at least 30 days ahead; `server.pem` and `leaf_key.pem` must remain a matching pair.

### 10.5 Wake target is independent of the app list refresh

The chosen wake target is persisted in UCI and survives plugin restarts and page reloads without requiring a list refresh. If that APK is later uninstalled on the Portal, the device-side daemon skips it and keeps the stock screen — refresh the list and pick an installed app instead.

### 10.6 Scope of use

This project is intended only for personally owned devices and technical research; comply with local laws and regulations and Sony's terms.

---

## 11. Acknowledgements

### 11.1 Upstream and reference projects

- [Sy1ens/qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) — original ESP32-C3 / Windows hotspot jailbreak chain
- [Axixi2233/psportal-console](https://github.com/Axixi2233/psportal-console) — PS Portal Console
- [xbcyl813/openwrt-nx2-zeldanotes](https://github.com/xbcyl813/openwrt-nx2-zeldanotes) — reference for online builds and dependency auto-healing
