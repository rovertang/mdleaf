#!/usr/bin/env bash
# Build mdLeaf for Linux (deb + AppImage) on a Debian/Ubuntu host or WSL.
# Usage: bash installer/linux/build-linux.sh
set -euo pipefail
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$HOME/.cargo/bin:$PATH"

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SRC="$HOME/mdleaf-linux"
TARGET="$HOME/mdleaf-linux-target"
mkdir -p "$ROOT/output/linux"

export CARGO_TARGET_DIR="$TARGET"
export RUSTFLAGS="--remap-path-prefix=$HOME=/build --remap-path-prefix=$ROOT=/src --remap-path-prefix=$SRC=/src"

echo "[1/6] sync sources"
rm -rf "$SRC"
mkdir -p "$SRC"
rsync -a --exclude node_modules --exclude dist --exclude target "$ROOT/app/" "$SRC/app/"
rsync -a --exclude target "$ROOT/server/" "$SRC/server/"

echo "[2/6] pnpm install"
(cd "$SRC/app" && pnpm install --registry=https://registry.npmmirror.com)

echo "[3/6] frontend"
(cd "$SRC/app" && node tools/build.mjs)

echo "[4/6] linux server binary"
mkdir -p "$SRC/app/src-tauri/resources"
(cd "$SRC/server" && cargo build --release)
cp "$TARGET/release/mdleaf-server" "$SRC/app/src-tauri/resources/mdleaf-serve"
rm -f "$SRC/app/src-tauri/resources/mdleaf-serve.exe"

echo "[5/6] tauri build (deb + appimage)"
(cd "$SRC/app" && node node_modules/@tauri-apps/cli/tauri.js build --bundles deb,appimage)

echo "[6/6] copy artifacts"
cp "$TARGET"/release/bundle/deb/*.deb "$ROOT/output/linux/" 2>/dev/null || true
cp "$TARGET"/release/bundle/appimage/*.AppImage "$ROOT/output/linux/" 2>/dev/null || true
ls -lh "$ROOT/output/linux/"
echo LINUX_BUILD_DONE