# Astral for iOS and iPadOS.
#
# `make` on its own prints this list. The two commands worth knowing:
#
#   make verify     the layout engine, compiled and checked. Needs no Xcode.
#   make project    generates Astral.xcodeproj, then open it.

# If `xcode-select -p` says CommandLineTools but Xcode.app is installed, every
# Xcode command below fails with "requires Xcode". `xcode-select -p` reports what
# is *selected*, not what is *installed* — and selecting it needs sudo. Pointing
# DEVELOPER_DIR at it does not, so this does it for you when Xcode is there.
ifneq ($(wildcard /Applications/Xcode.app),)
export DEVELOPER_DIR ?= /Applications/Xcode.app/Contents/Developer
endif

SIM ?= iPhone 17
BUNDLE := tech.perseusoft.astral

.DEFAULT_GOAL := help

.PHONY: help
help:
	@echo "Astral — iOS / iPadOS"
	@echo ""
	@echo "Works with the Swift toolchain alone (no Xcode):"
	@echo "  make verify     build the layout engine and run every layout check"
	@echo "  make check      run the layout checks only"
	@echo "  make table      print what each window size decides"
	@echo ""
	@echo "Needs a full Xcode install:"
	@echo "  make project     generate Astral.xcodeproj from project.yml"
	@echo "  make open        generate, then open it"
	@echo "  make test        swift test — 21 XCTest cases"
	@echo "  make build-sim   xcodebuild against a simulator (SIM=\"$(SIM)\")"
	@echo "  make run         build, install and launch on the simulator"
	@echo "  make verify-core run the Swift <-> Rust contract check on a simulator"
	@echo ""
	@echo "verify-core needs the xcframework:"
	@echo "  (cd ../../crates/mobile-core && ./generate-bindings.sh ios)"
	@echo ""
	@echo "The .xcodeproj is generated and gitignored — see README.md."

# ── No Xcode required ───────────────────────────────────────────────────────
# These compile against the macOS SDK. The layout engine has no UI in it, so
# every responsive decision is real, executed, asserted code on any machine with
# a Swift toolchain.

.PHONY: verify
verify: build check

.PHONY: build
build:
	swift build --product astral-layout-check
	swift build --target AstralUI

.PHONY: check
check:
	swift run astral-layout-check

.PHONY: table
table:
	swift run astral-layout-check --table

# ── Xcode required ──────────────────────────────────────────────────────────

.PHONY: project
project:
	@command -v xcodegen >/dev/null 2>&1 || { \
		echo "xcodegen not found. Install it with:"; \
		echo "  brew install xcodegen"; \
		echo "or see https://github.com/yonaskolb/XcodeGen"; \
		exit 1; }
	xcodegen generate
	@echo "Generated Astral.xcodeproj (gitignored — regenerate any time)."

.PHONY: open
open: project
	open Astral.xcodeproj

.PHONY: test
test:
	swift test

XCFRAMEWORK := ../../crates/mobile-core/bindings/ios/AstralCoreFFI.xcframework

.PHONY: bindings-check
bindings-check:
	@test -d $(XCFRAMEWORK) || { \
		echo "Missing $(XCFRAMEWORK)."; \
		echo "It is a build artefact, gitignored on purpose. Generate it with:"; \
		echo "  (cd ../../crates/mobile-core && ./generate-bindings.sh ios)"; \
		exit 1; }

.PHONY: build-sim
build-sim: bindings-check project
	xcodebuild \
		-project Astral.xcodeproj \
		-scheme Astral \
		-destination 'platform=iOS Simulator,name=$(SIM)' \
		-derivedDataPath .build/xcode \
		build

APP := .build/xcode/Build/Products/Debug-iphonesimulator/Astral.app

.PHONY: run
run: build-sim
	xcrun simctl boot "$(SIM)" 2>/dev/null || true
	xcrun simctl install "$(SIM)" $(APP)
	xcrun simctl launch "$(SIM)" $(BUNDLE)

# Runs the Swift layout engine and the Rust one against the same viewports and
# compares, plus prism, provenance and a keychain round trip. 20 checks.
.PHONY: verify-core
verify-core: build-sim
	xcrun simctl boot "$(SIM)" 2>/dev/null || true
	xcrun simctl install "$(SIM)" $(APP)
	xcrun simctl terminate "$(SIM)" $(BUNDLE) 2>/dev/null || true
	xcrun simctl launch "$(SIM)" $(BUNDLE) -astral-verify-core
	@echo "Look at the simulator: 20/20 should be green."

# The panel canvas, populated, without driving the keyboard.
.PHONY: demo
demo: build-sim
	xcrun simctl boot "$(SIM)" 2>/dev/null || true
	xcrun simctl install "$(SIM)" $(APP)
	xcrun simctl terminate "$(SIM)" $(BUNDLE) 2>/dev/null || true
	xcrun simctl launch "$(SIM)" $(BUNDLE) -astral-seed-demo-turn

.PHONY: clean
clean:
	rm -rf .build Astral.xcodeproj
