#!/bin/bash
set -e

echo "🚀 Astral — AI-Agent Browser"
echo "=============================="

# Detect OS
OS="$(uname -s)"

# ── Install dependencies ──────────────────────────────────────────────

echo "📦 Checking dependencies..."

# Rust
if ! command -v cargo &>/dev/null; then
  echo "Installing Rust..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  source "$HOME/.cargo/env"
fi

# Node / pnpm
if ! command -v node &>/dev/null; then
  echo "Installing Node.js..."
  if [[ "$OS" == "Darwin" ]]; then
    brew install node
  else
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
  fi
fi

if ! command -v pnpm &>/dev/null; then
  echo "Installing pnpm..."
  npm install -g pnpm
fi

# Tauri system deps
if [[ "$OS" == "Darwin" ]]; then
  # macOS — Xcode CLI tools
  if ! xcode-select -p &>/dev/null; then
    echo "Installing Xcode CLI tools..."
    xcode-select --install
    echo "⏳ Waiting for Xcode CLI tools... press Enter when done."
    read -r
  fi
elif [[ "$OS" == "Linux" ]]; then
  # Linux — Tauri deps
  if ! dpkg -s libwebkit2gtk-4.1-dev &>/dev/null 2>&1; then
    echo "Installing Tauri Linux dependencies..."
    sudo apt-get update
    sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
      libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
  fi
fi

# ── Install project deps ─────────────────────────────────────────────

cd "$(dirname "$0")"

echo "📦 Installing JS dependencies..."
pnpm install

echo "🔨 Building Rust (first build takes ~5min)..."
cargo build 2>&1 | tail -3

# ── Run ───────────────────────────────────────────────────────────────

echo ""
echo "✅ Ready — launching Astral..."
echo ""
cd apps/desktop && cargo tauri dev
