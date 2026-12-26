# LightLoom 빠른 설치·사용 안내

LightLoom은 macOS에서 Adobe Lightroom 클라우드 데스크톱 앱의 보정값을 AI로 조회하고 조정할 수 있게 해 줍니다. 지원 환경은 Apple Silicon Mac이며, Lightroom Classic은 지원 범위에서 제외됩니다.

## 설치하고 연결하기

1. Adobe Lightroom과 Node.js 22 이상을 준비합니다. Codex, Claude Code, Claude Desktop, Gemini CLI, Antigravity 중 사용할 AI 앱도 준비합니다.
2. Lightroom의 **설정 → 인터페이스 → 외부 컨트롤러 활성화**를 켜고 Lightroom을 완전히 종료했다가 다시 엽니다.
3. 저장소의 **Code → Download ZIP**으로 소스를 받은 뒤 압축을 풉니다. `package.json`이 있는 폴더에서 터미널을 엽니다.
4. 아래 명령을 순서대로 실행합니다. 첫 명령의 요약이 `FAIL=0`인지 확인합니다. 두 번째 명령으로 등록 대상을 미리 보고, 세 번째 명령에서 `y`를 입력하면 읽기 전용으로 등록합니다.

   ```bash
   bash scripts/doctor.sh
   bash scripts/install.sh --dry-run --read-only
   bash scripts/install.sh --read-only
   ```

5. AI 앱을 다시 시작하고 새 대화를 엽니다. Lightroom에서 사진 한 장을 연 뒤 **“Lightroom에 연결하고 지금 사진의 보정값을 알려 줘”**라고 요청합니다. Lightroom이 연결 허용을 묻는 경우 요청을 확인하고 허용합니다. 보정값이 표시되면 연결된 상태입니다.

## 사진 보정하기

1. 슬라이더를 조정하려면 `bash scripts/install.sh --with-dialog`로 다시 등록하고 AI 앱을 재시작합니다. 연습할 때는 복제한 사진을 엽니다.
2. **“노출 +0.3, 대비 +5로 바꿀 계획만 보여 줘. 적용은 기다려 줘.”**라고 요청합니다.
3. 변경 전후 수치와 Lightroom에서 열린 사진을 확인합니다. 적용할 준비가 되면 AI에 적용을 요청하고 macOS 확인 창에서 승인합니다.
4. 되돌리려면 같은 사진이 열려 있는지 확인한 뒤 AI에 방금 만든 적용 전 스냅샷을 복원해 달라고 요청합니다.

`--with-dialog`의 확인 창과 자동 스냅샷은 슬라이더 보정에 적용됩니다. 프리셋, 마스크, 별점 등의 작업은 별도 확인 창 없이 실행될 수 있습니다.

## LightLoom 채팅 앱 사용하기

Lightroom 옆에서 여러 AI의 보정 제안을 비교하려면 Xcode Command Line Tools의 `swiftc`를 준비한 다음, 저장소 폴더에서 아래 명령을 실행합니다.

```bash
npm run studio:build
npm run studio:start
```

Lightroom 오른쪽의 LightLoom 버튼이나 macOS 메뉴 막대의 **Lr AI**에서 채팅창을 엽니다. AI를 선택한 뒤 질문합니다. 사진 미리보기와 보정값을 선택한 AI에 보내려면 기본으로 꺼진 **현재 사진**을 켭니다. 제안이 오면 **보정값 미리보기 → 적용 승인 창 열기** 순서로 진행합니다. AI별 모델과 추론 정도는 채팅 상단의 **채팅 및 모델 설정**에서 선택합니다. 앱이 이미 설치되어 있으면 상세 안내의 업데이트 절차를 따릅니다.

클라이언트별 등록, 업데이트, 제거, 오류 해결은 [상세 설치·사용 안내](USAGE.md)를 참고하세요.
