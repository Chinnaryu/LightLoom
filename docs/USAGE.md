# Lightroom Controller MCP 설치·사용 안내

AI 에이전트에게 말로 시켜 **Adobe Lightroom(클라우드 데스크톱)**의 사진을 조회하고 보정합니다. Lightroom Classic은 지원하지 않습니다.

| 구성 | 하는 일 | 필수 여부 |
|---|---|---|
| MCP 서버 | Claude Code, Codex 같은 AI 앱이 Lightroom을 다루게 연결 | 필수 |
| LightLoom 앱 | Lightroom 옆에 여러 AI의 단체 채팅창을 띄움 | 선택 |

확인 기준: 2026-12-26, macOS 27.0.1 (Apple Silicon), Lightroom 10.1. 프로젝트가 계속 바뀌는 중이라 이후 버전과 다를 수 있습니다.

---

## 1. 준비물

- macOS와 Adobe Lightroom(클라우드 데스크톱)
- Node.js 22 이상
- 프로젝트 폴더: GitHub에서 받은 저장소 전체 (압축을 풀고 해당 폴더에서 터미널을 엽니다)
- 연결할 AI 앱 (Claude Code, Claude Desktop, Codex, Gemini CLI, Antigravity 등)
- LightLoom까지 쓰려면 추가로:
  - macOS 14 이상
  - Xcode Command Line Tools (`swiftc`)
  - `/usr/local/bin`, `/opt/homebrew/bin`, `~/.local/bin` 중 한 곳의 Node.js

---

## 2. 설치

> 모든 명령은 `package.json`이 있는 저장소 루트에서 실행합니다.

### ① Lightroom 설정
1. Lightroom → 설정 → 인터페이스 → **외부 컨트롤러 활성화**를 켭니다.
2. Lightroom을 완전히 종료했다가 다시 실행합니다.

### ② 폴더로 이동하고 진단

```bash
bash scripts/doctor.sh
```

마지막 요약이 `FAIL=0`이면 됩니다. 쓰지 않는 AI 앱이 없다는 `WARN`은 넘어가도 됩니다.

### ③ 승인 방식을 고르고 등록

셋 중 **하나만** 실행합니다. 등록하겠느냐고 물으면(`y/N`) `y`를 입력합니다. Enter만 누르면 취소됩니다.

적용할 때 확인 창 띄우기 (처음 쓰는 분에게 권장):

```bash
bash scripts/install.sh --with-dialog
```

확인 창 없이 바로 적용 (옵션을 안 붙인 기본값):

```bash
bash scripts/install.sh
```

조회만 허용:

```bash
bash scripts/install.sh --read-only
```

바뀔 내용만 먼저 보려면 `--dry-run`을 붙입니다. 실제 등록은 기존 설정을 백업한 뒤 `lightroom-controller` 항목만 추가하거나 바꿉니다.

`install.sh`가 등록하는 곳:

| AI 앱 | 설정 파일 |
|---|---|
| Claude Code | `~/.claude.json` |
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Codex CLI · Codex Desktop | `~/.codex/config.toml` |
| Gemini CLI | `~/.gemini/settings.json` |
| Antigravity CLI · Desktop | `~/.gemini/config/mcp_config.json` |

Cursor와 Hermes는 [직접 등록](#직접-등록-cursor-hermes)해야 합니다.

### ④ AI 앱 다시 시작
열려 있던 AI 앱과 대화는 새로 시작합니다. 그러지 않으면 옛 도구 목록이 계속 보입니다.

### ⑤ 연결 확인
1. Lightroom에서 사진 한 장을 엽니다.
2. AI에게 "라이트룸 연결해 줘"라고 말합니다.
3. Lightroom에 연결 허용 창이 뜨면 **허용**을 누릅니다.
4. "지금 사진 보정값 알려 줘"에 값이 나오면 설치가 끝난 것입니다.

### ⑥ LightLoom 앱 설치 (선택)

```bash
npm run studio:build
```

```bash
npm run studio:start
```

`~/Applications/LightLoom.app`에 설치됩니다. 앱이 이미 있으면 빌드가 멈춥니다. 그때는 [업데이트](#6-업데이트)를 따릅니다.

---

## 3. AI 앱에서 사용하기

Lightroom에서 사진 한 장을 열고 이렇게 말합니다.

| 하고 싶은 일 | 말하는 예 |
|---|---|
| 상태 확인 | "지금 사진 보정값 알려 줘" |
| 계획 먼저 보기 | "노출 +0.3, 대비 +5로 계획만 보여 줘" |
| 적용 | "좋아, 적용해 줘" |
| 백업 | "지금 상태 스냅샷 저장해 줘" |
| 되돌리기 | "방금 보정 전으로 되돌려 줘" |
| 자동 보정·프리셋 | "자동 톤 적용해 줘", "프리셋 목록 보여 줘" |
| 마스크 | "피사체 마스크 만들어 줘" |
| 별점·플래그 | "별 4개 주고 선택 표시해 줘" |

확인 창이 없는 설정에서는 **"계획만 보여 주고, 내가 적용하라고 할 때까지 기다려"**라고 먼저 말해 두세요. 다만 서버가 이를 강제하지는 않습니다.

---

## 4. LightLoom 채팅창 사용하기

1. Lightroom을 켠 상태에서 오른쪽에 붙은 LightLoom 버튼을 누릅니다. 메뉴 막대의 **Lr AI**에서도 열고 닫거나 버튼 위치를 옮길 수 있습니다.
2. 참여할 AI를 고릅니다. **Codex, Claude, Antigravity** 셋이며 `@codex` `@claude` `@antigravity` `@all`로 지목할 수도 있습니다.
3. 지금 사진에 맞는 제안을 받으려면 **현재 사진**을 켜고 질문합니다. 이 옵션을 켜면 사진 미리보기와 조회 가능한 보정값을 선택한 AI에 보냅니다. Enter로 보내고 Shift+Enter로 줄을 바꿉니다.
4. 답변의 **보정값 미리보기**를 누릅니다.
5. 전후 값을 확인하고 **적용 승인 창 열기**를 누른 뒤 macOS 창에서 승인합니다.

채팅 상단의 **채팅 및 모델 설정**을 열고 AI별로 목록에서 모델과 추론 정도를 선택합니다. 이전에 직접 입력한 모델 ID가 새 목록에 없으면 해당 AI의 기본 모델로 전환됩니다. Gemini Carbon은 추론 정도를 최대 High로 제한합니다. 선택은 이 Mac에 저장되며, 실제 사용 가능한 모델은 설치한 CLI와 계정에 따라 다릅니다. Antigravity 이미지 요청은 ACP에서 모델 변경을 시도하며, 지원 여부는 설치한 CLI에 따라 달라집니다. 텍스트로 다시 시도할 때는 선택한 모델을 사용합니다.

채팅의 **AI 회의**를 시작하면 사진 정보와 미리보기 또는 첨부 이미지가 AI 3명에게 공유됩니다. 회의가 만든 합의안을 확인하고 macOS 확인 창에서 적용 또는 복원을 승인합니다. 온라인 레퍼런스 검색에는 내장 목록의 스타일 이름을 사용합니다.

알아 둘 점:
- 채팅의 AI는 슬라이더 변경과 지원 기능 실행을 제안합니다. LightLoom은 사용자가 미리보기를 확인하고 승인한 뒤 적용합니다.
- AI 앱이 확인 창 없는 설정으로 등록돼 있어도, LightLoom에서 적용할 때는 **항상 확인 창**이 뜹니다.
- **현재 사진** 공유는 기본으로 꺼져 있습니다. 레퍼런스를 첨부하면 Lightroom 미리보기 대신 첨부 이미지를 보냅니다. 기능 실행에는 슬라이더용 자동 스냅샷이 적용되지 않습니다. **최근 대화**를 체크하면 직전 메시지 최대 8개를 함께 보냅니다.
- Codex는 ChatGPT 구독 로그인, Claude는 claude.ai 구독 로그인이 필요합니다. Antigravity는 `agy` 명령이 있어야 합니다.
- 이 Mac의 다른 프로그램도 최근 메시지를 읽거나 글을 올릴 수 있습니다. 그 경로로는 AI 실행이나 보정 적용이 되지 않습니다.
- 앱을 종료하면 대화 기록이 사라집니다.

켜고 끄기 (프로젝트 폴더에서):

```bash
npm run studio:start
```

```bash
npm run studio:stop
```

AI 앱이 Lightroom MCP 서버를 시작하면 LightLoom도 뒤에서 자동으로 켜집니다. 막으려면 MCP 등록의 `env`에 `LIGHTROOM_STUDIO_DISABLED=1`을 넣습니다.

---

## 5. 승인 방식과 주의점 (AI 앱에서 쓸 때)

| 실행 옵션 | 동작 |
|---|---|
| `--read-only` | 조회만 가능 |
| `--allow-writes` | **슬라이더 값 변경에만** macOS 확인 창 |
| `--allow-writes --no-dialog` | 확인 창 없음 (설치 기본값) |

| 작업 | 자동 스냅샷 | 확인 창 (켰을 때) |
|---|---|---|
| 슬라이더 값 변경 (`lr_apply_edit_plan`, `lr_set_values`, `lr_restore_snapshot`, 자르기 영역 지정) | 있음 | 뜸 |
| 자동 톤·초기화, 프리셋, 마스크, 회전, 제거, 별점, 앨범 등 | **없음** | **안 뜸** |

- 아래 줄의 작업은 **복제한 사진**에서 하고, 되돌릴 때는 Lightroom의 실행 취소를 씁니다.
- `lr_set_values`는 계획을 보여 주지 않고 바로 적용합니다.
- 스냅샷은 빛·색상·효과 일부·세부·렌즈·자르기 값만 저장합니다. HSL, 색상 등급, 톤 커브, 그레인, 변형, 마스크는 빠집니다. 저장한 값 중 지금 읽을 수 없는 것이 있으면 복원이 거부됩니다.
- 적용 전 검사는 사진을 식별하지 않고 일부 보정 상태의 변화만 봅니다. **적용·복원 전에 맞는 사진이 열려 있는지 직접 확인하세요.**
- `Temperature`는 켈빈(K)이 아닙니다. 사진에 따라 `0~100` 눈금을 씁니다.
- 파일명, EXIF, 앨범 목록, 여러 장 선택 정보는 읽을 수 없습니다.
- 사진 삭제와 내보내기는 지원하지 않습니다. **마스크 삭제(전체 삭제 포함)는 가능합니다.**
- 계획은 5분이 지나면 만료됩니다.

---

## 6. 업데이트

LightLoom이 설치돼 있으면 AI 앱은 프로젝트 폴더가 아니라 **앱 안에 복사된 서버**를 실행합니다. 코드를 고치거나 새로 받은 뒤에는 앱을 다시 빌드해야 반영됩니다.

```bash
npm run studio:stop
```

```bash
npm run studio:build -- --force
```

```bash
npm run studio:start
```

`--force`는 기존 앱을 **먼저 지우고** 빌드합니다. 빌드에 실패하면 앱이 없는 상태가 됩니다. 끝나면 AI 앱도 다시 시작합니다.

프로젝트 폴더를 옮겼다면 원하는 승인 옵션으로 `install.sh`를 다시 실행합니다.

---

## 7. 문제가 생기면

| 증상 | 조치 |
|---|---|
| `Missing Lightroom MCP server` | 옮긴 프로젝트 폴더에서 기존에 선택한 승인 옵션과 등록 대상으로 `bash scripts/install.sh`를 다시 실행한 뒤 AI 앱을 재시작합니다. |
| 연결 시간 초과 (`TIMEOUT`) | 한 번 더 시도합니다. 처음이라면 Lightroom의 허용 창을 확인합니다. 그래도 안 되면 Lightroom을 재시작합니다. |
| 포트를 찾지 못함 | **외부 컨트롤러 활성화**를 확인하고 Lightroom을 재실행합니다. |
| 도구가 안 보이거나 15개만 보임 | AI 앱과 대화를 새로 시작합니다. |
| 값이 엉뚱하게 바뀜 | TourBox·Loupedeck 프로그램을 종료하고 되돌립니다. |
| 빌드가 "이미 존재합니다"로 멈춤 | [업데이트](#6-업데이트) 순서를 따릅니다. |
| "7690 포트가 사용 중" | 이전 채팅방 서버가 켜져 있으면 종료합니다. |

---

## 8. 제거

MCP 등록 제거 (`y`를 입력해야 진행됩니다):

```bash
bash scripts/uninstall.sh
```

이 명령은 LightLoom 앱을 지우지 않습니다. 메뉴 막대의 **Lr AI → LightLoom 종료**를 누른 뒤 `~/Applications/LightLoom.app`을 휴지통으로 옮깁니다.

---

## 직접 등록 (Cursor, Hermes)

시험하지 않은 방법이며 조회 전용 기준입니다. `node` 경로는 `command -v node`로 확인하고 `server.mjs` 경로는 저장소에서 `pwd`로 확인한 절대 경로로 바꿉니다.

**Cursor**: `~/.cursor/mcp.json`의 `mcpServers` 안에 추가합니다.

```json
"lightroom-controller": {
  "command": "/absolute/path/to/node",
  "args": ["/absolute/path/to/server.mjs", "--read-only"]
}
```

**Hermes**

```bash
hermes mcp add lightroom-controller --command /absolute/path/to/node --args /absolute/path/to/server.mjs --read-only
```

## 도구 목록 (26개)

| 구분 | 도구 |
|---|---|
| 연결 | `lr_status` `lr_connect` `lr_disconnect` `lr_get_version` `lr_get_capabilities` |
| 조회 | `lr_get_current_photo` `lr_list_parameters` `lr_get_parameter_range` `lr_get_values` `lr_get_adjustments` |
| 보정·복구 | `lr_preview_edit_plan` `lr_apply_edit_plan` `lr_set_values` `lr_create_snapshot` `lr_restore_snapshot` `lr_get_edit_history` |
| 기능 조작 | `lr_quick_action` `lr_presets_and_profiles` `lr_masking` `lr_crop_and_geometry` `lr_remove_and_heal` `lr_rate_and_organize` `lr_view_and_tool` |
| 화면 표시·채팅 | `lr_cursor_focus` `lr_chat_post` `lr_chat_read` |
