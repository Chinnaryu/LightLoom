# LightLoom · Lightroom Controller MCP

[빠른 설치·사용 안내](docs/QUICKSTART.md) · [상세 설치·사용 안내](docs/USAGE.md) · [지원 기능](docs/SUPPORTED_FEATURES.md) · [보안 정책](SECURITY.md)

AI 클라이언트에서 사진의 보정값을 조회하고 편집할 수 있습니다. 여러 AI와 함께 보정안을 비교하려면 선택 사항인 macOS용 LightLoom 앱을 설치하세요.

macOS Apple Silicon 환경에서 **Adobe Lightroom (클라우드 기반 데스크톱 앱, Lr)**을 AI 에이전트가 안전하게 조회하고, 보정할 수 있도록 설계된 독립형 **MCP(Model Context Protocol) STDIO 서버**입니다.

> **주의**: 이 서버는 **Lightroom Classic(LrC) Lua 플러그인이 아닙니다.** Adobe Lightroom(클라우드 데스크톱, `com.adobe.lightroomCC`)에 내장된 로컬 **External Controller API (WebSocket)**와 직접 통신합니다.

---

## 주요 특징

- **Zero External Dependencies**: Node.js 22+ 내장 `WebSocket`과 표준 라이브러리만 사용하여 외부 npm 공급망 취약점이 없고 구동 속도가 빠릅니다.
- **읽기 전용 기본 실행 (Read-Only by Default)**: 기본 실행 시 모든 쓰기 명령이 코드 수준에서 차단됩니다.
- **선택 가능한 승인 방식 (슬라이더 값 변경에만 해당)**: `lr_apply_edit_plan`·`lr_set_values`·`lr_restore_snapshot`은 `--allow-writes`만 쓰면 macOS 확인 대화상자(또는 서명 CLI 영수증)가 필요하고, `--no-dialog`(`install.sh` 기본값)를 쓰면 승인을 검사하지 않습니다. **그 밖의 쓰기 도구는 어느 방식이든 승인과 자동 스냅샷 없이 실행됩니다.**
- **상태 지문 검사 & 자동 롤백**: 슬라이더 값 변경에 한해, 계획과 적용 사이의 변화를 확인하고 적용 전 스냅샷 생성 및 실패 시 롤백을 수행합니다. 이 검사는 사진 식별이 아니라 보정 상태(별점·플래그·WB와 일부 슬라이더)의 변화를 감지합니다. 값이 같은 다른 사진은 구분하지 못하며, 스냅샷 복원은 저장 당시와 같은 사진인지 검사하지 않습니다. 복원 전에 같은 사진이 열려 있는지 직접 확인하세요.
- **다중 클라이언트 동시 편집 충돌 방지**: Codex, Claude Code, Antigravity가 동시에 실행되어도 프로세스 간 원자적 파일 락(`edit.lock`)으로 충돌을 차단합니다.
- **7개 클라이언트 환경 지원**: Codex CLI / Codex Desktop, Claude Code CLI / Claude Desktop, Gemini CLI, Antigravity CLI(`agy`) / Antigravity Desktop.

---

## 시스템 요구 사항

- **OS**: macOS (Apple Silicon `arm64` 검증 완료, macOS 27.0.1 / Apple M1 Pro)
- **런타임**: Node.js 22.0.0 이상 (검증 환경: `v26.8.1`, 내장 `WebSocket` 필수)
- **대상 앱**: Adobe Lightroom (클라우드 데스크톱, 검증 버전: `10.1`)

---

## 사전 준비: Lightroom External Controller API 활성화

1. **Adobe Lightroom**을 실행합니다.
2. 메뉴에서 **Lightroom → 설정(환경설정) → 인터페이스(Interface)**로 이동합니다.
3. **외부 컨트롤러 활성화(Enable external controllers)** 옵션을 켭니다.
4. **Adobe Lightroom을 완전히 종료한 뒤 재실행**합니다.
5. 아래 파일이 생성되고 유효한 포트(기본값 `7682`)가 기록되었는지 확인합니다.
   ```bash
   cat ~/Library/Application\ Support/Adobe/Lightroom\ CC/Connections/connections.json
   # 예: {"port":7682}
   ```

---

## 설치 및 진단

### 1. 시스템 진단 실행
```bash
# 저장소 루트에서 실행하세요.
bash scripts/doctor.sh
```

### 2. MCP 클라이언트 등록 (미리보기 → 실제 등록)
기존에 등록된 다른 MCP 서버 설정은 절대 삭제하거나 덮어쓰지 않으며, 변경 전 타임스탬프 백업을 자동 생성합니다.

```bash
# 변경 예정 내역 미리보기 (파일 수정 없음)
bash scripts/install.sh --dry-run

# 클라이언트 설정 등록 (기본: --allow-writes --no-dialog, 작업별 승인 팝업 없음)
# 적용할 때마다 승인 팝업을 띄우려면: bash scripts/install.sh --with-dialog
bash scripts/install.sh

# 읽기 전용 모드로만 등록하려면:
bash scripts/install.sh --read-only
```

#### 지원되는 7개 클라이언트와 설정 파일 매핑
| 클라이언트 | 설정 파일 | 공유 여부 |
|---|---|---|
| Codex CLI | `~/.codex/config.toml` | Codex Desktop과 공유 |
| Codex Desktop | `~/.codex/config.toml` | Codex CLI와 공유 |
| Claude Code CLI | `~/.claude.json` (`mcpServers`) | Claude Desktop 내 Claude Code와 공유 |
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` | 독립 설정 |
| Gemini CLI | `~/.gemini/settings.json` | 독립 설정 |
| Antigravity CLI (`agy`) | `~/.gemini/config/mcp_config.json` | Antigravity Desktop과 공유 |
| Antigravity Desktop | `~/.gemini/config/mcp_config.json` | Antigravity CLI와 공유 |

### 3. 등록 제거
`lightroom-controller` 항목만 제거하며, 다른 MCP 서버 설정은 유지합니다.

```bash
bash scripts/uninstall.sh --dry-run
bash scripts/uninstall.sh
# 로컬 페어링/스냅샷 상태까지 모두 삭제하려면:
bash scripts/uninstall.sh --purge-state
```

---

## 최초 페어링 절차

1. Adobe Lightroom을 실행해 두고, AI 클라이언트에서 `lr_connect` 도구를 호출합니다.
2. 최초 연결 시 Lightroom 화면에 **"Lightroom Controller MCP"의 연결을 허용하시겠습니까?** 대화상자가 표시됩니다.
3. **허용(Allow)**을 클릭하면 Lightroom이 클라이언트 GUID를 발급합니다.
4. 발급된 GUID는 `~/.config/lightroom-controller-mcp/client-identity.json`(`0600` 권한)에 로컬 저장되며, 이후 연결부터는 재승인 없이 자동 연결됩니다. GUID는 로그나 MCP 응답에 절대 노출되지 않습니다.

---

## 제공되는 MCP 도구 (총 26개)

### 연결 및 진단 (읽기 전용)
| 도구명 | 설명 |
|---|---|
| `lr_status` | Lightroom 설치·실행 상태, External Controller 설정, 포트, 페어링 상태, 서버 모드, 락/외부 컨트롤러 충돌 상태 조회 |
| `lr_connect` | `connections.json` 포트 탐색 후 루프백 WebSocket 연결 및 페어링 |
| `lr_disconnect` | WebSocket 연결 안전 종료 |
| `lr_get_version` | Lightroom 앱 버전 및 MCP 서버 버전 조회 |
| `lr_get_capabilities` | 지원되는 기능과 Controller API의 미지원 한계(EXIF, 앨범 목록 등) 명시적 보고 |

### 사진 상태 및 보정값 조회 (읽기 전용)
| 도구명 | 설명 |
|---|---|
| `lr_get_current_photo` | 현재 활성 사진의 상태 지문(`stateFingerprint`), 별점, 색상 레이블, 플래그, 선택 도구, WB 모델, HDR/흑백 여부, 크롭 비율, 활성 마스크명 조회 |
| `lr_list_parameters` | Lightroom `getParameterNames` / `getPanelNames` 기반 지원 파라미터 목록 조회 |
| `lr_get_parameter_range` | 지정 파라미터의 최소/최대값, 정밀도, 증감 단위, 기본값, 라벨, 단위 주의사항 조회 |
| `lr_get_values` | 지정 파라미터들의 현재 보정값 및 허용 범위 조회 (읽기 불가 슬라이더 안전 처리) |
| `lr_get_adjustments` | Light / Color / Effects / Detail / Optics / Transform / Crop / Mask 카테고리별 보정값 스냅샷 조회 |

### 지능형 보정 워크플로 및 복구
| 도구명 | 권한 | 설명 |
|---|---|---|
| `lr_preview_edit_plan` | 읽기 전용 | 대상 파라미터 범위·단위 검증 및 변경 전후 Diff 계획 생성 (`planId`, `planHash` 발급, Lightroom 미수정) |
| `lr_apply_edit_plan` | 쓰기 | `--allow-writes` + 교차 클라이언트 락 + 사진 지문 재검증 + 승인 방식에 따른 확인(`--no-dialog`면 생략) 후 적용, 사전 스냅샷 자동 생성 및 실패 시 자동 롤백 |
| `lr_create_snapshot` | 읽기 전용 | 현재 사진 보정값의 불변 로컬 스냅샷 생성 |
| `lr_restore_snapshot` | 쓰기 | 저장된 스냅샷으로 복원 (동일한 쓰기 모드·락·승인 방식 적용) |
| `lr_get_edit_history` | 읽기 전용 | 최근 보정 계획, 적용 이력, 롤백 기록, 스냅샷 목록 조회 |

---

### 직접 조작 도구

`lr_set_values`는 `--allow-writes` + 승인 방식 확인 + 자동 스냅샷을 거치지만 계획을 먼저 보여 주지 않습니다.
아래 도구의 변경 동작은 `--allow-writes`만 있으면 **승인·계획·사진 지문·자동 스냅샷 없이** 바로 실행됩니다.

| 도구명 | 동작 |
|---|---|
| `lr_quick_action` | 자동 톤/화이트 밸런스, 흑백, HDR, Upright, Enhance, 초기화, 실행 취소, 설정 복사·붙여넣기, 사진 복제 |
| `lr_presets_and_profiles` | 프리셋·프로필 목록 조회(읽기)와 적용 |
| `lr_masking` | 마스크 조회, 생성, 선택, 반전, **삭제(전체 삭제 포함)** |
| `lr_crop_and_geometry` | 회전, 뒤집기, 자르기 (`setCropBounds`는 `lr_set_values` 경로) |
| `lr_remove_and_heal` | 적목 자동 보정, 사람 제거·잡티 보정 적용/취소, 적목·얼룩·먼지·반사 등 제거 결과 초기화 |
| `lr_rate_and_organize` | 별점, 플래그, 색상 레이블, 사진 넘기기, 앨범 |
| `lr_view_and_tool` | 보기·도구·확대 전환, 미리보기 렌더링(읽기) |

### 화면 표시·채팅 도구

`lr_cursor_focus`, `lr_chat_post`, `lr_chat_read`.

**LightLoom 채팅(`studio/room`)**: `npm run studio:build` 후 `npm run studio:start`로 실행합니다. 채팅의 AI(Codex, Claude, Antigravity)는 슬라이더 변경과 지원 기능 실행을 제안합니다. 적용하려면 macOS 확인 창에서 승인해야 합니다. **현재 사진**을 켜면 미리보기와 조회 가능한 보정값을 선택한 AI에 전송합니다. `127.0.0.1:7690`으로는 로컬 프로그램이 최근 메시지를 읽거나 글을 올릴 수 있지만 AI 실행이나 보정 적용은 할 수 없습니다. 설치·사용법은 [사용 안내](docs/USAGE.md)를 보세요.

---

## 보정 승인 절차 (`--allow-writes` 모드)

1. `lr_get_current_photo` 및 `lr_get_adjustments`로 현재 사진 상태를 확인합니다.
2. `lr_preview_edit_plan`으로 변경 전후(Before → After) 파라미터 비교표와 `planId`, `planHash`를 생성합니다.
3. `lr_apply_edit_plan`을 호출하면 설정한 승인 방식에 따라 동작합니다.
   - **팝업 생략 (`--no-dialog`, `install.sh` 기본값)**: 서버가 승인을 묻지 않고 바로 적용합니다. 계획 해시·만료 시간·사진 지문·락·사전 스냅샷 검사는 유지됩니다. 사용자 확인은 AI 에이전트가 지침을 따르는 데에만 의존합니다.
   - **대화상자 방식 (`native-dialog`, `--no-dialog` 없이 실행할 때)**: macOS 네이티브 경고 대화상자가 화면에 표시되며, 사용자가 직접 **적용 승인** 버튼을 눌러야 진행됩니다.
   - **터미널 서명 방식 (`cli-receipt` 또는 사전 승인, `--no-dialog` 없이 실행할 때)**: 사용자가 직접 터미널에서 아래 명령을 실행해 일회용 HMAC-SHA256 서명 영수증을 발급할 수 있습니다.
     ```bash
     node scripts/approve-plan.mjs <planId>
     ```
4. 적용 후 각 파라미터를 Readback 검증하며, 불일치나 오류가 발생하면 사전 스냅샷 값으로 자동 롤백합니다.

---

## 테스트 실행

```bash
# 저장소 루트에서 실행하세요.
npm run test:all # 문법, 서버, 모의 연동, 보안, 호환성, 채팅 앱 검사
npm run doctor   # macOS · Lightroom · 클라이언트 진단
```

---

## 배포 파일 만들기

비어 있는 작업 복사본에서 `npm run release:pack`을 실행하세요. 기존 `dist/` 내용은 초기화됩니다. macOS에서 Swift 컴파일러가 있으면 npm 패키지와 앱 ZIP, SHA-256 체크섬이 생성됩니다. GitHub Releases에 첨부할 파일은 Git 추적에서 제외됩니다.

## 추가 문서

- [보안 정책 (SECURITY.md)](SECURITY.md)
- [변경 이력 (CHANGELOG.md)](CHANGELOG.md)
- [에이전트 운영 지침 (AGENTS.md)](AGENTS.md)
- [기술 조사 보고서 (docs/TECHNICAL_RESEARCH.md)](docs/TECHNICAL_RESEARCH.md)
- [지원 기능 및 한계 매트릭스 (docs/SUPPORTED_FEATURES.md)](docs/SUPPORTED_FEATURES.md)
- [보안 검토 보고서 (docs/SECURITY_REPORT.md)](docs/SECURITY_REPORT.md)
- [실제 호환성 검증 보고서 (docs/COMPATIBILITY_REPORT.md)](docs/COMPATIBILITY_REPORT.md)
