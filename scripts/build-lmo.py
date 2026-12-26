#!/usr/bin/env python3
"""Compile LuCI .po catalogs into the binary .lmo format used by luci-base.

Format-compatible with OpenWrt LuCI modules/luci-base/src/po2lmo.c:
  data section   : concatenated msgstr bytes, each padded to a 4-byte boundary
  index section  : sorted (key_id, val_id, offset, length) uint32 BE tuples
  trailer        : uint32 BE offset of the index section

key_id = sfh_hash(msgid, len(msgid), len(msgid)) (Paul Hsieh SuperFastHash).
"""
from __future__ import annotations

import argparse
import re
import struct
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PKG = ROOT / "openwrt-psportal-jailbreak"
PO_FILE = PKG / "po" / "zh_Hans" / "psportal-jailbreak.po"
LMO_FILE = PKG / "files" / "usr" / "lib" / "lua" / "luci" / "i18n" / "psportal-jailbreak.zh-cn.lmo"
VIEW_JS = PKG / "files" / "usr" / "share" / "luci-static" / "resources" / "view" / "psportal-jailbreak" / "main.js"
MENU_JSON = PKG / "files" / "usr" / "share" / "luci" / "menu.d" / "luci-app-psportal-jailbreak.json"


def sfh_get16(data: bytes, pos: int) -> int:
    return data[pos] | (data[pos + 1] << 8)


def sfh_hash(data: bytes, init: int) -> int:
    """SuperFastHash as implemented in luci-base/src/lib/lmo.c."""
    ln = len(data)
    h = init & 0xFFFFFFFF
    if ln <= 0:
        return 0
    rem = ln & 3
    blocks = ln >> 2
    p = 0
    for _ in range(blocks):
        h = (h + sfh_get16(data, p)) & 0xFFFFFFFF
        tmp = ((sfh_get16(data, p + 2) << 11) ^ h) & 0xFFFFFFFF
        h = ((h << 16) ^ tmp) & 0xFFFFFFFF
        p += 4
        h = (h + (h >> 11)) & 0xFFFFFFFF
    if rem == 3:
        h = (h + sfh_get16(data, p)) & 0xFFFFFFFF
        h = (h ^ (h << 16)) & 0xFFFFFFFF
        sb = data[p + 2] - 256 if data[p + 2] >= 128 else data[p + 2]
        h = (h ^ (sb << 18)) & 0xFFFFFFFF
        h = (h + (h >> 11)) & 0xFFFFFFFF
    elif rem == 2:
        h = (h + sfh_get16(data, p)) & 0xFFFFFFFF
        h = (h ^ (h << 11)) & 0xFFFFFFFF
        h = (h + (h >> 17)) & 0xFFFFFFFF
    elif rem == 1:
        sb = data[p] - 256 if data[p] >= 128 else data[p]
        h = (h + sb) & 0xFFFFFFFF
        h = (h ^ (h << 10)) & 0xFFFFFFFF
        h = (h + (h >> 1)) & 0xFFFFFFFF
    h = (h ^ (h << 3)) & 0xFFFFFFFF
    h = (h + (h >> 5)) & 0xFFFFFFFF
    h = (h ^ (h << 4)) & 0xFFFFFFFF
    h = (h + (h >> 17)) & 0xFFFFFFFF
    h = (h ^ (h << 25)) & 0xFFFFFFFF
    h = (h + (h >> 6)) & 0xFFFFFFFF
    return h


def extract_string(line: str) -> str | None:
    """Mimic po2lmo.c extract_string()."""
    if line.startswith("#"):
        return None
    off = line.find('"')
    if off < 0:
        return None
    off += 1
    out: list[str] = []
    esc = False
    for ch in line[off:]:
        if esc:
            if ch in ('"', "\\"):
                out.append(ch)
            else:
                out.append("\\" + ch)
            esc = False
        elif ch == "\\":
            esc = True
        elif ch == '"':
            return "".join(out)
        else:
            out.append(ch)
    return "".join(out)


def parse_po(path: Path) -> dict[str, str]:
    entries: dict[str, str] = {}
    cur_field: str | None = None
    msgid: str | None = None
    msgstr: str | None = None
    target: list[str] | None = None

    def flush() -> None:
        nonlocal msgid, msgstr, target
        if msgid and msgstr:
            entries[msgid] = msgstr
        msgid = None
        msgstr = None
        target = None

    for raw in path.read_text(encoding="utf-8").splitlines():
        if raw.startswith("msgctxt "):
            flush()
            continue
        if raw.startswith("msgid "):
            flush()
            msgid = extract_string(raw[6:]) or ""
            target = []
            cur_field = "id"
            continue
        if raw.startswith("msgstr "):
            msgstr = extract_string(raw[7:]) or ""
            target = []
            cur_field = "str"
            continue
        if raw.startswith('"') and target is not None:
            part = extract_string(raw)
            if part is not None:
                if cur_field == "id":
                    msgid = (msgid or "") + part
                elif cur_field == "str":
                    msgstr = (msgstr or "") + part
    flush()
    return entries


def build_lmo(entries: dict[str, str]) -> bytes:
    data = bytearray()
    index: list[tuple[int, int, int, int]] = []
    for key, val in entries.items():
        kb = key.encode("utf-8")
        vb = val.encode("utf-8")
        if not vb:
            continue
        key_id = sfh_hash(kb, len(kb))
        val_id = sfh_hash(vb, len(vb))
        if key_id == val_id:
            continue
        offset = len(data)
        data.extend(vb)
        data.extend(b"\0" * ((4 - (len(vb) % 4)) % 4))
        index.append((key_id, 1, offset, len(vb)))
    index.sort(key=lambda e: e[0])
    idx_offset = len(data)
    for key_id, val_id, offset, length in index:
        data.extend(struct.pack(">IIII", key_id, val_id, offset, length))
    data.extend(struct.pack(">I", idx_offset))
    return bytes(data)


def expected_strings() -> set[str]:
    js = VIEW_JS.read_text(encoding="utf-8")
    keys = set(re.findall(r"_\('([^']*)'\)", js))
    keys.add("PS Portal Jailbreak")  # menu.d title is translated too
    return keys


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="verify catalog coverage without writing")
    args = ap.parse_args()

    entries = parse_po(PO_FILE)
    need = expected_strings()
    missing = sorted(need - set(entries))
    extra = sorted(set(entries) - need)
    print(f"PO entries: {len(entries)}, UI strings: {len(need)}, missing: {len(missing)}, extra: {len(extra)}")
    for k in missing:
        print(f"  MISSING: {k}")
    for k in extra:
        print(f"  EXTRA:   {k}")
    if missing:
        raise SystemExit("catalog incomplete")

    lmo = build_lmo(entries)
    if args.check:
        idx_offset = struct.unpack(">I", lmo[-4:])[0]
        n = (len(lmo) - idx_offset - 4) // 16
        print(f"LMO check OK: {len(lmo)} bytes, {n} entries, index@{idx_offset}")
        return

    LMO_FILE.parent.mkdir(parents=True, exist_ok=True)
    LMO_FILE.write_bytes(lmo)
    idx_offset = struct.unpack(">I", lmo[-4:])[0]
    n = (len(lmo) - idx_offset - 4) // 16
    print(f"LMO_READY: {LMO_FILE} ({len(lmo)} bytes, {n} entries)")
    print(f"  hash('PS Portal Jailbreak') = {sfh_hash(b'PS Portal Jailbreak', len(b'PS Portal Jailbreak'))}")


if __name__ == "__main__":
    main()
