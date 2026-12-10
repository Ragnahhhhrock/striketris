#!/usr/bin/env bash
# Bumps the build version on every module URL in public/index.html (import map, main.js and style.css).
set -euo pipefail
f="$(dirname "$0")/../public/index.html"
cur=$(grep -o 'src/main.js?v=[0-9]*' "$f" | head -1 | sed 's/.*=//')
next=$((cur + 1))
sed -i -E "s/\?v=${cur}\b/?v=${next}/g" "$f"
echo "version ${cur} -> ${next}"
