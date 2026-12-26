#!/usr/bin/env node
/**
 * Safe, surgical MCP client configuration manager for:
 *  - Codex CLI & Codex Desktop (~/.codex/config.toml)
 *  - Claude Code CLI (~/.claude.json)
 *  - Claude Desktop (~/Library/Application Support/Claude/claude_desktop_config.json)
 *  - Antigravity CLI (agy) & Antigravity Desktop (~/.gemini/config/mcp_config.json)
 *
 * Guarantees:
 *  - Creates a timestamped backup before any write
 *  - Never deletes or overwrites other MCP servers
 *  - Atomic temp-file + rename writes
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SERVER_KEY = 'lightroom-controller';

export function getClientConfigPaths(homeDir = os.homedir()) {
  return {
    codex: path.join(homeDir, '.codex', 'config.toml'),
    claudeCode: path.join(homeDir, '.claude.json'),
    claudeDesktop: path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
    gemini: path.join(homeDir, '.gemini', 'settings.json'),
    antigravity: path.join(homeDir, '.gemini', 'config', 'mcp_config.json'),
  };
}

function timestampTag() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function atomicWrite(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const mode = fs.existsSync(filePath) ? fs.statSync(filePath).mode & 0o777 : 0o600;
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode });
  fs.renameSync(tmpPath, filePath);
}

function backupFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const backupPath = `${filePath}.bak-lightroom-mcp-${timestampTag()}`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

// --- JSON config handlers (Claude Code, Claude Desktop, Antigravity) ---

export function inspectJsonServer(filePath, serverKey = SERVER_KEY) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, registered: false, entry: null };
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const entry = parsed?.mcpServers?.[serverKey] ?? null;
  return { exists: true, registered: Boolean(entry), entry };
}

export function upsertJsonServer(filePath, entry, { dryRun = false, serverKey = SERVER_KEY } = {}) {
  let parsed = {};
  if (fs.existsSync(filePath)) {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid JSON object in ${filePath}`);
  }
  if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object' || Array.isArray(parsed.mcpServers)) {
    parsed.mcpServers = {};
  }
  const hadExisting = Object.prototype.hasOwnProperty.call(parsed.mcpServers, serverKey);
  parsed.mcpServers[serverKey] = entry;

  if (dryRun) {
    return { filePath, action: hadExisting ? 'would-update' : 'would-add', backupPath: null };
  }
  const backupPath = backupFile(filePath);
  atomicWrite(filePath, `${JSON.stringify(parsed, null, 2)}\n`);
  return { filePath, action: hadExisting ? 'updated' : 'added', backupPath };
}

export function removeJsonServer(filePath, { dryRun = false, serverKey = SERVER_KEY } = {}) {
  if (!fs.existsSync(filePath)) {
    return { filePath, action: 'skipped-missing', backupPath: null };
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!parsed?.mcpServers || !Object.prototype.hasOwnProperty.call(parsed.mcpServers, serverKey)) {
    return { filePath, action: 'skipped-not-registered', backupPath: null };
  }
  delete parsed.mcpServers[serverKey];
  if (dryRun) {
    return { filePath, action: 'would-remove', backupPath: null };
  }
  const backupPath = backupFile(filePath);
  atomicWrite(filePath, `${JSON.stringify(parsed, null, 2)}\n`);
  return { filePath, action: 'removed', backupPath };
}

// --- TOML surgical section handler (Codex CLI & Desktop ~/.codex/config.toml) ---

function escapeTomlString(str) {
  return `"${String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function buildCodexTomlSection(command, args, serverKey = SERVER_KEY) {
  const argsList = args.map((a) => escapeTomlString(a)).join(', ');
  return [
    `[mcp_servers.${serverKey}]`,
    `command = ${escapeTomlString(command)}`,
    `args = [${argsList}]`,
  ].join('\n');
}

function findTomlSectionBounds(lines, sectionPrefix) {
  // Matches [mcp_servers.lightroom-controller] and any sub-table like [mcp_servers.lightroom-controller.env]
  const exactRegex = new RegExp(`^\\s*\\[${sectionPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.[A-Za-z0-9_"-]+)?\\]\\s*$`);
  const anyTableRegex = /^\s*\[.+?\]\s*$/;

  const ranges = [];
  let i = 0;
  while (i < lines.length) {
    if (exactRegex.test(lines[i])) {
      const start = i;
      i += 1;
      while (i < lines.length && !anyTableRegex.test(lines[i])) {
        i += 1;
      }
      ranges.push([start, i]);
    } else {
      i += 1;
    }
  }
  return ranges;
}

export function inspectCodexToml(filePath, serverKey = SERVER_KEY) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, registered: false, snippet: null };
  }
  const lines = fs.readFileSync(filePath, 'utf8').split('\n');
  const ranges = findTomlSectionBounds(lines, `mcp_servers.${serverKey}`);
  if (ranges.length === 0) {
    return { exists: true, registered: false, snippet: null };
  }
  const snippet = ranges.map(([s, e]) => lines.slice(s, e).join('\n').trim()).join('\n');
  return { exists: true, registered: true, snippet };
}

export function upsertCodexToml(filePath, command, args, { dryRun = false, serverKey = SERVER_KEY } = {}) {
  const sectionBlock = buildCodexTomlSection(command, args, serverKey);
  if (!fs.existsSync(filePath)) {
    if (dryRun) {
      return { filePath, action: 'would-create-and-add', backupPath: null };
    }
    atomicWrite(filePath, `${sectionBlock}\n`);
    return { filePath, action: 'created-and-added', backupPath: null };
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split('\n');
  const ranges = findTomlSectionBounds(lines, `mcp_servers.${serverKey}`);
  const hadExisting = ranges.length > 0;

  let nextLines;
  if (hadExisting) {
    // Replace first matching section in place and drop any duplicate sub-sections
    nextLines = [];
    let cursor = 0;
    let inserted = false;
    for (const [start, end] of ranges) {
      nextLines.push(...lines.slice(cursor, start));
      if (!inserted) {
        nextLines.push(...sectionBlock.split('\n'), '');
        inserted = true;
      }
      cursor = end;
    }
    nextLines.push(...lines.slice(cursor));
  } else {
    nextLines = [...lines];
    if (nextLines.length > 0 && nextLines[nextLines.length - 1].trim() !== '') {
      nextLines.push('');
    }
    nextLines.push(...sectionBlock.split('\n'), '');
  }

  const nextContent = `${nextLines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
  if (dryRun) {
    return { filePath, action: hadExisting ? 'would-update' : 'would-add', backupPath: null };
  }
  const backupPath = backupFile(filePath);
  atomicWrite(filePath, nextContent);
  return { filePath, action: hadExisting ? 'updated' : 'added', backupPath };
}

export function removeCodexToml(filePath, { dryRun = false, serverKey = SERVER_KEY } = {}) {
  if (!fs.existsSync(filePath)) {
    return { filePath, action: 'skipped-missing', backupPath: null };
  }
  const lines = fs.readFileSync(filePath, 'utf8').split('\n');
  const ranges = findTomlSectionBounds(lines, `mcp_servers.${serverKey}`);
  if (ranges.length === 0) {
    return { filePath, action: 'skipped-not-registered', backupPath: null };
  }

  const nextLines = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    nextLines.push(...lines.slice(cursor, start));
    cursor = end;
  }
  nextLines.push(...lines.slice(cursor));

  const nextContent = `${nextLines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
  if (dryRun) {
    return { filePath, action: 'would-remove', backupPath: null };
  }
  const backupPath = backupFile(filePath);
  atomicWrite(filePath, nextContent);
  return { filePath, action: 'removed', backupPath };
}

// --- CLI interface for install.sh / uninstall.sh / doctor.sh ---

function parseArgs(argv) {
  const opts = {
    action: argv[0] || 'status',
    home: os.homedir(),
    nodeBin: process.execPath,
    serverPath: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.mjs'),
    allowWrites: false,
    noDialog: false,
    dryRun: false,
    targets: ['codex', 'claudeCode', 'claudeDesktop', 'gemini', 'antigravity'],
  };

  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--home' && argv[i + 1]) opts.home = argv[++i];
    else if (a === '--node' && argv[i + 1]) opts.nodeBin = argv[++i];
    else if (a === '--server' && argv[i + 1]) opts.serverPath = argv[++i];
    else if (a === '--targets' && argv[i + 1]) opts.targets = argv[++i].split(',').filter(Boolean);
    else if (a === '--allow-writes') opts.allowWrites = true;
    else if (a === '--no-dialog') opts.noDialog = true;
    else if (a === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

function runCli() {
  const opts = parseArgs(process.argv.slice(2));
  const paths = getClientConfigPaths(opts.home);
  const argsFor = (agentId) => {
    const arr = [opts.serverPath];
    if (opts.allowWrites) arr.push('--allow-writes');
    if (opts.noDialog) arr.push('--no-dialog');
    if (agentId) arr.push('--agent', agentId);
    return arr;
  };

  if (opts.action === 'status' || opts.action === 'check') {
    const report = {
      codex: { path: paths.codex, ...inspectCodexToml(paths.codex) },
      claudeCode: { path: paths.claudeCode, ...inspectJsonServer(paths.claudeCode) },
      claudeDesktop: { path: paths.claudeDesktop, ...inspectJsonServer(paths.claudeDesktop) },
      gemini: { path: paths.gemini, ...inspectJsonServer(paths.gemini) },
      antigravity: { path: paths.antigravity, ...inspectJsonServer(paths.antigravity) },
    };
    for (const [client, config] of Object.entries(report)) {
      let server = config.entry?.args?.[0];
      if (config.snippet) {
        const match = config.snippet.match(/^\s*args\s*=\s*\[\s*("(?:[^"\\]|\\.)*")/m);
        if (match) {
          try { server = JSON.parse(match[1]); } catch { /* Custom TOML syntax */ }
        }
      }
      const absolute = typeof server === 'string' && path.isAbsolute(server);
      const serverExists = absolute ? !!fs.statSync(server, { throwIfNoEntry: false })?.isFile() : null;
      report[client] = { registered: config.registered, serverExists };
      if (opts.action === 'check' && config.registered && serverExists === false) {
        process.stderr.write(`Missing Lightroom MCP server for ${client}. Re-register from the current folder.\n`);
        process.exitCode = 2;
      }
    }
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const results = {};

  if (opts.action === 'install') {
    for (const target of opts.targets) {
      if (target === 'codex') {
        results.codex = upsertCodexToml(paths.codex, opts.nodeBin, argsFor('codex'), { dryRun: opts.dryRun });
      } else if (target === 'claudeCode') {
        results.claudeCode = upsertJsonServer(
          paths.claudeCode,
          { type: 'stdio', command: opts.nodeBin, args: argsFor('claude'), env: {} },
          { dryRun: opts.dryRun }
        );
      } else if (target === 'claudeDesktop') {
        results.claudeDesktop = upsertJsonServer(
          paths.claudeDesktop,
          { command: opts.nodeBin, args: argsFor('claude') },
          { dryRun: opts.dryRun }
        );
      } else if (target === 'gemini') {
        results.gemini = upsertJsonServer(
          paths.gemini,
          { command: opts.nodeBin, args: argsFor('gemini') },
          { dryRun: opts.dryRun }
        );
      } else if (target === 'antigravity') {
        results.antigravity = upsertJsonServer(
          paths.antigravity,
          { command: opts.nodeBin, args: argsFor('antigravity'), disabled: false },
          { dryRun: opts.dryRun }
        );
      }
    }
    process.stdout.write(`${JSON.stringify({ ok: true, dryRun: opts.dryRun, results }, null, 2)}\n`);
    return;
  }

  if (opts.action === 'uninstall') {
    for (const target of opts.targets) {
      if (target === 'codex') {
        results.codex = removeCodexToml(paths.codex, { dryRun: opts.dryRun });
      } else if (target === 'claudeCode') {
        results.claudeCode = removeJsonServer(paths.claudeCode, { dryRun: opts.dryRun });
      } else if (target === 'claudeDesktop') {
        results.claudeDesktop = removeJsonServer(paths.claudeDesktop, { dryRun: opts.dryRun });
      } else if (target === 'gemini') {
        results.gemini = removeJsonServer(paths.gemini, { dryRun: opts.dryRun });
      } else if (target === 'antigravity') {
        results.antigravity = removeJsonServer(paths.antigravity, { dryRun: opts.dryRun });
      }
    }
    process.stdout.write(`${JSON.stringify({ ok: true, dryRun: opts.dryRun, results }, null, 2)}\n`);
    return;
  }

  throw new Error(`Unknown action: ${opts.action}`);
}

const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
const argvPath = process.argv[1] ? fs.realpathSync(process.argv[1]) : '';
if (selfPath === argvPath) {
  try {
    runCli();
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
}
