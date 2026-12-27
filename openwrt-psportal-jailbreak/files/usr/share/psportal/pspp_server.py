#!/usr/bin/env python3
r"""
pspp_server.py — OpenWrt port of the psportal-root ESP32-C3 fake-network appliance.

One process provides everything the PS Portal sees while joining the isolated
AP (default 192.168.4.1/24):
  UDP :53   DNS   — --dns-mode all (A -> --gw) | selective | redirect (90DNS)
  UDP :123  SNTP  — stratum-2 reply with real router time
  TCP :80   HTTP  — Host + path dispatcher (mirrors main/http_server.c)
  TCP :443  HTTPS — same dispatcher, trusted leaf -> eMudhra -> emSign root

The Portal-side exploit chain (V8 / WASM-ROP / GPU / RootAdb DEX) is served
verbatim from --www; only the network front-end moved from ESP-IDF to Linux.

OpenWrt differences from 7_3_0_WIP/pspp_server.py:
  * all asset / state paths are CLI options (router has no project tree)
  * explicit --bind / --dns-bind (bind only to the isolated AP interface IP)
  * --all reproduces the ESP32 closed-AP DNS behaviour; selective mode also
    intercepts telemetry / SSO / captive-portal hosts covered by the leaf SANs;
    redirect mode (90DNS) keeps trigger hosts on --gw, blocks the remaining
    PlayStation / Sony hosts to 127.0.0.1 and passes all other domains through
  * /launcher.apk optional file serving (replaces apk_store.c flash partition)
  * larger listen backlog and clean SIGTERM handling for procd
  * state/logs under --state-dir (defaults to /tmp/pspp, tmpfs)
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import http.server
import json
import os
import re
import secrets
import signal
import socket
import socketserver
import ssl
import struct
import subprocess
import sys
import threading
import time
from urllib.parse import parse_qs, urlparse

PROBE_HOSTS = {
    "connectivitycheck.gstatic.com",
    "connectivitycheck.android.com",
    "connectivitycheck.gstatic.cn",
    "clients3.google.com",
    "connect.rom.miui.com",
    "connectivitycheck.platform.hicloud.com",
}
SAN_HOSTS = {
    "dwc.dl.playstation.net",
    "www.playstation.com",
    "telemetry-web.api.playstation.com",
    "ca.account.sony.com",
    "connectivitycheck.gstatic.com",
    "www.google.com",
    "play.googleapis.com",
    # Domestic Captive Portal probes (matching the validated ESP32-S3 firmware)
    "connect.rom.miui.com",
    "connectivitycheck.platform.hicloud.com",
}
# Four PlayStation / Sony trigger hosts redirected to --gw (spoof_ip).
# Configurable via --trigger-domain (UCI list trigger_domain); this set is the
# fallback when no trigger domains are configured.
DEFAULT_TRIGGER_HOSTS = frozenset({
    "dwc.dl.playstation.net",
    "www.playstation.com",
    "telemetry-web.api.playstation.com",
    "ca.account.sony.com",
})
# Built-in captive-portal / connectivity probes (TLS leaf SANs) that must
# always resolve to --gw so the Portal believes it is online; not user-editable.
INTERCEPT_HOSTS = SAN_HOSTS | PROBE_HOSTS
# Fallback 90DNS-style block suffixes when --block-domain is not supplied:
# every PlayStation / Sony endpoint other than the trigger hosts is sent to
# 127.0.0.1 so the Portal cannot fetch an official firmware manifest/PUP, while
# unrelated domains pass through to the WAN (for third-party streaming tools).
# In the OpenWrt package, UCI lists blocked_domain + doh_domain are passed in.
BLOCK_SUFFIXES = (
    "playstation.net",
    "playstation.com",
    "sony.com",
    "sonyentertainmentnetwork.com",
    "playstation.net.edgesuite.net",
    "playstation.com.edgesuite.net",
    "playstation.net.akamaized.net",
)
BLOCK_IP = "127.0.0.1"
CHEAP_PATHS = {"/_beacon", "/_hb", "/_report", "/favicon.ico"}
ASSET_SUFFIXES = (".js", ".css", ".json", ".wasm", ".png", ".webp", ".svg", ".txt")
TELEMETRY_OK = b'{"status":"OK"}'
SSO_REFUSED = (b'{"error":"invalid_grant","error_description":"Invalid refresh '
               b'token","error_code":4159,"error_uri":"https://auth.api.'
               b'sonyentertainmentnetwork.com/openapi/docs"}')

PAGE_FILES = {
    "/":                      ("index.html",          "text/html; charset=utf-8"),
    "/v8prim.js":             ("v8prim.js",           "application/javascript; charset=utf-8"),
    "/root_adb_payload.js":   ("root_adb_payload.js", "application/javascript; charset=utf-8"),
    "/root_adb.js":           ("root_adb.js",         "application/javascript; charset=utf-8"),
    "/root_ui.js":            ("root_ui.js",          "application/javascript; charset=utf-8"),
}
# PSDevWiki "Update checks": the update manifest URL path identifies the
# firmware generation before any exploit page is opened, so we can serve the
# matching exploit chain automatically without touching UCI between devices.
FW_PRODUCT_IDS = {
    "SPbj9DUvXRwi1qEIL4CYeTN2u5s0Amn7": "legacy",   # < 5.0.0
    "93rM7fmPV1EsxjyZBXguAQ0nONHDbiLJ": "legacy",   # 5.0.0 / 5.1.0
    "M1zrjgm2VFNiAdesQ9RJWXY5ILZkhE0o": "fw73",     # >= 6.0.0
    "KocLA7e43tqn05x2EwHzRpd8UbJrk1mu": "fw73",     # 6.0.0 BETA
}
NTP_EPOCH_1900 = 2208988800
# Status cache written by psportal-status --watch. If it goes stale, never
# gate the exploit page (fail open so a rebooted Portal can re-jailbreak).
GATE_MAX_AGE = 30
READY_PAGE = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PS Portal Ready</title>
<style>body{margin:0;padding:28px;background:#0f172a;color:#e2e8f0;font:15px/1.7 system-ui,sans-serif}
.card{max-width:520px;margin:0 auto;padding:22px 26px;background:#1e293b;border:1px solid #334155;border-radius:12px}
h1{margin:0 0 10px;font-size:20px;color:#4ade80}
code{background:#0f172a;padding:2px 6px;border-radius:4px}
.muted{color:#94a3b8;font-size:13px}</style></head><body><div class="card">
<h1>PS Portal 已就绪</h1>
<p>本机（<code>{{CLIENT}}</code>）在当前开机周期内已完成越狱：Vulcan Launcher 与 PS Portal Console 已安装，HOME 角色与控制台快捷键已配置，ADB 5555 已授权。</p>
<ul><li>按 <b>音量 + / 音量 -</b> 呼出 PS Portal 控制台</li>
<li>按 <b>Share</b> 返回 Vulcan 启动器</li></ul>
<p class="muted">本页由路由器本地生成，不连接索尼服务器，不触发固件更新，也不重复执行漏洞链。<br/>
Portal 完全重启后临时 root 与 ADB 会复位，届时会自动恢复越狱引导页。</p>
</div></body></html>""".encode("utf-8")


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


# ---------------------------------------------------------------- DNS :53 --
def dns_qname_qtype(pkt: bytes):
    i = 12
    labels = []
    while i < len(pkt):
        length = pkt[i]
        if length == 0:
            i += 1
            break
        if length & 0xC0:
            return None, -1
        if i + 1 + length > len(pkt):
            return None, -1
        labels.append(pkt[i + 1:i + 1 + length].decode(errors="replace").lower())
        i += 1 + length
    if i + 4 > len(pkt):
        return None, -1
    return ".".join(labels), (pkt[i] << 8) | pkt[i + 1]


def dns_reply(pkt: bytes, gw_bytes: bytes):
    name, qt = dns_qname_qtype(pkt)
    if name is None:
        return None, None
    resp = bytearray()
    resp += pkt[:2]                                  # ID
    resp += bytes([(pkt[2] & 0x01) | 0x80, 0x80])    # QR + RD echo + RA, NOERROR
    resp += b"\x00\x01"                              # QDCOUNT
    answers = 1 if qt == 1 else 0
    resp += bytes([0, answers, 0, 0, 0, 0])
    i = 12
    while i < len(pkt) and pkt[i] != 0:
        i += 1 + pkt[i]
    qend = i + 5                                     # end of question (name + QTYPE/QCLASS)
    if qend > len(pkt):
        return None, name
    resp += pkt[12:qend]
    if answers:
        resp += b"\xc0\x0c"                          # name ptr -> question
        resp += b"\x00\x01\x00\x01"                  # A IN
        resp += b"\x00\x00\x01\x2c"                  # TTL 300
        resp += b"\x00\x04" + gw_bytes
    return bytes(resp), name


def os_resolve(pkt: bytes, name: str | None):
    """Answer via the OS resolver (used in selective mode for non-target hosts)."""
    name, qt = dns_qname_qtype(pkt)
    if name is None or name.endswith((".local", ".mshome.net", ".in-addr.arpa")):
        resp = bytearray(pkt[:2])
        resp += bytes([(pkt[2] & 0x01) | 0x80, 0x83])  # NXDOMAIN
        resp += b"\x00\x01\x00\x00\x00\x00\x00\x00"
        i = 12
        while i < len(pkt) and pkt[i] != 0:
            i += 1 + pkt[i]
        resp += pkt[12:i + 5]
        return bytes(resp)

    addrs = []
    fam = socket.AF_INET if qt == 1 else socket.AF_INET6 if qt == 28 else 0
    if fam:
        try:
            for r in socket.getaddrinfo(name, None, fam, socket.SOCK_STREAM):
                addrs.append(r[4][0])
        except Exception:
            pass
    addrs = list(dict.fromkeys(addrs))[:4]

    resp = bytearray()
    resp += pkt[:2]
    resp += bytes([(pkt[2] & 0x01) | 0x80, 0x80 if addrs else 0x83])
    resp += b"\x00\x01"
    resp += bytes([0, len(addrs), 0, 0, 0, 0])
    i = 12
    while i < len(pkt) and pkt[i] != 0:
        i += 1 + pkt[i]
    resp += pkt[12:i + 5]
    for a in addrs:
        resp += b"\xc0\x0c"
        if qt == 1:
            resp += b"\x00\x01\x00\x01\x00\x00\x01\x2c\x00\x04"
            resp += socket.inet_aton(a)
        else:
            resp += b"\x00\x1c\x00\x01\x00\x00\x01\x2c\x00\x10"
            resp += socket.inet_pton(socket.AF_INET6, a)
    return bytes(resp)


def classify_dns_name(name: str | None, dns_mode: str,
                      extra_blocks: tuple[str, ...] = (),
                      trigger_hosts: tuple[str, ...] = ()) -> str:
    """Classify a DNS name into 'trigger', 'block' or 'pass'."""
    if name is None:
        return "pass"
    if dns_mode == "all":
        return "trigger"
    triggers = INTERCEPT_HOSTS | (set(trigger_hosts) if trigger_hosts else DEFAULT_TRIGGER_HOSTS)
    hit_trigger = any(name == h or name.endswith("." + h) for h in triggers)
    if hit_trigger:
        return "trigger"
    if dns_mode == "redirect":
        suffixes = tuple(extra_blocks) if extra_blocks else BLOCK_SUFFIXES
        if any(name == s or name.endswith("." + s) for s in suffixes if s):
            return "block"
    return "pass"


def run_dns(bind_ip: str, gw_ip: str, redirect_all: bool,
            dns_mode: str = "all", extra_blocks: tuple[str, ...] = (),
            trigger_hosts: tuple[str, ...] = ()) -> None:
    if redirect_all:
        dns_mode = "all"
    gw = socket.inet_aton(gw_ip)
    block_ip = socket.inet_aton(BLOCK_IP)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind((bind_ip, 53))
    log(f"DNS  {bind_ip}:53 mode={dns_mode} -> {gw_ip} "
        f"(90DNS block={BLOCK_IP}, triggers={len(trigger_hosts)}, blocks={len(extra_blocks)})")
    while True:
        try:
            pkt, peer = s.recvfrom(512)
        except OSError:
            continue
        name, _ = dns_qname_qtype(pkt)
        action = classify_dns_name(name, dns_mode, extra_blocks, trigger_hosts)
        if action in ("trigger", "block"):
            target = gw if action == "trigger" else block_ip
            resp, _ = dns_reply(pkt, target)
            if resp:
                s.sendto(resp, peer)
                tag = "trigger" if action == "trigger" else "90DNS block"
                log(f"DNS  {name or '?'} -> {gw_ip if action == 'trigger' else BLOCK_IP} "
                    f"({tag}, {peer[0]})")
            continue
        try:
            resp = os_resolve(pkt, name)
            if resp:
                s.sendto(resp, peer)
                log(f"DNS  pass {name or '?'} ({peer[0]})")
        except Exception:
            continue


# ---------------------------------------------------------------- NTP :123 -
def run_ntp(bind_ip: str, cert_mtime: float = 0.0) -> None:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind((bind_ip, 123))
    log(f"NTP  {bind_ip}:123 real-time SNTP (floor={int(cert_mtime) or 'none'})")
    while True:
        try:
            req, peer = s.recvfrom(512)
        except OSError:
            continue
        if len(req) < 48 or (req[0] & 0x07) != 3:
            continue
        # If the router boots before NTP has synced its own clock, answering
        # with an old system time would make our recently-issued TLS leaf look
        # "not yet valid" to Chromium 109 (ERR_CERT_NOT_YET_VALID). Never
        # answer earlier than the certificate's issue time (file mtime).
        now = int(max(time.time(), cert_mtime)) + NTP_EPOCH_1900
        resp = bytearray(48)
        resp[0] = 0x24          # LI=0 VN=4 mode=4
        resp[1] = 2             # stratum 2
        resp[2] = req[2]
        resp[3] = 0xDA
        struct.pack_into(">I", resp, 8, 100)
        struct.pack_into(">I", resp, 16, now)
        resp[32:36] = req[40:44]
        struct.pack_into(">I", resp, 36, now)
        struct.pack_into(">I", resp, 40, now)
        s.sendto(bytes(resp), peer)
        log(f"NTP  reply -> {peer[0]}")


# ------------------------------------------------------------- HTTP/HTTPS --
def make_handler(www_dir: str, jwt_bytes: bytes, gw_ip: str,
                 state_dir: str, apk_path: str | None, signin: str = "page",
                 www_legacy: str | None = None, chain_mode: str = "auto",
                 jwt_fw73: bytes | None = None, gate_on_ready: bool = False,
                 status_file: str | None = None):
    auto_chain = (chain_mode == "auto" and bool(www_legacy)
                  and os.path.isfile(os.path.join(www_legacy, "index.html")))
    chain_dirs = {"fw73": www_dir}
    if auto_chain:
        chain_dirs["legacy"] = www_legacy
    client_chains: dict[str, str] = {}
    chain_lock = threading.Lock()

    class H(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _www_for(self) -> str:
            if not auto_chain:
                return www_dir
            with chain_lock:
                chain = client_chains.get(self.client_address[0])
            return chain_dirs.get(chain, www_dir)

        def _host(self) -> str:
            h = self.headers.get("Host", "").lower().rstrip(".")
            if h.startswith("["):
                return h.split("]")[0][1:]
            return h.split(":")[0]

        def _path(self) -> str:
            p = self.path.split("?")[0].split("#")[0]
            return p or "/"

        def _send(self, code: int, body: bytes = b"", ctype: str | None = None,
                  extra_headers: dict[str, str] | None = None) -> None:
            self.send_response(code)
            if ctype:
                self.send_header("Content-Type", ctype)
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store, max-age=0")
            self.end_headers()
            if self.command != "HEAD" and body:
                self.wfile.write(body)

        def _cors(self) -> dict[str, str]:
            return {
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "POST, OPTIONS",
                "Access-Control-Allow-Headers": "X-PSPP-Token, Content-Type",
            }

        def _reply_json(self, code: int, obj: dict) -> None:
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self._send(code, body, "application/json; charset=utf-8", self._cors())

        def _deliver_token(self) -> str:
            """Shared secret with the local LuCI page (tmpfs only, root readable)."""
            path = os.path.join(state_dir, "deliver_token")
            try:
                if os.path.isfile(path):
                    tok = open(path, "r").read().strip()
                    if len(tok) >= 32:
                        return tok
            except OSError:
                pass
            tok = secrets.token_hex(24)
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            try:
                os.write(fd, tok.encode())
            finally:
                os.close(fd)
            return tok

        def _ready_portal_ip(self) -> str | None:
            """Current rooted Portal IP from live psportal-status (30s freshness)."""
            if not status_file:
                return None
            try:
                if time.time() - os.path.getmtime(status_file) > GATE_MAX_AGE:
                    return None
                with open(status_file, "r") as f:
                    st = json.load(f)
                if not st.get("ready"):
                    return None
                ip = st.get("ip")
                return ip if isinstance(ip, str) and re.fullmatch(r"[0-9.]+", ip) else None
            except (OSError, ValueError, TypeError):
                return None

        def _handle_apk_deliver(self) -> None:
            """Stream an APK from the LuCI page straight to the rooted Portal.

            The APK is never stored on the router's overlay flash: it goes
            through a tmpfs staging file owned by psportal-deliver-apk and is
            deleted as soon as adb push + pm install finish.
            """
            if self.command == "OPTIONS":
                self._send(204, extra_headers=self._cors())
                return
            if self.command != "POST":
                self._reply_json(405, {"ok": False, "error": "POST required"})
                return
            supplied = self.headers.get("X-PSPP-Token", "")
            if not hmac.compare_digest(supplied, self._deliver_token()):
                log("    -> APK deliver rejected: bad token")
                self._reply_json(403, {"ok": False, "error": "invalid delivery token"})
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                size = 0
            if size <= 4 or size > 200 * 1024 * 1024:
                self._reply_json(400, {"ok": False, "error": "invalid APK size"})
                return
            ip = self._ready_portal_ip()
            if not ip:
                log("    -> APK deliver rejected: Portal not ready")
                self._reply_json(503, {"ok": False,
                                       "error": "Portal not ready; jailbreak first"})
                return
            magic = self.rfile.read(4)
            if magic != b"PK\x03\x04":
                self._reply_json(400, {"ok": False, "error": "not an APK/ZIP file"})
                return
            log(f"    -> APK deliver to {ip}:5555 ({size}B), streaming from {self.client_address[0]}")
            proc = subprocess.Popen(
                ["/usr/bin/psportal-deliver-apk", "--ip", ip, "--size", str(size)],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            remaining = size - 4
            try:
                assert proc.stdin is not None
                proc.stdin.write(magic)
                while remaining > 0:
                    chunk = self.rfile.read(min(65536, remaining))
                    if not chunk:
                        break
                    proc.stdin.write(chunk)
                    remaining -= len(chunk)
                proc.stdin.close()
                # Python 3.11 communicate() flushes proc.stdin; detach it first.
                proc.stdin = None
                out, err = proc.communicate(timeout=240)
            except (BrokenPipeError, OSError, subprocess.TimeoutExpired) as e:
                proc.kill()
                proc.communicate()
                log(f"    -> APK deliver stream error: {e}")
                self._reply_json(502, {"ok": False, "error": f"delivery stream failed: {e}"})
                return
            try:
                body = json.loads(out.decode("utf-8"))
            except ValueError:
                body = {"ok": False, "error": (err or out).decode("utf-8", "replace")[-600:]}
            log(f"    -> APK deliver {'OK' if body.get('ok') else 'FAILED'} "
                f"{size}B to {ip}: {str(body.get('error') or body.get('install_output') or '')[:200]}")
            self._reply_json(200 if body.get("ok") else 502, body)

        def _drain(self) -> None:
            try:
                n = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return
            while n > 0:
                chunk = self.rfile.read(min(n, 4096))
                if not chunk:
                    break
                n -= len(chunk)

        def _append_state(self, name: str, data: bytes) -> None:
            try:
                with open(os.path.join(state_dir, name), "ab") as f:
                    f.write(data)
            except OSError:
                pass

        def _is_ready(self) -> bool:
            """Live jailbreak state from psportal-status, keyed by client IP."""
            if not gate_on_ready or not status_file:
                return False
            try:
                if time.time() - os.path.getmtime(status_file) > GATE_MAX_AGE:
                    return False
                with open(status_file, "r") as f:
                    st = json.load(f)
                if not st.get("ready"):
                    return False
                ip = st.get("ip")
                return (not ip) or ip == self.client_address[0]
            except (OSError, ValueError, TypeError):
                return False

        def _serve_ready(self) -> None:
            log(f"    -> already jailbroken; serving local ready page for {self.client_address[0]}")
            body = READY_PAGE.replace(b"{{CLIENT}}", self.client_address[0].encode("ascii", "ignore"))
            self._send(200, body, "text/html; charset=utf-8")

        def _bust_html(self, data: bytes, cur_www: str) -> bytes:
            """Rewrite script ?v= to content hashes (same scheme as upstream
            tools/make_web_content.py) so the WebView can never mix a cached
            root_adb.js with a different root_adb_payload.js."""
            hashes = {}
            for fn, _ctype in PAGE_FILES.values():
                if fn.endswith(".js"):
                    try:
                        with open(os.path.join(cur_www, fn), "rb") as f:
                            hashes["/" + fn] = hashlib.sha256(f.read()).hexdigest()[:12]
                    except OSError:
                        pass

            def repl(m):
                path = m.group(2).decode("ascii", "ignore")
                h = hashes.get(path)
                if h is None:
                    return m.group(0)
                return m.group(1) + m.group(2) + b"?v=" + h.encode("ascii") + m.group(1)

            return re.sub(rb'(["\'])(/[^"\']*?\.js)(?:\?[^"\']*)?\1', repl, data)

        def _serve_page(self, entry) -> None:
            cur_www = self._www_for()
            fpath = os.path.join(cur_www, entry[0])
            if not os.path.isfile(fpath):
                self._send(404)
                return
            data = open(fpath, "rb").read()
            if entry[0] == "index.html":
                data = data.replace(b"{{CLIENT}}", self.client_address[0].encode())
                data = self._bust_html(data, cur_www)
            elif entry[0].endswith(".js") and gw_ip != "192.168.4.1":
                # The validated fw73/6.0.0 chain hardcodes the ESP32 AP gateway
                # (192.168.4.1) for /launcher.apk and /rb exfil. Rewrite at
                # serve time so disk assets stay byte-identical to upstream.
                n = data.count(b"192.168.4.1")
                if n:
                    data = data.replace(b"192.168.4.1", gw_ip.encode("ascii"))
                    log(f"    -> rewrote {n} gateway URL(s) to {gw_ip}")
            log(f"    -> page {entry[0]} ({len(data)}B)")
            self._send(200, data, entry[1])

        def _dispatch(self) -> None:
            host, path = self._host(), self._path()
            log(f"HTTP {self.client_address[0]} {self.command} {host}{path}")
            self._append_state("access.log", (
                f"{time.strftime('%H:%M:%S')} {self.client_address[0]} "
                f"{self.command} {host}{self.path}\n").encode())

            # Local LuCI -> Portal APK delivery (no APK kept on router flash)
            if path == "/_install_apk":
                self._handle_apk_deliver()
                return

            # Debug / exfil endpoints used by the WIP root_adb.js
            if path == "/cmd":
                if self.command == "GET":
                    cmd = ""
                    cmd_file = os.path.join(state_dir, "cmd_queue.txt")
                    try:
                        if os.path.isfile(cmd_file):
                            with open(cmd_file, "r") as f:
                                lines = f.readlines()
                            if lines:
                                cmd = lines[0].strip()
                                with open(cmd_file, "w") as f:
                                    f.writelines(lines[1:])
                    except OSError:
                        pass
                    self._send(200, cmd.encode(), "text/plain")
                    if cmd:
                        log(f"    CMD-> {cmd[:200]}")
                else:
                    n = int(self.headers.get("Content-Length", "0") or 0)
                    body = self.rfile.read(n) if n else b""
                    log(f"    CMD<- {body[:3000]!r}")
                    self._append_state("cmd_output.txt", body + b"\n---\n")
                    self._send(200)
                return

            # Beacon/report sink: handled before Host routing so a page loaded
            # via --signin page (ca.account.sony.com) reports to /_report too.
            if path in CHEAP_PATHS or path.startswith("/_report"):
                q = parse_qs(urlparse(self.path).query)
                body = self.rfile.read(int(self.headers.get("Content-Length", "0") or 0)) \
                    if self.command == "POST" else b""
                log(f"    REPORT t={q.get('t', ['?'])[0]} m={q.get('m', ['?'])[0][:400]} "
                    f"body={body[:200]!r}")
                self._send(204)
                return

            if path.startswith("/rb") or path.startswith("/ua"):
                n = int(self.headers.get("Content-Length", "0") or 0)
                body = self.rfile.read(n) if n else b""
                log(f"    EXFIL {path} {len(body)}B: {body[:3000]!r}")
                self._append_state("exfil_" + path.strip("/").replace("/", "_") + ".bin", body)
                self._send(200)
                return

            if host == "dwc.dl.playstation.net":
                if path.endswith("/info.json"):
                    pid = path.split("/dwc/prod/", 1)[-1].split("/", 1)[0]
                    chain = FW_PRODUCT_IDS.get(pid)
                    if chain and auto_chain:
                        ip = self.client_address[0]
                        with chain_lock:
                            old = client_chains.get(ip)
                            client_chains[ip] = chain
                        if old != chain:
                            log(f"    CHAIN {ip} -> {chain} (product={pid[:8]}...)")
                    # Once the Portal is already jailbroken, qmaster re-fetches
                    # info.json every time the user returns to the default home
                    # screen and auto-opens the system-update WebView again.
                    # A 204/empty body is treated by qmaster as "no internet"
                    # and triggers a repeating "please connect to the internet"
                    # error dialog. While live state says ready, return the
                    # official 6.0.0 signed manifest instead: its
                    # releaseVersionCode equals the device's running firmware
                    # and it has no 6.0.0 diff, so qmaster considers the device
                    # up to date and stays silent. This is realtime: a Portal
                    # reboot drops adb/5555 -> ready=false -> the fw73 8.0.0
                    # manifest is served again for the next root cycle.
                    if self._is_ready():
                        log("    -> up-to-date manifest (already ready; no update prompt)")
                        self._send(200, jwt_bytes, "application/json")
                        return
                    # 6.x/7.x product IDs need their own signed manifest: serving
                    # the 5.1.0 manifest to a 6.0.0 Portal triggers 0x8320020A
                    # and prevents the system-software WebView from opening.
                    use_jwt = jwt_fw73 if (chain == "fw73" and jwt_fw73) else jwt_bytes
                    log(f"    -> update manifest JWT ({'fw73' if use_jwt is not jwt_bytes else 'default'}, "
                        f"product={pid[:8]}...)")
                    self._send(200, use_jwt, "application/json")
                elif path.endswith(".pup"):
                    self._send(404)
                else:
                    log("    -> update host 403")
                    self._send(403)
                return

            if host == "telemetry-web.api.playstation.com":
                self._drain()
                self._send(200, TELEMETRY_OK, "application/json")
                return

            if host == "ca.account.sony.com":
                # FW 7.3.x with the forced-8.0.0 gate (and some 6.0.0 sign-in
                # flows) opens a PSN sign-in WebView at /api/authz/v3/oauth/
                # authorize instead of the update-details page. Serve the
                # exploit page there, keeping all other SSO paths refused.
                fn = PAGE_FILES.get(path)
                if signin == "page" and self.command in ("GET", "HEAD") and (
                        path.startswith("/api/authz/v3/oauth/authorize") or fn):
                    if self._is_ready():
                        self._serve_ready()
                    else:
                        self._serve_page(fn or PAGE_FILES["/"])
                    return
                self._drain()
                self._send(400, SSO_REFUSED, "application/json")
                return

            if host in PROBE_HOSTS or path.startswith("/generate_204") or path.startswith("/gen_204"):
                self._send(204)
                return

            if path == "/launcher.apk":
                if apk_path and os.path.isfile(apk_path):
                    data = open(apk_path, "rb").read()
                    log(f"    -> launcher.apk ({len(data)}B)")
                    self._send(200, data, "application/vnd.android.package-archive")
                else:
                    self._send(404)
                return

            if host == gw_ip:
                body = (f"PS Portal jailbreak (OpenWrt)\n"
                        f"Gateway: {gw_ip}\n"
                        f"Serving www.playstation.com exploit assets\n"
                        f"After Jailbreak: adb connect <portal-ip>:5555\n").encode()
                self._send(200, body, "text/plain; charset=utf-8")
                return

            if host == "www.playstation.com":
                entry = PAGE_FILES.get(path)
                if entry is None:
                    # Nested/hashed system-software URLs may request JS by basename
                    # (e.g. /...system-software/root_adb.js) instead of /root_adb.js.
                    entry = PAGE_FILES.get("/" + path.rsplit("/", 1)[-1])
                if entry is None:
                    if path.endswith(ASSET_SUFFIXES):
                        self._send(404)
                        return
                    entry = PAGE_FILES["/"]
                if self._is_ready():
                    self._serve_ready()
                else:
                    self._serve_page(entry)
                return

            self._send(204)

        do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = do_OPTIONS = _dispatch

        def log_message(self, *args):
            pass

    return H


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 32


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--gw", default="192.168.4.1", help="IP DNS answers point to (AP gateway)")
    ap.add_argument("--bind", default="192.168.4.1", help="HTTP/HTTPS/NTP bind IP")
    ap.add_argument("--dns-bind", default="192.168.4.1", help="DNS bind IP")
    ap.add_argument("--all", action="store_true", help="answer every A query with --gw (closed AP)")
    ap.add_argument("--dns-mode", choices=("all", "selective", "redirect"), default="all",
                    help="DNS policy: all = every A -> --gw; selective = trigger hosts only, "
                         "others passed through; redirect = 90DNS (trigger hosts -> --gw, "
                         "other PlayStation/Sony hosts -> 127.0.0.1, others passed through)")
    ap.add_argument("--trigger-domain", action="append", default=[],
                    help="domain suffix redirected to --gw in redirect/selective mode "
                         "(repeatable; falls back to built-in defaults when omitted)")
    ap.add_argument("--block-domain", action="append", default=[],
                    help="domain suffix blocked to 127.0.0.1 in redirect mode "
                         "(repeatable; falls back to built-in suffixes when omitted)")
    ap.add_argument("--www", default="/usr/share/pspp/www-fw73",
                    help="primary exploit assets (FW 6.x/7.x)")
    ap.add_argument("--www-legacy", default="/usr/share/pspp/www",
                    help="optional FW 5.x exploit assets for automatic chain selection")
    ap.add_argument("--chain-mode", choices=("auto", "fixed"), default="auto",
                    help="auto picks the chain from the Portal update-check product ID")
    ap.add_argument("--jwt", default="/usr/share/pspp/info.json.jwt")
    ap.add_argument("--jwt-fw73", default=None,
                    help="signed update manifest for 6.x/7.x product IDs "
                         "(default: info.json.jwt.fw73 next to --jwt)")
    ap.add_argument("--cert", default="/usr/share/pspp/server.pem")
    ap.add_argument("--key", default="/usr/share/pspp/leaf_key.pem")
    ap.add_argument("--apk", default=None, help="optional /launcher.apk file")
    ap.add_argument("--signin", choices=("page", "refuse"), default="page",
                    help="what the PSN sign-in WebView gets: exploit page (default) or invalid_grant")
    ap.add_argument("--state-dir", default="/tmp/pspp")
    ap.add_argument("--gate-on-ready", action="store_true",
                    help="serve a local ready page instead of exploit assets "
                         "when psportal-status reports live readiness")
    ap.add_argument("--status-file", default=None,
                    help="status JSON written by psportal-status "
                         "(default: <state_dir>/portal_state.json)")
    args = ap.parse_args()

    os.makedirs(args.state_dir, exist_ok=True)
    status_file = args.status_file or os.path.join(args.state_dir, "portal_state.json")
    jwt_bytes = open(args.jwt, "rb").read()
    jwt_fw73_path = args.jwt_fw73 or os.path.join(
        os.path.dirname(args.jwt), "info.json.jwt.fw73")
    jwt_fw73 = open(jwt_fw73_path, "rb").read() if os.path.isfile(jwt_fw73_path) else None
    log(f"www={args.www} jwt={len(jwt_bytes)}B "
        f"jwt_fw73={len(jwt_fw73) if jwt_fw73 else 0}B cert={args.cert}")

    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())

    cert_mtime = os.path.getmtime(args.cert) if os.path.isfile(args.cert) else 0.0
    threading.Thread(target=run_dns,
                     args=(args.dns_bind, args.gw, args.all, args.dns_mode,
                           tuple(args.block_domain), tuple(args.trigger_domain)),
                     daemon=True).start()
    threading.Thread(target=run_ntp, args=(args.bind, cert_mtime), daemon=True).start()

    handler = make_handler(args.www, jwt_bytes, args.gw, args.state_dir, args.apk, args.signin,
                           args.www_legacy, args.chain_mode, jwt_fw73,
                           args.gate_on_ready, status_file)
    log(f"chain mode: {args.chain_mode} (fw73={args.www}, "
        f"legacy={args.www_legacy if args.chain_mode == 'auto' else 'disabled'})")
    log(f"sign-in route: {'exploit page' if args.signin == 'page' else 'invalid_grant'}")
    log(f"ready gate: {'on' if args.gate_on_ready else 'off'} ({status_file})")
    httpd = Server((args.bind, 80), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    log(f"HTTP  {args.bind}:80")

    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(args.cert, args.key)
    httpsd = Server((args.bind, 443), handler)
    httpsd.socket = ctx.wrap_socket(httpsd.socket, server_side=True)
    threading.Thread(target=httpsd.serve_forever, daemon=True).start()
    log(f"HTTPS {args.bind}:443 (leaf -> EM OV TLS CA - G3C -> emSign ECC Root CA - G3)")

    while not stop.is_set():
        stop.wait(0.5)
    httpd.shutdown()
    httpsd.shutdown()
    log("shutdown")


if __name__ == "__main__":
    main()
