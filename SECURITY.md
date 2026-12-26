# 보안 정책 (SECURITY.md)

`lightroom-controller-mcp`는 사용자의 원본 사진 라이브러리와 로컬 시스템을 보호하기 위해 다음 보안 통제를 적용합니다. 강제되지 않는 범위와 알려진 위험도 함께 적습니다.

## 채팅 기능

**LightLoom 채팅(`studio/room`)**: `npm run studio:build` 후 `npm run studio:start`로 실행합니다. 채팅의 AI(Codex, Claude, Antigravity)는 슬라이더 변경과 지원 기능 실행을 제안합니다. 적용하려면 macOS 확인 창에서 승인해야 합니다. **현재 사진**을 켜면 미리보기와 조회 가능한 보정값을 선택한 AI에 전송합니다. `127.0.0.1:7690`으로는 로컬 프로그램이 최근 메시지를 읽거나 글을 올릴 수 있지만 AI 실행이나 보정 적용은 할 수 없습니다. 설치·사용법은 [사용 안내](docs/USAGE.md)를 보세요.

## 핵심 보안 통제 항목

1. **기본 실행 모드 = 읽기 전용 (`read-only`)**: `--allow-writes` 플래그 또는 `LIGHTROOM_MCP_ALLOW_WRITES=1` 없이 실행하면 모든 쓰기 경로가 `READ_ONLY_MODE`로 차단됩니다.
2. **승인 게이트 (슬라이더 값 변경만)**: `lr_apply_edit_plan`, `lr_set_values`, `lr_restore_snapshot`은 `ApprovalGate`를 거칩니다. `--no-dialog`(`install.sh` 기본값)에서는 **사용자 확인 없이 자동 승인**합니다. `lr_quick_action`, `lr_presets_and_profiles`, `lr_masking`, `lr_crop_and_geometry`, `lr_remove_and_heal`, `lr_rate_and_organize`, `lr_view_and_tool`은 게이트를 거치지 않습니다(`setCropBounds`는 예외로 게이트와 자동 스냅샷을 거칩니다).
3. **사진 삭제 미구현**: 사진·원본 파일을 삭제하는 도구는 없습니다. 마스크 삭제(`deleteMaskGroup`, `deleteMaskComponent`, `deleteAllMasks`)와 전체 보정 초기화(`resetAllDevelopAdjustments`)는 **허용**됩니다.
4. **무승인 내보내기 및 외부 전송 차단**: `export`, `exportWithPrevious`, `openExport`, `shareAlbumWithName`, `viewSharedAlbumOnWeb`, `editInPhotoshop` 명령을 금지합니다.
5. **외부 API**: MCP 서버는 외부 HTTP/유료 API를 호출하지 않고 루프백만 사용합니다. LightLoom은 설치된 AI CLI를 실행하므로 구독 사용량이 발생합니다. API 키 환경 변수는 CLI에 넘기지 않으며, Codex와 Claude는 구독 로그인을 확인합니다(Antigravity 확인 절차는 없습니다).
6. **인증 정보 로그 노출 금지**: `RedactingLogger`가 `guid`, `token`, `secret`, `key`, `signature`, `hmac` 키와 UUID 패턴을 자동 마스킹하며, 페어링 GUID는 어떤 MCP 도구 응답에도 포함되지 않습니다. 상태 파일은 `0700`/`0600` 권한으로 저장됩니다.
7. **불필요한 외부 의존성 배제**: `package.json`의 런타임 `dependencies`는 0개입니다. Node.js 22+ 내장 `WebSocket`과 표준 모듈만 사용합니다.
8. **로컬 루프백 주소 강제**: `assertLoopbackEndpoint`가 `127.0.0.1`, `localhost`, `::1` 외의 모든 호스트를 `NON_LOOPBACK_BLOCKED`로 거부합니다.
9. **허용 목록(Allowlist) 및 도구별 액션 Enum 제한**: 허용 목록의 Controller API 명령만 전송하며, `lr_quick_action`, `lr_masking`, `lr_crop_and_geometry`, `lr_remove_and_heal`, `lr_rate_and_organize`, `lr_view_and_tool` 모두 각 도구에 정의된 액션 집합 외의 명령 전달을 코드 수준에서 차단합니다.
10. **입력값 및 파라미터 범위 검증**: 모든 파라미터 ID, 숫자(유한수), 식별자(경로 조작 차단), 제어 문자, 프로토타입 오염 키를 검증하고, `Temperature`에 Kelvin 값(예: `5500`)을 입력하는 단위 불일치(`UNIT_MISMATCH`) 및 범위 초과(`VALUE_OUT_OF_RANGE`)를 차단합니다.
11. **상태 지문 검사 (슬라이더 값 변경만)**: 현재 보정 상태를 읽을 수 없거나(`PHOTO_NOT_IDENTIFIED`), 계획과 적용 사이에 상태 지문이 바뀌면(`PHOTO_CHANGED_CONFLICT`) 중단합니다. 이 검사는 사진 식별이 아니라 보정 상태(별점·플래그·WB와 일부 슬라이더)의 변화를 감지합니다. 값이 같은 다른 사진은 구분하지 못하며, 스냅샷 복원은 저장 당시와 같은 사진인지 검사하지 않습니다. 복원 전에 같은 사진이 열려 있는지 직접 확인하세요.
12. **다중 클라이언트 동시 편집 충돌 방지**: `~/.config/lightroom-controller-mcp/locks/edit.lock`에 원자적(`O_EXCL`) 프로세스 간 락을 생성해 Codex, Claude Code, Antigravity 간 동시 수정 충돌을 방지하고, TourBox/Loupedeck 실행 시 충돌 경고를 강제합니다.
13. **AI 자연어·인자 기반 자가 승인 차단**: AI가 `confirmed: true`, `approved: true` 등의 인자를 주입해도 승인 판정에 전혀 사용하지 않습니다.
14. **실제 사용자 확인 절차 (`--no-dialog` 없이, 2번의 게이트 대상에만)**: macOS 네이티브 확인 대화상자(`osascript display dialog`, 접근성 권한 불필요) 또는 사용자가 직접 터미널에서 실행하는 HMAC-SHA256 서명 일회용 영수증(`scripts/approve-plan.mjs`)만 유효한 승인으로 인정합니다. `--no-dialog`에서는 두 확인을 모두 생략하며, 사용자 확인은 AI 에이전트가 지침을 따르는 데에만 의존합니다. 계획 해시·만료 시간·사진 지문·락·사전 스냅샷 검사는 유지됩니다.

## 취약점 및 macOS 보안 준수

- macOS SIP, TCC, Gatekeeper, 손쉬운 사용(Accessibility) 등 보안 기능을 비활성화하거나 관리자(`sudo`) 권한을 요구하지 않습니다.
- 경로 조작(`../`), 제어 문자 주입, JSON 프로토타입 오염, 서명 위변조, 계획 재사용(Replay)을 자동화 보안 테스트(`tests/security/security.test.mjs`)로 검증합니다.
