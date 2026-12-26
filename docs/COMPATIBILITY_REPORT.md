# 실제 호환성 검증 보고서 (COMPATIBILITY_REPORT.md)

검증 일시: 2026-12-26  
검증 장비: MacBook Pro M1 Pro (Apple Silicon `arm64`, RAM 16GB), macOS `27.0.1` (Build `26A434`)  
런타임: Node.js `v26.8.1` (`~/.local/bin/node`, 내장 `WebSocket` 지원), npm `11.19.0`
Adobe Lightroom: `/Applications/Adobe Lightroom CC/Adobe Lightroom.app` v`10.1` (build `20261204-1746-5678c07`, Universal `x86_64`+`arm64`)

---

## 1. 단계별 검증 결과 요약

| 검증 단계 | 결과 | 세부 내용 |
|---|---|---|
| **1단계: 코드 검증** | **통과** | `npm run syntax` 0오류, 단위 테스트 9개 통과, 런타임 외부 의존성 0개, 26개 MCP 도구 스키마 검증 통과 |
| **2단계: 모의 서버 검증** | **통과** | WebSocket 연결·페어링·GUID 재사용·거부·타임아웃·악성 JSON·서버 종료·재연결·비허용 명령 차단·범위/단위 오류 차단·자동 롤백·3자 동시 편집 락 테스트 전체 통과 (`19/19` 통과) |
| **3단계: 실제 Lightroom 검증** | **통과** | 설치·실행(PID 39873)·`ExternalControllers_enabled=1`·`connections.json`(`port: 7682`)·사용자 승인 기반 최초 페어링·GUID 재사용 재연결(71ms)·버전(`10.1`)·73개 파라미터·한국어 라벨/범위·현재 사진 상태(`stateFingerprint`)·23개 보정값 조회 모두 실측 통과 |
| **4단계: 7개 MCP 클라이언트 검증** | **부분 완료 (세부 표 참조)** | CLI/공유 설정 등록 및 STDIO 초기화 검증 완료. GUI 앱 내부 도구 호출 및 Gemini CLI 실행은 앱 재시작/CLI 설치 후 확인 필요 |
| **5단계: 실제 사진 편집 검증** | **통과 (실측 완료)** | 사용자 승인 복제 테스트 사진에서 macOS 네이티브 대화상자 승인 → 보정 적용(`Exposure2012: 0→0.25`, `Contrast2012: 0→5`) → Readback 일치 확인 → 사전 스냅샷(`snap_43c0783156aa76cf`) 원복(`0`, `0`) → 최종 Readback 일치까지 전 과정 실측 통과 |

---

## 2. 7개 MCP 클라이언트 호환성 매트릭스

> 각 항목은 **등록 성공 / MCP 초기화 성공 / 도구 호출 성공 / 실제 Lightroom 연결 성공**을 구분하여 사실만 기록합니다. 검증하지 못한 항목은 완료로 표기하지 않습니다.

| 클라이언트 | 설정 파일 경로 | 설정 공유 여부 | 서버 등록 | MCP 초기화 | 도구 호출 | 실제 Lightroom 연결 | 비고 |
|---|---|---|---|---|---|---|---|
| **Codex CLI** (`codex 0.180.0`) | `~/.codex/config.toml` | Codex Desktop과 공유 | **성공** (`codex mcp get` 확인) | **성공** (STDIO 호환, `doctor.sh` + `mcp-stdio.test.mjs`) | 미실행 (대화 세션 외부) | **성공** (동일 `server.mjs` 실측 연결 완료) | `[mcp_servers.lightroom-controller]` 활성 상태 |
| **Codex Desktop** (`ChatGPT.app`) | `~/.codex/config.toml` | Codex CLI와 공유 | **성공** (공유 설정 확인) | 미검증 (GUI 앱 재시작 필요) | 미검증 (GUI 앱 재시작 필요) | 미검증 (GUI 세션 내) | Codex CLI와 동일 TOML 공유 확인됨 |
| **Claude Code CLI** (`claude 2.1.357`) | `~/.claude.json` | Claude Desktop 내 Claude Code와 공유 | **성공** (`claude mcp list` 확인) | **성공** (`✔ Connected` 실측 확인) | 미실행 (대화 세션 외부) | **성공** (동일 `server.mjs` 실측 연결 완료) | `claude mcp list`에서 실시간 핸드셰이크 성공 확인 |
| **Claude Desktop** (`Claude.app`) | `~/Library/Application Support/Claude/claude_desktop_config.json` | 독립 설정 | **성공** (`install.sh` 등록 완료) | 미검증 (앱 재시작 후 확인) | 미검증 | 미검증 | `install.sh`로 등록 및 백업 완료 |
| **Gemini CLI** (`gemini`) | `~/.gemini/settings.json` | 독립 설정 | **성공** (`install.sh` 등록 완료) | 미검증 (`gemini` CLI 미설치) | 미검증 | 미검증 | `~/.gemini/settings.json`에 `--agent gemini` 등록 완료 |
| **Antigravity CLI** (`agy 1.6.4`) | `~/.gemini/config/mcp_config.json` | Antigravity Desktop과 공유 | **성공** (`agy mcp list` 확인) | **성공** (STDIO 호환 검증) | 미실행 (대화 세션 외부) | **성공** (동일 `server.mjs` 실측 연결 완료) | `agy mcp list`에서 `stdio enabled` 확인 |
| **Antigravity Desktop** (`Antigravity.app`) | `~/.gemini/config/mcp_config.json` | Antigravity CLI와 공유 | **성공** (공유 설정 확인) | 미검증 (앱 재로드 후 세션 갱신 필요) | 미검증 (앱 재로드 후) | 미검증 (앱 재로드 후) | 현재 세션 시작 당시 `server.mjs`가 부재했으므로 Antigravity 재로드 시 도구 로드됨 |

---

## 3. 실제 Adobe Lightroom 10.1 런타임 검증 상세 로그 (2026-12-26)

1. **`lr_status`**:
   - `installed: true`, `bundleVersion: "10.1"`, `running: true` (`pids: [39873]`)
   - `externalControllersEnabled: true`, `connections.json`: `port: 7682`
   - `server.mode: "read-only"`, `runningExternalControllers: []`, `editLock.locked: false`
2. **`lr_connect` (최초 페어링 → 재연결)**:
   - 1차 연결: `ws://127.0.0.1:7682` 연결 후 Lightroom 승인 대화상자에서 사용자 허용 → `lightroomVersion: "10.1"`, `pairingReused: false`, GUID를 `~/.config/lightroom-controller-mcp/client-identity.json`(`0600`)에 안전 저장 (로그/응답 미노출 확인).
   - 2차 연결: 재승인 팝업 없이 **71ms** 만에 연결 완료 (`pairingReused: true`).
3. **`lr_get_version`**:
   - `lightroomVersion: "10.1"`, `appVersionTable: [{ major: 10, minor: 1, revision: 0, build: "20261204-1746-5678c07" }]`
4. **`lr_list_parameters`**:
   - 73개 파라미터 및 4개 패널(`detailPanel`, `opticsPanel`, `lensBlurPanel`, `effectsPanel`) 수신.
   - 실측 발견 수정 사항: `LensBlur.Active` 등 점(`.`) 포함 파라미터 ID 허용 및 `getMaskGroupName` 빈 객체 `{}` → `null` 정규화 반영 완료.
5. **`lr_get_current_photo` / `lr_get_values` / `lr_get_adjustments`**:
   - `stateFingerprint: "91e7c04b30936d6250766310"`, `selectedTool: "loupe"`, `selectedMaskName: null`, `whiteBalanceModel: "incremental"`, `cropAspectRatio: 1.5`
   - `Exposure2012` (`-5..5`, 라벨 `"노출"`), `Temperature` (`0..100`, 현재 `50`, 라벨 `"색온도"`), `Tint` (`0..100`, 현재 `50`, 라벨 `"색조"`) 정상 조회.
   - 23개 핵심 보정값 조회 성공, 비활성 샤프닝 세부 슬라이더 3개(`SharpenRadius`, `SharpenDetail`, `SharpenEdgeMasking`)를 `unreadable`로 안전 분리.
   - HSL(`HueAdjustmentRed`, `SaturationAdjustmentRed`, `LuminanceAdjustmentRed`), Color Grading(`SplitToningShadowHue`, `SplitToningHighlightHue`, `ColorGradeMidtoneHue`, `ColorGradeGlobalHue`, `ColorGradeShadowLum`, `ColorGradeBlending`), Tone Curve(`ParametricShadows`~`ParametricHighlights`), Grain(`GrainAmount`) 실측 범위 및 읽기 확인.
6. **5단계 실제 편집·Readback·원복 실측 (2026-12-26, 복제 테스트 사진)**:
   - 기준값 조회: `Exposure2012 = 0`, `Contrast2012 = 0`
   - `lr_preview_edit_plan` (`plan_1594ad9bc230ae13`): `Exposure2012: 0 → 0.25`, `Contrast2012: 0 → 5`
   - `lr_apply_edit_plan`: macOS 네이티브 확인 대화상자(`macos-native-dialog`) 사용자 승인 후 사전 스냅샷(`snap_43c0783156aa76cf`) 자동 생성, 실제 적용 및 Readback 일치 확인(`actual: 0.25`, `actual: 5`, `readbackOk: true`).
   - `lr_restore_snapshot` (`snap_43c0783156aa76cf` / `plan_610186e82d99f4fa`): macOS 네이티브 확인 대화상자 사용자 승인 후 원복 적용, 최종 Readback 일치 확인(`Exposure2012 = 0`, `Contrast2012 = 0`, `readbackOk: true`).
