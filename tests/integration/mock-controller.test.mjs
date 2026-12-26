import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRuntime } from '../../server.mjs';
import { ERROR_CODES } from '../../src/validation/schemas.mjs';
import { MockLightroomServer } from '../helpers/mock-lr-server.mjs';

function setupEnv(port, { allowWrites = false, dialogResult = { approved: true, method: 'test-dialog' }, extraEnv = {} } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-mcp-int-'));
  const connFile = path.join(tmpDir, 'connections.json');
  fs.writeFileSync(connFile, JSON.stringify({ port }));

  const env = {
    HOME: tmpDir,
    LIGHTROOM_MCP_STATE_DIR: path.join(tmpDir, 'state'),
    LIGHTROOM_CONNECTIONS_FILE: connFile,
    LIGHTROOM_MCP_LOG_LEVEL: 'silent',
    ...extraEnv,
  };

  const runtime = createRuntime(allowWrites ? ['--allow-writes'] : [], env, {
    detectExternalControllers: () => [],
    dialogPrompter: async () => dialogResult,
  });

  return { tmpDir, connFile, runtime };
}

test('Full mock WebSocket lifecycle: connect, pair GUID reuse, read tools, reconnect, and disconnect', async () => {
  const mock = new MockLightroomServer();
  const port = await mock.start();
  const { tmpDir, runtime } = setupEnv(port);

  try {
    // Connect & pair first time
    const conn1 = await runtime.handlers.dispatch('lr_connect');
    assert.equal(conn1.ok, true);
    assert.equal(conn1.lightroomVersion, '10.1');
    assert.equal(conn1.pairingReused, false);
    assert.equal('clientGuid' in conn1, false, 'clientGuid must never be returned');

    // Verify GUID stored with 0600 permissions
    const stat = fs.statSync(runtime.config.identityFile);
    assert.equal(stat.mode & 0o777, 0o600);

    // Version & capabilities
    const ver = await runtime.handlers.dispatch('lr_get_version');
    assert.equal(ver.lightroomVersion, '10.1');

    const caps = await runtime.handlers.dispatch('lr_get_capabilities');
    assert.equal(caps.connected, true);
    assert.ok(caps.unsupportedByControllerApi.exifAndFileMetadata);

    // Parameters, ranges, values (including float32 rounding & unreadable slider tolerance)
    const params = await runtime.handlers.dispatch('lr_list_parameters');
    assert.ok(params.count >= 20);

    const ranges = await runtime.handlers.dispatch('lr_get_parameter_range', {
      parameters: ['Exposure2012', 'Temperature'],
    });
    assert.equal(ranges.ranges.Exposure2012.min, -5);
    assert.equal(ranges.ranges.Temperature.max, 100);

    const vals = await runtime.handlers.dispatch('lr_get_values', {
      parameters: ['Exposure2012', 'Contrast2012', 'LuminanceNoiseReductionDetail'],
    });
    assert.equal(vals.values.Exposure2012.value, 0.25);
    assert.equal(vals.values.Contrast2012.value, 10);
    assert.equal(vals.values.LuminanceNoiseReductionDetail.readable, false);
    assert.deepEqual(vals.unreadable, ['LuminanceNoiseReductionDetail']);

    // Adjustments & current photo
    const adj = await runtime.handlers.dispatch('lr_get_adjustments');
    assert.equal(adj.categories.light.Exposure2012.value, 0.25);
    assert.ok(adj.stateFingerprint);

    const photo = await runtime.handlers.dispatch('lr_get_current_photo');
    assert.equal(photo.photo.rating, 3);
    assert.equal(photo.photo.flag, 'picked');

    // Malformed JSON resilience
    mock.sendMalformedNext = true;
    const afterMalformed = await runtime.handlers.dispatch('lr_get_values', { parameters: ['Exposure2012'] });
    assert.equal(afterMalformed.values.Exposure2012.value, 0.25);

    // Server-initiated close -> reconnect automatically reuses stored GUID
    mock.sendServerCloseNotice();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(runtime.session.isConnected, false);

    const conn2 = await runtime.handlers.dispatch('lr_connect');
    assert.equal(conn2.pairingReused, true);
    assert.equal(conn2.connected, true);

    await runtime.handlers.dispatch('lr_disconnect');
    assert.equal(runtime.session.isConnected, false);
  } finally {
    await runtime.session.disconnect();
    await mock.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Pairing denial, pairing timeout, and request timeout return clean diagnostic errors', async () => {
  const mock = new MockLightroomServer({ denyPairing: true });
  const port = await mock.start();
  const { tmpDir, runtime } = setupEnv(port, {
    extraEnv: { LIGHTROOM_PAIRING_TIMEOUT_MS: '150', LIGHTROOM_REQUEST_TIMEOUT_MS: '150' },
  });

  try {
    await assert.rejects(() => runtime.handlers.dispatch('lr_connect'), (e) => e.code === ERROR_CODES.PAIRING_DENIED);

    // Pairing timeout
    mock.denyPairing = false;
    mock.pairingDelayMs = 400;
    await assert.rejects(() => runtime.handlers.dispatch('lr_connect'), (e) => e.code === ERROR_CODES.PAIRING_PENDING);

    // Connect cleanly then trigger request timeout
    mock.pairingDelayMs = 0;
    await runtime.handlers.dispatch('lr_connect');
    mock.delayByMessage.set('getValue', 400);
    await assert.rejects(
      () => runtime.handlers.dispatch('lr_get_values', { parameters: ['Exposure2012'] }),
      (e) => e.code === ERROR_CODES.TIMEOUT
    );
  } finally {
    await runtime.session.disconnect();
    await mock.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Safe edit workflow: preview -> human approval -> apply -> snapshot -> restore -> auto-rollback', async () => {
  const mock = new MockLightroomServer();
  const port = await mock.start();
  const { tmpDir, runtime } = setupEnv(port, { allowWrites: true });

  try {
    await runtime.handlers.dispatch('lr_connect');

    // Unit mismatch blocked (Kelvin passed to 0..100 Temperature)
    await assert.rejects(
      () =>
        runtime.handlers.dispatch('lr_preview_edit_plan', {
          expectedPhotoLabel: 'DSC_0001_copy',
          adjustments: { Temperature: 5500 },
        }),
      (e) => e.code === ERROR_CODES.UNIT_MISMATCH
    );

    // Out-of-range blocked
    await assert.rejects(
      () =>
        runtime.handlers.dispatch('lr_preview_edit_plan', {
          expectedPhotoLabel: 'DSC_0001_copy',
          adjustments: { Exposure2012: 6.5 },
        }),
      (e) => e.code === ERROR_CODES.VALUE_OUT_OF_RANGE
    );

    // Valid preview (delta mode)
    const preview = await runtime.handlers.dispatch('lr_preview_edit_plan', {
      expectedPhotoLabel: 'DSC_0001_copy',
      adjustments: { Exposure2012: 0.5, Contrast2012: 5 },
      mode: 'delta',
      intent: 'Brighten shadow details slightly',
    });
    assert.equal(preview.plan.changes[0].before, 0.25);
    assert.equal(preview.plan.changes[0].after, 0.75);
    assert.equal(preview.plan.changes[1].before, 10);
    assert.equal(preview.plan.changes[1].after, 15);

    // Apply approved plan
    const applied = await runtime.handlers.dispatch('lr_apply_edit_plan', {
      planId: preview.plan.planId,
      planHash: preview.plan.planHash,
    });
    assert.equal(applied.applied, true);
    assert.equal(mock.values.Exposure2012, 0.75);
    assert.equal(mock.values.Contrast2012, 15);
    assert.ok(applied.preEditSnapshotId);

    // Plan cannot be replayed
    await assert.rejects(
      () =>
        runtime.handlers.dispatch('lr_apply_edit_plan', {
          planId: preview.plan.planId,
          planHash: preview.plan.planHash,
        }),
      (e) => e.code === ERROR_CODES.PLAN_ALREADY_USED
    );

    // Restore pre-edit snapshot
    const restored = await runtime.handlers.dispatch('lr_restore_snapshot', {
      snapshotId: applied.preEditSnapshotId,
      expectedPhotoLabel: 'DSC_0001_copy',
    });
    assert.equal(restored.restored, true);
    assert.equal(mock.values.Exposure2012, 0.25);
    assert.equal(mock.values.Contrast2012, 10);

    // Automatic rollback on mid-batch failure
    const pFail = await runtime.handlers.dispatch('lr_preview_edit_plan', {
      expectedPhotoLabel: 'DSC_0001_copy',
      adjustments: { Exposure2012: 1.0, Contrast2012: 25 },
    });
    mock.failSetValueFor.add('Contrast2012');
    await assert.rejects(
      () =>
        runtime.handlers.dispatch('lr_apply_edit_plan', {
          planId: pFail.plan.planId,
          planHash: pFail.plan.planHash,
        }),
      (e) => e.code === ERROR_CODES.CONTROLLER_CALL_FAILED
    );
    // Exposure2012 must have been automatically rolled back to 0.25!
    assert.equal(mock.values.Exposure2012, 0.25);
    assert.equal(mock.values.Contrast2012, 10);

    // Photo changed conflict detection
    mock.failSetValueFor.clear();
    const pSwitch = await runtime.handlers.dispatch('lr_preview_edit_plan', {
      expectedPhotoLabel: 'DSC_0001_copy',
      adjustments: { Exposure2012: 0.5 },
    });
    mock.values.Highlights2012 = -80; // simulate switching to a different photo
    await assert.rejects(
      () =>
        runtime.handlers.dispatch('lr_apply_edit_plan', {
          planId: pSwitch.plan.planId,
          planHash: pSwitch.plan.planHash,
        }),
      (e) => e.code === ERROR_CODES.PHOTO_CHANGED_CONFLICT
    );

    // History records all operations
    const hist = await runtime.handlers.dispatch('lr_get_edit_history', { limit: 20 });
    assert.ok(hist.history.length >= 4);
    assert.ok(hist.snapshots.length >= 1);
  } finally {
    await runtime.session.disconnect();
    await mock.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
