import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { assertLoopbackEndpoint, ERROR_CODES, LrMcpError } from '../validation/schemas.mjs';

const WS_OPEN = 1;

export class LightroomWebSocketClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.logger = options.logger ?? null;
    this.defaultConnectTimeoutMs = options.connectTimeoutMs ?? 5000;
    this.defaultRequestTimeoutMs = options.requestTimeoutMs ?? 10000;
    this.WebSocketImpl = options.WebSocketImpl ?? globalThis.WebSocket;
    this.ws = null;
    this.endpoint = null;
    this.pending = new Map();
    this.closedByServer = false;
  }

  get isConnected() {
    return this.ws !== null && this.ws.readyState === WS_OPEN;
  }

  async connect(host, port, timeoutMs = this.defaultConnectTimeoutMs) {
    const endpoint = assertLoopbackEndpoint(host, port);
    await this.disconnect('reconnecting');

    if (typeof this.WebSocketImpl !== 'function') {
      throw new LrMcpError(
        ERROR_CODES.CONTROLLER_UNAVAILABLE,
        'WebSocket implementation is unavailable in this Node.js runtime (Node.js >= 22 required).'
      );
    }

    this.closedByServer = false;
    this.endpoint = endpoint;

    await new Promise((resolve, reject) => {
      let settled = false;
      const ws = new this.WebSocketImpl(endpoint);
      this.ws = ws;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        this.ws = null;
        reject(
          new LrMcpError(
            ERROR_CODES.TIMEOUT,
            `Timed out connecting to Lightroom WebSocket at ${endpoint} after ${timeoutMs}ms.`,
            { endpoint, timeoutMs }
          )
        );
      }, timeoutMs);

      const onOpen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.logger?.info('WebSocket connected to Lightroom', { endpoint });
        resolve();
      };

      const onError = (event) => {
        if (this.ws !== ws && settled) return;
        const reason = event?.message || event?.error?.message || 'WebSocket connection error';
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (this.ws === ws) this.ws = null;
          reject(
            new LrMcpError(
              ERROR_CODES.CONTROLLER_UNAVAILABLE,
              `Failed to connect to Lightroom WebSocket at ${endpoint}: ${reason}`,
              { endpoint, reason }
            )
          );
          return;
        }
        this.logger?.warn('WebSocket error', { reason });
        if (this.listenerCount('error') > 0) {
          this.emit('error', new Error(reason));
        }
      };

      const onMessage = (event) => {
        if (this.ws !== ws) return;
        this._handleRawMessage(event.data);
      };

      const onClose = (event) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (this.ws === ws) this.ws = null;
          reject(
            new LrMcpError(
              ERROR_CODES.CONTROLLER_UNAVAILABLE,
              `Lightroom WebSocket closed during handshake (code ${event?.code ?? 'unknown'}).`,
              { endpoint, code: event?.code }
            )
          );
          return;
        }
        if (this.ws !== ws) return;
        this.ws = null;
        this._failAllPending(
          new LrMcpError(
            ERROR_CODES.CONTROLLER_UNAVAILABLE,
            'Lightroom Controller WebSocket connection closed.',
            { code: event?.code, closedByServer: this.closedByServer }
          )
        );
        this.logger?.info('WebSocket disconnected', { code: event?.code });
        this.emit('close', { code: event?.code, closedByServer: this.closedByServer });
      };

      ws.addEventListener('open', onOpen);
      ws.addEventListener('error', onError);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
    });

    return endpoint;
  }

  async send(message, params = [], { objectHandle = null, includeNullObject = true, timeoutMs } = {}) {
    if (!this.isConnected) {
      throw new LrMcpError(
        ERROR_CODES.CONTROLLER_UNAVAILABLE,
        'Not connected to Lightroom Controller WebSocket. Call lr_connect first.'
      );
    }

    const requestId = crypto.randomUUID();
    const payload = {
      requestId,
      message,
      params: Array.isArray(params) ? params : [],
    };
    if (objectHandle !== null) {
      payload.object = objectHandle;
    } else if (includeNullObject) {
      payload.object = null;
    }

    const effectiveTimeout = timeoutMs ?? this.defaultRequestTimeoutMs;

    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(
          new LrMcpError(
            ERROR_CODES.TIMEOUT,
            `Lightroom did not respond to '${message}' within ${effectiveTimeout}ms.`,
            { message, timeoutMs: effectiveTimeout }
          )
        );
      }, effectiveTimeout);

      this.pending.set(requestId, { resolve, reject, timer, message });

      try {
        this.ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(
          new LrMcpError(
            ERROR_CODES.CONTROLLER_UNAVAILABLE,
            `Failed to send '${message}' to Lightroom: ${err.message}`,
            { message }
          )
        );
      }
    });
  }

  async disconnect(reason = 'client disconnect') {
    const ws = this.ws;
    this.ws = null;
    this._failAllPending(
      new LrMcpError(ERROR_CODES.CONTROLLER_UNAVAILABLE, `Disconnected: ${reason}`)
    );
    if (!ws) return;
    try {
      if (ws.readyState === WS_OPEN) {
        ws.close(1000, reason);
      }
    } catch {
      // ignore close errors
    }
  }

  _handleRawMessage(rawData) {
    let text;
    if (typeof rawData === 'string') {
      text = rawData;
    } else if (rawData instanceof ArrayBuffer) {
      text = Buffer.from(rawData).toString('utf8');
    } else if (Buffer.isBuffer(rawData)) {
      text = rawData.toString('utf8');
    } else {
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.logger?.warn('Ignored malformed JSON from Lightroom WebSocket');
      return;
    }

    if (!parsed || typeof parsed !== 'object') {
      return;
    }

    if (parsed.message === 'close') {
      this.closedByServer = true;
      this.logger?.info('Lightroom requested WebSocket close');
      this.disconnect('closed by Lightroom');
      return;
    }

    const requestId = parsed.requestId;
    if (typeof requestId !== 'string' || !requestId) {
      this.emit('push', parsed);
      return;
    }

    const entry = this.pending.get(requestId);
    const reply = {
      requestId,
      success: Boolean(parsed.success),
      response: parsed.response,
    };

    if (entry) {
      clearTimeout(entry.timer);
      this.pending.delete(requestId);
      entry.resolve(reply);
    } else {
      // Subsequent responses for the same requestId (e.g., observer notifications)
      this.emit('push', reply);
    }
  }

  _failAllPending(error) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(error);
    }
  }
}
