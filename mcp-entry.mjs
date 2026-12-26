#!/usr/bin/env node
import { resolveConfig } from './src/config/defaults.mjs';
import { ParameterCatalog } from './src/controller/parameter-catalog.mjs';
import { LightroomSession } from './src/controller/session.mjs';
import { RedactingLogger } from './src/logging/logger.mjs';
import { ApprovalGate } from './src/permissions/approval-gate.mjs';
import { CrossClientLockManager } from './src/permissions/lock-manager.mjs';
import { PermissionManager } from './src/permissions/permission-manager.mjs';
import { McpStdioServer } from './src/server/mcp-stdio.mjs';
import { ToolHandlers } from './src/tools/tool-handlers.mjs';
import { StudioTelemetryClient } from './src/studio/telemetry-client.mjs';
import { EditPlanner } from './src/transactions/edit-planner.mjs';
import { SnapshotStore } from './src/transactions/snapshot-store.mjs';

export function createRuntime(argv = process.argv.slice(2), env = process.env, overrides = {}) {
  const config = overrides.config ?? resolveConfig(argv, env);
  const logger = overrides.logger ?? new RedactingLogger({ level: config.logLevel });
  const permissionManager =
    overrides.permissionManager ??
    new PermissionManager(config, {
      detectExternalControllers: overrides.detectExternalControllers,
    });
  const session =
    overrides.session ??
    new LightroomSession(config, {
      logger,
      permissionManager,
      inspectInstallation: overrides.inspectInstallation,
      clientFactory: overrides.clientFactory,
    });
  const catalog = overrides.catalog ?? new ParameterCatalog(session);
  const lockManager =
    overrides.lockManager ??
    new CrossClientLockManager(config.lockFile, {
      staleMs: config.timeouts.lockStaleMs,
      clientName: config.clientName,
    });
  const approvalGate =
    overrides.approvalGate ??
    new ApprovalGate(config, {
      logger,
      dialogPrompter: overrides.dialogPrompter,
    });
  const store = overrides.store ?? new SnapshotStore(config);
  const telemetry = overrides.telemetry ?? new StudioTelemetryClient(config);
  const planner =
    overrides.planner ??
    new EditPlanner({
      config,
      session,
      catalog,
      permissionManager,
      approvalGate,
      lockManager,
      store,
      telemetry,
      logger,
    });
  const handlers = new ToolHandlers({
    config,
    session,
    catalog,
    permissionManager,
    lockManager,
    planner,
    store,
    telemetry,
    logger,
  });

  return {
    config,
    logger,
    permissionManager,
    session,
    catalog,
    lockManager,
    approvalGate,
    store,
    telemetry,
    planner,
    handlers,
  };
}

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    const argvPath = fs.realpathSync(process.argv[1]);
    const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
    return argvPath === selfPath;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  if (process.argv.includes('--version')) {
    const cfg = resolveConfig();
    process.stdout.write(`${cfg.serverName} v${cfg.serverVersion}\n`);
    process.exit(0);
  }

  if (process.argv.includes('--help')) {
    process.stdout.write(
      [
        'lightroom-controller-mcp — Secure MCP STDIO server for Adobe Lightroom (Cloud Desktop)',
        '',
        'Usage:',
        '  node server.mjs                          Start in default read-only mode (MCP STDIO)',
        '  node server.mjs --allow-writes           Enable user-approved edit plans & snapshot restore',
        '  node server.mjs --allow-writes --no-dialog  Skip macOS approval dialog (keep snapshots/locks)',
        '  node server.mjs --read-only              Explicitly force read-only mode',
        '  node server.mjs --agent <id>             Identify MCP client (codex|claude|gemini|antigravity)',
        '  node server.mjs --version                Print server version',
      ].join('\n') + '\n'
    );
    process.exit(0);
  }

  const runtime = createRuntime();
  const server = new McpStdioServer({
    config: runtime.config,
    handlers: runtime.handlers,
    logger: runtime.logger,
    onClose: async () => {
      runtime.telemetry.close();
      await runtime.session.disconnect('stdio closed');
    },
  });

  const shutdown = async () => {
    server.stop();
    runtime.telemetry.close();
    await runtime.session.disconnect('process signal');
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  runtime.logger.info('Starting Lightroom Controller MCP server', {
    version: runtime.config.serverVersion,
    mode: runtime.config.mode,
    approvalMode: runtime.config.approvalMode,
  });

  server.start();
  // Optional macOS companion. A UI launch failure must never interrupt MCP.
  if (runtime.config.studioEnabled && process.platform === 'darwin') {
    import('./studio/room/launch.mjs')
      .then(({ startRoom }) => startRoom(runtime.config))
      .catch(() => runtime.logger.warn('LightLoom companion unavailable'));
  }
}
