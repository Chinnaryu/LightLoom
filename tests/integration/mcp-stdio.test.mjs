import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockLightroomServer } from '../helpers/mock-lr-server.mjs';

const SERVER_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'server.mjs');

class StdioMcpTestClient {
  constructor(child) {
    this.child = child;
    this.nextId = 1;
    this.pending = new Map();
    this.stderrChunks = [];

    child.stderr.on('data', (chunk) => {
      this.stderrChunks.push(chunk.toString('utf8'));
    });

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        resolve(msg);
      }
    });
  }

  request(method, params = undefined) {
    const id = this.nextId++;
    const payload = { jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for MCP response to ${method}`));
      }, 5000);
      this.pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
      this.child.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }

  notify(method, params = undefined) {
    const payload = { jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) };
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  async close() {
    this.child.stdin.end();
    await new Promise((resolve) => this.child.once('close', resolve));
  }
}

test('End-to-end MCP STDIO protocol: initialize, tools/list, tool calls, read-only block, and stderr redaction', async () => {
  const mock = new MockLightroomServer({ issuedGuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' });
  const port = await mock.start();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-mcp-stdio-'));
  const connFile = path.join(tmpDir, 'connections.json');
  fs.writeFileSync(connFile, JSON.stringify({ port }));

  const child = spawn(process.execPath, [SERVER_PATH], {
    env: {
      ...process.env,
      HOME: tmpDir,
      LIGHTROOM_MCP_STATE_DIR: path.join(tmpDir, 'state'),
      LIGHTROOM_CONNECTIONS_FILE: connFile,
      LIGHTROOM_MCP_LOG_LEVEL: 'debug',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const client = new StdioMcpTestClient(child);

  try {
    const init = await client.request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'test-harness', version: '1.0.0' },
    });
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.equal(init.result.serverInfo.name, 'lightroom-controller-mcp');

    client.notify('notifications/initialized');

    const ping = await client.request('ping');
    assert.deepEqual(ping.result, {});

    const list = await client.request('tools/list');
    const names = list.result.tools.map((t) => t.name);
    assert.equal(names.length, 26);
    assert.ok(names.includes('lr_status'));
    assert.ok(names.includes('lr_connect'));
    assert.ok(names.includes('lr_disconnect'));
    assert.ok(names.includes('lr_get_version'));
    assert.ok(names.includes('lr_list_parameters'));
    assert.ok(names.includes('lr_get_values'));
    assert.ok(names.includes('lr_set_values'));
    assert.ok(names.includes('lr_quick_action'));
    assert.ok(names.includes('lr_presets_and_profiles'));
    assert.ok(names.includes('lr_masking'));
    assert.ok(names.includes('lr_crop_and_geometry'));
    assert.ok(names.includes('lr_remove_and_heal'));
    assert.ok(names.includes('lr_rate_and_organize'));
    assert.ok(names.includes('lr_view_and_tool'));
    assert.ok(names.includes('lr_cursor_focus'));
    assert.ok(names.includes('lr_chat_post'));
    assert.ok(names.includes('lr_chat_read'));
    // Verify generic/unsafe tools are NOT exposed
    assert.equal(names.includes('lr_call'), false);
    assert.equal(names.includes('lr_delete_photo'), false);
    assert.equal(names.includes('lr_export'), false);

    // Every tool must have a valid JSON object inputSchema
    for (const t of list.result.tools) {
      assert.equal(t.inputSchema.type, 'object');
      assert.equal(t.inputSchema.additionalProperties, false);
    }

    // Call lr_status -> default read-only
    const statusRes = await client.request('tools/call', { name: 'lr_status', arguments: {} });
    assert.equal(statusRes.result.isError, false);
    const statusData = JSON.parse(statusRes.result.content[0].text);
    assert.equal(statusData.server.mode, 'read-only');
    assert.equal(statusData.server.readOnly, true);

    // Connect & read values
    const connRes = await client.request('tools/call', { name: 'lr_connect', arguments: {} });
    assert.equal(connRes.result.isError, false);

    const previewRes = await client.request('tools/call', {
      name: 'lr_preview_edit_plan',
      arguments: {
        expectedPhotoLabel: 'TestCopy',
        adjustments: { Exposure2012: 0.5 },
      },
    });
    assert.equal(previewRes.result.isError, false);
    const previewData = JSON.parse(previewRes.result.content[0].text);
    assert.equal(previewData.canApplyNow, false);

    // Attempting to apply in default read-only mode MUST fail
    const applyRes = await client.request('tools/call', {
      name: 'lr_apply_edit_plan',
      arguments: {
        planId: previewData.plan.planId,
        planHash: previewData.plan.planHash,
      },
    });
    assert.equal(applyRes.result.isError, true);
    const applyErr = JSON.parse(applyRes.result.content[0].text);
    assert.equal(applyErr.code, 'READ_ONLY_MODE');

    // Verify client GUID NEVER leaked to stderr or stdout responses
    const allLogs = client.stderrChunks.join('');
    assert.equal(allLogs.includes('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'), false);
    assert.equal(connRes.result.content[0].text.includes('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'), false);
  } finally {
    await client.close();
    await mock.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
