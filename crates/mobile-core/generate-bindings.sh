#!/usr/bin/env bash
#
# Build the core for every mobile target and generate the Swift and Kotlin
# bindings from the compiled library.
#
# Why from the *library* and not from a `.udl` file: this crate uses UniFFI's
# proc-macro mode, so the interface is the Rust source and the metadata lives in
# the compiled artifact. Generating from the artifact means the bindings cannot
# describe a function the library does not export — which is the whole reason
# not to hand-write FFI twice.
#
#   ./generate-bindings.sh            # host library + bindings only (fast)
#   ./generate-bindings.sh android    # + the three Android ABIs
#   ./generate-bindings.sh ios        # + device and simulator slices, XCFramework
#   ./generate-bindings.sh all
#
# Requirements, by target:
#   android  ANDROID_NDK_HOME, and `rustup target add aarch64-linux-android
#            armv7-linux-androideabi x86_64-linux-android`
#   ios      A full Xcode (not just Command Line Tools) and `rustup target add
#            aarch64-apple-ios aarch64-apple-ios-sim`. If `xcode-select -p`
#            reports CommandLineTools, set DEVELOPER_DIR instead of running
#            `sudo xcode-select -s`:
#              export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
set -euo pipefail

CRATE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE="$(cd "$CRATE_DIR/../.." && pwd)"
OUT="$CRATE_DIR/bindings"
LIB=astral_core
PKG=astral-mobile-core
WHAT="${1:-host}"

cd "$WORKSPACE"

# ── The generator ────────────────────────────────────────────────────────────
# Run as a bin of this crate, so it is always built from the same `uniffi`
# version as the library it is about to read. A mismatched standalone
# `uniffi-bindgen` reads metadata it does not understand.
bindgen() { cargo run -q -p "$PKG" --features bindgen --bin uniffi-bindgen -- "$@"; }

# ── Android ──────────────────────────────────────────────────────────────────
build_android() {
  : "${ANDROID_NDK_HOME:?set ANDROID_NDK_HOME to your NDK, e.g. \$ANDROID_HOME/ndk/27.2.12479018}"
  local host_tag
  case "$(uname -s)" in
    Darwin) host_tag=darwin-x86_64 ;;   # the NDK ships only this, and it runs under Rosetta
    Linux)  host_tag=linux-x86_64 ;;
    *) echo "unsupported host for the Android NDK" >&2; exit 1 ;;
  esac
  local ndk_bin="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$host_tag/bin"

  # API 24 is the lowest the NDK still ships a sysroot for; `docs/` claims
  # Android 9+ (API 28), so this is the floor and not the target.
  local -a triples=(aarch64-linux-android armv7-linux-androideabi x86_64-linux-android)
  local -a clangs=(aarch64-linux-android24-clang armv7a-linux-androideabi24-clang x86_64-linux-android24-clang)
  local -a abis=(arm64-v8a armeabi-v7a x86_64)

  for i in "${!triples[@]}"; do
    local triple="${triples[$i]}"
    local var="CARGO_TARGET_$(echo "$triple" | tr 'a-z-' 'A-Z_')_LINKER"
    echo "── android: $triple"
    env "$var=$ndk_bin/${clangs[$i]}" \
        "CC_${triple//-/_}=$ndk_bin/${clangs[$i]}" \
        "AR_${triple//-/_}=$ndk_bin/llvm-ar" \
        cargo build -p "$PKG" --target "$triple" --release
    mkdir -p "$OUT/android/jniLibs/${abis[$i]}"
    cp "target/$triple/release/lib$LIB.so" "$OUT/android/jniLibs/${abis[$i]}/"
  done
}

# ── iOS ──────────────────────────────────────────────────────────────────────
build_ios() {
  if ! xcrun --sdk iphoneos --show-sdk-path >/dev/null 2>&1; then
    echo "no iPhoneOS SDK. Install Xcode and either run" >&2
    echo "  sudo xcode-select -s /Applications/Xcode.app/Contents/Developer" >&2
    echo "or export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer" >&2
    exit 1
  fi
  for triple in aarch64-apple-ios aarch64-apple-ios-sim; do
    echo "── ios: $triple"
    cargo build -p "$PKG" --target "$triple" --release
  done

  # An XCFramework rather than a bare `.a`, because Xcode needs the device and
  # simulator slices kept apart — they are both arm64 and `lipo` cannot hold
  # two slices of one architecture in a fat archive.
  local fw="$OUT/ios/AstralCoreFFI.xcframework"
  rm -rf "$fw" "$OUT/ios/headers"
  mkdir -p "$OUT/ios/headers"
  cp "$OUT/swift/${LIB}FFI.h" "$OUT/ios/headers/"
  # `module.modulemap` is the name Xcode looks for inside an XCFramework.
  sed "s/${LIB}FFI.h/${LIB}FFI.h/" "$OUT/swift/${LIB}FFI.modulemap" \
    > "$OUT/ios/headers/module.modulemap"
  xcodebuild -create-xcframework \
    -library "target/aarch64-apple-ios/release/lib$LIB.a" -headers "$OUT/ios/headers" \
    -library "target/aarch64-apple-ios-sim/release/lib$LIB.a" -headers "$OUT/ios/headers" \
    -output "$fw"
}

# ── Bindings ─────────────────────────────────────────────────────────────────
generate() {
  # From the host library: the metadata is architecture-independent, and this
  # avoids needing a cross-built artifact just to read the interface.
  cargo build -q -p "$PKG" --release
  local host_lib
  for ext in dylib so; do
    [ -f "target/release/lib$LIB.$ext" ] && host_lib="target/release/lib$LIB.$ext"
  done
  : "${host_lib:?host library not found}"

  rm -rf "$OUT/swift" "$OUT/kotlin"
  mkdir -p "$OUT/swift" "$OUT/kotlin"
  bindgen generate --library "$host_lib" --language swift --out-dir "$OUT/swift" --no-format
  bindgen generate --library "$host_lib" --language kotlin --out-dir "$OUT/kotlin" --no-format

  # The generated Swift is type-checked against the iOS SDK when one is
  # available. Generating bindings nobody compiles is how a `class` field name
  # that is a reserved word on both platforms reaches a platform agent.
  if xcrun --sdk iphoneos --show-sdk-path >/dev/null 2>&1; then
    ( cd "$OUT/swift" && xcrun swiftc -typecheck \
        -sdk "$(xcrun --sdk iphoneos --show-sdk-path)" -target arm64-apple-ios16.0 \
        -Xcc "-fmodule-map-file=${LIB}FFI.modulemap" -I . "$LIB.swift" )
    echo "swift: type-checks against the iOS SDK"
  else
    echo "swift: generated but NOT type-checked (no iPhoneOS SDK on this machine)"
  fi
}

case "$WHAT" in
  host)    generate ;;
  android) generate; build_android ;;
  ios)     generate; build_ios ;;
  all)     generate; build_android; build_ios ;;
  *) echo "usage: $0 [host|android|ios|all]" >&2; exit 1 ;;
esac

echo
echo "bindings:"
find "$OUT" -type f \( -name '*.swift' -o -name '*.kt' -o -name '*.h' -o -name '*.modulemap' -o -name '*.so' \) \
  | sed "s|^$CRATE_DIR/|  |"
