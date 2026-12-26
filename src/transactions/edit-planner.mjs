import crypto from 'node:crypto';
import { PARAMETER_GROUPS } from '../controller/parameter-catalog.mjs';
import {
  ERROR_CODES,
  LrMcpError,
  validateAdjustmentsMap,
  validateSafeIdentifier,
  validateSafeLabel,
} from '../validation/schemas.mjs';

const FINGERPRINT_CORE_PARAMS = [
  'Exposure2012',
  'Contrast2012',
  'Highlights2012',
  'Shadows2012',
  'Whites2012',
  'Blacks2012',
  'Temperature',
  'Tint',
  'Vibrance',
  'Saturation',
  'Texture',
  'Clarity2012',
  'Dehaze',
];

function computeSha256(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

export class EditPlanner {
  constructor({ config, session, catalog, permissionManager, approvalGate, lockManager, store, telemetry = null, logger }) {
    this.config = config;
    this.session = session;
    this.catalog = catalog;
    this.permissionManager = permissionManager;
    this.approvalGate = approvalGate;
    this.lockManager = lockManager;
    this.store = store;
    this.telemetry = telemetry;
    this.logger = logger;
  }

  async capturePhotoState(extraParameters = []) {
    const [rating, colorLabel, flag, selectedTool, whiteBalanceModel, isHDR, isBlackAndWhite, selectedMaskName] =
      await Promise.all([
        this.session.tryScalar('getRating'),
        this.session.tryScalar('getColorLabel'),
        this.session.tryScalar('getFlag'),
        this.session.tryScalar('getSelectedTool'),
        this.session.tryScalar('getWhiteBalanceModel'),
        this.session.tryScalar('isHDROn'),
        this.session.tryScalar('isBlackAndWhiteOn'),
        this.session.tryScalar('getMaskGroupName'),
      ]);

    const paramsToRead = [...new Set([...FINGERPRINT_CORE_PARAMS, ...extraParameters])];
    const readableValues = {};
    const unreadable = [];

    for (const param of paramsToRead) {
      try {
        const entry = await this.catalog.readParameterWithRange(param);
        if (entry.readable) {
          readableValues[param] = entry.value;
        } else {
          unreadable.push(param);
        }
      } catch {
        unreadable.push(param);
      }
    }

    const coreReadableCount = FINGERPRINT_CORE_PARAMS.filter((p) => p in readableValues).length;
    if (coreReadableCount === 0) {
      throw new LrMcpError(
        ERROR_CODES.PHOTO_NOT_IDENTIFIED,
        'Cannot read live develop adjustments from Adobe Lightroom. Open a single photo in Edit/Loupe view before inspecting or planning edits.'
      );
    }

    const fingerprintBasis = {
      rating,
      colorLabel,
      flag,
      whiteBalanceModel,
      isHDR,
      isBlackAndWhite,
      coreValues: Object.fromEntries(
        FINGERPRINT_CORE_PARAMS.filter((p) => p in readableValues).map((p) => [p, readableValues[p]])
      ),
    };

    const stateFingerprint = computeSha256(fingerprintBasis).slice(0, 24);

    return {
      stateFingerprint,
      selectedTool,
      selectedMaskName,
      rating,
      colorLabel,
      flag,
      whiteBalanceModel,
      isHDR,
      isBlackAndWhite,
      readableValues,
      unreadable,
    };
  }

  async createSnapshot({ photoLabel, reason = 'manual-snapshot', parameters = null }) {
    const safeLabel = validateSafeLabel(photoLabel, 'photoLabel', { required: true });
    const safeReason = validateSafeLabel(reason, 'reason', { required: false }) || 'manual-snapshot';

    const targetParams =
      Array.isArray(parameters) && parameters.length > 0
        ? parameters
        : [
            ...PARAMETER_GROUPS.light,
            ...PARAMETER_GROUPS.color,
            ...PARAMETER_GROUPS.effects,
            ...PARAMETER_GROUPS.detail,
            ...PARAMETER_GROUPS.optics,
            ...PARAMETER_GROUPS.crop,
          ];

    const state = await this.capturePhotoState(targetParams);
    const values = {};
    const skipped = [];

    for (const param of targetParams) {
      if (param in state.readableValues) {
        values[param] = state.readableValues[param];
      } else {
        skipped.push(param);
      }
    }

    const snapshot = this.store.saveSnapshot({
      photoLabel: safeLabel,
      photoFingerprint: state.stateFingerprint,
      selectedMaskName: state.selectedMaskName,
      reason: safeReason,
      values,
      skippedParameters: skipped,
    });

    this.store.appendHistory({
      action: 'snapshot_created',
      snapshotId: snapshot.snapshotId,
      photoLabel: safeLabel,
      photoFingerprint: state.stateFingerprint,
      reason: safeReason,
      parameterCount: Object.keys(values).length,
    });

    return snapshot;
  }

  async previewEditPlan({
    expectedPhotoLabel,
    adjustments,
    mode = 'absolute',
    intent = null,
    maskName = null,
    allowExternalControllers = false,
  }) {
    const safePhotoLabel = validateSafeLabel(expectedPhotoLabel, 'expectedPhotoLabel', { required: true });
    const safeIntent = validateSafeLabel(intent, 'intent', { required: false, maxLength: 300 });
    const safeMaskName = validateSafeLabel(maskName, 'maskName', { required: false, maxLength: 100 });
    if (mode !== 'absolute' && mode !== 'delta') {
      throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, "mode must be either 'absolute' or 'delta'.");
    }

    const cleanAdjustments = validateAdjustmentsMap(adjustments);
    const paramIds = Object.keys(cleanAdjustments);
    const hasLocalParams = paramIds.some((id) => id.startsWith('Local'));

    const state = await this.capturePhotoState(paramIds);

    if (hasLocalParams) {
      if (!state.selectedMaskName) {
        throw new LrMcpError(
          ERROR_CODES.PHOTO_NOT_IDENTIFIED,
          'Local* mask parameters require an active selected mask in Lightroom Masking view. Select a mask in Lightroom first.'
        );
      }
      if (safeMaskName && state.selectedMaskName.toLowerCase() !== safeMaskName.toLowerCase()) {
        throw new LrMcpError(
          ERROR_CODES.PHOTO_CHANGED_CONFLICT,
          `Requested mask '${safeMaskName}' does not match currently selected Lightroom mask '${state.selectedMaskName}'.`
        );
      }
    }

    const changes = [];
    const unreadable = [];

    for (const [param, requestedValue] of Object.entries(cleanAdjustments)) {
      const info = await this.catalog.readParameterWithRange(param);
      if (!info.readable) {
        unreadable.push(param);
        continue;
      }

      const before = info.value;
      const targetRaw = mode === 'delta' ? before + requestedValue : requestedValue;

      if (info.range.isLikelyUnitMismatch(targetRaw)) {
        throw new LrMcpError(
          ERROR_CODES.UNIT_MISMATCH,
          `Parameter '${param}' value ${targetRaw} is far outside controller range [${info.min}, ${info.max}]. ${
            info.unitNote || 'Check slider units using lr_get_parameter_range.'
          }`,
          { parameter: param, requested: targetRaw, min: info.min, max: info.max, current: before }
        );
      }

      if (!info.range.isWithinRange(targetRaw)) {
        throw new LrMcpError(
          ERROR_CODES.VALUE_OUT_OF_RANGE,
          `Parameter '${param}' target value ${targetRaw} is outside allowed range [${info.min}, ${info.max}].`,
          { parameter: param, requested: targetRaw, min: info.min, max: info.max, current: before }
        );
      }

      const after = info.range.round(info.range.clamp(targetRaw));
      const delta = info.range.round(after - before);

      changes.push({
        parameter: param,
        before,
        after,
        delta,
        min: info.min,
        max: info.max,
        step: info.step,
        unitNote: info.unitNote,
      });
    }

    if (unreadable.length > 0) {
      throw new LrMcpError(
        ERROR_CODES.PARAMETER_UNREADABLE,
        `Cannot read live values for parameter(s): ${unreadable.join(', ')}. Refusing to plan an unverified edit.`,
        { unreadable }
      );
    }

    const planId = `plan_${crypto.randomBytes(8).toString('hex')}`;
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + this.config.timeouts.planTtlMs).toISOString();

    const planBody = {
      planId,
      expectedPhotoLabel: safePhotoLabel,
      photoFingerprint: state.stateFingerprint,
      intent: safeIntent,
      maskName: hasLocalParams ? state.selectedMaskName : null,
      mode,
      allowExternalControllers: Boolean(allowExternalControllers),
      changes,
      createdAt,
      expiresAt,
      status: 'pending_approval',
    };

    const planHash = computeSha256({
      planId: planBody.planId,
      expectedPhotoLabel: planBody.expectedPhotoLabel,
      photoFingerprint: planBody.photoFingerprint,
      maskName: planBody.maskName,
      changes: planBody.changes.map((c) => [c.parameter, c.before, c.after]),
    });

    const plan = { ...planBody, planHash };
    this.store.savePlan(plan);

    this.store.appendHistory({
      action: 'plan_previewed',
      planId: plan.planId,
      expectedPhotoLabel: safePhotoLabel,
      photoFingerprint: state.stateFingerprint,
      intent: safeIntent,
      changeCount: changes.length,
    });

    return {
      plan,
      serverMode: this.permissionManager.mode,
      canApplyNow: !this.permissionManager.isReadOnly,
      approvalInstructions: this.permissionManager.isReadOnly
        ? 'Server is currently in read-only mode. To apply edits, restart with --allow-writes and approve the plan via macOS confirmation dialog or scripts/approve-plan.mjs.'
        : `Call lr_apply_edit_plan with planId='${plan.planId}' and planHash='${plan.planHash}'. A human confirmation dialog (or out-of-band CLI receipt via 'node scripts/approve-plan.mjs ${plan.planId}') will be required before Lightroom is modified.`,
    };
  }

  async applyEditPlan({ planId, planHash }) {
    const safePlanId = validateSafeIdentifier(planId, 'planId');
    const safePlanHash = validateSafeIdentifier(planHash, 'planHash');

    const plan = this.store.loadPlan(safePlanId);
    if (plan.planHash !== safePlanHash) {
      throw new LrMcpError(
        ERROR_CODES.APPROVAL_TAMPERED,
        'planHash does not match the stored edit plan. Re-run lr_preview_edit_plan.'
      );
    }
    if (plan.status !== 'pending_approval') {
      throw new LrMcpError(
        ERROR_CODES.PLAN_ALREADY_USED,
        `Edit plan '${safePlanId}' is already in state '${plan.status}' and cannot be reused.`
      );
    }
    if (Date.now() > Date.parse(plan.expiresAt)) {
      this.store.markPlanStatus(safePlanId, 'expired');
      throw new LrMcpError(
        ERROR_CODES.APPROVAL_EXPIRED,
        `Edit plan '${safePlanId}' has expired. Create a fresh plan via lr_preview_edit_plan.`
      );
    }

    // Enforce server write mode, readback state, and external controller check
    this.permissionManager.assertWriteAllowed({
      allowExternalControllers: Boolean(plan.allowExternalControllers),
    });

    // Acquire cross-client atomic edit lock (prevents Codex/Claude/Antigravity collisions)
    const lock = this.lockManager.acquire({
      operation: `apply:${safePlanId}`,
      photoFingerprint: plan.photoFingerprint,
    });

    try {
      // Re-verify target photo state fingerprint BEFORE asking user / writing
      const paramIds = plan.changes.map((c) => c.parameter);
      const liveState = await this.capturePhotoState(paramIds);

      if (liveState.stateFingerprint !== plan.photoFingerprint) {
        this.store.markPlanStatus(safePlanId, 'aborted_photo_changed');
        throw new LrMcpError(
          ERROR_CODES.PHOTO_CHANGED_CONFLICT,
          'Active photo or its adjustments changed since lr_preview_edit_plan was generated. Refusing to apply edits to prevent modifying the wrong photo.',
          {
            expectedFingerprint: plan.photoFingerprint,
            actualFingerprint: liveState.stateFingerprint,
          }
        );
      }

      if (plan.maskName && liveState.selectedMaskName !== plan.maskName) {
        this.store.markPlanStatus(safePlanId, 'aborted_mask_changed');
        throw new LrMcpError(
          ERROR_CODES.PHOTO_CHANGED_CONFLICT,
          `Selected mask changed from '${plan.maskName}' to '${liveState.selectedMaskName ?? 'none'}'. Aborted.`
        );
      }

      // Enforce REAL human approval (macOS native dialog or out-of-band HMAC CLI receipt)
      const approval = await this.approvalGate.requireUserApproval(plan);

      // Re-verify fingerprint right after human dialog (in case user switched photos while dialog was open)
      const postApprovalState = await this.capturePhotoState(paramIds);
      if (postApprovalState.stateFingerprint !== plan.photoFingerprint) {
        this.store.markPlanStatus(safePlanId, 'aborted_photo_changed');
        throw new LrMcpError(
          ERROR_CODES.PHOTO_CHANGED_CONFLICT,
          'Active photo changed while waiting for user approval. Aborted safely without writing.'
        );
      }

      // Create immutable pre-edit snapshot BEFORE any write
      const preEditValues = Object.fromEntries(plan.changes.map((c) => [c.parameter, c.before]));
      const preEditSnapshot = this.store.saveSnapshot({
        photoLabel: plan.expectedPhotoLabel,
        photoFingerprint: plan.photoFingerprint,
        selectedMaskName: plan.maskName,
        reason: `pre-edit:${plan.planId}`,
        values: preEditValues,
      });

      const appliedChanges = [];
      const results = [];

      try {
        for (const change of plan.changes) {
          const range = await this.catalog.getRange(change.parameter);
          this.telemetry?.emitParameterTouch(change.parameter, {
            before: change.before,
            after: change.after,
            range,
            mode: 'edit',
          });
          let reply;
          try {
            reply = await this.session.call('setValue', [change.parameter, change.after], {
              isWrite: true,
            });
          } catch (err) {
            if (
              err instanceof LrMcpError &&
              (err.code === ERROR_CODES.TIMEOUT || err.code === ERROR_CODES.CONTROLLER_UNAVAILABLE)
            ) {
              this.permissionManager.markWriteOutcomeUnknown(
                `setValue ${change.parameter}=${change.after} failed with ${err.code}`
              );
            }
            throw err;
          }

          if (!reply.success) {
            throw new LrMcpError(
              ERROR_CODES.CONTROLLER_CALL_FAILED,
              `Lightroom rejected setValue for '${change.parameter}'.`
            );
          }

          appliedChanges.push(change);

          const rawAfter = await this.catalog.getValue(change.parameter);
          const actual = rawAfter !== null ? range.round(rawAfter) : null;
          const readbackOk = actual !== null && Math.abs(actual - change.after) <= range.tolerance;

          results.push({
            parameter: change.parameter,
            before: change.before,
            requested: change.after,
            actual,
            readbackOk,
          });

          if (!readbackOk) {
            throw new LrMcpError(
              ERROR_CODES.READBACK_MISMATCH,
              `Readback verification failed for '${change.parameter}': expected ${change.after}, got ${actual}.`,
              { parameter: change.parameter, expected: change.after, actual }
            );
          }
        }
      } catch (applyErr) {
        // Automatic rollback of any already-applied sliders in this transaction
        const rollbackResults = await this._rollbackApplied(appliedChanges);
        this.store.markPlanStatus(safePlanId, 'rolled_back', {
          error: applyErr instanceof LrMcpError ? applyErr.toJSON() : { message: applyErr.message },
          preEditSnapshotId: preEditSnapshot.snapshotId,
          rollbackResults,
        });
        this.store.appendHistory({
          action: 'edit_rolled_back',
          planId: plan.planId,
          preEditSnapshotId: preEditSnapshot.snapshotId,
          expectedPhotoLabel: plan.expectedPhotoLabel,
          errorCode: applyErr.code || 'UNKNOWN',
          rollbackResults,
        });
        throw new LrMcpError(
          applyErr.code || ERROR_CODES.CONTROLLER_CALL_FAILED,
          `${applyErr.message} Automatic rollback attempted for ${appliedChanges.length} parameter(s).`,
          {
            planId: plan.planId,
            preEditSnapshotId: preEditSnapshot.snapshotId,
            rollbackResults,
            originalDetails: applyErr.details,
          }
        );
      }

      this.permissionManager.markReadbackVerified();
      this.store.markPlanStatus(safePlanId, 'applied', {
        appliedAt: new Date().toISOString(),
        approvalMethod: approval.method,
        preEditSnapshotId: preEditSnapshot.snapshotId,
        results,
      });

      this.store.appendHistory({
        action: 'edit_applied',
        planId: plan.planId,
        preEditSnapshotId: preEditSnapshot.snapshotId,
        expectedPhotoLabel: plan.expectedPhotoLabel,
        intent: plan.intent,
        approvalMethod: approval.method,
        results,
      });

      const summary = results.map((r) => `${r.parameter} ${r.before}→${r.actual}`).join(', ');
      this.telemetry?.postChatMessage(
        `${plan.intent ? `${plan.intent} — ` : ''}${summary}`,
        { kind: 'edit', metadata: { planId: plan.planId, preEditSnapshotId: preEditSnapshot.snapshotId, results } }
      ).catch(() => {});

      return {
        applied: true,
        planId: plan.planId,
        expectedPhotoLabel: plan.expectedPhotoLabel,
        preEditSnapshotId: preEditSnapshot.snapshotId,
        approvalMethod: approval.method,
        results,
        persistenceNote:
          'Changes are live in Adobe Lightroom and verified via readback. Lightroom Desktop persists edits to its library/cloud automatically or when switching views.',
      };
    } finally {
      lock.release();
    }
  }

  async restoreSnapshot({ snapshotId, expectedPhotoLabel }) {
    const safeSnapshotId = validateSafeIdentifier(snapshotId, 'snapshotId');
    const snapshot = this.store.loadSnapshot(safeSnapshotId);

    if (
      expectedPhotoLabel &&
      snapshot.photoLabel &&
      expectedPhotoLabel.trim().toLowerCase() !== snapshot.photoLabel.trim().toLowerCase()
    ) {
      throw new LrMcpError(
        ERROR_CODES.PHOTO_CHANGED_CONFLICT,
        `Snapshot '${safeSnapshotId}' belongs to '${snapshot.photoLabel}', not '${expectedPhotoLabel}'.`
      );
    }

    const preview = await this.previewEditPlan({
      expectedPhotoLabel: expectedPhotoLabel || snapshot.photoLabel,
      adjustments: snapshot.values,
      mode: 'absolute',
      intent: `Restore snapshot ${safeSnapshotId}`,
      maskName: snapshot.selectedMaskName || null,
    });

    const applied = await this.applyEditPlan({
      planId: preview.plan.planId,
      planHash: preview.plan.planHash,
    });

    return {
      restored: true,
      snapshotId: safeSnapshotId,
      ...applied,
    };
  }

  async _rollbackApplied(appliedChanges) {
    const rollbackResults = [];
    for (let i = appliedChanges.length - 1; i >= 0; i -= 1) {
      const ch = appliedChanges[i];
      try {
        const reply = await this.session.call('setValue', [ch.parameter, ch.before], {
          isWrite: true,
        });
        rollbackResults.push({
          parameter: ch.parameter,
          restoredTo: ch.before,
          success: Boolean(reply.success),
        });
      } catch (err) {
        rollbackResults.push({
          parameter: ch.parameter,
          restoredTo: ch.before,
          success: false,
          error: err.message,
        });
      }
    }
    return rollbackResults;
  }
}
