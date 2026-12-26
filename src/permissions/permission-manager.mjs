import { detectRunningExternalControllers } from '../controller/discovery.mjs';
import { ERROR_CODES, LrMcpError } from '../validation/schemas.mjs';

// Strict allowlist of Adobe Lightroom Controller API messages verified in LrAppController.lua (Lightroom 10.1).
// Unapproved external export/sharing and photo deletion remain forbidden.
export const READ_ONLY_COMMANDS = new Set([
  'register',
  'close',
  'appVersionString',
  'appVersionTable',
  'getParameterNames',
  'getPanelNames',
  'getParameterType',
  'getRange',
  'getDefault',
  'getLabel',
  'getValue',
  'getWhiteBalanceModel',
  'isHDROn',
  'isBlackAndWhiteOn',
  'isConstrainAspectRatioOn',
  'getCropAspectRatio',
  'getSelectedTool',
  'isClippingShowing',
  'getRating',
  'getColorLabel',
  'getFlag',
  'getMaskTypes',
  'getMaskTypeName',
  'getMaskGroupName',
  'getMaskGroupVisibility',
  'getMaskComponentName',
  'getMaskComponentVisibility',
  'getPresetIDs',
  'getPresetName',
  'getProfileIDs',
  'getProfileName',
  'canPasteEditSettings',
  'renderImage',
]);

export const WRITE_COMMANDS = new Set([
  // Develop slider & reset controls
  'setValue',
  'increment',
  'decrement',
  'resetToDefault',
  'resetAllDevelopAdjustments',
  'resetToOpen',
  // Auto / WB / B&W / HDR / Upright / Enhance AI
  'setAutoTone',
  'setAutoWhiteBalance',
  'setWhiteBalance',
  'toggleBlackAndWhite',
  'toggleHDR',
  'setUpright',
  'runEnhance',
  // Presets & Profiles
  'applyPreset',
  'applyProfile',
  // Masking (full Lightroom 10.1 Masking API)
  'createMaskGroup',
  'selectMaskGroup',
  'selectMaskComponent',
  'renameMaskGroup',
  'renameMaskComponent',
  'duplicateMaskGroup',
  'duplicateMaskComponent',
  'invertMaskGroup',
  'invertMaskComponent',
  'setMaskGroupVisibility',
  'setMaskComponentVisibility',
  'addMaskComponent',
  'subtractMaskComponent',
  'intersectMaskComponent',
  'moveMaskComponent',
  'deleteMaskGroup',
  'deleteMaskComponent',
  'deleteAllMasks',
  // Crop & Geometry
  'rotateLeft',
  'rotateRight',
  'flipHorizontal',
  'flipVertical',
  'setCropAspectRatio',
  'toggleConstrainAspectRatio',
  'cycleCropOverlay',
  'resetCrop',
  // Remove / AI Heal
  'openRemoveSection',
  'autoRedeye',
  'resetRedeye',
  'resetSpotRemoval',
  'resetBlemishesRemove',
  'resetDustRemove',
  'resetPeopleRemove',
  'resetReflectionsRemove',
  'applyPeopleRemove',
  'cancelPeopleRemove',
  'enterBlemishRefine',
  'applyBlemishRefine',
  'cancelBlemishRefine',
  // Rating / Flag / Color Label / Organize
  'rating0',
  'rating1',
  'rating2',
  'rating3',
  'rating4',
  'rating5',
  'ratingIncrease',
  'ratingDecrease',
  'flagPick',
  'flagReject',
  'flagUnflag',
  'flagPickToggle',
  'flagRejectToggle',
  'colorLabelRed',
  'colorLabelYellow',
  'colorLabelGreen',
  'colorLabelBlue',
  'colorLabelPurple',
  'colorLabelNone',
  'createAlbumWithName',
  'addImagesToAlbumWithName',
  'selectAlbumWithName',
  'duplicatePhoto',
  // Navigation, Copy/Paste, Undo/Redo, View, Tool, Panel, Zoom
  'copyEditSettings',
  'pasteEditSettings',
  'undo',
  'redo',
  'nextPhoto',
  'previousPhoto',
  'showView',
  'selectTool',
  'revealPanel',
  'revealAdjustedControls',
  'zoomIn',
  'zoomInSome',
  'zoomOut',
  'zoomOutSome',
  'zoomToFit',
  'zoomToFill',
  'zoomToOneToOne',
  'toggleZoom',
  'showClipping',
]);

// Explicitly documented forbidden commands (never allowed via MCP)
export const FORBIDDEN_COMMANDS = new Set([
  'export',
  'exportWithPrevious',
  'openExport',
  'shareAlbumWithName',
  'viewSharedAlbumOnWeb',
  'editInPhotoshop',
  'import',
  'setImageSettingsXMP',
  'runCommand',
]);

export class PermissionManager {
  constructor(config, options = {}) {
    this.config = config;
    this.detectExternalControllers = options.detectExternalControllers ?? detectRunningExternalControllers;
    this.needsReadbackReason = null;
  }

  get isReadOnly() {
    return !this.config.allowWrites;
  }

  get mode() {
    return this.config.allowWrites ? 'edit-approved' : 'read-only';
  }

  markWriteOutcomeUnknown(reason) {
    this.needsReadbackReason = reason;
  }

  markReadbackVerified() {
    this.needsReadbackReason = null;
  }

  getRunningExternalControllers() {
    return this.detectExternalControllers();
  }

  assertCommandAllowed(command, { isWriteContext = false } = {}) {
    if (typeof command !== 'string' || command.trim().length === 0) {
      throw new LrMcpError(ERROR_CODES.COMMAND_NOT_ALLOWED, 'Empty controller command is not allowed.');
    }
    if (FORBIDDEN_COMMANDS.has(command)) {
      throw new LrMcpError(
        ERROR_CODES.COMMAND_NOT_ALLOWED,
        `Controller command '${command}' is explicitly prohibited by security policy.`
      );
    }
    if (READ_ONLY_COMMANDS.has(command)) {
      return 'read';
    }
    if (WRITE_COMMANDS.has(command)) {
      if (this.isReadOnly) {
        throw new LrMcpError(
          ERROR_CODES.READ_ONLY_MODE,
          `Server is running in read-only mode; write command '${command}' is blocked. Restart with --allow-writes or LIGHTROOM_MCP_ALLOW_WRITES=1 to enable user-approved edits.`
        );
      }
      if (!isWriteContext) {
        throw new LrMcpError(
          ERROR_CODES.APPROVAL_REQUIRED,
          `Write command '${command}' can only be dispatched through an approved edit transaction.`
        );
      }
      return 'write';
    }
    throw new LrMcpError(
      ERROR_CODES.COMMAND_NOT_ALLOWED,
      `Controller command '${command}' is not in the verified allowlist and is blocked.`
    );
  }

  assertWriteAllowed({ allowExternalControllers = false } = {}) {
    if (this.isReadOnly) {
      throw new LrMcpError(
        ERROR_CODES.READ_ONLY_MODE,
        'Lightroom MCP is running in default read-only mode. No photo edits are permitted unless started with --allow-writes (or LIGHTROOM_MCP_ALLOW_WRITES=1) AND approved by the user.'
      );
    }

    if (this.needsReadbackReason) {
      throw new LrMcpError(
        ERROR_CODES.READBACK_REQUIRED,
        `A previous write had an uncertain outcome (${this.needsReadbackReason}). Read live values via lr_get_values or lr_get_adjustments before attempting another write.`
      );
    }

    const activeControllers = this.getRunningExternalControllers();
    if (!allowExternalControllers && activeControllers.length > 0) {
      throw new LrMcpError(
        ERROR_CODES.EXTERNAL_CONTROLLER_ACTIVE,
        `Conflicting external controller app detected: ${activeControllers.join(', ')}. Close it or pass allowExternalControllers: true in the edit plan to avoid slider write collisions.`,
        { activeControllers }
      );
    }
  }
}
