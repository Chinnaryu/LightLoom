import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ensurePrivateDir } from '../controller/session.mjs';
import { ERROR_CODES, LrMcpError } from '../validation/schemas.mjs';

export function getOrCreateHmacKey(keyFile) {
  ensurePrivateDir(path.dirname(keyFile));
  if (fs.existsSync(keyFile)) {
    const key = fs.readFileSync(keyFile, 'utf8').trim();
    if (key.length >= 64) return key;
  }
  const key = crypto.randomBytes(32).toString('hex');
  const tmpFile = `${keyFile}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, key, { mode: 0o600 });
  fs.renameSync(tmpFile, keyFile);
  try {
    fs.chmodSync(keyFile, 0o600);
  } catch {
    // ignore
  }
  return key;
}

export function signApprovalPayload(keyHex, payload) {
  const canonical = JSON.stringify({
    planId: payload.planId,
    planHash: payload.planHash,
    photoFingerprint: payload.photoFingerprint,
    approvedAt: payload.approvedAt,
    expiresAt: payload.expiresAt,
    approvedBy: payload.approvedBy,
  });
  return crypto.createHmac('sha256', Buffer.from(keyHex, 'hex')).update(canonical).digest('hex');
}

export function writeSignedApprovalReceipt(config, plan, { approvedBy = 'local-user-cli' } = {}) {
  ensurePrivateDir(config.approvalsDir);
  const keyHex = getOrCreateHmacKey(config.hmacKeyFile);
  const payload = {
    planId: plan.planId,
    planHash: plan.planHash,
    photoFingerprint: plan.photoFingerprint,
    approvedAt: new Date().toISOString(),
    expiresAt: plan.expiresAt,
    approvedBy,
  };
  const signature = signApprovalPayload(keyHex, payload);
  const receipt = { ...payload, signature };
  const receiptPath = path.join(config.approvalsDir, `${plan.planId}.json`);
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2), { mode: 0o600 });
  return { receiptPath, receipt };
}

function escapeAppleScriptString(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n');
}

export function buildApprovalSummaryText(plan) {
  const lines = [
    `Lightroom MCP 보정 적용 승인 요청`,
    `계획 ID: ${plan.planId}`,
    `대상 사진: ${plan.expectedPhotoLabel}`,
    ...(plan.intent ? [`편집 의도: ${plan.intent}`] : []),
    ...(plan.maskName ? [`대상 마스크: ${plan.maskName}`] : []),
    '',
    '변경 파라미터 (전 → 후):',
  ];
  const items = plan.changes.slice(0, 12);
  for (const ch of items) {
    const deltaSign = ch.delta >= 0 ? '+' : '';
    lines.push(`• ${ch.parameter}: ${ch.before} → ${ch.after} (${deltaSign}${ch.delta})`);
  }
  if (plan.changes.length > items.length) {
    lines.push(`... 외 ${plan.changes.length - items.length}개 항목`);
  }
  lines.push('', '이 변경 사항을 Adobe Lightroom에 실제로 적용하시겠습니까?');
  return lines.join('\n');
}

/**
 * Prompts the physical macOS user via a native dialog (does NOT require Accessibility permissions).
 * AI agents cannot click or spoof this dialog via MCP tool parameters.
 */
export function promptMacNativeDialog(plan, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') {
      reject(
        new LrMcpError(
          ERROR_CODES.APPROVAL_REQUIRED,
          'Native macOS approval dialog is only available on macOS. Use scripts/approve-plan.mjs to issue a local approval receipt.'
        )
      );
      return;
    }

    const body = escapeAppleScriptString(buildApprovalSummaryText(plan));
    const timeoutSec = Math.max(10, Math.min(300, Math.floor(timeoutMs / 1000)));
    const script = [
      `set dlgText to "${body}"`,
      `set dlgResult to display dialog dlgText with title "Lightroom Controller MCP — 보정 승인" buttons {"취소", "적용 승인"} default button "취소" cancel button "취소" with icon caution giving up after ${timeoutSec}`,
      `if gave up of dlgResult then return "TIMEOUT"`,
      `return button returned of dlgResult`,
    ].join('\n');

    execFile('osascript', ['-e', script], { timeout: timeoutMs + 5000, encoding: 'utf8' }, (err, stdout) => {
      if (err) {
        // User clicked Cancel (AppleScript error -128) or non-GUI session
        const msg = err.stderr || err.message || '';
        if (msg.includes('-128') || msg.toLowerCase().includes('canceled') || msg.toLowerCase().includes('cancelled')) {
          resolve({ approved: false, reason: 'user-cancelled' });
          return;
        }
        resolve({ approved: false, reason: `dialog-unavailable: ${msg.trim()}` });
        return;
      }
      const trimmed = (stdout || '').trim();
      if (trimmed === '적용 승인') {
        resolve({ approved: true, method: 'macos-native-dialog' });
      } else if (trimmed === 'TIMEOUT') {
        resolve({ approved: false, reason: 'dialog-timeout' });
      } else {
        resolve({ approved: false, reason: 'user-denied' });
      }
    });
  });
}

/**
 * Enforces Rules 13 & 14:
 * - Never trusts AI-supplied boolean flags (like confirmed: true) as proof of human approval.
 * - Requires EITHER a valid, unexpired, HMAC-verified local user receipt created out-of-band
 *   OR a live human click on the macOS native confirmation dialog.
 */
export class ApprovalGate {
  constructor(config, options = {}) {
    this.config = config;
    this.dialogPrompter = options.dialogPrompter ?? promptMacNativeDialog;
    this.logger = options.logger ?? null;
  }

  verifySignedReceipt(plan) {
    const receiptPath = path.join(this.config.approvalsDir, `${plan.planId}.json`);
    if (!fs.existsSync(receiptPath)) {
      return { found: false };
    }

    let receipt;
    try {
      receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    } catch {
      throw new LrMcpError(ERROR_CODES.APPROVAL_TAMPERED, 'Approval receipt JSON is corrupted.');
    }

    if (!fs.existsSync(this.config.hmacKeyFile)) {
      throw new LrMcpError(ERROR_CODES.APPROVAL_TAMPERED, 'Server approval HMAC key is missing.');
    }

    const keyHex = fs.readFileSync(this.config.hmacKeyFile, 'utf8').trim();
    const expectedSig = signApprovalPayload(keyHex, receipt);
    const providedSig = typeof receipt.signature === 'string' ? receipt.signature : '';

    if (
      expectedSig.length !== providedSig.length ||
      !crypto.timingSafeEqual(Buffer.from(expectedSig, 'hex'), Buffer.from(providedSig, 'hex'))
    ) {
      throw new LrMcpError(
        ERROR_CODES.APPROVAL_TAMPERED,
        'Approval receipt HMAC signature verification failed. Possible tampering detected.'
      );
    }

    if (
      receipt.planId !== plan.planId ||
      receipt.planHash !== plan.planHash ||
      receipt.photoFingerprint !== plan.photoFingerprint
    ) {
      throw new LrMcpError(
        ERROR_CODES.APPROVAL_TAMPERED,
        'Approval receipt does not match the requested edit plan or target photo.'
      );
    }

    if (Date.now() > Date.parse(receipt.expiresAt)) {
      throw new LrMcpError(
        ERROR_CODES.APPROVAL_EXPIRED,
        'Approval receipt has expired. Create a fresh edit plan via lr_preview_edit_plan.'
      );
    }

    // Consume single-use receipt immediately upon verification
    try {
      fs.unlinkSync(receiptPath);
    } catch {
      // ignore
    }

    return {
      found: true,
      approved: true,
      method: 'hmac-cli-receipt',
      approvedBy: receipt.approvedBy,
      approvedAt: receipt.approvedAt,
    };
  }

  async requireUserApproval(plan) {
    if (Date.now() > Date.parse(plan.expiresAt)) {
      throw new LrMcpError(
        ERROR_CODES.APPROVAL_EXPIRED,
        `Edit plan '${plan.planId}' has expired. Re-run lr_preview_edit_plan to inspect fresh live values.`
      );
    }

    // 0. If user explicitly configured trusted-session (--no-dialog), skip per-edit OS dialog
    //    while still enforcing planHash, TTL, photoFingerprint, edit lock, pre-edit snapshot & rollback.
    if (this.config.approvalMode === 'trusted-session') {
      this.logger?.info('Proceeding without per-edit dialog (trusted-session mode)', { planId: plan.planId });
      return {
        approved: true,
        method: 'trusted-session',
        approvedAt: new Date().toISOString(),
      };
    }

    // 1. Check for an out-of-band HMAC-signed local CLI user receipt first.
    const receiptCheck = this.verifySignedReceipt(plan);
    if (receiptCheck.found && receiptCheck.approved) {
      this.logger?.info('Verified out-of-band HMAC user approval receipt', { planId: plan.planId });
      return receiptCheck;
    }

    if (this.config.approvalMode === 'cli-receipt') {
      throw new LrMcpError(
        ERROR_CODES.APPROVAL_REQUIRED,
        `Human user approval is required before modifying Lightroom. Run: node scripts/approve-plan.mjs ${plan.planId}`,
        { planId: plan.planId, approvalMode: this.config.approvalMode }
      );
    }

    // 2. Otherwise trigger native macOS confirmation dialog for direct human click.
    const dialogResult = await this.dialogPrompter(plan, this.config.timeouts.dialogApprovalMs);
    if (!dialogResult || !dialogResult.approved) {
      throw new LrMcpError(
        ERROR_CODES.APPROVAL_DENIED,
        `User did not approve edit plan '${plan.planId}' (${dialogResult?.reason ?? 'denied'}). No changes were applied to Lightroom.`,
        { planId: plan.planId, reason: dialogResult?.reason ?? 'denied' }
      );
    }

    this.logger?.info('Human user approved edit plan via native dialog', {
      planId: plan.planId,
      method: dialogResult.method,
    });

    return {
      approved: true,
      method: dialogResult.method || 'macos-native-dialog',
      approvedAt: new Date().toISOString(),
    };
  }
}
