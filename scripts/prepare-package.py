#!/usr/bin/env python3
"""Stage build-time assets into openwrt-psportal-jailbreak/files/usr/share/psportal.

The package is self-contained by default: trusted TLS leaf, forged update JWT,
exploit www/ , bundled adbkey/adbkey.pub and Vulcan launcher APK all live under
files/usr/share/psportal. Pass --src to stage assets from an external directory.

After staging, the bundled adbkey.pub is deterministically injected into
www/root_adb_payload.js (adbPubKey) so that the Portal-side RootAdb DEX trusts
the exact private key installed on the router, enabling non-interactive adb
connect. manifest.sha256 is regenerated from the final bytes.
"""
from __future__ import annotations

import argparse
import hashlib
import shutil
from pathlib import Path

FILES = [
    "pspp_server.py",
    "info.json.jwt",
    "info.json.jwt.fw73",
    "server.pem",
    "leaf_key.pem",
    "adbkey",
    "adbkey.pub",
    "vulcan-launcher.apk",
    "psportal-console.apk",
]
# These are optional at build time for public-source releases: they can be
# supplied on the router AFTER installing the package with /usr/bin/psportal-assets.
OPTIONAL = {"leaf_key.pem", "adbkey", "vulcan-launcher.apk", "psportal-console.apk"}
WWW = [
    "index.html",
    "v8prim.js",
    "root_adb_payload.js",
    "root_adb.js",
    "root_ui.js",
]
CHAINS = ("www", "www-fw73")
MANIFEST_FILES = [
    "info.json.jwt",
    "info.json.jwt.fw73",
    "leaf_key.pem",
    "pspp_server.py",
    "server.pem",
] + [f"{chain}/{name}" for chain in CHAINS for name in WWW]


def inject_adb_key(dst: Path) -> None:
    pub_file = dst / "adbkey.pub"
    if not pub_file.is_file():
        print("WARNING: adbkey.pub absent; keeping upstream adbPubKey in payload")
        return
    pub = pub_file.read_text(encoding="utf-8").strip()
    assert pub and " " in pub, "adbkey.pub must be in ADB '<base64> <comment>' format"
    for chain in CHAINS:
        payload = dst / chain / "root_adb_payload.js"
        if not payload.is_file():
            continue
        s = payload.read_text(encoding="utf-8")
        token = 'adbPubKey: "'
        i = s.rfind(token)
        if i < 0:
            raise SystemExit(f"adbPubKey field not found in {chain}/root_adb_payload.js")
        i += len(token)
        j = s.find('"', i)
        if j < i:
            raise SystemExit(f"unterminated adbPubKey string in {chain}/root_adb_payload.js")
        s = s[:i] + pub + s[j:]
        payload.write_bytes(s.replace("\r\n", "\n").encode("utf-8"))
        print(f"injected adbPubKey ({len(pub)} B) into {chain}/root_adb_payload.js")


def refresh_manifest(dst: Path) -> None:
    lines = [
        f"{hashlib.sha256((dst / name).read_bytes()).hexdigest()}  {name}"
        for name in MANIFEST_FILES if (dst / name).is_file()
    ]
    (dst / "manifest.sha256").write_bytes(("\n".join(lines) + "\n").encode("utf-8"))
    print("refreshed manifest.sha256")


def main() -> None:
    here = Path(__file__).resolve().parent
    root = here.parent
    dst = root / "openwrt-psportal-jailbreak" / "files" / "usr" / "share" / "psportal"
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=None,
                    help="external asset directory (default: in-package self-contained assets)")
    args = ap.parse_args()

    for chain in CHAINS:
        (dst / chain).mkdir(parents=True, exist_ok=True)
    if args.src is not None:
        src = args.src.resolve()
        if not src.is_dir():
            raise SystemExit(f"asset directory not found: {src}")
        for name in FILES:
            if not (src / name).is_file():
                continue
            data = (src / name).read_bytes().replace(b"\r\n", b"\n")
            (dst / name).write_bytes(data)
            print(f"staged {name:24s} {len(data):>8} B")
        for chain in CHAINS:
            for name in WWW:
                f = src / chain / name
                if not f.is_file():
                    continue
                data = f.read_bytes().replace(b"\r\n", b"\n")
                (dst / chain / name).write_bytes(data)
                print(f"staged {chain}/{name:20s} {len(data):>8} B")
    else:
        missing = [n for n in FILES if n not in OPTIONAL and not (dst / n).is_file()]
        missing += [f"{chain}/{n}" for chain in CHAINS for n in WWW
                    if not (dst / chain / n).is_file()]
        if missing:
            raise SystemExit(f"missing required assets: {', '.join(missing)}")
        skipped = [n for n in sorted(OPTIONAL) if not (dst / n).is_file()]
        if skipped:
            print("optional assets absent (can be supplied on-router via psportal-assets): "
                  + ", ".join(skipped))
        else:
            print("using in-package assets (self-contained)")

    inject_adb_key(dst)
    refresh_manifest(dst)
    print("ASSETS_READY")


if __name__ == "__main__":
    main()
