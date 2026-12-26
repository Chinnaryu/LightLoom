# AGENTS.md — Lightroom Controller MCP 에이전트 운영 지침

이 문서는 Codex, Claude Code, Antigravity 등 AI 에이전트가 `lightroom-controller-mcp`를 사용할 때 반드시 따라야 하는 안전 규약입니다.

## 필수 원칙

1. **지원되지 않는 정보를 추측하지 마라**: Adobe Lightroom Controller API는 파일명, EXIF, 카메라/렌즈 정보, 앨범 목록, 다중 선택 사진 수를 제공하지 않습니다. 확인되지 않은 메타데이터를 임의로 만들어내지 말고 `lr_get_capabilities` 및 `lr_get_current_photo`가 반환한 실제 값만 보고하십시오.
2. **읽기 우선, 편집은 반드시 2단계 계획 → 실제 사용자 승인**:
   - 먼저 `lr_get_current_photo`, `lr_get_adjustments`, `lr_get_parameter_range`로 현재 상태를 조회합니다.
   - 반드시 `lr_preview_edit_plan`을 호출해 변경 전후(Before → After) 수치를 사용자에게 제시합니다.
   - 사용자의 명시적 확인 없이 `lr_apply_edit_plan`이나 `lr_restore_snapshot`을 호출하지 마십시오.
3. **단위 주의**:
   - `Temperature`는 Kelvin(예: 5500K)이 아니라 Lightroom Controller API의 `0..100` 정규화 스케일입니다. 항상 `lr_get_values`로 현재 값을 확인한 뒤 `mode: "delta"` 또는 해당 범위 내 값으로 계획하십시오.
   - `cropLeft`, `cropRight`, `cropTop`, `cropBottom`은 `0..1` 프레임 비율입니다.
   - `LuminanceNoiseReductionDetail`, `ColorNoiseReductionDetail`은 Lightroom 10.x에서 `getValue` 읽기가 지원되지 않으므로 편집 계획에 포함하지 마십시오.
4. **원본 보호 및 복구**:
   - 테스트 시에는 반드시 사용자가 복제한 테스트 사진만 사용하십시오.
   - `lr_apply_edit_plan`이 반환한 `preEditSnapshotId`를 기록해 두고, 사용자가 원하면 `lr_restore_snapshot`으로 즉시 원복할 수 있도록 안내하십시오.
5. **비밀정보 보호**:
   - `~/.config/lightroom-controller-mcp/client-identity.json` 및 `approval.key`를 읽거나 출력하지 마십시오.
