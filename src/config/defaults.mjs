import os from 'node:os';
import path from 'node:path';

export const SERVER_NAME = 'lightroom-controller-mcp';
export const SERVER_VERSION = '1.1.0';
export const CONTROLLER_APP_NAME = 'Lightroom Controller MCP';

export const DEFAULT_LIGHTROOM_PORT = 7682;
export const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

export const DEFAULT_TIMEOUTS = {
  connectMs: 15000,
  requestMs: 15000,
  approvalMs: 60000,
  dialogApprovalMs: 90000,
  planTtlMs: 5 * 60 * 1000,
  lockStaleMs: 2 * 60 * 1000,
};

export function resolveConfig(argv = process.argv.slice(2), env = process.env) {
  const home = env.HOME || os.homedir();
  const stateDir = env.LIGHTROOM_MCP_STATE_DIR
    ? path.resolve(env.LIGHTROOM_MCP_STATE_DIR)
    : path.join(home, '.config', 'lightroom-controller-mcp');

  const connectionsFile = env.LIGHTROOM_CONNECTIONS_FILE
    ? path.resolve(env.LIGHTROOM_CONNECTIONS_FILE)
    : path.join(
        home,
        'Library',
        'Application Support',
        'Adobe',
        'Lightroom CC',
        'Connections',
        'connections.json'
      );

  const allowWritesFlag = argv.includes('--allow-writes');
  const readOnlyFlag = argv.includes('--read-only');
  const envAllowWrites = env.LIGHTROOM_MCP_ALLOW_WRITES === '1' || env.LIGHTROOM_MCP_ALLOW_WRITES === 'true';

  // Default mode is strictly read-only. Explicit --read-only always wins.
  const allowWrites = !readOnlyFlag && (allowWritesFlag || envAllowWrites);

  const noDialogFlag = argv.includes('--no-dialog');
  const approvalMode = noDialogFlag
    ? 'trusted-session'
    : env.LIGHTROOM_MCP_APPROVAL_MODE || 'native-dialog';
  const agentArgIdx = argv.indexOf('--agent');
  const agentId =
    (agentArgIdx !== -1 && argv[agentArgIdx + 1]) ||
    env.LIGHTROOM_MCP_AGENT ||
    env.LIGHTROOM_MCP_CLIENT_NAME ||
    'antigravity';
  const clientName = env.LIGHTROOM_MCP_CLIENT_NAME || agentId;
  const studioEnabled = env.LIGHTROOM_STUDIO_DISABLED !== '1';
  const studioHubPort = parsePositiveInt(env.LIGHTROOM_STUDIO_HUB_PORT, 7690);
  const studioUdpPort = parsePositiveInt(env.LIGHTROOM_STUDIO_UDP_PORT, 7691);

  const host = env.LIGHTROOM_WS_HOST || '127.0.0.1';
  const explicitPort = env.LIGHTROOM_WS_PORT ? Number(env.LIGHTROOM_WS_PORT) : null;

  return {
    serverName: SERVER_NAME,
    serverVersion: SERVER_VERSION,
    controllerAppName: CONTROLLER_APP_NAME,
    allowWrites,
    mode: allowWrites ? 'edit-approved' : 'read-only',
    approvalMode, // 'native-dialog' | 'cli-receipt' | 'trusted-session'
    agentId,
    clientName,
    studioEnabled,
    studioHubPort,
    studioUdpPort,
    host,
    explicitPort: Number.isInteger(explicitPort) && explicitPort > 0 && explicitPort < 65536 ? explicitPort : null,
    connectionsFile,
    stateDir,
    identityFile: path.join(stateDir, 'client-identity.json'),
    hmacKeyFile: path.join(stateDir, 'approval.key'),
    plansDir: path.join(stateDir, 'plans'),
    approvalsDir: path.join(stateDir, 'approvals'),
    snapshotsDir: path.join(stateDir, 'snapshots'),
    historyFile: path.join(stateDir, 'edit-history.jsonl'),
    lockFile: path.join(stateDir, 'locks', 'edit.lock'),
    timeouts: {
      connectMs: parsePositiveInt(env.LIGHTROOM_CONNECT_TIMEOUT_MS, DEFAULT_TIMEOUTS.connectMs),
      requestMs: parsePositiveInt(env.LIGHTROOM_REQUEST_TIMEOUT_MS, DEFAULT_TIMEOUTS.requestMs),
      approvalMs: parsePositiveInt(env.LIGHTROOM_PAIRING_TIMEOUT_MS, DEFAULT_TIMEOUTS.approvalMs),
      dialogApprovalMs: parsePositiveInt(env.LIGHTROOM_APPROVAL_TIMEOUT_MS, DEFAULT_TIMEOUTS.dialogApprovalMs),
      planTtlMs: parsePositiveInt(env.LIGHTROOM_PLAN_TTL_MS, DEFAULT_TIMEOUTS.planTtlMs),
      lockStaleMs: parsePositiveInt(env.LIGHTROOM_LOCK_STALE_MS, DEFAULT_TIMEOUTS.lockStaleMs),
    },
    lightroomAppPath: '/Applications/Adobe Lightroom CC/Adobe Lightroom.app',
    lightroomBundleId: 'com.adobe.lightroomCC',
    logLevel: env.LIGHTROOM_MCP_LOG_LEVEL || 'info',
  };
}

function parsePositiveInt(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
