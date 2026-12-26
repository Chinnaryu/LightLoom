import { ERROR_CODES, LrMcpError, validateParameterId } from '../validation/schemas.mjs';

// Known parameter notes verified against Adobe Lightroom Desktop 9.5.1 / 10.0 / 10.1 Controller API
const UNIT_NOTES = {
  Temperature: 'Controller API uses normalized 0..100 slider scale (NOT Kelvin). Use lr_get_values first or apply delta.',
  Exposure2012: 'Exposure value in EV (typically -5.0 to +5.0).',
  LocalExposure2012: 'Mask exposure in EV (typically -4.0 to +4.0). Requires Masking tool active and a mask selected.',
  cropLeft: 'Normalized frame edge coordinate in [0, 1].',
  cropRight: 'Normalized frame edge coordinate in [0, 1].',
  cropTop: 'Normalized frame edge coordinate in [0, 1].',
  cropBottom: 'Normalized frame edge coordinate in [0, 1].',
  LensProfileEnable: 'Boolean toggle encoded as 0 or 1.',
  AutoLateralCA: 'Boolean toggle encoded as 0 or 1.',
};

// Known sliders that Adobe Lightroom 10.x Controller API cannot read back via getValue
export const KNOWN_UNREADABLE_PARAMETERS = new Set([
  'LuminanceNoiseReductionDetail',
  'ColorNoiseReductionDetail',
]);

// Core grouped develop parameters for structured adjustment snapshots
export const PARAMETER_GROUPS = {
  light: ['Exposure2012', 'Contrast2012', 'Highlights2012', 'Shadows2012', 'Whites2012', 'Blacks2012'],
  toneCurve: ['ParametricHighlights', 'ParametricLights', 'ParametricDarks', 'ParametricShadows'],
  color: ['Temperature', 'Tint', 'Vibrance', 'Saturation'],
  hsl: [
    'HueAdjustmentRed', 'HueAdjustmentOrange', 'HueAdjustmentYellow', 'HueAdjustmentGreen',
    'HueAdjustmentAqua', 'HueAdjustmentBlue', 'HueAdjustmentPurple', 'HueAdjustmentMagenta',
    'SaturationAdjustmentRed', 'SaturationAdjustmentOrange', 'SaturationAdjustmentYellow', 'SaturationAdjustmentGreen',
    'SaturationAdjustmentAqua', 'SaturationAdjustmentBlue', 'SaturationAdjustmentPurple', 'SaturationAdjustmentMagenta',
    'LuminanceAdjustmentRed', 'LuminanceAdjustmentOrange', 'LuminanceAdjustmentYellow', 'LuminanceAdjustmentGreen',
    'LuminanceAdjustmentAqua', 'LuminanceAdjustmentBlue', 'LuminanceAdjustmentPurple', 'LuminanceAdjustmentMagenta',
  ],
  colorGrading: [
    'SplitToningShadowHue', 'SplitToningShadowSaturation', 'ColorGradeShadowLum',
    'ColorGradeMidtoneHue', 'ColorGradeMidtoneSat', 'ColorGradeMidtoneLum',
    'SplitToningHighlightHue', 'SplitToningHighlightSaturation', 'ColorGradeHighlightLum',
    'ColorGradeGlobalHue', 'ColorGradeGlobalSat', 'ColorGradeGlobalLum',
    'ColorGradeBlending',
  ],
  effects: ['Texture', 'Clarity2012', 'Dehaze', 'PostCropVignetteAmount', 'GrainAmount'],
  detail: ['Sharpness', 'SharpenRadius', 'SharpenDetail', 'SharpenEdgeMasking', 'LuminanceSmoothing', 'ColorNoiseReduction'],
  optics: ['LensProfileEnable', 'AutoLateralCA', 'LensBlur.Active'],
  transform: [
    'PerspectiveVertical',
    'PerspectiveHorizontal',
    'PerspectiveRotate',
    'PerspectiveScale',
    'PerspectiveAspect',
    'PerspectiveX',
    'PerspectiveY',
  ],
  crop: ['cropLeft', 'cropRight', 'cropTop', 'cropBottom', 'straightenAngle'],
  maskLocal: [
    'LocalExposure2012',
    'LocalContrast2012',
    'LocalHighlights2012',
    'LocalShadows2012',
    'LocalWhites2012',
    'LocalBlacks2012',
    'LocalTemperature',
    'LocalTint',
    'LocalSaturation',
    'LocalTexture',
    'LocalClarity2012',
    'LocalDehaze',
    'LocalSharpness',
  ],
};

function decimalsOf(v) {
  if (!Number.isFinite(v) || v <= 0) return 0;
  for (let d = 0; d <= 6; d += 1) {
    const scaled = v * 10 ** d;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-9) {
      return d;
    }
  }
  return 6;
}

export class ParameterRange {
  constructor({ min, max, precision = 2, smallIncrement = 0, largeIncrement = 0 }) {
    this.min = min;
    this.max = max;
    this.precision = Math.max(0, Math.min(6, Math.trunc(precision)));
    this.smallIncrement = smallIncrement;
    this.largeIncrement = largeIncrement;
  }

  static parse(response) {
    if (!Array.isArray(response) || response.length < 2) return null;
    const min = Number(response[0]);
    const max = Number(response[1]);
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return null;
    const precision = response.length > 2 && Number.isFinite(Number(response[2])) ? Number(response[2]) : 2;
    const smallIncrement = response.length > 3 && Number.isFinite(Number(response[3])) ? Number(response[3]) : 0;
    const largeIncrement = response.length > 4 && Number.isFinite(Number(response[4])) ? Number(response[4]) : 0;
    return new ParameterRange({ min, max, precision, smallIncrement, largeIncrement });
  }

  get span() {
    return this.max - this.min;
  }

  get tolerance() {
    const digits = Math.max(this.precision, decimalsOf(this.smallIncrement));
    return Math.max(10 ** -digits / 2, 1e-4);
  }

  clamp(v) {
    return Math.min(this.max, Math.max(this.min, v));
  }

  round(v) {
    // Eliminates float32 representation noise (e.g., -10.000000149 -> -10) while keeping deliberate precision.
    const digits = Math.min(6, Math.max(4, this.precision, decimalsOf(this.smallIncrement)));
    const factor = 10 ** digits;
    const rounded = Math.round(v * factor) / factor;
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  isWithinRange(v) {
    return Number.isFinite(v) && v >= this.min - this.tolerance && v <= this.max + this.tolerance;
  }

  isLikelyUnitMismatch(v) {
    if (this.span <= 0) return false;
    const overshoot = Math.abs(v - this.clamp(v));
    // e.g., passing 5500 K when Temperature range is [0, 100]
    return overshoot > this.span;
  }

  toJSON() {
    return {
      min: this.min,
      max: this.max,
      precision: this.precision,
      smallIncrement: this.smallIncrement,
      largeIncrement: this.largeIncrement,
    };
  }
}

export class ParameterCatalog {
  constructor(session) {
    this.session = session;
    this.rangeCache = new Map();
    this.metaCache = new Map();
  }

  invalidate() {
    this.rangeCache.clear();
    this.metaCache.clear();
  }

  async getRange(parameter) {
    const id = validateParameterId(parameter);
    if (this.rangeCache.has(id)) {
      return this.rangeCache.get(id);
    }
    const reply = await this.session.call('getRange', [id]);
    const range = reply.success ? ParameterRange.parse(reply.response) : null;
    if (!range) {
      throw new LrMcpError(
        ERROR_CODES.UNKNOWN_PARAMETER,
        `Adobe Lightroom did not report a valid range for parameter '${id}'. Use lr_list_parameters to discover supported IDs.`,
        { parameter: id }
      );
    }
    this.rangeCache.set(id, range);
    return range;
  }

  async getParameterInfo(parameter) {
    const id = validateParameterId(parameter);
    if (this.metaCache.has(id)) {
      return this.metaCache.get(id);
    }
    const range = await this.getRange(id);
    const [defaultVal, label, paramType] = await Promise.all([
      this.session.tryScalar('getDefault', [id]),
      this.session.tryScalar('getLabel', [id]),
      this.session.tryScalar('getParameterType', [id]),
    ]);
    const numericDefault =
      defaultVal !== null && Number.isFinite(Number(defaultVal)) ? range.round(Number(defaultVal)) : null;

    const info = {
      parameter: id,
      ...range.toJSON(),
      defaultValue: numericDefault,
      label: typeof label === 'string' ? label : null,
      type: typeof paramType === 'string' ? paramType : null,
      unitNote: UNIT_NOTES[id] ?? null,
      knownUnreadable: KNOWN_UNREADABLE_PARAMETERS.has(id),
    };
    this.metaCache.set(id, info);
    return info;
  }

  async getValue(parameter) {
    const id = validateParameterId(parameter);
    const reply = await this.session.call('getValue', [id]);
    if (!reply.success || reply.response === undefined || reply.response === null) {
      return null;
    }
    const raw = Array.isArray(reply.response) ? reply.response[0] : reply.response;
    if (raw === null || raw === undefined) return null;
    const num = Number(raw);
    return Number.isFinite(num) ? num : null;
  }

  async readParameterWithRange(parameter) {
    const id = validateParameterId(parameter);
    const range = await this.getRange(id);
    const raw = await this.getValue(id);
    return {
      parameter: id,
      readable: raw !== null,
      value: raw !== null ? range.round(raw) : null,
      min: range.min,
      max: range.max,
      precision: range.precision,
      step: range.smallIncrement,
      largeStep: range.largeIncrement,
      unitNote: UNIT_NOTES[id] ?? null,
      range,
    };
  }
}
