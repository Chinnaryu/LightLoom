import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test(
  'Registered path can start the app-only MCP without checkout dependencies',
  {
    skip: process.platform !== 'darwin',
  },
  () => {
    const home = mkdtempSync(join(tmpdir(), 'lightloom-forwarder-'));
    const bundle = join(home, 'Applications', 'LightLoom.app', 'Contents', 'Resources');
    mkdirSync(bundle, { recursive: true });
    const shim = join(home, 'server.mjs');
    copyFileSync(new URL('../../server.mjs', import.meta.url), shim);
    const entry = join(bundle, 'server.mjs');
    writeFileSync(entry, 'console.log(JSON.stringify(process.argv.slice(1)))');
    for (const id of ['codex', 'claude', 'antigravity']) {
      const args = ['--read-only', '--agent', id];
      const result = execFileSync(process.execPath, [shim, ...args], {
        cwd: tmpdir(),
        env: { HOME: home },
        encoding: 'utf8',
      });
      assert.deepEqual(JSON.parse(result), [entry, ...args]);
    }
  },
);
test('An uninstalled checkout and isolated state can still run local MCP', () => {
  const home = mkdtempSync(join(tmpdir(), 'lightloom-checkout-'));
  for (const env of [{ HOME: home }, { ...process.env, LIGHTROOM_MCP_STATE_DIR: join(home, 'test-state') }]) {
    const result = execFileSync(
      process.execPath,
      [new URL('../../server.mjs', import.meta.url).pathname, '--version'],
      { env, encoding: 'utf8' },
    );
    assert.match(result, /lightroom-controller-mcp v/);
  }
});
