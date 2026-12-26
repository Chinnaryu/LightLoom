# 기술 조사 보고서 (Lightroom Controller API & 참조 저장소 비교)

작성일: 2026-12-26  
대상 환경: macOS 27.0.1 (Apple Silicon `arm64`, Apple M1 Pro), Node.js `v26.8.1`, Adobe Lightroom Desktop `10.1` (`com.adobe.lightroomCC`)

---

## 1. 참조 저장소 소스 코드 검토 요약

| 항목 | `synthet/lightroom-mcp` | `electerious/lightroom-controller` | `adamkarnowka/loupedeck-lightroom-cc` |
|---|---|---|---|
| **대상 앱** | Adobe Lightroom Desktop (Cloud, 9.5.1 / 10.0) | Adobe Lightroom Desktop (Cloud) | Adobe Lightroom Desktop (Cloud) |
| **언어/런타임** | C# / .NET 10 (Windows 중심, `WinGuiMcp.Core` 결합) | Node.js ESM (`ws`, `commander`, `prompts`) | C# / .NET 8 (Loupedeck SDK 플러그인, macOS 검증) |
| **라이선스** | MIT | MIT | MIT (README 명시; 별도 LICENSE 파일은 루트에 없음) |
| **통신 방식** | 로컬 WebSocket (`ws://127.0.0.1:<port>`) + XMP/SQLite 읽기 + WinGUI 캡처 | 로컬 WebSocket → HTTP 브리지(`/:param/:message`) | 로컬 WebSocket (`ws://127.0.0.1:7682`) |
| **포트 탐색** | `%LOCALAPPDATA%\Adobe\Lightroom CC\Connections\connections.json` | 환경 변수 / 수동 설정 | 설정 UI (기본 `127.0.0.1:7682`) |
| **인증/페어링** | `register([appName, appVersion, storedGuid?])`, 로컬 `client.json` 저장 | 하드코딩된 고정 `optionalClientGUID` 사용 | 런타임 메모리 내 `_clientGuid` 저장 |
| **보안 점검 소견** | `lr_call` 원시 명령 도구 노출; `confirmed: true` 불리언 인자 기반 승인(AI 자가 승인 가능성 존재); Windows 전용 | HTTP 서버 인증 없음(로컬 아무 프로세스나 임의 명령 전송 가능); 고정 GUID 하드코딩 | 명령 허용 목록/범위 검증 없음; `ws` 수신 버퍼 고정 크기(8KB/16KB) |

---

## 2. Adobe Lightroom Controller API 프로토콜 (소스 + 로컬 10.1 번들 교차 검증)

로컬 `/Applications/Adobe Lightroom CC/Adobe Lightroom.app/Contents/Resources/` 내 `LrAppController.lua`, `LrDevelopController.lua`, `LrOrganizeController.lua`, `LrMaskingController.lua`, `AgControllerAPIGlue.lua`, `LrAppControllerDocumentation.lua`의 심볼을 교차 검증했습니다.

### 2.1 활성화 및 포트 탐색
- **macOS 설정 키**: `defaults read com.adobe.lightroomCC ExternalControllers_enabled` (`1` = 활성화)
- **macOS 연결 파일**: `~/Library/Application Support/Adobe/Lightroom CC/Connections/connections.json`
  - 실제 파일 확인 결과 (13 bytes): `{"port":7682}`
  - 기본 포트는 `7682`이며, 충돌 시 Lightroom이 동적 포트를 선택해 기록합니다.
- **Windows 경로 차이**:
  - 연결 파일: `%LOCALAPPDATA%\Adobe\Lightroom CC\Connections\connections.json`
  - 설정 XMP/카탈로그: Windows는 `%LOCALAPPDATA%\Adobe\Lightroom CC\Data\<id>\settings\`, macOS는 `~/Pictures/Lightroom Library.lrlibrary/<id>/settings/` 및 `Managed Catalog.mcat`.

### 2.2 WebSocket JSON 메시지 형식
- 요청:
  ```json
  {
    "requestId": "<uuid-v4>",
    "object": null,
    "message": "<command>",
    "params": ["..."]
  }
  ```
- 응답:
  ```json
  {
    "requestId": "<uuid-v4>",
    "success": true,
    "response": ["..."]
  }
  ```
- 서버 종료 알림: `{"message": "close"}`
- 다중 응답: 옵저버(`addAdjustmentChangeObserver`) 등록 시 동일 `requestId`로 추가 푸시 메시지가 수신될 수 있음.

### 2.3 페어링(인증) 절차
- 최초 연결 시 `register` 메시지에 `[appName, appVersion]`을 전송합니다.
- Adobe Lightroom이 사용자 화면에 **외부 컨트롤러 허용 대화상자**를 표시합니다.
- 사용자가 허용하면 `[clientGuid, lightroomVersion]`(예: `["<guid>", "10.1"]`)을 반환합니다.
- 이후 재연결 시 `[appName, appVersion, clientGuid]`를 전달하면 재승인 팝업 없이 즉시 연결됩니다.

### 2.4 데이터 형식과 단위 주의사항
- `getRange(param)` 반환 형식: `[min, max, precision, smallIncrement, largeIncrement]`
- `getValue(param)` 반환값은 float32 정밀도 노이즈(예: `-10.000000149011612`)를 포함하므로 정밀도 기준 반올림 처리가 필요합니다.
- **`Temperature` 스케일 주의**: XMP의 Kelvin(예: 5350K)이 아니라 Controller API 내부 `0..100` 슬라이더 스케일을 사용합니다. 본 서버는 범위 폭(`max - min`)을 크게 초과하는 값 입력 시 `UNIT_MISMATCH`로 거부합니다.
- **크롭 좌표**: 소문자 `cropLeft`, `cropRight`, `cropTop`, `cropBottom` (`0..1` 정규화 좌표).
- **읽기 불가 슬라이더**: Lightroom 10.x에서 `LuminanceNoiseReductionDetail`, `ColorNoiseReductionDetail`은 `getValue`가 실패합니다.
- **로컬 마스크(`Local*`)**: Masking 도구가 활성화되고 마스크가 선택된 상태에서만 읽기/쓰기가 가능합니다.

### 2.5 Apple Silicon 및 버전 호환성
- 설치된 Adobe Lightroom 10.1 바이너리는 `Mach-O universal binary [x86_64, arm64]`로 Apple Silicon에서 네이티브 실행됩니다.
- Color Label 명령 등은 Lightroom 9.0 이상에서 지원되며, 9.5.1 / 10.0 / 10.1에서 핵심 Develop Controller API 스키마가 일관되게 유지됩니다.
- **공식 지원 여부**: Adobe가 앱 환경설정("외부 컨트롤러 활성화" 및 내장 `LrAppControllerDocumentation.lua` 문서 내보내기)을 통해 제공하는 공식 하드웨어 컨트롤러용 로컬 인터페이스이지만, 공개 클라우드 REST API와 달리 세부 스키마가 앱 버전에 따라 변경될 수 있으므로 런타임 `getParameterNames` / `getRange` 검증을 기본으로 설계했습니다.
