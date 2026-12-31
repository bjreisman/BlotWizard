#!/bin/zsh
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

# Finder launches .command files with a minimal PATH; include Homebrew/local Node locations.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

PORT=5178
URL="http://localhost:${PORT}"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Error: Node.js and npm are required to run BlotWizard."
  echo "Install Node.js from https://nodejs.org or via Homebrew (brew install node)."
  echo ""
  read -k 1 "?Press any key to close..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies (first run)..."
  ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install
  echo ""
fi

if lsof -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1 || curl -sf "$URL" >/dev/null 2>&1; then
  echo "BlotWizard is already running at $URL — opening in your browser..."
  open "$URL"
  sleep 1
  exit 0
fi

echo "========================================"
echo "  BlotWizard is running at $URL"
echo "  Close this window or press Ctrl+C to stop."
echo "========================================"
echo ""

npx vite --port "$PORT" --strictPort --open
