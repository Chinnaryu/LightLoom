#!/usr/bin/env node
// Compatibility path for existing Lightroom MCP registrations. The installed
// companion owns the production implementation; source imports stay local.
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const self = realpathSync(fileURLToPath(import.meta.url));
const cli = process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === self;
const local = new URL('./mcp-entry.mjs', import.meta.url);
const resources = join(homedir(), 'Applications', 'LightLoom.app', 'Contents', 'Resources');
const bundled = join(resources, 'server.mjs');

// Dedicated state directories are used by the development and mock-controller tests.
const installed =
  cli &&
  process.platform === 'darwin' &&
  !process.env.LIGHTROOM_MCP_STATE_DIR &&
  existsSync(bundled) &&
  realpathSync(bundled) !== self;
const entry = installed ? pathToFileURL(bundled) : local;
if (cli) process.argv[1] = fileURLToPath(entry);

// Keep the original stdio streams, process lifetime, agent and permission flags.
// No additional server subprocess is required.
export const { createRuntime } = await import(entry.href);
