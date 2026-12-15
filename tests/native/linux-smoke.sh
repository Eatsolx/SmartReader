#!/usr/bin/env bash
# Run in a fresh X server so keyboard and clipboard events never reach the user's desktop.
set -euo pipefail
if [[ ${1:-} != --isolated ]]; then
  exec dbus-run-session -- xvfb-run -a bash "$0" --isolated "${1:-src-tauri/target/release/smartreader-next}"
fi

dir=$(mktemp -d)
export XDG_DATA_HOME="$dir/data" XDG_CONFIG_HOME="$dir/config" XDG_CACHE_HOME="$dir/cache"
export GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1
note="$dir/阅读 smoke.md"
echo 'SmartReader original' > "$note"
"$2" "$note" &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; rm -rf "$dir"' EXIT
window=$(timeout 30 xdotool search --sync --onlyvisible --all --pid "$pid" --name SmartReader | head -1)
xdotool windowfocus --sync "$window"

for _ in {1..40}; do
  xdotool key --clearmodifiers ctrl+a ctrl+c
  if xclip -selection clipboard -o 2>/dev/null | grep -q 'SmartReader original'; then
    xdotool type --clearmodifiers 'SmartReader saved'
    timeout 10 bash -c 'until grep -q "SmartReader saved" "$1"; do sleep 0.2; done' _ "$note"
    echo 'PASS: Linux WebKitGTK opened Markdown, copied the text and autosaved the edit.'
    exit 0
  fi
  sleep 0.2
done
echo 'The editor did not receive the original document.' >&2
exit 1
