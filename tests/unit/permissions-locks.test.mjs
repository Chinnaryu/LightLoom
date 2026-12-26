import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveConfig } from '../../src/config/defaults.mjs';
import { ApprovalGate, writeSignedApprovalReceipt } from '../../src/permissions/approval-gate.mjs';
import { CrossClientLockManager } from '../../src/permissions/lock-manager.mjs';
import { PermissionManager } from '../../src/permissions/permission-manager.mjs';
import { ERROR_CODES } from '../../src/validation/schemas.mjs';

function makeTempConfig(overrides = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-mcp-perm-'));
  const cfg = resolveConfig(overrides.allowWrites ? ['--allow-writes'] : [], {
    HOME: tmpDir,
    LIGHTROOM_MCP_STATE_DIR: path.join(tmpDir, 'state'),
    ...(overrides.env || {}),
  });
  return { tmpDir, cfg };
}

test('PermissionManager enforces read-only default and strict command allowlist', () => {
  const { tmpDir, cfg } = makeTempConfig({ allowWrites: false });
  try {
    const pm = new PermissionManager(cfg, { detectExternalControllers: () => [] });
    assert.equal(pm.isReadOnly, true);
    assert.equal(pm.assertCommandAllowed('getValue'), 'read');

    assert.throws(() => pm.assertCommandAllowed('setValue', { isWriteContext: true }), (e) => e.code === ERROR_CODES.READ_ONLY_MODE);
    assert.throws(() => pm.assertCommandAllowed('deleteAllMasks', { isWriteContext: true }), (e) => e.code === ERROR_CODES.READ_ONLY_MODE);
    assert.throws(() => pm.assertCommandAllowed('export'), (e) => e.code === ERROR_CODES.COMMAND_NOT_ALLOWED);
    assert.throws(() => pm.assertCommandAllowed('import'), (e) => e.code === ERROR_CODES.COMMAND_NOT_ALLOWED);
    assert.throws(() => pm.assertCommandAllowed('runCommand'), (e) => e.code === ERROR_CODES.COMMAND_NOT_ALLOWED);
    assert.throws(() => pm.assertCommandAllowed('unknownEvilCommand'), (e) => e.code === ERROR_CODES.COMMAND_NOT_ALLOWED);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PermissionManager blocks writes when external controller active or readback required', () => {
  const { tmpDir, cfg } = makeTempConfig({ allowWrites: true });
  try {
    const pm = new PermissionManager(cfg, { detectExternalControllers: () => ['TourBox Console'] });
    assert.throws(() => pm.assertWriteAllowed(), (e) => e.code === ERROR_CODES.EXTERNAL_CONTROLLER_ACTIVE);
    assert.doesNotThrow(() => pm.assertWriteAllowed({ allowExternalControllers: true }));

    pm.markWriteOutcomeUnknown('timeout');
    assert.throws(() => pm.assertWriteAllowed({ allowExternalControllers: true }), (e) => e.code === ERROR_CODES.READBACK_REQUIRED);
    pm.markReadbackVerified();
    assert.doesNotThrow(() => pm.assertWriteAllowed({ allowExternalControllers: true }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CrossClientLockManager prevents concurrent edits and recovers stale locks', () => {
  const { tmpDir, cfg } = makeTempConfig({ allowWrites: true });
  try {
    const lockA = new CrossClientLockManager(cfg.lockFile, { clientName: 'codex', staleMs: 60000 });
    const lockB = new CrossClientLockManager(cfg.lockFile, { clientName: 'claude', staleMs: 60000 });

    const lease = lockA.acquire({ operation: 'apply:plan_1', photoFingerprint: 'fp1' });
    assert.equal(lockB.inspect().locked, true);
    assert.throws(() => lockB.acquire({ operation: 'apply:plan_2' }), (e) => e.code === ERROR_CODES.CONCURRENT_EDIT_LOCKED);

    lease.release();
    assert.equal(lockB.inspect().locked, false);

    // Simulate crashed process with non-existent PID
    fs.writeFileSync(
      cfg.lockFile,
      JSON.stringify({ token: 'dead', pid: 9999999, clientName: 'crashed', acquiredAt: new Date(0).toISOString() })
    );
    const recoveredLease = lockB.acquire({ operation: 'apply:plan_3' });
    recoveredLease.release();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ApprovalGate verifies HMAC receipts, rejects tampering, and enforces single-use', async () => {
  const { tmpDir, cfg } = makeTempConfig({ allowWrites: true, env: { LIGHTROOM_MCP_APPROVAL_MODE: 'cli-receipt' } });
  try {
    const plan = {
      planId: 'plan_1234567890abcdef',
      planHash: 'hash_1234567890abcdef',
      photoFingerprint: 'fp_1234567890abcdef',
      expectedPhotoLabel: 'TestPhoto_Copy',
      changes: [{ parameter: 'Exposure2012', before: 0, after: 0.3, delta: 0.3 }],
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    };

    const gate = new ApprovalGate(cfg);
    await assert.rejects(() => gate.requireUserApproval(plan), (e) => e.code === ERROR_CODES.APPROVAL_REQUIRED);

    // Write valid signed receipt
    const { receiptPath } = writeSignedApprovalReceipt(cfg, plan);
    const res = await gate.requireUserApproval(plan);
    assert.equal(res.approved, true);
    assert.equal(res.method, 'hmac-cli-receipt');
    assert.equal(fs.existsSync(receiptPath), false, 'receipt must be single-use and consumed');

    // Tampered receipt must be rejected
    const { receiptPath: p2, receipt } = writeSignedApprovalReceipt(cfg, plan);
    receipt.planHash = 'tampered_hash_value_0000';
    fs.writeFileSync(p2, JSON.stringify(receipt));
    await assert.rejects(() => gate.requireUserApproval(plan), (e) => e.code === ERROR_CODES.APPROVAL_TAMPERED);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
