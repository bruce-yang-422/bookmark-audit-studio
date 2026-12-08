"""Render assets/og-image.svg to assets/og-image.jpg (1200x630).

Uses headless Chrome / Edge so CJK fonts (Noto Sans TC / Microsoft JhengHei)
render exactly like a browser, then converts the PNG to an optimized JPG
with Pillow.

Usage:  python scripts/build-og-image.py
Needs:  python -m pip install -r requirements.txt, and Chrome or Edge installed.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "og-image.svg"
OUT = ROOT / "assets" / "og-image.jpg"
WIDTH, HEIGHT = 1200, 630
SCALE = 2  # render at 2x, then downsample with Lanczos for crisp text

CANDIDATES = [
    os.environ.get("CHROME_PATH", ""),
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    shutil.which("google-chrome") or "",
    shutil.which("chromium") or "",
]


def find_browser() -> str:
    for path in CANDIDATES:
        if path and Path(path).exists():
            return path
    sys.exit("Chrome / Edge not found. Set CHROME_PATH.")


def main() -> None:
    browser = find_browser()
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        page = tmp_dir / "og.html"
        png = tmp_dir / "og.png"
        # Wrap the SVG in a zero-margin HTML page so the viewport maps 1:1.
        page.write_text(
            "<!DOCTYPE html><html><head><meta charset='utf-8'>"
            "<style>html,body{margin:0;padding:0;overflow:hidden;background:#0E1438}"
            "img{display:block}</style></head><body>"
            f"<img src='{SRC.as_uri()}' width='{WIDTH}' height='{HEIGHT}'>"
            "</body></html>",
            encoding="utf-8",
        )
        subprocess.run(
            [
                browser,
                "--headless=new",
                "--disable-gpu",
                "--hide-scrollbars",
                f"--force-device-scale-factor={SCALE}",
                "--allow-file-access-from-files",
                f"--user-data-dir={tmp_dir / 'profile'}",
                f"--window-size={WIDTH},{HEIGHT}",
                "--virtual-time-budget=3000",
                f"--screenshot={png}",
                page.as_uri(),
            ],
            check=True,
            capture_output=True,
            timeout=90,
        )
        with Image.open(png) as img:
            img = img.convert("RGB")
            img = img.crop((0, 0, WIDTH * SCALE, HEIGHT * SCALE))
            img = img.resize((WIDTH, HEIGHT), Image.LANCZOS)
            # subsampling=0 (4:4:4) keeps coloured text edges sharp; 4:2:0 blurs them.
            img.save(OUT, "JPEG", quality=95, subsampling=0, optimize=True, progressive=True)

    print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
