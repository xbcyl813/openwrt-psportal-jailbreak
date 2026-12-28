#!/usr/bin/env python3
"""CI guard for openwrt-psportal-jailbreak public releases.

Subcommands:
  deps                 Verify Makefile DEPENDS are covered by the router-side
                       dependency auto-heal script, auto-patch missing entries,
                       and refuse sensitive files in the public checkout.
  zip FILE FORMAT      Verify a platform release ZIP contains only expected
                       public artifacts (no private keys, Android APKs or
                       runtime assets).

Both commands are safe to run repeatedly (idempotent) and exit non-zero on any
violation so GitHub Actions fails loudly rather than publishing a bad asset.
"""
from __future__ import annotations

import re
import sys
import zipfile
from pathlib import Path

SENSITIVE_NAMES = {"adbkey", "leaf_key.pem", "vulcan-launcher.apk", "psportal-console.apk"}
SENSITIVE_DIRS = {"out", "Runtime Assets", "pspp-openwrt-sdks", "__pycache__", ".git"}
PRIVATE_KEY_RE = re.compile(rb"BEGIN [A-Z ]*PRIVATE KEY")


def fail(msg: str) -> None:
    print(f"ERROR: {msg}", file=sys.stderr)
    raise SystemExit(1)


def check_public_tree(root: Path) -> None:
    for p in root.rglob("*"):
        if not p.is_file():
            continue
        rel = p.relative_to(root)
        if set(rel.parts) & SENSITIVE_DIRS:
            continue
        if p.name in SENSITIVE_NAMES:
            fail(f"sensitive asset in public checkout: {rel}")
    server_pem = root / "openwrt-psportal-jailbreak/files/usr/share/psportal/server.pem"
    if not server_pem.is_file():
        fail("server.pem missing")
    if PRIVATE_KEY_RE.search(server_pem.read_bytes()):
        fail("server.pem contains private key material")
    print("[OK] public checkout contains no private keys or launcher APKs")


def makefile_depends(root: Path) -> list[str]:
    text = (root / "openwrt-psportal-jailbreak/Makefile").read_text(encoding="utf-8")
    m = re.search(r"^\s*DEPENDS:=\s*(.+)$", text, re.M)
    if not m:
        fail("DEPENDS line not found in Makefile")
    return [tok.lstrip("+") for tok in m.group(1).split() if tok.startswith("+")]


def cmd_deps(root: Path) -> None:
    check_public_tree(root)
    deps_script = root / "preinstall/psportal-deps"
    install_script = root / "scripts/install-psportal-release.sh"
    if not deps_script.is_file():
        fail("preinstall/psportal-deps missing")
    if not install_script.is_file():
        fail("scripts/install-psportal-release.sh missing")

    deps = makefile_depends(root)
    text = deps_script.read_text(encoding="utf-8")
    missing = [d for d in deps if not re.search(rf"(?<![A-Za-z0-9_.-]){re.escape(d)}(?![A-Za-z0-9_.-])", text)]

    # Auto-heal: keep the router-side dependency script in sync with Makefile DEPENDS.
    if missing:
        anchor = 'check_group "core (required)" \\\n\tpython3 uci'
        if anchor not in text:
            fail("cannot locate core dependency group in preinstall/psportal-deps")
        addition = "\n" + "\n".join(f"\t{pkg}" for pkg in missing)
        text = text.replace(anchor, anchor + addition, 1)
        deps_script.write_bytes(text.replace("\r\n", "\n").encode("utf-8"))
        print(f"[AUTO-PATCH] added Makefile DEPENDS to psportal-deps: {', '.join(missing)}")
    else:
        print("[OK] all Makefile DEPENDS are covered by psportal-deps")

    # psportal-cert (local TLS leaf renewal) shells out to the openssl CLI, so
    # both the preinstall auto-heal script and psportal-check must verify it.
    check_script = root / "openwrt-psportal-jailbreak/files/usr/bin/psportal-check"
    if not check_script.is_file():
        fail("psportal-check missing")
    check_text = check_script.read_text(encoding="utf-8")
    if "openssl CLI" not in check_text or "openssl version" not in check_text:
        fail("psportal-check does not verify openssl CLI for local TLS renewal")
    if "openssl version" not in text:
        fail("preinstall/psportal-deps does not re-verify openssl CLI after install")
    print("[OK] openssl CLI runtime check covered by psportal-deps and psportal-check")

    print("Makefile DEPENDS: " + ", ".join(deps))
    print("DEPENDENCY_GUARD PASSED")


def cmd_zip(zip_path: Path, fmt: str) -> None:
    if fmt not in ("ipk", "apk"):
        fail(f"unexpected format: {fmt}")
    if not zip_path.is_file():
        fail(f"zip not found: {zip_path}")

    with zipfile.ZipFile(zip_path) as z:
        names = z.namelist()
        expected_aux = {"SHA256SUMS", "INSTALL.txt", "psportal-deps", "install.sh"}
        aux = set(names) & expected_aux
        if aux != expected_aux:
            fail(f"missing auxiliary files in ZIP: {sorted(expected_aux - aux)}")
        pkgs = [n for n in names if n.endswith((".ipk", ".apk"))]
        if len(pkgs) < 2:
            fail(f"expected at least 2 OpenWrt packages in ZIP, found {len(pkgs)}")
        for pkg in pkgs:
            if not pkg.endswith(f".{fmt}"):
                fail(f"wrong package format in {fmt} ZIP: {pkg}")
            data = z.read(pkg)
            if data[:4] == b"PK\x03\x04":
                fail(f"Android APK/ZIP magic found in OpenWrt package: {pkg}")
        for name in names:
            base = Path(name).name
            if base in SENSITIVE_NAMES or Path(name).parts[0] in ("Runtime Assets", "out"):
                fail(f"sensitive entry in ZIP: {name}")
            if PRIVATE_KEY_RE.search(z.read(name)):
                fail(f"private key material in ZIP entry: {name}")
        print(f"[OK] {zip_path.name}: {len(pkgs)} packages + {len(aux)} helpers, no sensitive files")


def main() -> None:
    if len(sys.argv) < 2:
        fail("usage: check-psportal-ci.py deps | zip FILE FORMAT")
    if sys.argv[1] == "deps" and len(sys.argv) <= 3:
        cmd_deps(Path(sys.argv[2]).resolve() if len(sys.argv) == 3 else Path(__file__).resolve().parent.parent)
    elif sys.argv[1] == "zip" and len(sys.argv) == 4:
        cmd_zip(Path(sys.argv[2]), sys.argv[3])
    else:
        fail("usage: check-psportal-ci.py deps [ROOT] | zip FILE FORMAT")


if __name__ == "__main__":
    main()
