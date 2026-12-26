#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MANAGER_PATH="$SCRIPT_DIR/manage-client-configs.mjs"

DRY_RUN=0
AUTO_YES=0
PURGE_STATE=0
TARGETS="codex,claudeCode,claudeDesktop,gemini,antigravity"
TARGET_HOME="$HOME"

usage() {
  cat <<EOF
Lightroom Controller MCP — macOS 제거 스크립트

사용법:
  bash scripts/uninstall.sh [옵션]

옵션:
  --dry-run             실제 변경 없이 제거 예정 내역만 출력
  --yes                 확인 프롬프트 없이 진행
  --purge-state         로컬 페어링/스냅샷 상태 디렉터리(~/.config/lightroom-controller-mcp)도 함께 삭제
  --targets <list>      제거 대상 선택 (기본: codex,claudeCode,claudeDesktop,gemini,antigravity)
  --home <dir>          테스트용 대체 HOME 디렉터리 지정
  -h, --help            도움말 표시
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --yes) AUTO_YES=1; shift ;;
    --purge-state) PURGE_STATE=1; shift ;;
    --targets) TARGETS="$2"; shift 2 ;;
    --home) TARGET_HOME="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "알 수 없는 옵션: $1" >&2; usage; exit 1 ;;
  esac
done

NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "오류: node 실행 파일을 찾을 수 없습니다." >&2
  exit 1
fi

echo "=== 현재 등록 상태 ==="
"$NODE_BIN" "$MANAGER_PATH" status --home "$TARGET_HOME"

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo ""
  echo "=== Dry-run 제거 미리보기 ==="
  "$NODE_BIN" "$MANAGER_PATH" uninstall --home "$TARGET_HOME" --targets "$TARGETS" --dry-run
  if [[ "$PURGE_STATE" -eq 1 ]]; then
    echo "상태 디렉터리 삭제 예정: $TARGET_HOME/.config/lightroom-controller-mcp"
  fi
  exit 0
fi

if [[ "$AUTO_YES" -ne 1 ]]; then
  echo ""
  echo "※ lightroom-controller 항목만 제거하며 다른 MCP 서버 설정은 유지됩니다."
  read -r -p "계속하시겠습니까? (y/N): " CONFIRM
  if [[ "$CONFIRM" != "y" && "$CONFIRM" != "Y" ]]; then
    echo "제거를 취소했습니다."
    exit 0
  fi
fi

echo ""
echo "=== lightroom-controller MCP 등록 제거 ==="
"$NODE_BIN" "$MANAGER_PATH" uninstall --home "$TARGET_HOME" --targets "$TARGETS"

if [[ "$PURGE_STATE" -eq 1 ]]; then
  STATE_DIR="$TARGET_HOME/.config/lightroom-controller-mcp"
  if [[ -d "$STATE_DIR" ]]; then
    rm -rf "$STATE_DIR"
    echo "상태 디렉터리 삭제 완료: $STATE_DIR"
  fi
fi

echo "제거가 완료되었습니다."
