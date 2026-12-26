#!/usr/bin/env python3
"""Check / sync upstream qLiteOut exploit assets into the OpenWrt package.

Upstream: https://codeberg.org/Sy1ens/qLiteOut (branch main)

What is synced from upstream (raw files, no compilation needed):
  www/index.html, www/v8prim.js, www/root_adb_payload.js,
  www/root_adb.js, www/root_ui.js, payloads/info.json.jwt

What is deliberately NOT overwritten:
  - adbkey / adbkey.pub / vulcan-launcher.apk  (user-provided pairing & launcher)
  - server.pem / leaf_key.pem                  (locally minted 365-day TLS leaf)
  - pspp_server.py                             (OpenWrt port of upstream 7_3_0_WIP/pspp_server.py)

After syncing, the bundled adbkey.pub is injected into root_adb_payload.js and
manifest.sha256 is regenerated (same logic as scripts/prepare-package.py).

Usage:
  python3 scripts/sync-upstream.py --check   # no writes; show upstream status & diffs
  python3 scripts/sync-upstream.py --sync    # stage new assets + inject key + refresh manifest
  python3 scripts/sync-upstream.py --sync --build   # also run bash build.sh
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import ssl
import subprocess
import sys
import urllib.request
from pathlib import Path

API_COMMITS = "https://codeberg.org/api/v1/repos/Sy1ens/qLiteOut/commits?limit=30"
RAW_BASE = "https://codeberg.org/Sy1ens/qLiteOut/raw/commit"
STATE_FILE = Path(__file__).resolve().parent.parent / "UPSTREAM.json"
HERE = Path(__file__).resolve().parent
DST = HERE.parent / "openwrt-psportal-jailbreak" / "files" / "usr" / "share" / "psportal"

# upstream path -> package-relative destination
TRACKED = {
    "www/index.html": "www/index.html",
    "www/v8prim.js": "www/v8prim.js",
    "www/root_adb_payload.js": "www/root_adb_payload.js",
    "www/root_adb.js": "www/root_adb.js",
    "www/root_ui.js": "www/root_ui.js",
    "payloads/info.json.jwt": "info.json.jwt",
}
# other upstream files worth watching as hints for manual review
WATCH = ["www/root_adb_payload_apk.js", "7_3_0_WIP/pspp_server.py", "tools/make_certs.py", "README.md"]


def load_prepare():
    spec = importlib.util.spec_from_file_location("prepare_package", HERE / "prepare-package.py")
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


def fetch(url: str) -> bytes:
    ctx = ssl.create_default_context()
    req = urllib.request.Request(url, headers={"User-Agent": "openwrt-psportal-jailbreak-sync"})
    with urllib.request.urlopen(req, timeout=30, context=ctx) as r:
        return r.read()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def latest_commits() -> list[dict]:
    return json.loads(fetch(API_COMMITS).decode("utf-8"))


def state() -> dict | None:
    return json.loads(STATE_FILE.read_text(encoding="utf-8")) if STATE_FILE.is_file() else None


def cert_days_left() -> int | None:
    cert = DST / "server.pem"
    if not cert.is_file():
        return None
    out = subprocess.run(["openssl", "x509", "-in", str(cert), "-noout", "-enddate"],
                         capture_output=True, text=True)
    if out.returncode != 0:
        return None
    # notAfter=Dec 23 13:13:51 2027 GMT
    raw = out.stdout.strip().split("=", 1)[-1]
    try:
        end = dt.datetime.strptime(raw, "%b %d %H:%M:%S %Y %Z").replace(tzinfo=dt.timezone.utc)
        return (end - dt.datetime.now(dt.timezone.utc)).days
    except ValueError:
        return None


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true", help="only check for upstream updates (no writes)")
    ap.add_argument("--sync", action="store_true", help="stage updated upstream assets")
    ap.add_argument("--force", action="store_true", help="re-stage even if hashes are unchanged")
    ap.add_argument("--build", action="store_true", help="run build.sh after --sync")
    args = ap.parse_args()
    if not (args.check or args.sync):
        args.check = True

    commits = latest_commits()
    head = commits[0]
    head_sha = head["sha"]
    st = state()
    old_sha = st.get("commit") if st else None
    tracked_before = (st or {}).get("tracked_files", {})

    print(f"upstream HEAD : {head_sha[:12]}  {head['commit']['author']['date']}")
    print(f"upstream msg  : {head['commit']['message'].strip().splitlines()[0]}")
    print(f"local baseline: {old_sha[:12] if old_sha else 'none'}")
    print(f"cert validity : {cert_days_left()} days left" if cert_days_left() is not None
          else "cert validity : unknown")

    if old_sha == head_sha and not args.force:
        print("STATUS: up to date with upstream HEAD")
    elif old_sha:
        print("STATUS: upstream moved ahead; new commits:")
        for c in commits:
            if c["sha"] == old_sha:
                break
            print(f"  {c['sha'][:12]}  {c['commit']['message'].strip().splitlines()[0]}")
    else:
        print("STATUS: no UPSTREAM.json baseline yet; --sync will record current HEAD")

    # Compare raw file hashes regardless of commit SHA (handles partial syncs).
    fetched: dict[str, bytes] = {}
    changed: list[str] = []  # destination-relative paths
    for up_path, dst_rel in TRACKED.items():
        data = fetch(f"{RAW_BASE}/{head_sha}/{up_path}")
        fetched[dst_rel] = data
        h = sha256(data)
        if tracked_before.get(up_path) != h or not (DST / dst_rel).is_file():
            # tracked_before stores raw upstream hashes, so the injected-key
            # difference on root_adb_payload.js does not cause false positives.
            changed.append(dst_rel)

    print("\nchanged upstream assets:")
    if changed:
        for dst_rel in changed:
            up_path = next(u for u, d in TRACKED.items() if d == dst_rel)
            print(f"  [CHANGED] {up_path} -> {dst_rel}")
    else:
        print("  (none)")

    if args.check:
        days = cert_days_left()
        if days is not None and days < 30:
            print(f"\nWARNING: TLS leaf expires in {days} days; regenerate with:")
            print("  python3 <qLiteOut>/tools/make_certs.py && copy certs/{server.pem,leaf_key.pem}")
        return

    if not changed and not args.force and old_sha == head_sha:
        print("\nNothing to sync.")
        if args.build:
            subprocess.run(["bash", str(HERE.parent / "build.sh")], check=True)
        return

    prep = load_prepare()
    for dst_rel in changed:
        data = fetched[dst_rel].replace(b"\r\n", b"\n")
        target = DST / dst_rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        print(f"staged {dst_rel:28s} {len(data):>8} B")

    prep.inject_adb_key(DST)
    prep.refresh_manifest(DST)

    new_state = {
        "repo": "https://codeberg.org/Sy1ens/qLiteOut",
        "branch": "main",
        "commit": head_sha,
        "date": head["commit"]["author"]["date"],
        "message": head["commit"]["message"].strip(),
        "synced_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "tracked_files": {up: sha256(fetched[dst_rel]) for up, dst_rel in TRACKED.items()},
    }
    STATE_FILE.write_text(json.dumps(new_state, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"updated {STATE_FILE.name}")

    if args.build:
        subprocess.run(["bash", str(HERE.parent / "build.sh")], check=True)
    else:
        print("\nNEXT: review changes, then run `bash build.sh` and deploy the new ipk/apk.")


if __name__ == "__main__":
    main()
