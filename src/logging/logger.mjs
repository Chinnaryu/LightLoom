const SENSITIVE_KEY_PATTERN = /(guid|token|secret|password|key|auth|credential|signature|hmac)/i;
const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

const LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

export function redactValue(value, keyHint = '', seen = new WeakSet()) {
  if (keyHint && SENSITIVE_KEY_PATTERN.test(keyHint)) {
    return '[REDACTED]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return value.replace(UUID_PATTERN, '[REDACTED_UUID]');
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactValue(value.message),
      code: value.code,
    };
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, '', seen));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = redactValue(v, k, seen);
  }
  return out;
}

export class RedactingLogger {
  constructor(options = {}) {
    this.level = LEVELS[options.level] ?? LEVELS.info;
    this.stream = options.stream ?? process.stderr;
    this.component = options.component ?? 'lightroom-mcp';
  }

  log(levelName, message, meta = undefined) {
    const levelValue = LEVELS[levelName] ?? LEVELS.info;
    if (levelValue < this.level) return;

    const entry = {
      ts: new Date().toISOString(),
      level: levelName,
      component: this.component,
      message: redactValue(String(message)),
    };
    if (meta !== undefined) {
      entry.meta = redactValue(meta);
    }
    try {
      // Never write logs to stdout; stdout is reserved strictly for MCP JSON-RPC.
      this.stream.write(`${JSON.stringify(entry)}\n`);
    } catch {
      // Ignore broken stderr pipe.
    }
  }

  debug(message, meta) {
    this.log('debug', message, meta);
  }
  info(message, meta) {
    this.log('info', message, meta);
  }
  warn(message, meta) {
    this.log('warn', message, meta);
  }
  error(message, meta) {
    this.log('error', message, meta);
  }
}
