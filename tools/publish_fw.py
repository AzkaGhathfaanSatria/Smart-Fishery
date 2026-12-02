#!/usr/bin/env python3
"""
Menerbitkan biner firmware ke folder server OTA dan memperbarui manifest.

Contoh:
  python publish_fw.py --root server_root --base-url http://192.168.10.2:8000 \
      --group kel01 --board esp8266 --version 1.0.0 --channel both \
      --bin "build/P3_SafeOTA.ino.bin"

  --channel latest  : versi yang akan dipasang perangkat (update)
  --channel stable  : versi cadangan untuk rollback
  --channel both    : keduanya (dipakai saat menerbitkan versi pertama)

Lalu jalankan server:  python -m http.server 8000 --directory server_root
"""
import argparse
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

ESP_IMAGE_MAGIC = 0xE9


def fail(msg: str) -> None:
    print(f"GAGAL: {msg}", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    p = argparse.ArgumentParser(description="Terbitkan firmware OTA + manifest")
    p.add_argument("--root", required=True, help="folder akar server, mis. server_root")
    p.add_argument("--base-url", required=True, help="mis. http://192.168.10.2:8000")
    p.add_argument("--group", required=True, help="mis. kel01 atau poseidon (sama dengan GROUP_ID di config.h)")
    p.add_argument("--board", required=True, choices=["esp8266", "esp32"])
    p.add_argument("--version", required=True, help="MAJOR.MINOR.PATCH, sama dengan FW_VERSION")
    p.add_argument("--bin", required=True, help="file .bin hasil Export Compiled Binary")
    p.add_argument("--channel", default="latest", choices=["latest", "stable", "both"])
    a = p.parse_args()

    if not re.fullmatch(r"\d+\.\d+\.\d+", a.version):
        fail("versi harus berformat MAJOR.MINOR.PATCH, contoh 1.2.0")
    if not re.fullmatch(r"[a-z0-9_-]+", a.group):
        fail("ID kelompok hanya boleh huruf kecil, angka, - dan _, contoh kel01 atau poseidon")

    src = Path(a.bin)
    if not src.is_file():
        fail(f"file tidak ditemukan: {src}")
    data = src.read_bytes()
    name = src.name.lower()
    if "merged" in name or "bootloader" in name or "partitions" in name:
        fail("pilih biner APLIKASI (<nama_sketch>.ino.bin), bukan merged/bootloader/partitions")
    if not data or data[0] != ESP_IMAGE_MAGIC:
        fail("byte pertama bukan 0xE9: ini bukan image aplikasi ESP")
    if len(data) < 64 * 1024:
        print("PERINGATAN: ukuran < 64 KB, pastikan ini biner aplikasi, bukan bootloader")

    group_dir = Path(a.root) / a.group
    group_dir.mkdir(parents=True, exist_ok=True)
    fw_name = f"fw-{a.board}-{a.version}.bin"
    shutil.copyfile(src, group_dir / fw_name)

    entry = {
        "version": a.version,
        "url": f"{a.base_url.rstrip('/')}/{a.group}/{fw_name}",
        "md5": hashlib.md5(data).hexdigest(),
        "sha256": hashlib.sha256(data).hexdigest(),
        "size": len(data),
    }

    manifest_path = group_dir / f"manifest-{a.board}.json"
    manifest = {"board": a.board}
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if manifest.get("board") != a.board:
            fail("manifest lama berisi board lain; periksa folder")

    channels = ["latest", "stable"] if a.channel == "both" else [a.channel]
    for ch in channels:
        manifest[ch] = entry

    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"OK: {fw_name} -> {', '.join(channels)}")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()