# 지원 가능한 Lightroom 기능 목록 및 한계 (SUPPORTED_FEATURES.md)

대상: Adobe Lightroom (Cloud Desktop) `10.1` Controller API + `lightroom-controller-mcp v1.1.0`

---

## 1. 연결 관리
| 기능 | 지원 상태 | 구현 도구 / 방식 |
|---|---|---|
| Lightroom 설치 및 버전 확인 | 지원 (검증됨) | `lr_status`, `lr_get_version` (`Info.plist` + `appVersionString`) |
| 실행 상태 및 PID 확인 | 지원 (검증됨) | `lr_status` (`pgrep`) |
| Controller API 활성화 확인 | 지원 (검증됨) | `lr_status` (`defaults read com.adobe.lightroomCC ExternalControllers_enabled`) |
| 연결 포트 자동 탐색 | 지원 (검증됨) | `connections.json` 자동 파싱 |
| 사용자 승인 기반 페어링 | 지원 (검증됨) | `lr_connect` (`register`, GUID `0600` 로컬 저장 및 재사용) |
| 연결 상태 / 종료 / 재연결 / 타임아웃 | 지원 (검증됨) | `lr_status`, `lr_connect`, `lr_disconnect`, `ws-client.mjs` |

## 2. 사진 정보 조회
| 기능 | 지원 상태 | 비고 |
|---|---|---|
| 현재 활성 사진 보정값 및 상태 지문 | 지원 | `lr_get_current_photo`, `lr_get_adjustments` (`stateFingerprint`) |
| 별점 / 플래그 / 색상 레이블 | 지원 | `getRating`, `getFlag`, `getColorLabel` |
| 선택 도구 / WB 모델 / HDR / 흑백 / 크롭 비율 | 지원 | `getSelectedTool`, `getWhiteBalanceModel`, `isHDROn`, `isBlackAndWhiteOn`, `getCropAspectRatio` |
| 보정 파라미터 목록 및 허용 범위 | 지원 | `lr_list_parameters`, `lr_get_parameter_range`, `lr_get_values` |
| 파일명 / 고유 사진 ID | **API 미지원** | Lightroom Controller API에 활성 파일명·사진 ID 조회 메서드 없음 (추측 반환 금지) |
| 사진 메타데이터 / EXIF (카메라, 렌즈, ISO 등) | **API 미지원** | Controller API에 EXIF 조회 메서드 없음 (`lr_get_metadata` 미노출) |
| 선택된 사진 목록 / 사진 수 | **API 미지원** | 다중 선택 열거 및 라이브러리 사진 수 조회 불가 (`lr_get_selected_photos` 미노출) |
| 앨범 목록 및 앨범 정보 | **API 미지원** | 기존 앨범 목록/사진 수 조회 API 없음 (`createAlbumWithName` 등 쓰기 계열만 존재) |

## 3. 사진 보정 파라미터 (Controller API 기준)
실제 지원 여부·최소값·최대값·증감 단위는 런타임 `getParameterNames` 및 `getRange`로 동적 검증합니다.

| 카테고리 | 대표 파라미터 ID | 전형적 범위 | 단위 / 주의사항 |
|---|---|---|---|
| **Light (빛)** | `Exposure2012`, `Contrast2012`, `Highlights2012`, `Shadows2012`, `Whites2012`, `Blacks2012` | Exposure `-5..+5`, 나머지 `-100..+100` | Exposure는 EV |
| **Color / WB (색상)** | `Temperature`, `Tint`, `Vibrance`, `Saturation` | `incremental` WB 기준 Temperature/Tint `0..100` (중립 `50`), Vibrance/Saturation `-100..+100` | **`Temperature`는 Kelvin 아님(0..100)**; RAW/JPEG에 따라 WB 모델(`absolute`/`incremental`) 상이 |
| **Effects (효과)** | `Texture`, `Clarity2012`, `Dehaze`, `PostCropVignetteAmount`, `GrainAmount` | `-100..+100` (`GrainAmount` `0..100`) | 실측 검증 완료 |
| **Detail (세부)** | `Sharpness`, `SharpenRadius`, `SharpenDetail`, `SharpenEdgeMasking`, `LuminanceSmoothing`, `ColorNoiseReduction` | Sharpness `0..150`, Radius `0.5..3.0`, 나머지 `0..100` | **`LuminanceNoiseReductionDetail`, `ColorNoiseReductionDetail`은 읽기 불가(비활성화)**; Sharpness가 0일 때 Radius/Detail/Masking도 읽기 불가 처리됨 |
| **Optics (렌즈 보정)** | `LensProfileEnable`, `AutoLateralCA`, `LensBlur.Active` | `0..1` (LensBlur.Active는 boolean) | 실측 검증 완료 |
| **Transform / Crop** | `PerspectiveVertical`, `PerspectiveHorizontal`, `PerspectiveRotate`, `PerspectiveScale`, `PerspectiveAspect`, `PerspectiveX`, `PerspectiveY`, `cropLeft/Right/Top/Bottom` | Crop `0..1` | 크롭은 정규화 좌표 |
| **Tone Curve (톤 커브)** | `ParametricShadows`, `ParametricDarks`, `ParametricLights`, `ParametricHighlights` | `-100..+100` | Lightroom 10.1 실측 읽기 확인 |
| **HSL / Color Grading** | `HueAdjustment*`, `SaturationAdjustment*`, `LuminanceAdjustment*`, `SplitToningShadowHue`, `SplitToningHighlightHue`, `ColorGradeMidtoneHue`, `ColorGradeGlobalHue`, `ColorGradeShadowLum`, `ColorGradeBlending` | Hue `0..360`, Blending `0..100`, HSL/Lum `-100..+100` | Lightroom 10.1 실측 확인 (`ColorGradeShadowHue` 등은 읽기 불가, `SplitToningShadowHue` 사용) |
| **Masking (마스크)** | `LocalExposure2012`, `LocalContrast2012`, `LocalShadows2012`, `LocalHighlights2012`, `LocalTemperature`, `LocalTexture` 등 | LocalExposure `-4..+4`, 나머지 `-100..+100` | Lightroom에서 Masking 도구와 대상 마스크가 선택되어 있어야 하며 `maskName` 일치 시에만 편집 허용. 마스크 생성/위치 지정은 API 한계로 미지원 |

## 4. 지능형 보정 워크플로 및 일괄 편집
| 기능 | 지원 상태 | 설명 |
|---|---|---|
| 계획 생성 → 전후 비교 → 사용자 승인 → 적용 → 검증 → 원복 | **지원** | `lr_preview_edit_plan` → 실제 사용자 승인 → `lr_apply_edit_plan` → 자동 스냅샷 & `lr_restore_snapshot` |
| 무승인/다중 사진 일괄 편집 | **의도적 비활성화** | Controller API가 각 사진의 고유 ID를 제공하지 않으므로 `nextPhoto` 순회 일괄 편집은 대상 사진 식별 보안 규칙(규칙 11) 위반 위험이 있어 비활성화함 |
| 사진 삭제 / 내보내기 / 외부 전송 | **보안상 영구 금지** | 구현하지 않으며 내부 명령 수준에서도 차단 |
