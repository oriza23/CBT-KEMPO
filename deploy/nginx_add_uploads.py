#!/usr/bin/env python3
"""Sisipkan blok `location /uploads/` sebelum `location / {` di file config Nginx.

Dipakai oleh deploy/update.sh. Idempoten: jika blok sudah ada, file tidak diubah.
"""
import pathlib
import re
import sys

BLOCK = """    location /uploads/ {
        alias /var/www/cbt-uploads/;
        expires 7d;
        add_header Cache-Control "public, max-age=604800, immutable";
        access_log off;
    }

"""


def main() -> int:
    if len(sys.argv) != 2:
        print("Pemakaian: nginx_add_uploads.py <file-config-nginx>", file=sys.stderr)
        return 2
    path = pathlib.Path(sys.argv[1])
    text = path.read_text()
    if re.search(r"^[ \t]*location /uploads/ \{", text, re.MULTILINE):
        return 0
    match = re.search(r"^[ \t]*location / \{", text, re.MULTILINE)
    if not match:
        print(f"Tidak menemukan location / di {path}", file=sys.stderr)
        return 1
    path.write_text(text[: match.start()] + BLOCK + text[match.start():])
    return 0


if __name__ == "__main__":
    sys.exit(main())
