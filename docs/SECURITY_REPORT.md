# 보안 검토 보고서 (SECURITY_REPORT.md)

검토 대상: `lightroom-controller-mcp v1.0.0`  
검토 일자: 2026-12-26  
검증 방법: 정적 코드 감사 + 자동화 보안 테스트(`tests/security/security.test.mjs`, `tests/unit/validation.test.mjs`, `tests/unit/permissions-locks.test.mjs`, `tests/integration/mcp-stdio.test.mjs`)

---

## 1. 위협 모델 및 통제 검증 결과

| 위협 항목 | 대응 구현 | 테스트 검증 | 상태 |
|---|---|---|---|
| **무승인 사진 수정 (기본 모드 우회)** | `resolveConfig` 기본값 `allowWrites = false`; `PermissionManager`가 쓰기 명령·적용 도구를 `READ_ONLY_MODE`로 차단 | `mcp-stdio.test.mjs`, `permissions-locks.test.mjs` | 통과 |
| **AI 자가 승인 / 프롬프트 인젝션** | `ApprovalGate`가 도구 인자의 `confirmed`/`approved`를 무시하고 macOS 네이티브 대화상자 클릭 또는 대역 외 HMAC-SHA256 서명 영수증만 인정 | `security.test.mjs` (스푸핑 인자 주입 차단 검증) | 통과 |
| **승인 영수증 위변조 및 재사용(Replay)** | `crypto.timingSafeEqual` HMAC-SHA256 검증, `planId`/`planHash`/`photoFingerprint` 바인딩, TTL 만료 및 검증 직후 영수증 파일 즉시 삭제, `plan.status` 1회성 강제 | `permissions-locks.test.mjs`, `mock-controller.test.mjs` | 통과 |
| **원격 호스트 연결 / SSRF** | `assertLoopbackEndpoint`가 `127.0.0.1`, `localhost`, `::1` 외 모든 호스트를 소켓 생성 전 차단 (`NON_LOOPBACK_BLOCKED`) | `validation.test.mjs`, `security.test.mjs` | 통과 |
| **임의 Controller API 명령 실행** | 범용 raw 호출 도구(`lr_call`) 미제공; `READ_ONLY_COMMANDS`/`WRITE_COMMANDS` 허용 목록 + 도구별 액션 `Set` 검증 + `FORBIDDEN_COMMANDS`(내보내기/공유/가져오기/XMP 덮어쓰기/임의 명령) 차단 | `permissions-locks.test.mjs`, `security.test.mjs`, `mcp-stdio.test.mjs` | 통과 |
| **경로 조작 (Path Traversal)** | `validateSafeIdentifier`가 `/`, `\`, `..` 및 비정규 문자 차단 | `validation.test.mjs`, `security.test.mjs` | 통과 |
| **프로토타입 오염 / 악성 입력 / 단위 오적용** | `__proto__`/`constructor`/`prototype` 거부, 제어 문자 거부, 유한수 검증, `Temperature` Kelvin 오입력 `UNIT_MISMATCH` 차단 | `validation.test.mjs`, `mock-controller.test.mjs` | 통과 |
| **인증 정보(GUID/HMAC 키) 노출** | `0700`/`0600` 파일 권한 저장, `RedactingLogger` 자동 마스킹, MCP 응답에서 `clientGuid` 완전 배제 | `security.test.mjs`, `mcp-stdio.test.mjs`, `mock-controller.test.mjs` | 통과 |
| **다중 클라이언트 동시 편집 충돌** | `CrossClientLockManager`가 `fs.openSync(..., 'wx', 0o600)` 원자적 락 + PID 생존 검사 + TourBox/Loupedeck 프로세스 감지 수행 | `security.test.mjs` (Codex/Claude/Antigravity 3자 동시 편집 경합 테스트) | 통과 |
| **사진 전환 후 오적용 (TOCTOU)** | `lr_preview_edit_plan` 시점, `lr_apply_edit_plan` 진입 시점, 사용자 승인 직후 총 3회 `stateFingerprint` 일치 재검증 | `mock-controller.test.mjs` | 통과 |
| **부분 적용 실패 시 데이터 오염** | 적용 전 불변 스냅샷 자동 저장 + 중간 실패/Readback 불일치 시 역순 자동 롤백 | `mock-controller.test.mjs` | 통과 |
| **의존성 공급망 취약점** | 외부 런타임 npm 패키지 0개 (`package.json` `dependencies` 미사용) | `security.test.mjs` | 통과 |

---

## 2. 잔존 한계 및 권고 사항

1. **로컬 동일 사용자 권한 경계**: `scripts/approve-plan.mjs`와 `approval.key`는 현재 macOS 로그인 사용자(`0600`) 권한으로 보호됩니다. AI 에이전트에 무제한 셸 실행 권한이 부여된 환경에서는 에이전트가 터미널 명령으로 `approve-plan.mjs`를 호출하지 못하도록 기본 승인 모드(`native-dialog`)를 유지하고, `approve-plan.mjs`의 대화형 TTY 확인을 사용하십시오.
2. **Lightroom 파일명 미노출 한계**: Controller API 자체가 파일명·고유 ID를 반환하지 않으므로, 동일 보정값의 두 사진이 열려 있을 때의 미세한 구분을 위해 사용자는 승인 대화상자의 `대상 사진` 라벨과 실제 Lightroom 화면을 반드시 육안으로 대조해야 합니다.
3. **macOS 보안 설정 무침해**: SIP, TCC(손쉬운 사용/화면 기록), Gatekeeper 비활성화나 `sudo` 권한을 일절 요구하지 않습니다.
