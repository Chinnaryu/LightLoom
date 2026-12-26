# 변경 이력 (CHANGELOG.md)

## [1.4.0] - 2026-12-27

- Codex, Claude, Antigravity가 3라운드에 걸쳐 보정 방향을 검토하는 AI 회의를 추가했습니다.
- 회의 결과는 미리보기로 제공되며 적용과 복원에는 macOS 확인이 필요합니다.
- 모델 및 추론 설정 진단과 Antigravity 모델 목록 확인을 추가했습니다.
- Lightroom 창 전환 시 채팅 패널 배치를 개선했습니다.

## [1.3.0] - 2026-12-27

- 채팅에서 Codex, Claude, Antigravity별로 모델과 추론 정도를 선택하고 이 Mac에 저장할 수 있습니다.
- 모델 선택을 목록 방식으로 통일했습니다. 목록에 없는 기존 모델 ID는 각 AI의 기본값으로 전환됩니다.
- Gemini Carbon에서 XHigh를 선택한 경우 High로 조정합니다. Antigravity 이미지 처리에는 ACP 세션 모델이 사용됩니다.

## [1.2.1] - 2026-12-27

- 설치 폴더 이름에 한글이나 공백이 포함된 경우 등록 스크립트가 경로를 잘못 읽던 오류를 수정했습니다.
- 진단 시 등록된 서버 파일이 사라진 클라이언트를 표시합니다. 등록 상태 출력에서 설정 원문을 제외했습니다.
- macOS에서 Lightroom 버전 조회 방식을 수정했습니다.

## [1.2.0] - 2026-12-27

- 채팅에서 Codex, Claude, Antigravity별 모델을 선택하거나 모델 ID를 입력할 수 있습니다. 선택은 이 Mac에 저장됩니다.
- Antigravity는 이미지 처리 시 ACP 세션 모델을 사용합니다. 텍스트 요청에는 선택한 모델을 사용합니다.
- Lightroom 오른쪽 채팅 버튼의 초기 위치를 조정했습니다. 기존에 저장한 위치는 유지됩니다.

## [1.1.0] - 2026-12-26

- 현재 보정값 조회에 톤 커브, HSL, 컬러 그레이딩 등 상세 범주를 추가했습니다.
- 채팅에서 현재 사진 미리보기와 보정값을 선택한 AI에 공유할 수 있습니다. 공유는 기본으로 꺼져 있습니다.
- 지원하는 Lightroom 기능도 제안받아 미리보기와 macOS 승인을 거쳐 적용할 수 있습니다.
- Lightroom 창 크기에 맞춰 채팅 버튼의 위치를 조정합니다.

## [1.0.0] - 2026-12-26

### 주요 기능
- **모듈형 아키텍처**: `server.mjs`, `mcp-entry.mjs` 및 `src/config`, `src/logging`, `src/validation`, `src/controller`, `src/permissions`, `src/transactions`, `src/tools`, `src/server`, `src/studio` 구조화.
- **제로 의존성 WebSocket & MCP STDIO 서버**: Node.js 22+ 내장 `WebSocket`과 JSON-RPC 2.0 STDIO(`2024-11-05`, `2025-03-26`, `2025-06-18`) 구현.
- **26개 검증된 MCP 도구**:
  - 연결/진단(5): `lr_status`, `lr_connect`, `lr_disconnect`, `lr_get_version`, `lr_get_capabilities`
  - 조회(5): `lr_get_current_photo`, `lr_list_parameters`, `lr_get_parameter_range`, `lr_get_values`, `lr_get_adjustments`
  - 보정/복구(6): `lr_preview_edit_plan`, `lr_apply_edit_plan`, `lr_set_values`, `lr_create_snapshot`, `lr_restore_snapshot`, `lr_get_edit_history`
  - 기능 조작(7): `lr_quick_action`, `lr_presets_and_profiles`, `lr_masking`, `lr_crop_and_geometry`, `lr_remove_and_heal`, `lr_rate_and_organize`, `lr_view_and_tool`
  - 화면 표시/채팅(3): `lr_cursor_focus`, `lr_chat_post`, `lr_chat_read`
- **LightLoom macOS 동반 앱 (`studio/room`)**: Lightroom 우측 레일 도킹 단체 AI 채팅 패널, 4-AI 개별 마우스 포인터 오버레이, 레퍼런스 이미지 첨부 및 macOS 승인 기반 보정 적용.
- **보안 및 승인 체계**: 기본 읽기 전용 모드, 루프백 강제, 명령 허용 목록 + 도구별 액션 `Set` 검증, `Temperature` 단위 불일치 차단, macOS 네이티브 대화상자 및 HMAC-SHA256 일회용 CLI 승인 영수증, 교차 클라이언트 원자적 파일 락, 사전 스냅샷 및 실패 시 자동 롤백.
- **운영 및 배포 스크립트**: `scripts/install.sh` (7개 클라이언트 지원), `scripts/uninstall.sh`, `scripts/doctor.sh`, `scripts/approve-plan.mjs`, `scripts/manage-client-configs.mjs`, `scripts/build-release.sh`.
- **자동화 테스트 스위트**: 단위, 모의 WebSocket 통합, MCP STDIO 종단간, 보안, 호환성, LightLoom 채팅 앱 테스트 포함.
