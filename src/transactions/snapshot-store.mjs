import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensurePrivateDir } from '../controller/session.mjs';
import { ERROR_CODES, LrMcpError, validateSafeIdentifier } from '../validation/schemas.mjs';

export class SnapshotStore {
  constructor(config) {
    this.config = config;
  }

  savePlan(plan) {
    ensurePrivateDir(this.config.plansDir);
    const filePath = path.join(this.config.plansDir, `${plan.planId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(plan, null, 2), { mode: 0o600 });
    return filePath;
  }

  loadPlan(planId) {
    const safeId = validateSafeIdentifier(planId, 'planId');
    const filePath = path.join(this.config.plansDir, `${safeId}.json`);
    if (!fs.existsSync(filePath)) {
      throw new LrMcpError(ERROR_CODES.PLAN_NOT_FOUND, `Edit plan '${safeId}' was not found.`);
    }
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      throw new LrMcpError(ERROR_CODES.PLAN_NOT_FOUND, `Edit plan '${safeId}' is corrupted.`);
    }
  }

  markPlanStatus(planId, status, extra = {}) {
    const plan = this.loadPlan(planId);
    const updated = { ...plan, status, updatedAt: new Date().toISOString(), ...extra };
    this.savePlan(updated);
    return updated;
  }

  saveSnapshot(snapshotData) {
    ensurePrivateDir(this.config.snapshotsDir);
    const snapshotId = `snap_${crypto.randomBytes(8).toString('hex')}`;
    const record = {
      snapshotId,
      createdAt: new Date().toISOString(),
      ...snapshotData,
    };
    const filePath = path.join(this.config.snapshotsDir, `${snapshotId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(record, null, 2), { mode: 0o600 });
    return record;
  }

  loadSnapshot(snapshotId) {
    const safeId = validateSafeIdentifier(snapshotId, 'snapshotId');
    const filePath = path.join(this.config.snapshotsDir, `${safeId}.json`);
    if (!fs.existsSync(filePath)) {
      throw new LrMcpError(ERROR_CODES.SNAPSHOT_NOT_FOUND, `Snapshot '${safeId}' was not found.`);
    }
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      throw new LrMcpError(ERROR_CODES.SNAPSHOT_NOT_FOUND, `Snapshot '${safeId}' is corrupted.`);
    }
  }

  listSnapshots(limit = 20) {
    if (!fs.existsSync(this.config.snapshotsDir)) return [];
    const files = fs
      .readdirSync(this.config.snapshotsDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const full = path.join(this.config.snapshotsDir, f);
        try {
          const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
          return {
            snapshotId: parsed.snapshotId,
            createdAt: parsed.createdAt,
            photoLabel: parsed.photoLabel,
            photoFingerprint: parsed.photoFingerprint,
            reason: parsed.reason,
            parameterCount: Object.keys(parsed.values || {}).length,
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    return files.slice(0, limit);
  }

  appendHistory(entry) {
    ensurePrivateDir(path.dirname(this.config.historyFile));
    const record = {
      id: `hist_${crypto.randomBytes(6).toString('hex')}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    fs.appendFileSync(this.config.historyFile, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    return record;
  }

  getHistory(limit = 25) {
    if (!fs.existsSync(this.config.historyFile)) return [];
    const lines = fs
      .readFileSync(this.config.historyFile, 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0);
    const parsed = [];
    for (let i = lines.length - 1; i >= 0 && parsed.length < limit; i -= 1) {
      try {
        parsed.push(JSON.parse(lines[i]));
      } catch {
        // skip corrupted line
      }
    }
    return parsed;
  }
}
