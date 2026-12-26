#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_DIR"

VERSION="$(node -p 'require("./package.json").version')"
ARCH="$(uname -m)"
DIST_DIR="$PROJECT_DIR/dist"

echo "=== [1/4] 전체 문법 및 테스트 검증 (npm run test:all) ==="
npm run test:all

echo ""
echo "=== [2/4] 배포 디렉터리 초기화 ($DIST_DIR) ==="
rm -rf "$DIST_DIR"
mkdir -p "$DIST_DIR"

echo ""
echo "=== [3/4] npm 패키지 tarball 생성 ==="
npm pack --pack-destination "$DIST_DIR"

if [[ "$(uname -s)" == "Darwin" ]] && command -v swiftc >/dev/null 2>&1; then
  echo ""
  echo "=== [4/4] macOS LightLoom.app 빌드 및 ZIP 패키징 ==="
  APP_PATH="$DIST_DIR/LightLoom.app"
  ZIP_PATH="$DIST_DIR/LightLoom-${VERSION}-macOS-${ARCH}.zip"
  bash studio/room/build.sh --force "$APP_PATH"
  ditto -c -k --sequesterRsrc --keepParent "$APP_PATH" "$ZIP_PATH"
  rm -rf "$APP_PATH"
else
  echo ""
  echo "=== [4/4] macOS swiftc 미감지 — LightLoom.app 빌드를 건너뜁니다 ==="
fi

echo ""
echo "=== SHA-256 체크섬 생성 ==="
(
  cd "$DIST_DIR"
  shasum -a 256 -- *.tgz *.zip 2>/dev/null > SHA256SUMS.txt || shasum -a 256 -- *.tgz > SHA256SUMS.txt
  cat SHA256SUMS.txt
)

echo ""
echo "배포 패키지 생성 완료: $DIST_DIR"
ls -lh "$DIST_DIR"
