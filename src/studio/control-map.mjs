/**
 * Maps Adobe Lightroom Desktop (Cloud) parameters, panels, tools, and actions to
 * normalized coordinates (0..1, 0..1) relative to the Adobe Lightroom window frame,
 * so each AI agent's branded macOS pointer moves smoothly to the exact UI control
 * it is inspecting or modifying.
 *
 * Coordinate convention:
 *   x: 0.0 = left edge of Lightroom window, 1.0 = right edge
 *   y: 0.0 = top edge of Lightroom window,  1.0 = bottom edge
 *
 * Adobe Lightroom CC Desktop layout (standard Edit / Loupe mode):
 *   - Left sidebar (Albums/Folders): x ~ 0.02..0.14
 *   - Main photo canvas:             x ~ 0.16..0.74, y ~ 0.10..0.84
 *   - Right Edit inspector panel:    x ~ 0.77..0.94, y ~ 0.12..0.88
 *   - Far-right vertical tool rail:  x ~ 0.96..0.985, y ~ 0.12..0.72
 *   - Bottom filmstrip / rating bar: x ~ 0.18..0.74, y ~ 0.87..0.95
 */

export const AGENT_PROFILES = {
  codex: {
    id: 'codex',
    name: 'Codex',
    color: '#10A37F',
    accent: '#34D399',
    badge: 'CDX',
  },
  claude: {
    id: 'claude',
    name: 'Claude Code',
    color: '#D97757',
    accent: '#F59E7D',
    badge: 'CLD',
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini',
    color: '#4285F4',
    accent: '#7BAAF7',
    badge: 'GMN',
  },
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity',
    color: '#8B5CF6',
    accent: '#A78BFA',
    badge: 'AGY',
  },
};

export function normalizeAgentId(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('codex') || s.includes('openai')) return 'codex';
  if (s.includes('claude') || s.includes('anthropic')) return 'claude';
  if (s.includes('gemini')) return 'gemini';
  if (s.includes('antigravity') || s.includes('agy')) return 'antigravity';
  return 'antigravity';
}

export function getAgentProfile(agentId) {
  const id = normalizeAgentId(agentId);
  return AGENT_PROFILES[id] || AGENT_PROFILES.antigravity;
}

// Normalized Lightroom Edit panel positions for develop sliders & tools
const PARAMETER_TARGETS = {
  // Auto / Light panel (top-right edit panel)
  Exposure2012: { x: 0.84, y: 0.22, section: '빛 (Light)' },
  Contrast2012: { x: 0.84, y: 0.255, section: '빛 (Light)' },
  Highlights2012: { x: 0.84, y: 0.29, section: '빛 (Light)' },
  Shadows2012: { x: 0.84, y: 0.325, section: '빛 (Light)' },
  Whites2012: { x: 0.84, y: 0.36, section: '빛 (Light)' },
  Blacks2012: { x: 0.84, y: 0.395, section: '빛 (Light)' },
  ParametricHighlights: { x: 0.85, y: 0.42, section: '톤 커브' },
  ParametricLights: { x: 0.85, y: 0.435, section: '톤 커브' },
  ParametricDarks: { x: 0.85, y: 0.45, section: '톤 커브' },
  ParametricShadows: { x: 0.85, y: 0.465, section: '톤 커브' },

  // Color / WB panel
  Temperature: { x: 0.84, y: 0.48, section: '색상 (Color)' },
  Tint: { x: 0.84, y: 0.515, section: '색상 (Color)' },
  Vibrance: { x: 0.84, y: 0.55, section: '색상 (Color)' },
  Saturation: { x: 0.84, y: 0.585, section: '색상 (Color)' },

  // Effects panel
  Texture: { x: 0.84, y: 0.635, section: '효과 (Effects)' },
  Clarity2012: { x: 0.84, y: 0.665, section: '효과 (Effects)' },
  Dehaze: { x: 0.84, y: 0.695, section: '효과 (Effects)' },
  PostCropVignetteAmount: { x: 0.84, y: 0.725, section: '효과 (Effects)' },
  GrainAmount: { x: 0.84, y: 0.75, section: '효과 (Effects)' },

  // Detail panel
  Sharpness: { x: 0.84, y: 0.78, section: '세부 (Detail)' },
  SharpenRadius: { x: 0.84, y: 0.795, section: '세부 (Detail)' },
  SharpenDetail: { x: 0.84, y: 0.81, section: '세부 (Detail)' },
  LuminanceSmoothing: { x: 0.84, y: 0.83, section: '세부 (Detail)' },
  ColorNoiseReduction: { x: 0.84, y: 0.85, section: '세부 (Detail)' },

  // Optics & Lens Blur
  LensProfileEnable: { x: 0.84, y: 0.875, section: '광학 (Optics)' },
  AutoLateralCA: { x: 0.84, y: 0.895, section: '광학 (Optics)' },
  'LensBlur.Active': { x: 0.84, y: 0.74, section: '렌즈 흐림' },

  // Crop & Geometry
  cropLeft: { x: 0.25, y: 0.50, section: '자르기 (Crop)' },
  cropRight: { x: 0.65, y: 0.50, section: '자르기 (Crop)' },
  cropTop: { x: 0.45, y: 0.22, section: '자르기 (Crop)' },
  cropBottom: { x: 0.45, y: 0.78, section: '자르기 (Crop)' },
  straightenAngle: { x: 0.85, y: 0.34, section: '자르기 · 각도' },
  PerspectiveVertical: { x: 0.85, y: 0.68, section: '지오메트리' },
  PerspectiveHorizontal: { x: 0.85, y: 0.71, section: '지오메트리' },
  PerspectiveRotate: { x: 0.85, y: 0.74, section: '지오메트리' },
  PerspectiveScale: { x: 0.85, y: 0.77, section: '지오메트리' },
  PerspectiveAspect: { x: 0.85, y: 0.80, section: '지오메트리' },
  PerspectiveX: { x: 0.85, y: 0.83, section: '지오메트리' },
  PerspectiveY: { x: 0.85, y: 0.86, section: '지오메트리' },
};

const ACTION_TARGETS = {
  // Right vertical tool rail
  edit: { x: 0.972, y: 0.18, section: '편집 도구' },
  loupe: { x: 0.45, y: 0.48, section: '사진 캔버스' },
  crop: { x: 0.972, y: 0.24, section: '자르기 도구' },
  heal: { x: 0.972, y: 0.30, section: '제거 도구' },
  masking: { x: 0.972, y: 0.36, section: '마스킹 도구' },
  presets: { x: 0.972, y: 0.42, section: '사전 설정' },
  profiles: { x: 0.84, y: 0.15, section: '프로필' },
  autoTone: { x: 0.82, y: 0.175, section: '자동 보정' },
  blackAndWhite: { x: 0.88, y: 0.175, section: '흑백 전환' },
  hdr: { x: 0.91, y: 0.175, section: 'HDR 모드' },
  whiteBalance: { x: 0.83, y: 0.47, section: '화이트 밸런스' },
  upright: { x: 0.85, y: 0.65, section: 'Upright 보정' },
  enhance: { x: 0.84, y: 0.82, section: 'AI 향상' },
  rating: { x: 0.42, y: 0.91, section: '별점' },
  flag: { x: 0.36, y: 0.91, section: '플래그' },
  colorLabel: { x: 0.48, y: 0.91, section: '색상 레이블' },
  album: { x: 0.08, y: 0.35, section: '앨범' },
  filmstrip: { x: 0.45, y: 0.93, section: '사진 탐색' },
  undo: { x: 0.22, y: 0.07, section: '실행 취소' },
  redo: { x: 0.25, y: 0.07, section: '다시 실행' },
  canvas: { x: 0.45, y: 0.48, section: '사진 보기' },
};

export function resolveParameterTarget(parameterId, value = null, range = null) {
  let base = PARAMETER_TARGETS[parameterId];
  if (!base) {
    if (parameterId.startsWith('Local')) {
      base = { x: 0.84, y: 0.44, section: '마스크 보정' };
    } else if (parameterId.includes('Hue') || parameterId.includes('ColorGrade') || parameterId.includes('SplitToning') || parameterId.includes('PointColor')) {
      base = { x: 0.84, y: 0.56, section: '색상 혼합 / 그레이딩' };
    } else if (parameterId.startsWith('Remove')) {
      base = { x: 0.84, y: 0.36, section: 'AI 제거' };
    } else if (parameterId.startsWith('Enhance')) {
      base = { x: 0.84, y: 0.82, section: 'AI 노이즈/향상' };
    } else {
      base = { x: 0.84, y: 0.50, section: '편집 패널' };
    }
  }

  // Slide horizontal position along the slider track proportionally to its value!
  let x = base.x;
  if (
    base.x >= 0.78 &&
    base.x <= 0.90 &&
    typeof value === 'number' &&
    Number.isFinite(value) &&
    range &&
    typeof range.min === 'number' &&
    typeof range.max === 'number' &&
    range.max > range.min
  ) {
    const ratio = Math.max(0, Math.min(1, (value - range.min) / (range.max - range.min)));
    x = 0.79 + ratio * 0.13; // maps slider thumb cleanly across [0.79 .. 0.92]
  }

  return {
    x: Math.round(x * 1000) / 1000,
    y: base.y,
    section: base.section,
  };
}

export function resolveActionTarget(actionKey) {
  return ACTION_TARGETS[actionKey] || ACTION_TARGETS.canvas;
}
