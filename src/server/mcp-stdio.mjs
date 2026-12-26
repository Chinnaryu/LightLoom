import readline from 'node:readline';
import { TOOL_DEFINITIONS } from '../tools/tool-definitions.mjs';
import { ERROR_CODES, LrMcpError } from '../validation/schemas.mjs';

const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

export class McpStdioServer {
  constructor({ config, handlers, logger, input = process.stdin, output = process.stdout, onClose = null }) {
    this.config = config;
    this.handlers = handlers;
    this.logger = logger;
    this.input = input;
    this.output = output;
    this.onClose = onClose;
    this.initialized = false;
    this.rl = null;
  }

  start() {
    this.rl = readline.createInterface({
      input: this.input,
      crlfDelay: Infinity,
    });

    this.rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      this._handleLine(trimmed).catch((err) => {
        this.logger?.error('Unhandled MCP line error', { error: err.message });
      });
    });

    this.rl.on('close', () => {
      this.logger?.info('MCP STDIO input stream closed');
      if (this.onClose) {
        Promise.resolve(this.onClose()).catch(() => {});
      }
    });
  }

  stop() {
    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
  }

  writeMessage(msg) {
    this.output.write(`${JSON.stringify(msg)}\n`);
  }

  writeResult(id, result) {
    this.writeMessage({
      jsonrpc: '2.0',
      id,
      result,
    });
  }

  writeError(id, code, message, data = undefined) {
    this.writeMessage({
      jsonrpc: '2.0',
      id,
      error: {
        code,
        message,
        ...(data !== undefined ? { data } : {}),
      },
    });
  }

  async _handleLine(line) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      this.writeError(null, -32700, 'Parse error: invalid JSON');
      return;
    }

    if (!request || typeof request !== 'object' || Array.isArray(request) || request.jsonrpc !== '2.0') {
      this.writeError(request?.id ?? null, -32600, 'Invalid Request: expected JSON-RPC 2.0 object');
      return;
    }

    const { id, method, params } = request;
    const isNotification = id === undefined;

    if (typeof method !== 'string') {
      if (!isNotification) {
        this.writeError(id, -32600, 'Invalid Request: method must be a string');
      }
      return;
    }

    // Handle notifications (no response sent)
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      if (method === 'notifications/initialized') {
        this.initialized = true;
      }
      return;
    }

    try {
      switch (method) {
        case 'initialize': {
          const requestedVersion = params?.protocolVersion;
          const negotiatedVersion =
            typeof requestedVersion === 'string' && SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
              ? requestedVersion
              : DEFAULT_PROTOCOL_VERSION;

          this.writeResult(id, {
            protocolVersion: negotiatedVersion,
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: {
              name: this.config.serverName,
              version: this.config.serverVersion,
            },
            instructions:
              'Adobe Lightroom (Cloud Desktop) MCP server. Default mode is read-only. Never assume unsupported metadata/EXIF fields. For edits, call lr_preview_edit_plan first and obtain real human user approval before lr_apply_edit_plan.',
          });
          return;
        }

        case 'ping': {
          this.writeResult(id, {});
          return;
        }

        case 'tools/list': {
          this.writeResult(id, {
            tools: TOOL_DEFINITIONS,
          });
          return;
        }

        case 'tools/call': {
          const toolName = params?.name;
          const toolArgs = params?.arguments ?? {};
          if (typeof toolName !== 'string' || !toolName) {
            this.writeError(id, -32602, 'Invalid params: tool name is required');
            return;
          }

          try {
            const payload = await this.handlers.dispatch(toolName, toolArgs);
            this.writeResult(id, {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(payload, null, 2),
                },
              ],
              structuredContent: payload,
              isError: false,
            });
          } catch (toolErr) {
            const errPayload =
              toolErr instanceof LrMcpError
                ? toolErr.toJSON()
                : {
                    ok: false,
                    code: ERROR_CODES.CONTROLLER_CALL_FAILED,
                    message: toolErr?.message || 'Unexpected tool execution error',
                  };

            this.logger?.warn('Tool returned error', { toolName, code: errPayload.code });

            this.writeResult(id, {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(errPayload, null, 2),
                },
              ],
              structuredContent: errPayload,
              isError: true,
            });
          }
          return;
        }

        case 'resources/list': {
          this.writeResult(id, { resources: [] });
          return;
        }

        case 'prompts/list': {
          this.writeResult(id, { prompts: [] });
          return;
        }

        default: {
          if (!isNotification) {
            this.writeError(id, -32601, `Method not found: ${method}`);
          }
        }
      }
    } catch (err) {
      if (!isNotification) {
        this.writeError(id, -32603, err?.message || 'Internal error');
      }
    }
  }
}
