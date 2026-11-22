#!/usr/bin/env bash
# Build mdLeaf for macOS (x64 / arm64 / universal) on a Mac with Xcode CLT.
# Usage: bash installer/macos/build-macos.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/output/macos"
export RUSTFLAGS="--remap-path-prefix=$HOME=/build --remap-path-prefix=$ROOT=/src"
mkdir -p "$OUT" "$ROOT/temp"

command -v xcode-select >/dev/null || { echo "Xcode Command Line Tools required"; exit 1; }
xcode-select -p >/dev/null || { echo "run: xcode-select --install"; exit 1; }
command -v cargo >/dev/null || { echo "Rust required (rustup)"; exit 1; }
command -v node >/dev/null || { echo "Node.js required"; exit 1; }

echo "[1/6] dependencies + frontend"
(cd "$ROOT/app" && pnpm install && node tools/build.mjs)

echo "[2/6] rust targets"
rustup target add x86_64-apple-darwin aarch64-apple-darwin

echo "[3/6] mac server binary"
mkdir -p "$ROOT/app/src-tauri/resources"
(cd "$ROOT/server" && cargo build --release)
cp "$ROOT/server/target/release/mdleaf-server" "$ROOT/app/src-tauri/resources/mdleaf-serve"
rm -f "$ROOT/app/src-tauri/resources/mdleaf-serve.exe"

echo "[4/6] build apps"
cd "$ROOT/app"
node node_modules/@tauri-apps/cli/tauri.js build --target x86_64-apple-darwin --bundles app
node node_modules/@tauri-apps/cli/tauri.js build --target aarch64-apple-darwin --bundles app
node node_modules/@tauri-apps/cli/tauri.js build --target universal-apple-darwin --bundles app

echo "[5/6] package dmg"
mkdmg() {
  local app="$1" out="$2"
  local stage
  stage="$(mktemp -d)"
  cp -R "$app" "$stage/mdLeaf.app"
  ln -sfn /Applications "$stage/Applications"
  rm -f "$out"
  hdiutil create -volname "mdLeaf" -srcfolder "$stage" -ov -format UDZO "$out" >/dev/null
  hdiutil verify "$out" >/dev/null
  rm -rf "$stage"
  echo "  $out"
}
mkdmg "src-tauri/target/x86_64-apple-darwin/release/bundle/macos/mdLeaf.app" "$OUT/mdLeaf_0.1.0_macos_x64.dmg"
mkdmg "src-tauri/target/aarch64-apple-darwin/release/bundle/macos/mdLeaf.app" "$OUT/mdLeaf_0.1.0_macos_arm64.dmg"
mkdmg "src-tauri/target/universal-apple-darwin/release/bundle/macos/mdLeaf.app" "$OUT/mdLeaf_0.1.0_macos_universal.dmg"

echo "[6/6] zip universal app"
cd "src-tauri/target/universal-apple-darwin/release/bundle/macos"
ditto -c -k --sequesterRsrc --keepParent mdLeaf.app "$OUT/mdLeaf_0.1.0_macos_universal.app.zip"
ls -lh "$OUT"
