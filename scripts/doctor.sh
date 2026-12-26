#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SERVER_PATH="$PROJECT_DIR/server.mjs"
MANAGER_PATH="$SCRIPT_DIR/manage-client-configs.mjs"
TARGET_HOME="${LIGHTROOM_MCP_DOCTOR_HOME:-$HOME}"

PASS_COUNT=0
WARN_COUNT=0
FAIL_COUNT=0

ok()   { echo "[PASS] $1"; PASS_COUNT=$((PASS_COUNT + 1)); }
warn() { echo "[WARN] $1"; WARN_COUNT=$((WARN_COUNT + 1)); }
fail() { echo "[FAIL] $1"; FAIL_COUNT=$((FAIL_COUNT + 1)); }

echo "=================================================="
echo "  Lightroom Controller MCP — System Doctor"
echo "=================================================="

# 1. OS & Architecture
OS_NAME="$(uname -s)"
ARCH="$(uname -m)"
if [[ "$OS_NAME" == "Darwin" ]]; then
  ok "macOS $(sw_vers -productVersion 2>/dev/null || echo unknown) ($ARCH)"
else
  fail "Unsupported OS: $OS_NAME (macOS required)"
fi

# 2. Node.js
NODE_BIN="$(command -v node || true)"
if [[ -n "$NODE_BIN" ]]; then
  NODE_VER="$("$NODE_BIN" -v)"
  NODE_MAJOR="$("$NODE_BIN" -e 'console.log(process.versions.node.split(".")[0])')"
  HAS_WS="$("$NODE_BIN" -e 'console.log(typeof globalThis.WebSocket === "function" ? "yes" : "no")')"
  if [[ "$NODE_MAJOR" -ge 22 && "$HAS_WS" == "yes" ]]; then
    ok "Node.js $NODE_VER at $NODE_BIN (built-in WebSocket available)"
  else
    fail "Node.js $NODE_VER lacks Node >=22 or built-in WebSocket"
  fi
else
  fail "Node.js not found in PATH"
fi

# 3. Project files & syntax
if [[ -f "$SERVER_PATH" ]]; then
  if [[ -n "$NODE_BIN" ]] && "$NODE_BIN" --check "$SERVER_PATH" 2>/dev/null; then
    ok "server.mjs syntax valid ($SERVER_PATH)"
  else
    fail "server.mjs syntax check failed"
  fi
else
  fail "server.mjs missing at $SERVER_PATH"
fi

# 4. Adobe Lightroom (Cloud Desktop)
LR_APP="/Applications/Adobe Lightroom CC/Adobe Lightroom.app"
if [[ -d "$LR_APP" ]]; then
  LR_VER="$(plutil -extract CFBundleShortVersionString raw "$LR_APP/Contents/Info.plist" 2>/dev/null || echo unknown)"
  ok "Adobe Lightroom installed (version $LR_VER)"
else
  warn "Adobe Lightroom CC app not found at $LR_APP"
fi

if pgrep -f "Adobe Lightroom.app/Contents/MacOS/Adobe Lightroom" >/dev/null 2>&1; then
  ok "Adobe Lightroom process is running"
else
  warn "Adobe Lightroom is not currently running"
fi

EXT_CTRL="$(defaults read com.adobe.lightroomCC ExternalControllers_enabled 2>/dev/null || echo unset)"
if [[ "$EXT_CTRL" == "1" ]]; then
  ok "Lightroom ExternalControllers_enabled = 1"
else
  warn "Lightroom ExternalControllers_enabled = $EXT_CTRL (enable in Preferences > Interface > Enable external controllers)"
fi

CONN_FILE="$TARGET_HOME/Library/Application Support/Adobe/Lightroom CC/Connections/connections.json"
if [[ -f "$CONN_FILE" ]]; then
  LR_PORT="$("$NODE_BIN" -e 'const fs=require("fs"); const d=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); console.log(d.port||"");' "$CONN_FILE" 2>/dev/null || true)"
  if [[ -n "$LR_PORT" ]]; then
    ok "connections.json found (port $LR_PORT)"
    if lsof -iTCP:"$LR_PORT" -sTCP:LISTEN -P -n >/dev/null 2>&1; then
      ok "Local port $LR_PORT is actively listening"
    else
      warn "Port $LR_PORT from connections.json is not currently listening"
    fi
  else
    warn "connections.json exists but has no valid port"
  fi
else
  warn "connections.json not found at $CONN_FILE"
fi

# 5. Conflicting external controllers
if pgrep -fi "tourbox|loupedeck" >/dev/null 2>&1; then
  warn "External controller software (TourBox/Loupedeck) is running; may conflict during edits"
else
  ok "No conflicting external controller software detected"
fi

# 6. MCP Client installations & config registrations
echo ""
echo "--- MCP Client Binaries & Desktop Apps ---"
for bin in codex claude gemini agy; do
  if command -v "$bin" >/dev/null 2>&1; then
    ok "CLI '$bin' installed at $(command -v "$bin")"
  else
    warn "CLI '$bin' not found in PATH"
  fi
done
for app in "/Applications/ChatGPT.app" "/Applications/Claude.app" "/Applications/Antigravity.app"; do
  if [[ -d "$app" ]]; then
    ok "Desktop app installed: $app"
  else
    warn "Desktop app not found: $app"
  fi
done

echo ""
echo "--- MCP Client Configuration Registration ---"
if [[ -n "$NODE_BIN" ]]; then
  if ! "$NODE_BIN" "$MANAGER_PATH" check --home "$TARGET_HOME"; then
    fail "Check the registered server paths and client configuration. See docs/USAGE.md."
  fi
fi

# 7. MCP STDIO Handshake Smoke Test
echo ""
echo "--- MCP STDIO Handshake Smoke Test ---"
if [[ -n "$NODE_BIN" && -f "$SERVER_PATH" ]]; then
  SMOKE_OUT="$(
    printf '%s\n%s\n%s\n' \
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"doctor","version":"1.0"}}}' \
      '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
      '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
    | "$NODE_BIN" "$SERVER_PATH" 2>/dev/null
  )"
  if echo "$SMOKE_OUT" | grep -q '"lr_status"' && echo "$SMOKE_OUT" | grep -q '"lightroom-controller-mcp"'; then
    TOOL_COUNT="$(echo "$SMOKE_OUT" | "$NODE_BIN" -e '
      const lines = require("fs").readFileSync(0,"utf8").trim().split("\n");
      const list = JSON.parse(lines[1]);
      console.log(list.result.tools.length);
    ' 2>/dev/null || echo "?")"
    ok "MCP STDIO initialize + tools/list passed ($TOOL_COUNT tools exposed)"
  else
    fail "MCP STDIO smoke test failed"
  fi
fi

echo ""
echo "=================================================="
echo "Summary: PASS=$PASS_COUNT  WARN=$WARN_COUNT  FAIL=$FAIL_COUNT"
echo "=================================================="
if [[ "$FAIL_COUNT" -gt 0 ]]; then
  exit 1
fi
