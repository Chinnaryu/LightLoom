import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, LrMcpError } from '../validation/schemas.mjs';
import { inspectMacLightroomInstallation } from './discovery.mjs';
import { LightroomWebSocketClient } from './ws-client.mjs';

export function ensurePrivateDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dirPath, 0o700);
  } catch {
    // ignore on platforms that don't support chmod
  }
}

export function loadClientGuid(identityFile) {
  try {
    if (!fs.existsSync(identityFile)) return null;
    const raw = fs.readFileSync(identityFile, 'utf8');
    const parsed = JSON.parse(raw);
    const guid = parsed?.clientGuid;
    return typeof guid === 'string' && guid.trim().length > 0 ? guid.trim() : null;
  } catch {
    return null;
  }
}

export function saveClientGuid(identityFile, guid) {
  ensurePrivateDir(path.dirname(identityFile));
  const tmpFile = `${identityFile}.tmp.${process.pid}`;
  const payload = JSON.stringify(
    {
      clientGuid: guid,
      savedAt: new Date().toISOString(),
    },
    null,
    2
  );
  fs.writeFileSync(tmpFile, payload, { mode: 0o600 });
  fs.renameSync(tmpFile, identityFile);
  try {
    fs.chmodSync(identityFile, 0o600);
  } catch {
    // ignore
  }
}

export class LightroomSession {
  constructor(config, options = {}) {
    this.config = config;
    this.logger = options.logger ?? null;
    this.permissionManager = options.permissionManager;
    this.inspectInstallation = options.inspectInstallation ?? inspectMacLightroomInstallation;
    this.clientFactory =
      options.clientFactory ??
      (() =>
        new LightroomWebSocketClient({
          logger: this.logger,
          connectTimeoutMs: config.timeouts.connectMs,
          requestTimeoutMs: config.timeouts.requestMs,
        }));

    this.client = null;
    this.registered = false;
    this.lightroomVersion = null;
    this.connectedPort = null;
    this.connectedEndpoint = null;
    this.connectedAt = null;
    this.lastError = null;
    this._connectInFlight = null;
  }

  get isConnected() {
    return Boolean(this.client?.isConnected && this.registered);
  }

  getStatusSnapshot() {
    const install = this.inspectInstallation(this.config);
    return {
      installed: install.installed,
      appPath: install.appPath,
      bundleId: install.bundleId,
      bundleVersion: install.bundleVersion,
      running: install.running,
      pids: install.pids,
      externalControllersEnabled: install.externalControllersEnabled,
      connectionsFile: install.connectionsFile,
      resolvedPort: install.resolvedPort,
      portSource: install.portSource,
      connected: this.isConnected,
      registered: this.registered,
      connectedPort: this.connectedPort,
      connectedEndpoint: this.connectedEndpoint,
      connectedAt: this.connectedAt,
      lightroomVersion: this.lightroomVersion,
      hasStoredPairingIdentity: loadClientGuid(this.config.identityFile) !== null,
      lastError: this.lastError,
    };
  }

  async connect({ forceReconnect = false } = {}) {
    if (!forceReconnect && this.isConnected) {
      return {
        connected: true,
        reusedConnection: true,
        port: this.connectedPort,
        endpoint: this.connectedEndpoint,
        lightroomVersion: this.lightroomVersion,
      };
    }

    if (this._connectInFlight) {
      return await this._connectInFlight;
    }

    this._connectInFlight = this._doConnect();
    try {
      return await this._connectInFlight;
    } finally {
      this._connectInFlight = null;
    }
  }

  async _doConnect() {
    const install = this.inspectInstallation(this.config);
    const port = this.config.explicitPort ?? install.connectionsFile.port;

    if (!port) {
      const err = new LrMcpError(
        ERROR_CODES.CONTROLLER_UNAVAILABLE,
        'Lightroom Controller connection file was not found or has no valid port. Start Adobe Lightroom (Cloud Desktop), enable Preferences > Interface > Enable external controllers, and restart Lightroom.',
        {
          connectionsFile: this.config.connectionsFile,
          lightroomRunning: install.running,
          externalControllersEnabled: install.externalControllersEnabled,
        }
      );
      this.lastError = err.toJSON();
      throw err;
    }

    await this.disconnect('reconnecting');

    const client = this.clientFactory();
    this.client = client;

    client.on('close', () => {
      if (this.client === client) {
        this.registered = false;
        this.connectedAt = null;
      }
    });
    client.on('error', (err) => {
      this.logger?.warn('Lightroom session socket error', { error: err?.message });
    });

    let endpoint;
    try {
      endpoint = await client.connect(this.config.host, port, this.config.timeouts.connectMs);
    } catch (err) {
      this.client = null;
      this.registered = false;
      this.lastError = err instanceof LrMcpError ? err.toJSON() : { code: ERROR_CODES.CONTROLLER_UNAVAILABLE, message: err.message };
      throw err;
    }

    const storedGuid = loadClientGuid(this.config.identityFile);
    const registerParams = [this.config.controllerAppName, this.config.serverVersion];
    if (storedGuid) {
      registerParams.push(storedGuid);
    }

    let reply;
    try {
      reply = await client.send('register', registerParams, {
        includeNullObject: true,
        timeoutMs: this.config.timeouts.approvalMs,
      });
    } catch (err) {
      await this.disconnect('register failed');
      if (err instanceof LrMcpError && err.code === ERROR_CODES.TIMEOUT) {
        const pendingErr = new LrMcpError(
          ERROR_CODES.PAIRING_PENDING,
          'Waiting for user approval in Adobe Lightroom. Click "Allow" in Lightroom\'s external controller dialog, then call lr_connect again.',
          { firstTimePairing: storedGuid === null, port }
        );
        this.lastError = pendingErr.toJSON();
        throw pendingErr;
      }
      this.lastError = err instanceof LrMcpError ? err.toJSON() : { code: ERROR_CODES.CONTROLLER_UNAVAILABLE, message: err.message };
      throw err;
    }

    if (!reply.success || !Array.isArray(reply.response) || reply.response.length < 2) {
      await this.disconnect('register denied');
      const deniedErr = new LrMcpError(
        ERROR_CODES.PAIRING_DENIED,
        'Adobe Lightroom denied controller registration. Re-run lr_connect and click "Allow" in Lightroom.',
        { firstTimePairing: storedGuid === null }
      );
      this.lastError = deniedErr.toJSON();
      throw deniedErr;
    }

    const returnedGuid = typeof reply.response[0] === 'string' ? reply.response[0].trim() : null;
    const version = reply.response[1] !== undefined && reply.response[1] !== null ? String(reply.response[1]) : null;

    if (returnedGuid && returnedGuid !== storedGuid) {
      saveClientGuid(this.config.identityFile, returnedGuid);
    }

    this.registered = true;
    this.lightroomVersion = version;
    this.connectedPort = port;
    this.connectedEndpoint = endpoint;
    this.connectedAt = new Date().toISOString();
    this.lastError = null;

    this.logger?.info('Registered with Adobe Lightroom Controller API', {
      port,
      lightroomVersion: version,
      reusedIdentity: Boolean(storedGuid && returnedGuid === storedGuid),
    });

    // NEVER return returnedGuid to callers.
    return {
      connected: true,
      reusedConnection: false,
      port,
      endpoint,
      lightroomVersion: version,
      pairingReused: Boolean(storedGuid),
    };
  }

  async disconnect(reason = 'user requested') {
    const client = this.client;
    this.client = null;
    this.registered = false;
    this.connectedAt = null;
    if (client) {
      await client.disconnect(reason);
    }
    return { disconnected: true };
  }

  async call(message, params = [], options = {}) {
    if (this.permissionManager) {
      this.permissionManager.assertCommandAllowed(message, { isWriteContext: Boolean(options.isWrite) });
    }

    if (!this.isConnected) {
      if (options.autoConnect !== false) {
        await this.connect();
      } else {
        throw new LrMcpError(
          ERROR_CODES.CONTROLLER_UNAVAILABLE,
          'Not connected to Adobe Lightroom. Call lr_connect first.'
        );
      }
    }

    try {
      return await this.client.send(message, params, {
        objectHandle: options.objectHandle ?? null,
        includeNullObject: options.includeNullObject ?? true,
        timeoutMs: options.timeoutMs ?? this.config.timeouts.requestMs,
      });
    } catch (err) {
      if (err instanceof LrMcpError && err.code === ERROR_CODES.CONTROLLER_UNAVAILABLE) {
        this.registered = false;
        this.connectedAt = null;
      }
      throw err;
    }
  }

  async callOk(message, params = [], options = {}) {
    const reply = await this.call(message, params, options);
    if (!reply.success) {
      throw new LrMcpError(
        ERROR_CODES.CONTROLLER_CALL_FAILED,
        `Adobe Lightroom rejected command '${message}'.`,
        { message }
      );
    }
    return reply.response;
  }

  async tryScalar(message, params = [], timeoutMs = 3000) {
    try {
      const reply = await this.call(message, params, { timeoutMs });
      if (!reply.success || reply.response === undefined || reply.response === null) {
        return null;
      }
      const val = Array.isArray(reply.response) ? reply.response[0] : reply.response;
      if (val === undefined || val === null || val === 'null') return null;
      if (typeof val === 'object') {
        if (Array.isArray(val) && val.length === 0) return null;
        if (!Array.isArray(val) && Object.keys(val).length === 0) return null;
      }
      return val;
    } catch {
      return null;
    }
  }
}
