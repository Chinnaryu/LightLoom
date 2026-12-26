#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SERVER_PATH="$PROJECT_DIR/server.mjs"
MANAGER_PATH="$SCRIPT_DIR/manage-client-configs.mjs"

ALLOW_WRITES=1
NO_DIALOG=1
DRY_RUN=0
AUTO_YES=0
TARGETS="codex,claudeCode,claudeDesktop,gemini,antigravity"
TARGET_HOME="$HOME"

usage() {
  cat <<EOF
Lightroom Controller MCP — macOS 설치 스크립트

사용법:
  bash scripts/install.sh [옵션]

옵션:
  --allow-writes        편집 모드(--allow-writes)로 등록 (기본값)
  --read-only           읽기 전용 모드로 등록 (모든 사진 보정 적용 차단)
  --no-dialog           작업마다 macOS 허용 팝업 생략 (기본값, 스냅샷·롤백·락은 유지)
  --with-dialog         매 보정 적용마다 macOS 네이티브 확인 대화상자 표시
  --dry-run             설정 파일을 변경하지 않고 적용 예정 내역만 출력
  --yes                 확인 프롬프트 없이 진행
  --targets <list>      등록 대상 선택 (기본: codex,claudeCode,claudeDesktop,gemini,antigravity)
  --home <dir>          테스트용 대체 HOME 디렉터리 지정
  -h, --help            도움말 표시
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --allow-writes) ALLOW_WRITES=1; shift ;;
    --read-only) ALLOW_WRITES=0; shift ;;
    --no-dialog) NO_DIALOG=1; shift ;;
    --with-dialog) NO_DIALOG=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --yes) AUTO_YES=1; shift ;;
    --targets) TARGETS="$2"; shift 2 ;;
    --home) TARGET_HOME="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "알 수 없는 옵션: $1" >&2; usage; exit 1 ;;
  esac
done

echo "=== [1/6] macOS 및 CPU 아키텍처 확인 ==="
OS_NAME="$(uname -s)"
ARCH="$(uname -m)"
if [[ "$OS_NAME" != "Darwin" ]]; then
  echo "오류: 이 설치 스크립트는 macOS(Darwin) 전용입니다. 현재 OS: $OS_NAME" >&2
  exit 1
fi
MACOS_VER="$(sw_vers -productVersion 2>/dev/null || echo unknown)"
echo "OS: macOS $MACOS_VER ($ARCH)"
if [[ "$ARCH" == "arm64" ]]; then
  echo "Apple Silicon (arm64) 확인 완료."
else
  echo "경고: Apple Silicon(arm64)이 아닌 환경($ARCH)입니다. 계속 진행합니다."
fi

echo ""
echo "=== [2/6] Node.js 호환성 확인 ==="
NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "오류: node 실행 파일을 PATH에서 찾을 수 없습니다. Node.js 22 이상을 설치하세요." >&2
  exit 1
fi
NODE_VERSION="$("$NODE_BIN" -v)"
NODE_MAJOR="$("$NODE_BIN" -e 'console.log(process.versions.node.split(".")[0])')"
HAS_WS="$("$NODE_BIN" -e 'console.log(typeof globalThis.WebSocket === "function" ? "yes" : "no")')"
echo "Node 경로: $NODE_BIN"
echo "Node 버전: $NODE_VERSION (내장 WebSocket: $HAS_WS)"
if [[ "$NODE_MAJOR" -lt 22 || "$HAS_WS" != "yes" ]]; then
  echo "오류: Node.js 22 이상 및 내장 WebSocket 지원이 필요합니다." >&2
  exit 1
fi

echo ""
echo "=== [3/6] 프로젝트 파일 및 문법 검증 ==="
if [[ ! -f "$SERVER_PATH" || ! -f "$MANAGER_PATH" ]]; then
  echo "오류: 필수 프로젝트 파일이 없습니다 ($SERVER_PATH)." >&2
  exit 1
fi
chmod +x "$SERVER_PATH" "$SCRIPT_DIR/approve-plan.mjs" "$SCRIPT_DIR/install.sh" "$SCRIPT_DIR/uninstall.sh" "$SCRIPT_DIR/doctor.sh" 2>/dev/null || true
"$NODE_BIN" --check "$SERVER_PATH"
"$NODE_BIN" --check "$PROJECT_DIR/mcp-entry.mjs"
for f in "$PROJECT_DIR"/src/*/*.mjs "$PROJECT_DIR"/scripts/*.mjs "$PROJECT_DIR"/studio/room/*.mjs; do
  "$NODE_BIN" --check "$f"
done
echo "프로젝트 파일 및 문법 검증 통과: $SERVER_PATH"

echo ""
echo "=== [4/6] 기존 MCP 등록 상태 확인 ==="
"$NODE_BIN" "$MANAGER_PATH" status --home "$TARGET_HOME"

echo ""
echo "=== [5/6] 등록 계획 확인 ==="
MODE_LABEL="read-only (기본 안전 모드)"
EXTRA_ARGS=()
if [[ "$ALLOW_WRITES" -eq 1 ]]; then
  if [[ "$NO_DIALOG" -eq 1 ]]; then
    MODE_LABEL="edit-approved (--allow-writes --no-dialog, 작업별 팝업 없음)"
    EXTRA_ARGS+=(--allow-writes --no-dialog)
  else
    MODE_LABEL="edit-approved (--allow-writes, 매 작업 macOS 승인 팝업)"
    EXTRA_ARGS+=(--allow-writes)
  fi
fi
echo "절대 경로: $NODE_BIN $SERVER_PATH"
echo "실행 모드: $MODE_LABEL"
echo "대상 클라이언트 설정: $TARGETS"
echo "※ 다른 MCP 서버 설정은 삭제하거나 덮어쓰지 않으며, 변경 전 타임스탬프 백업이 생성됩니다."

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo ""
  echo "=== [6/6] Dry-run 미리보기 ==="
  "$NODE_BIN" "$MANAGER_PATH" install \
    --home "$TARGET_HOME" \
    --node "$NODE_BIN" \
    --server "$SERVER_PATH" \
    --targets "$TARGETS" \
    --dry-run \
    ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}
  exit 0
fi

if [[ "$AUTO_YES" -ne 1 ]]; then
  echo ""
  read -r -p "위 설정 파일들에 lightroom-controller MCP를 등록하시겠습니까? (y/N): " CONFIRM
  if [[ "$CONFIRM" != "y" && "$CONFIRM" != "Y" ]]; then
    echo "설치를 취소했습니다. 변경된 파일이 없습니다."
    exit 0
  fi
fi

echo ""
echo "=== [6/6] MCP 클라이언트 등록 실행 ==="
"$NODE_BIN" "$MANAGER_PATH" install \
  --home "$TARGET_HOME" \
  --node "$NODE_BIN" \
  --server "$SERVER_PATH" \
  --targets "$TARGETS" \
  ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}

echo ""
echo "설치가 완료되었습니다. 다음 명령으로 전체 진단을 실행할 수 있습니다:"
echo "  bash \"$SCRIPT_DIR/doctor.sh\""
