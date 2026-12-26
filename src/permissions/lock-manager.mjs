import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensurePrivateDir } from '../controller/session.mjs';
import { ERROR_CODES, LrMcpError } from '../validation/schemas.mjs';

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means process exists but belongs to another user.
    return err.code === 'EPERM';
  }
}

/**
 * Cross-process atomic file lock to prevent simultaneous edits across
 * Codex, Claude Code, and Antigravity MCP server instances.
 */
export class CrossClientLockManager {
  constructor(lockFilePath, options = {}) {
    this.lockFilePath = lockFilePath;
    this.staleMs = options.staleMs ?? 120000;
    this.clientName = options.clientName ?? 'mcp-client';
  }

  inspect() {
    try {
      if (!fs.existsSync(this.lockFilePath)) {
        return { locked: false, owner: null };
      }
      const raw = fs.readFileSync(this.lockFilePath, 'utf8');
      const data = JSON.parse(raw);
      const ageMs = Date.now() - Date.parse(data.acquiredAt || 0);
      const alive = isPidAlive(data.pid);
      const stale = !alive || (Number.isFinite(ageMs) && ageMs > this.staleMs);
      return {
        locked: !stale,
        stale,
        owner: {
          pid: data.pid,
          clientName: data.clientName,
          operation: data.operation,
          acquiredAt: data.acquiredAt,
          photoFingerprint: data.photoFingerprint ?? null,
        },
      };
    } catch {
      return { locked: true, stale: false, owner: null };
    }
  }

  acquire({ operation = 'edit', photoFingerprint = null } = {}) {
    ensurePrivateDir(path.dirname(this.lockFilePath));
    const token = crypto.randomUUID();
    const record = {
      token,
      pid: process.pid,
      clientName: this.clientName,
      operation,
      photoFingerprint,
      acquiredAt: new Date().toISOString(),
    };

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = fs.openSync(this.lockFilePath, 'wx', 0o600);
        try {
          fs.writeFileSync(fd, JSON.stringify(record, null, 2), 'utf8');
        } finally {
          fs.closeSync(fd);
        }
        return {
          token,
          release: () => this.release(token),
        };
      } catch (err) {
        if (err.code !== 'EEXIST') {
          throw err;
        }
        const status = this.inspect();
        if (status.stale && attempt === 0) {
          try {
            fs.unlinkSync(this.lockFilePath);
          } catch {
            // another process may have removed it
          }
          continue;
        }
        throw new LrMcpError(
          ERROR_CODES.CONCURRENT_EDIT_LOCKED,
          'Another MCP client is currently modifying Lightroom. Wait for the active edit transaction to complete and retry.',
          { lockOwner: status.owner }
        );
      }
    }

    throw new LrMcpError(
      ERROR_CODES.CONCURRENT_EDIT_LOCKED,
      'Could not acquire cross-client edit lock.'
    );
  }

  release(token) {
    try {
      if (!fs.existsSync(this.lockFilePath)) return;
      const raw = fs.readFileSync(this.lockFilePath, 'utf8');
      const data = JSON.parse(raw);
      if (data.token === token) {
        fs.unlinkSync(this.lockFilePath);
      }
    } catch {
      // ignore if already removed
    }
  }
}
