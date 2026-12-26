import dgram from 'node:dgram';
import { getAgentProfile, resolveActionTarget, resolveParameterTarget } from './control-map.mjs';

/**
 * Ultra-low-latency telemetry emitter from any MCP server process
 * (Codex, Claude Code, Gemini, Antigravity) to:
 *   1. Native Swift 120Hz Cursor Overlay via local UDP (127.0.0.1:7691) -> <0.5ms latency, zero blocking!
 *   2. Studio Hub HTTP server (127.0.0.1:7690) -> updates shared Group AI Chatroom & live activity feed!
 */
export class StudioTelemetryClient {
  constructor(config, options = {}) {
    this.config = config;
    this.agent = getAgentProfile(options.agentId ?? config.agentId);
    this.udpPort = options.udpPort ?? config.studioUdpPort ?? 7691;
    this.hubPort = options.hubPort ?? config.studioHubPort ?? 7690;
    this.enabled = options.enabled ?? config.studioEnabled !== false;
    this.udpSocket = null;

    if (this.enabled) {
      try {
        this.udpSocket = dgram.createSocket('udp4');
        this.udpSocket.unref(); // never keep MCP server process alive on exit
        this.udpSocket.on('error', () => {
          // silently ignore if overlay isn't running
        });
      } catch {
        this.udpSocket = null;
      }
    }
  }

  close() {
    if (this.udpSocket) {
      try {
        this.udpSocket.close();
      } catch {
        // ignore
      }
      this.udpSocket = null;
    }
  }

  emitCursor({ x, y, label, action = 'focus', detail = '', pulse = false, section = '' }) {
    if (!this.enabled) return;
    const payload = {
      type: 'cursor',
      ts: Date.now(),
      agentId: this.agent.id,
      agentName: this.agent.name,
      color: this.agent.color,
      accent: this.agent.accent,
      x: Math.max(0.01, Math.min(0.99, Number(x) || 0.5)),
      y: Math.max(0.01, Math.min(0.99, Number(y) || 0.5)),
      label: String(label || this.agent.name).slice(0, 80),
      detail: String(detail || '').slice(0, 80),
      section: String(section || '').slice(0, 40),
      action,
      pulse: Boolean(pulse),
    };

    // 1. Sub-millisecond UDP datagram directly to native Swift overlay
    if (this.udpSocket) {
      try {
        const buf = Buffer.from(JSON.stringify(payload), 'utf8');
        this.udpSocket.send(buf, this.udpPort, '127.0.0.1');
      } catch {
        // ignore
      }
    }

    // 2. Non-blocking mirror to Studio Hub (for web chatroom activity strip)
    this._postHub('/api/cursor', payload);
  }

  emitParameterTouch(parameterId, { before = null, after = null, range = null, mode = 'edit' } = {}) {
    const valForTrack = after !== null ? after : before;
    const target = resolveParameterTarget(parameterId, valForTrack, range);
    const detail =
      before !== null && after !== null
        ? `${before} → ${after}`
        : after !== null
          ? `${after}`
          : before !== null
            ? `${before}`
            : '';

    this.emitCursor({
      x: target.x,
      y: target.y,
      label: parameterId,
      detail,
      section: target.section,
      action: mode,
      pulse: mode === 'edit',
    });
  }

  emitActionTouch(actionKey, label, detail = '', pulse = true) {
    const target = resolveActionTarget(actionKey);
    this.emitCursor({
      x: target.x,
      y: target.y,
      label,
      detail,
      section: target.section,
      action: 'action',
      pulse,
    });
  }

  async postChatMessage(text, { kind = 'agent', metadata = null } = {}) {
    if (!this.enabled) return { ok: false, skipped: true };
    const body = {
      agentId: this.agent.id,
      agentName: this.agent.name,
      color: this.agent.color,
      kind,
      text: String(text || '').slice(0, 4000),
      metadata,
    };
    return await this._postHubAwait('/api/chat', body);
  }

  async readChatMessages(limit = 30) {
    if (!this.enabled) return { ok: false, messages: [] };
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`http://127.0.0.1:${this.hubPort}/api/chat?limit=${encodeURIComponent(limit)}`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return { ok: false, messages: [] };
      return await res.json();
    } catch {
      return {
        ok: false,
        hubRunning: false,
        messages: [],
        note: 'LightLoom (127.0.0.1:7690) is not running. Open LightLoom.app or run npm run studio:start.',
      };
    }
  }

  _postHub(pathname, body) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 400);
      fetch(`http://127.0.0.1:${this.hubPort}${pathname}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
        .catch(() => {})
        .finally(() => clearTimeout(timer));
    } catch {
      // ignore if hub is offline
    }
  }

  async _postHubAwait(pathname, body) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`http://127.0.0.1:${this.hubPort}${pathname}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return { ok: false, status: res.status };
      return await res.json();
    } catch {
      return {
        ok: false,
        hubRunning: false,
        note: 'LightLoom (127.0.0.1:7690) is not running. Open LightLoom.app or run npm run studio:start.',
      };
    }
  }
}
