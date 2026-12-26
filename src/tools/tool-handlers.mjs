import { PARAMETER_GROUPS, KNOWN_UNREADABLE_PARAMETERS } from '../controller/parameter-catalog.mjs';
import {
  ERROR_CODES,
  LrMcpError,
  validatePanelName,
  validateParameterList,
} from '../validation/schemas.mjs';

const DEFAULT_ADJUSTMENT_CATEGORIES = ['light', 'color', 'effects', 'detail', 'optics', 'crop'];

const MASKING_WRITE_ACTIONS = new Set([
  'createMaskGroup',
  'selectMaskGroup',
  'selectMaskComponent',
  'renameMaskGroup',
  'duplicateMaskGroup',
  'invertMaskGroup',
  'setMaskGroupVisibility',
  'addMaskComponent',
  'subtractMaskComponent',
  'intersectMaskComponent',
  'invertMaskComponent',
  'setMaskComponentVisibility',
  'deleteMaskGroup',
  'deleteAllMasks',
]);

const CROP_GEOMETRY_ACTIONS = new Set([
  'rotateLeft',
  'rotateRight',
  'flipHorizontal',
  'flipVertical',
  'setCropAspectRatio',
  'toggleConstrainAspectRatio',
  'cycleCropOverlay',
  'resetCrop',
]);

const REMOVE_HEAL_ACTIONS = new Set([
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
]);

const VIEW_TOOL_ACTIONS = new Set([
  'showView',
  'selectTool',
  'revealPanel',
  'revealAdjustedControls',
  'zoomIn',
  'zoomOut',
  'zoomToFit',
  'zoomToFill',
  'zoomToOneToOne',
  'toggleZoom',
  'showClipping',
]);

export class ToolHandlers {
  constructor({ config, session, catalog, permissionManager, lockManager, planner, store, telemetry = null, logger }) {
    this.config = config;
    this.session = session;
    this.catalog = catalog;
    this.permissionManager = permissionManager;
    this.lockManager = lockManager;
    this.planner = planner;
    this.store = store;
    this.telemetry = telemetry;
    this.logger = logger;
  }

  async dispatch(toolName, rawArgs = {}) {
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};

    switch (toolName) {
      case 'lr_status':
        return await this.handleStatus();
      case 'lr_connect':
        return await this.handleConnect(args);
      case 'lr_disconnect':
        return await this.handleDisconnect();
      case 'lr_get_version':
        return await this.handleGetVersion();
      case 'lr_get_capabilities':
        return await this.handleGetCapabilities();
      case 'lr_get_current_photo':
        return await this.handleGetCurrentPhoto();
      case 'lr_list_parameters':
        return await this.handleListParameters(args);
      case 'lr_get_parameter_range':
        return await this.handleGetParameterRange(args);
      case 'lr_get_values':
        return await this.handleGetValues(args);
      case 'lr_get_adjustments':
        return await this.handleGetAdjustments(args);
      case 'lr_preview_edit_plan':
        return await this.handlePreviewEditPlan(args);
      case 'lr_apply_edit_plan':
        return await this.handleApplyEditPlan(args);
      case 'lr_create_snapshot':
        return await this.handleCreateSnapshot(args);
      case 'lr_restore_snapshot':
        return await this.handleRestoreSnapshot(args);
      case 'lr_get_edit_history':
        return await this.handleGetEditHistory(args);
      case 'lr_set_values':
        return await this.handleSetValues(args);
      case 'lr_quick_action':
        return await this.handleQuickAction(args);
      case 'lr_presets_and_profiles':
        return await this.handlePresetsAndProfiles(args);
      case 'lr_masking':
        return await this.handleMasking(args);
      case 'lr_crop_and_geometry':
        return await this.handleCropAndGeometry(args);
      case 'lr_remove_and_heal':
        return await this.handleRemoveAndHeal(args);
      case 'lr_rate_and_organize':
        return await this.handleRateAndOrganize(args);
      case 'lr_view_and_tool':
        return await this.handleViewAndTool(args);
      case 'lr_cursor_focus':
        return await this.handleCursorFocus(args);
      case 'lr_chat_post':
        return await this.handleChatPost(args);
      case 'lr_chat_read':
        return await this.handleChatRead(args);
      default:
        throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Unknown tool: '${String(toolName)}'.`);
    }
  }

  async handleStatus() {
    const snapshot = this.session.getStatusSnapshot();
    return {
      ok: true,
      server: {
        name: this.config.serverName,
        version: this.config.serverVersion,
        mode: this.permissionManager.mode,
        readOnly: this.permissionManager.isReadOnly,
        approvalMode: this.config.approvalMode,
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
      },
      lightroom: snapshot,
      safety: {
        needsReadbackReason: this.permissionManager.needsReadbackReason,
        runningExternalControllers: this.permissionManager.getRunningExternalControllers(),
        editLock: this.lockManager.inspect(),
      },
    };
  }

  async handleConnect(args) {
    const forceReconnect = Boolean(args.forceReconnect);
    const result = await this.session.connect({ forceReconnect });
    this.catalog.invalidate();
    return {
      ok: true,
      ...result,
      serverMode: this.permissionManager.mode,
    };
  }

  async handleDisconnect() {
    await this.session.disconnect('tool lr_disconnect');
    this.catalog.invalidate();
    return { ok: true, connected: false };
  }

  async handleGetVersion() {
    const appVersionString = await this.session.tryScalar('appVersionString');
    const appVersionTableReply = await this.session.call('appVersionTable');
    const install = this.session.getStatusSnapshot();
    return {
      ok: true,
      lightroomVersion: appVersionString ?? this.session.lightroomVersion ?? install.bundleVersion,
      appVersionTable: appVersionTableReply.success ? appVersionTableReply.response : null,
      bundleVersion: install.bundleVersion,
      mcpServerVersion: this.config.serverVersion,
    };
  }

  async handleGetCapabilities() {
    const status = this.session.getStatusSnapshot();
    let parameterCount = null;
    let panelNames = null;
    let maskTypes = null;

    if (this.session.isConnected) {
      const [paramsReply, panelsReply, masksReply] = await Promise.all([
        this.session.call('getParameterNames'),
        this.session.call('getPanelNames'),
        this.session.call('getMaskTypes'),
      ]);
      if (paramsReply.success && Array.isArray(paramsReply.response)) {
        const flat = Array.isArray(paramsReply.response[0]) ? paramsReply.response[0] : paramsReply.response;
        parameterCount = flat.length;
      }
      if (panelsReply.success) {
        panelNames = Array.isArray(panelsReply.response?.[0]) ? panelsReply.response[0] : panelsReply.response;
      }
      if (masksReply.success) {
        maskTypes = Array.isArray(masksReply.response?.[0]) ? masksReply.response[0] : masksReply.response;
      }
    }

    return {
      ok: true,
      connected: this.session.isConnected,
      lightroomVersion: this.session.lightroomVersion ?? status.bundleVersion,
      serverMode: this.permissionManager.mode,
      supported: {
        connectionManagement: ['status', 'connect', 'disconnect', 'version', 'pairing-guid-reuse'],
        photoStateInspection: [
          'stateFingerprint',
          'rating',
          'colorLabel',
          'flag',
          'selectedTool',
          'whiteBalanceModel',
          'isHDR',
          'isBlackAndWhite',
          'cropAspectRatio',
          'selectedMaskName',
        ],
        parameterInspection: [
          'getParameterNames',
          'getPanelNames',
          'getParameterType',
          'getRange',
          'getDefault',
          'getLabel',
          'getValue',
        ],
        editWorkflow: [
          'lr_preview_edit_plan',
          'lr_apply_edit_plan (requires --allow-writes + real human approval)',
          'lr_create_snapshot',
          'lr_restore_snapshot (requires --allow-writes + real human approval)',
          'lr_get_edit_history',
          'automatic pre-edit snapshot & rollback on write/readback failure',
        ],
        liveCounts: {
          parameterCount,
          panelNames,
          maskTypes,
        },
      },
      unsupportedByControllerApi: {
        photoFilenameAndId: 'Adobe Lightroom Controller API does not expose active filename or unique photo ID getters.',
        exifAndFileMetadata: 'EXIF, camera/lens metadata, GPS, capture date, and file path are not exposed by Lightroom Controller API.',
        selectedPhotosListAndCount: 'Enumerating multiple selected photos or total library photo counts is not supported by Lightroom Controller API.',
        albumListing: 'Listing existing albums and their photo counts is not exposed by Lightroom Controller API.',
        unsupervisedBatchEditing:
          'Disabled by safety policy because Lightroom Controller API cannot deterministically identify each target photo across nextPhoto/previousPhoto navigation.',
        photoDeletionAndExport:
          'Intentionally prohibited by security policy; delete and unapproved export commands are blocked.',
        knownUnreadableSliders: [...KNOWN_UNREADABLE_PARAMETERS],
      },
    };
  }

  async handleGetCurrentPhoto() {
    this.telemetry?.emitActionTouch('canvas', '현재 사진 상태 확인', '', false);
    const state = await this.planner.capturePhotoState([]);
    const cropAspectRatio = await this.session.tryScalar('getCropAspectRatio');
    const isConstrainAspectRatioOn = await this.session.tryScalar('isConstrainAspectRatioOn');
    const isClippingShowing = await this.session.tryScalar('isClippingShowing');

    return {
      ok: true,
      photo: {
        stateFingerprint: state.stateFingerprint,
        selectedTool: state.selectedTool,
        selectedMaskName: state.selectedMaskName,
        rating: state.rating,
        colorLabel: state.colorLabel,
        flag: state.flag,
        whiteBalanceModel: state.whiteBalanceModel,
        isHDR: state.isHDR,
        isBlackAndWhite: state.isBlackAndWhite,
        cropAspectRatio,
        isConstrainAspectRatioOn,
        isClippingShowing,
      },
      limitations: [
        'Adobe Lightroom Controller API does not expose filename, unique photo ID, EXIF metadata, album membership, or multi-selection count.',
        'stateFingerprint uniquely represents the current photo live adjustment + flag/rating state to detect photo switches before edits.',
      ],
    };
  }

  async handleListParameters(args) {
    const panel = validatePanelName(args.panel);
    const paramsReply = await this.session.call('getParameterNames', panel ? [panel] : []);
    const panelsReply = await this.session.call('getPanelNames', []);

    const normalizeList = (resp) => {
      if (!Array.isArray(resp)) return resp ?? [];
      return resp.length === 1 && Array.isArray(resp[0]) ? resp[0] : resp;
    };

    const parameters = paramsReply.success ? normalizeList(paramsReply.response) : [];
    const panels = panelsReply.success ? normalizeList(panelsReply.response) : [];

    return {
      ok: paramsReply.success,
      panel: panel ?? 'all',
      count: Array.isArray(parameters) ? parameters.length : 0,
      parameters,
      panels,
      knownUnreadableSliders: [...KNOWN_UNREADABLE_PARAMETERS],
    };
  }

  async handleGetParameterRange(args) {
    const params = validateParameterList(args.parameters, { min: 1, max: 50 });
    const ranges = {};
    for (const id of params) {
      ranges[id] = await this.catalog.getParameterInfo(id);
    }
    return {
      ok: true,
      count: params.length,
      ranges,
    };
  }

  async handleGetValues(args) {
    const params = validateParameterList(args.parameters, { min: 1, max: 100 });
    const values = {};
    const unreadable = [];

    for (const id of params) {
      const entry = await this.catalog.readParameterWithRange(id);
      this.telemetry?.emitParameterTouch(id, {
        before: entry.value,
        range: entry.range,
        mode: 'inspect',
      });
      values[id] = {
        readable: entry.readable,
        value: entry.value,
        min: entry.min,
        max: entry.max,
        precision: entry.precision,
        step: entry.step,
        ...(entry.unitNote ? { unitNote: entry.unitNote } : {}),
      };
      if (!entry.readable) {
        unreadable.push(id);
      }
    }

    this.permissionManager.markReadbackVerified();

    return {
      ok: true,
      values,
      unreadable,
    };
  }

  async handleGetAdjustments(args) {
    const categories = args.includeAll
      ? Object.keys(PARAMETER_GROUPS)
      : Array.isArray(args.categories) && args.categories.length > 0
        ? args.categories
        : DEFAULT_ADJUSTMENT_CATEGORIES;

    const validCategories = categories.filter((c) => c in PARAMETER_GROUPS);
    if (validCategories.length === 0) {
      throw new LrMcpError(
        ERROR_CODES.INVALID_ARGUMENT,
        `categories must be drawn from: ${Object.keys(PARAMETER_GROUPS).join(', ')}`
      );
    }

    const grouped = {};
    const unreadable = [];

    for (const cat of validCategories) {
      grouped[cat] = {};
      for (const paramId of PARAMETER_GROUPS[cat]) {
        try {
          const entry = await this.catalog.readParameterWithRange(paramId);
          if (entry.readable) {
            grouped[cat][paramId] = {
              value: entry.value,
              min: entry.min,
              max: entry.max,
              step: entry.step,
              ...(entry.unitNote ? { unitNote: entry.unitNote } : {}),
            };
          } else {
            unreadable.push(paramId);
          }
        } catch {
          unreadable.push(paramId);
        }
      }
    }

    const state = await this.planner.capturePhotoState([]);
    this.permissionManager.markReadbackVerified();

    return {
      ok: true,
      stateFingerprint: state.stateFingerprint,
      selectedTool: state.selectedTool,
      selectedMaskName: state.selectedMaskName,
      categories: grouped,
      unreadable,
    };
  }

  async handlePreviewEditPlan(args) {
    const result = await this.planner.previewEditPlan({
      expectedPhotoLabel: args.expectedPhotoLabel,
      adjustments: args.adjustments,
      mode: args.mode ?? 'absolute',
      intent: args.intent ?? null,
      maskName: args.maskName ?? null,
      allowExternalControllers: Boolean(args.allowExternalControllers),
    });
    return {
      ok: true,
      ...result,
    };
  }

  async handleApplyEditPlan(args) {
    const result = await this.planner.applyEditPlan({
      planId: args.planId,
      planHash: args.planHash,
    });
    return {
      ok: true,
      ...result,
    };
  }

  async handleCreateSnapshot(args) {
    const params =
      args.parameters !== undefined ? validateParameterList(args.parameters, { min: 1, max: 100 }) : null;
    const snapshot = await this.planner.createSnapshot({
      photoLabel: args.photoLabel,
      reason: args.reason,
      parameters: params,
    });
    return {
      ok: true,
      snapshot,
    };
  }

  async handleRestoreSnapshot(args) {
    const result = await this.planner.restoreSnapshot({
      snapshotId: args.snapshotId,
      expectedPhotoLabel: args.expectedPhotoLabel,
    });
    return {
      ok: true,
      ...result,
    };
  }

  async handleGetEditHistory(args) {
    const limit = Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 100 ? args.limit : 20;
    return {
      ok: true,
      history: this.store.getHistory(limit),
      snapshots: this.store.listSnapshots(limit),
    };
  }

  async handleSetValues(args) {
    const preview = await this.planner.previewEditPlan({
      expectedPhotoLabel: args.photoLabel || 'ActivePhoto',
      adjustments: args.adjustments,
      mode: args.mode ?? 'absolute',
      intent: args.intent ?? null,
    });
    const applied = await this.planner.applyEditPlan({
      planId: preview.plan.planId,
      planHash: preview.plan.planHash,
    });
    return { ok: true, ...applied };
  }

  async handleQuickAction(args) {
    const action = String(args.action || '');
    const arg = args.argument !== undefined && args.argument !== null ? String(args.argument) : null;

    this.permissionManager.assertWriteAllowed({});
    const lock = this.lockManager.acquire({ operation: `quick:${action}` });

    try {
      const actionMap = {
        setAutoTone: { target: 'autoTone', label: '자동 보정 (Auto Tone)' },
        setAutoWhiteBalance: { target: 'whiteBalance', label: '자동 화이트 밸런스' },
        setWhiteBalance: { target: 'whiteBalance', label: `화이트 밸런스 (${arg || 'auto'})` },
        toggleBlackAndWhite: { target: 'blackAndWhite', label: '흑백 전환 (B&W)' },
        toggleHDR: { target: 'hdr', label: 'HDR 모드 전환' },
        setUpright: { target: 'upright', label: `Upright (${arg || 'auto'})` },
        runEnhance: { target: 'enhance', label: `AI 향상 (${arg || 'enhanceDenoise'})` },
        resetToDefault: { target: 'edit', label: `초기화 (${arg || ''})` },
        resetAllDevelopAdjustments: { target: 'edit', label: '모든 보정 초기화' },
        resetToOpen: { target: 'edit', label: '원본 열기 상태로 복원' },
        undo: { target: 'undo', label: '실행 취소 (Undo)' },
        redo: { target: 'redo', label: '다시 실행 (Redo)' },
        copyEditSettings: { target: 'edit', label: '보정 설정 복사' },
        pasteEditSettings: { target: 'edit', label: '보정 설정 붙여넣기' },
        duplicatePhoto: { target: 'filmstrip', label: '사진 복제' },
      };

      const meta = actionMap[action];
      if (!meta) {
        throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Unsupported quick action: '${action}'.`);
      }

      this.telemetry?.emitActionTouch(meta.target, meta.label, args.intent || '', true);
      const params = arg ? [arg] : [];
      const reply = await this.session.call(action, params, { isWrite: true });

      this.store.appendHistory({ action: `quick:${action}`, argument: arg, intent: args.intent || null, success: reply.success });
      this.telemetry?.postChatMessage(`${meta.label}${args.intent ? ` — ${args.intent}` : ''}`, { kind: 'edit' }).catch(() => {});

      return { ok: reply.success, action, argument: arg, response: reply.response };
    } finally {
      lock.release();
    }
  }

  async handlePresetsAndProfiles(args) {
    const action = String(args.action || '');
    const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
    const limit = Number.isInteger(args.limit) && args.limit > 0 && args.limit <= 200 ? args.limit : 50;

    if (action === 'listPresets' || action === 'listProfiles') {
      const isPreset = action === 'listPresets';
      this.telemetry?.emitActionTouch(isPreset ? 'presets' : 'profiles', isPreset ? '사전 설정 목록 조회' : '프로필 목록 조회', '', false);
      const idsReply = await this.session.call(isPreset ? 'getPresetIDs' : 'getProfileIDs');
      const rawIds = Array.isArray(idsReply.response?.[0]) ? idsReply.response[0] : idsReply.response || [];
      const items = [];
      for (const id of rawIds) {
        if (typeof id !== 'string') continue;
        const name = await this.session.tryScalar(isPreset ? 'getPresetName' : 'getProfileName', [id], 1500);
        const label = typeof name === 'string' ? name : id;
        if (search && !label.toLowerCase().includes(search) && !id.toLowerCase().includes(search)) continue;
        items.push({ id, name: label });
        if (items.length >= limit) break;
      }
      return { ok: true, action, totalAvailable: rawIds.length, returned: items.length, items };
    }

    if (action === 'applyPreset' || action === 'applyProfile') {
      if (typeof args.id !== 'string' || !args.id.trim()) {
        throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'id is required to apply a preset or profile.');
      }
      this.permissionManager.assertWriteAllowed({});
      const lock = this.lockManager.acquire({ operation: `${action}:${args.id}` });
      try {
        const isPreset = action === 'applyPreset';
        const name = (await this.session.tryScalar(isPreset ? 'getPresetName' : 'getProfileName', [args.id], 1500)) || args.id;
        this.telemetry?.emitActionTouch(isPreset ? 'presets' : 'profiles', isPreset ? '사전 설정 적용' : '프로필 적용', String(name), true);
        const reply = await this.session.call(action, [args.id], { isWrite: true });
        this.telemetry?.postChatMessage(`${isPreset ? '사전 설정' : '프로필'} 적용: ${name}`, { kind: 'edit' }).catch(() => {});
        return { ok: reply.success, action, id: args.id, name, response: reply.response };
      } finally {
        lock.release();
      }
    }

    throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Unsupported presets/profiles action: '${action}'.`);
  }

  async handleMasking(args) {
    const action = String(args.action || '');
    if (action === 'listMaskTypes') {
      this.telemetry?.emitActionTouch('masking', '마스크 유형 조회', '', false);
      const reply = await this.session.call('getMaskTypes');
      const types = Array.isArray(reply.response?.[0]) ? reply.response[0] : reply.response || [];
      return { ok: reply.success, maskTypes: types };
    }

    if (action === 'getMaskState') {
      this.telemetry?.emitActionTouch('masking', '현재 마스크 확인', '', false);
      const [groupName, groupVisible, componentName, componentVisible] = await Promise.all([
        this.session.tryScalar('getMaskGroupName'),
        this.session.tryScalar('getMaskGroupVisibility'),
        this.session.tryScalar('getMaskComponentName'),
        this.session.tryScalar('getMaskComponentVisibility'),
      ]);
      return { ok: true, groupName, groupVisible, componentName, componentVisible };
    }

    if (!MASKING_WRITE_ACTIONS.has(action)) {
      throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Unsupported masking action: '${action}'.`);
    }

    this.permissionManager.assertWriteAllowed({});
    const lock = this.lockManager.acquire({ operation: `mask:${action}` });
    try {
      let params = [];
      let detail = '';
      if (['createMaskGroup', 'addMaskComponent', 'subtractMaskComponent', 'intersectMaskComponent'].includes(action)) {
        if (!args.maskType) throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'maskType is required.');
        params = [args.maskType];
        detail = args.maskType;
      } else if (action === 'selectMaskGroup' || action === 'selectMaskComponent') {
        if (!args.selector) throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'selector is required.');
        const num = Number(args.selector);
        params = [Number.isInteger(num) && !args.selector.startsWith('+') && !args.selector.startsWith('-') ? num : args.selector];
        detail = String(args.selector);
      } else if (action === 'renameMaskGroup') {
        if (!args.name) throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'name is required.');
        params = [args.name];
        detail = args.name;
      } else if (action === 'setMaskGroupVisibility' || action === 'setMaskComponentVisibility') {
        params = [Boolean(args.visible)];
        detail = String(Boolean(args.visible));
      }

      this.telemetry?.emitActionTouch('masking', `마스크: ${action}`, detail, true);
      const reply = await this.session.call(action, params, { isWrite: true });
      const selectedGroupName = await this.session.tryScalar('getMaskGroupName');
      this.telemetry?.postChatMessage(`마스크 작업(${action}${detail ? `: ${detail}` : ''})`, { kind: 'edit' }).catch(() => {});
      return { ok: reply.success, action, selectedGroupName, response: reply.response };
    } finally {
      lock.release();
    }
  }

  async handleCropAndGeometry(args) {
    const action = String(args.action || '');
    if (action === 'setCropBounds') {
      const adjustments = {};
      for (const key of ['cropLeft', 'cropRight', 'cropTop', 'cropBottom', 'straightenAngle']) {
        if (typeof args[key] === 'number' && Number.isFinite(args[key])) {
          adjustments[key] = args[key];
        }
      }
      if (Object.keys(adjustments).length === 0) {
        throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'Provide at least one crop/straighten numeric field.');
      }
      return await this.handleSetValues({ adjustments, mode: 'absolute', intent: '자르기 및 수평 보정' });
    }

    if (!CROP_GEOMETRY_ACTIONS.has(action)) {
      throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Unsupported crop/geometry action: '${action}'.`);
    }

    this.permissionManager.assertWriteAllowed({});
    const lock = this.lockManager.acquire({ operation: `crop:${action}` });
    try {
      const params = action === 'setCropAspectRatio' && args.aspectRatio ? [args.aspectRatio] : [];
      this.telemetry?.emitActionTouch('crop', `자르기/회전: ${action}`, args.aspectRatio || '', true);
      const reply = await this.session.call(action, params, { isWrite: true });
      this.telemetry?.postChatMessage(`자르기/지오메트리 작업: ${action}${args.aspectRatio ? ` (${args.aspectRatio})` : ''}`, { kind: 'edit' }).catch(() => {});
      return { ok: reply.success, action, response: reply.response };
    } finally {
      lock.release();
    }
  }

  async handleRemoveAndHeal(args) {
    const action = String(args.action || '');
    if (!REMOVE_HEAL_ACTIONS.has(action)) {
      throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Unsupported remove/heal action: '${action}'.`);
    }
    this.permissionManager.assertWriteAllowed({});
    const lock = this.lockManager.acquire({ operation: `heal:${action}` });
    try {
      this.telemetry?.emitActionTouch('heal', `제거/복구: ${action}`, '', true);
      const reply = await this.session.call(action, [], { isWrite: true });
      this.telemetry?.postChatMessage(`제거/복구 작업: ${action}`, { kind: 'edit' }).catch(() => {});
      return { ok: reply.success, action, response: reply.response };
    } finally {
      lock.release();
    }
  }

  async handleRateAndOrganize(args) {
    const action = String(args.action || '');
    this.permissionManager.assertWriteAllowed({});
    const lock = this.lockManager.acquire({ operation: `organize:${action}` });
    try {
      let command;
      let params = [];
      let cursorZone = 'rating';
      let detail = '';

      if (action === 'setRating') {
        if (!Number.isInteger(args.rating) || args.rating < 0 || args.rating > 5) {
          throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'rating must be an integer 0..5.');
        }
        command = `rating${args.rating}`;
        detail = `${'★'.repeat(args.rating)}${'☆'.repeat(5 - args.rating)}`;
      } else if (action === 'setFlag') {
        const map = { pick: 'flagPick', reject: 'flagReject', unflag: 'flagUnflag' };
        command = map[args.flag];
        if (!command) throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'flag must be pick, reject, or unflag.');
        cursorZone = 'flag';
        detail = args.flag;
      } else if (action === 'setColorLabel') {
        const map = {
          red: 'colorLabelRed',
          yellow: 'colorLabelYellow',
          green: 'colorLabelGreen',
          blue: 'colorLabelBlue',
          purple: 'colorLabelPurple',
          none: 'colorLabelNone',
        };
        command = map[args.colorLabel];
        if (!command) throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'Invalid colorLabel.');
        cursorZone = 'colorLabel';
        detail = args.colorLabel;
      } else if (action === 'nextPhoto' || action === 'previousPhoto') {
        command = action;
        cursorZone = 'filmstrip';
        detail = action === 'nextPhoto' ? '다음 사진' : '이전 사진';
      } else if (action === 'createAlbum' || action === 'addImagesToAlbum' || action === 'selectAlbum') {
        if (!args.albumName) throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'albumName is required.');
        const map = {
          createAlbum: 'createAlbumWithName',
          addImagesToAlbum: 'addImagesToAlbumWithName',
          selectAlbum: 'selectAlbumWithName',
        };
        command = map[action];
        params = [args.albumName];
        cursorZone = 'album';
        detail = args.albumName;
      } else {
        throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Unsupported organize action: '${action}'.`);
      }

      this.telemetry?.emitActionTouch(cursorZone, `정리: ${action}`, detail, true);
      const reply = await this.session.call(command, params, { isWrite: true });
      this.telemetry?.postChatMessage(`정리 작업(${action}: ${detail})`, { kind: 'edit' }).catch(() => {});
      return { ok: reply.success, action, command, detail, response: reply.response };
    } finally {
      lock.release();
    }
  }

  async handleViewAndTool(args) {
    const action = String(args.action || '');
    if (action === 'renderPreview') {
      this.telemetry?.emitActionTouch('canvas', '사진 프리뷰 렌더링', '시각 분석용', true);
      const reply = await this.session.call('renderImage', ['filepath'], { timeoutMs: 60000 });
      const previewPath = Array.isArray(reply.response) ? reply.response[0] : reply.response;
      return { ok: reply.success, previewPath };
    }

    if (!VIEW_TOOL_ACTIONS.has(action)) {
      throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Unsupported view/tool action: '${action}'.`);
    }

    this.permissionManager.assertWriteAllowed({});
    const params = args.target ? [args.target] : [];
    const zone = action === 'selectTool' && args.target ? args.target : 'canvas';
    this.telemetry?.emitActionTouch(zone, `보기/도구: ${action}`, args.target || '', false);
    const reply = await this.session.call(action, params, { isWrite: true });
    return { ok: reply.success, action, target: args.target || null, response: reply.response };
  }

  async handleCursorFocus(args) {
    if (args.parameter) {
      let range = null;
      let val = null;
      if (this.session.isConnected) {
        try {
          range = await this.catalog.getRange(args.parameter);
          val = await this.catalog.getValue(args.parameter);
        } catch {
          // fallback to default track position
        }
      }
      this.telemetry?.emitParameterTouch(args.parameter, {
        before: val !== null && range ? range.round(val) : null,
        range,
        mode: 'focus',
      });
      return { ok: true, focused: args.parameter, agent: this.telemetry?.agent };
    }
    if (typeof args.x === 'number' && typeof args.y === 'number') {
      this.telemetry?.emitCursor({
        x: args.x,
        y: args.y,
        label: args.label || '캔버스 확인',
        detail: args.detail || '',
        action: 'focus',
        pulse: true,
      });
      return { ok: true, x: args.x, y: args.y, agent: this.telemetry?.agent };
    }
    this.telemetry?.emitActionTouch(args.actionTarget || 'canvas', args.label || '작업 중', args.detail || '', true);
    return { ok: true, focused: args.actionTarget || 'canvas', agent: this.telemetry?.agent };
  }

  async handleChatPost(args) {
    if (typeof args.message !== 'string' || !args.message.trim()) {
      throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'message must be a non-empty string.');
    }
    const res = await this.telemetry?.postChatMessage(args.message.trim(), { kind: 'agent' });
    return { ok: Boolean(res?.ok), agent: this.telemetry?.agent, hubResponse: res };
  }

  async handleChatRead(args) {
    const limit = Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 100 ? args.limit : 25;
    const res = await this.telemetry?.readChatMessages(limit);
    return { ok: true, ...res };
  }
}
