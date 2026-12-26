#!/usr/bin/env python3
"""One-way export from the private self-use mainline to the public GitHub tree.

Layout:
  MAIN   = parent of scripts/  (D:\\_我的代码\\openwrt-psportal-jailbreak)
           complete source + private keys + launcher APK + out/ packages
  PUBLIC = ../openwrt-psportal-jailbreak-github
           git clone of the public repository, no private assets, sole push origin

Only MAIN is edited for feature work and upstream sync (build.sh --sync).
Running this script propagates those changes to PUBLIC safely:
  - refuses to run if MAIN is missing its own private assets (wrong direction)
  - refuses if PUBLIC contains any excluded private asset or out/ package
  - normalizes LF on text files (prevents Windows CRLF corrupting checksums)
  - regenerates PUBLIC's manifest.sha256 from files actually present there
  - verifies byte-for-byte equality of every exported file

Usage:
  python3 scripts/export-github.py            # export + verify
  python3 scripts/export-github.py --check    # read-only diff report
  python3 scripts/export-github.py --dst PATH # override public directory
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
from pathlib import Path

MAIN = Path(__file__).resolve().parent.parent
DEFAULT_PUBLIC = MAIN.parent / "openwrt-psportal-jailbreak-github"
SENSITIVE = {"adbkey", "leaf_key.pem", "vulcan-launcher.apk", "psportal-console.apk"}
EXCLUDE_DIRS = {".git", "out", "pspp-openwrt-sdks", "__pycache__", "Runtime Assets"}
ASSET_DIR = Path("openwrt-psportal-jailbreak/files/usr/share/psportal")


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def is_temp(name: str) -> bool:
    return name.startswith(".pspp-")


def normalize(data: bytes) -> bytes:
    """Convert CRLF -> LF for text files only; keep binaries byte-identical."""
    if b"\x00" in data:
        return data
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return data
    return data.replace(b"\r\n", b"\n")


def collect(root: Path, exclude_secrets: bool = False) -> dict[str, bytes]:
    result: dict[str, bytes] = {}
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(root)
        parts = rel.parts
        if (set(parts) & EXCLUDE_DIRS) or any(is_temp(x) for x in parts):
            continue
        if exclude_secrets and (p.name in SENSITIVE or parts[0] == "out"):
            continue
        result[rel.as_posix()] = p.read_bytes()
    return result


def assert_mainline(main: Path) -> None:
    missing = [n for n in sorted(SENSITIVE) if not (main / ASSET_DIR / n).is_file()]
    if missing:
        raise SystemExit(
            f"refusing to export: mainline is missing private assets ({', '.join(missing)}); "
            "run this script from the complete self-use copy, never from the public copy"
        )


def assert_public_clean(public: Path, files: dict[str, bytes]) -> None:
    bad = [rel for rel in files if Path(rel).name in SENSITIVE or rel == "out" or rel.startswith("out/")]
    if bad:
        raise SystemExit(f"refusing to touch public tree: forbidden files present: {', '.join(bad[:10])}")


def load_prepare():
    spec = importlib.util.spec_from_file_location("prepare_package", MAIN / "scripts" / "prepare-package.py")
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dst", type=Path, default=DEFAULT_PUBLIC, help="public git working tree")
    ap.add_argument("--check", action="store_true", help="read-only comparison, no writes")
    args = ap.parse_args()

    public = args.dst.resolve()
    if public == MAIN.resolve():
        raise SystemExit("refusing to export onto the mainline itself")
    if not public.is_dir():
        raise SystemExit(f"public directory not found (clone the GitHub repo first): {public}")

    assert_mainline(MAIN)
    src_files = collect(MAIN, exclude_secrets=True)
    dst_files = collect(public)
    assert_public_clean(public, dst_files)

    expected = {rel: normalize(data) for rel, data in src_files.items()}
    # manifest.sha256 is intentionally regenerated for the public tree (no leaf_key.pem).
    manifest_rel = (ASSET_DIR / "manifest.sha256").as_posix()
    stale = sorted(set(dst_files) - set(expected))
    changed = [rel for rel, data in expected.items()
               if rel != manifest_rel and dst_files.get(rel) != data]
    manifest_diff = dst_files.get(manifest_rel) != expected.get(manifest_rel)

    if args.check:
        print(f"MAIN  : {MAIN} ({len(src_files)} exportable files)")
        print(f"PUBLIC: {public} ({len(dst_files)} files)")
        print(f"changed={len(changed)} stale={len(stale)} manifest_differs={manifest_diff} "
              "(expected: public manifest omits leaf_key.pem)")
        for rel in changed[:30]:
            print("  CHANGE", rel)
        for rel in stale[:30]:
            print("  STALE ", rel)
        return

    for rel, data in expected.items():
        target = public / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.is_file() or target.read_bytes() != data:
            target.write_bytes(data)
            print(f"exported {rel}")

    for rel in stale:
        (public / rel).unlink()
        print(f"removed stale {rel}")

    for d in sorted((p for p in public.rglob("*") if p.is_dir()), key=lambda x: len(x.parts), reverse=True):
        if ".git" not in d.parts and not any(d.iterdir()):
            d.rmdir()

    prep = load_prepare()
    pub_assets = public / ASSET_DIR
    prep.inject_adb_key(pub_assets)
    prep.refresh_manifest(pub_assets)

    final_files = collect(public)
    assert_public_clean(public, final_files)
    mismatches = [rel for rel, data in expected.items()
                  if rel != manifest_rel and final_files.get(rel) != data]
    if mismatches:
        raise SystemExit(f"post-export verification failed: {', '.join(mismatches[:10])}")

    print(f"EXPORT_OK: {len(expected)} files synced, {len(stale)} stale removed, "
          f"public manifest regenerated, no sensitive assets")


if __name__ == "__main__":
    main()
