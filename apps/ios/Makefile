# Astral for iOS and iPadOS.
#
# `make` on its own prints this list. The two commands worth knowing:
#
#   make verify     the layout engine, compiled and checked. Needs no Xcode.
#   make project    generates Astral.xcodeproj, then open it.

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
	@echo "  make project    generate Astral.xcodeproj from project.yml"
	@echo "  make open       generate, then open it"
	@echo "  make test       swift test (XCTest ships inside Xcode)"
	@echo "  make build-sim  xcodebuild against an iPhone simulator"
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

.PHONY: build-sim
build-sim: project
	xcodebuild \
		-project Astral.xcodeproj \
		-scheme Astral \
		-destination 'platform=iOS Simulator,name=iPhone 15,OS=latest' \
		build

.PHONY: clean
clean:
	rm -rf .build Astral.xcodeproj
