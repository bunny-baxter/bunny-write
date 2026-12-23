#!/bin/bash
# Build Bunny Write and install it in /Applications, replacing the copy there.
# Run it again after making changes.
set -euo pipefail
cd "$(dirname "$0")/.."

built="target/release/bundle/macos/Bunny Write.app"
installed="/Applications/Bunny Write.app"
# Matches the app run from either place, but not `tauri dev`, which has no .app.
process="/Bunny Write\.app/Contents/MacOS/"

npx tauri build

if pgrep -qf "$process"; then
  # Waiting for Return does more than ask: the app saves when its window loses
  # focus, so once you're typing here there's nothing unsaved to lose.
  printf 'Bunny Write is running. Press Return to quit it and install, or Ctrl-C to stop. '
  read -r
  pkill -f "$process" || true
  while pgrep -qf "$process"; do sleep 0.1; done
fi

# Moved rather than copied, so Spotlight and the Dock only ever see one.
rm -rf "$installed"
mv "$built" "$installed"
open "$installed"
echo "Installed $installed"
