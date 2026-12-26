import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const INSTALL_SH = path.join(PROJECT_DIR, 'scripts', 'install.sh');
const UNINSTALL_SH = path.join(PROJECT_DIR, 'scripts', 'uninstall.sh');
const DOCTOR_SH = path.join(PROJECT_DIR, 'scripts', 'doctor.sh');

test('Compatibility: install.sh and uninstall.sh update all 6 client configs without touching other MCP servers', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-mcp-compat-'));
  try {
    // Seed realistic pre-existing configs with unrelated MCP servers
    fs.mkdirSync(path.join(fakeHome, '.codex'), { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, '.codex', 'config.toml'),
      [
        '[mcp_servers.blender]',
        'command = "/opt/homebrew/bin/uvx"',
        'args = ["mcp-for-blender"]',
        '',
        '[projects."/tmp/demo"]',
        'trust_level = "trusted"',
        '',
      ].join('\n')
    );

    fs.writeFileSync(
      path.join(fakeHome, '.claude.json'),
      JSON.stringify({ mcpServers: { hermes: { type: 'stdio', command: '/usr/local/bin/hermes', args: ['mcp'] } } }, null, 2)
    );

    const claudeDesktopDir = path.join(fakeHome, 'Library', 'Application Support', 'Claude');
    fs.mkdirSync(claudeDesktopDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeDesktopDir, 'claude_desktop_config.json'),
      JSON.stringify({ preferences: { theme: 'dark' }, mcpServers: { existingTool: { command: 'echo', args: ['hi'] } } }, null, 2)
    );

    const geminiConfigDir = path.join(fakeHome, '.gemini', 'config');
    fs.mkdirSync(geminiConfigDir, { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, '.gemini', 'settings.json'),
      JSON.stringify({ mcpServers: { 'premiere-pro': { command: 'premiere-pro-mcp' } } }, null, 2)
    );
    fs.writeFileSync(
      path.join(geminiConfigDir, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { 'davinci-resolve': { command: 'python3', args: ['server.py'] } } }, null, 2)
    );

    // 1. Dry-run must not modify files
    const dryOut = execFileSync('bash', [INSTALL_SH, '--dry-run', '--home', fakeHome], { encoding: 'utf8' });
    assert.ok(dryOut.includes('would-add'));

    // 2. Real install on fakeHome
    execFileSync('bash', [INSTALL_SH, '--yes', '--home', fakeHome], { encoding: 'utf8' });

    const codexToml = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8');
    assert.ok(codexToml.includes('[mcp_servers.blender]'));
    assert.ok(codexToml.includes('[mcp_servers.lightroom-controller]'));
    assert.ok(codexToml.includes('[projects."/tmp/demo"]'));

    const claudeJson = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude.json'), 'utf8'));
    assert.ok(claudeJson.mcpServers.hermes);
    assert.ok(claudeJson.mcpServers['lightroom-controller']);

    const claudeDesktop = JSON.parse(fs.readFileSync(path.join(claudeDesktopDir, 'claude_desktop_config.json'), 'utf8'));
    assert.equal(claudeDesktop.preferences.theme, 'dark');
    assert.ok(claudeDesktop.mcpServers.existingTool);
    assert.ok(claudeDesktop.mcpServers['lightroom-controller']);

    const geminiJson = JSON.parse(fs.readFileSync(path.join(fakeHome, '.gemini', 'settings.json'), 'utf8'));
    assert.ok(geminiJson.mcpServers['premiere-pro']);
    assert.ok(geminiJson.mcpServers['lightroom-controller']);

    const agyJson = JSON.parse(fs.readFileSync(path.join(geminiConfigDir, 'mcp_config.json'), 'utf8'));
    assert.ok(agyJson.mcpServers['davinci-resolve']);
    assert.ok(agyJson.mcpServers['lightroom-controller']);

    // Verify backups were created
    assert.ok(fs.readdirSync(path.join(fakeHome, '.codex')).some((f) => f.includes('.bak-lightroom-mcp-')));

    // 3. Uninstall must remove ONLY lightroom-controller and keep all other servers intact
    execFileSync('bash', [UNINSTALL_SH, '--yes', '--home', fakeHome], { encoding: 'utf8' });

    const codexAfter = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8');
    assert.ok(codexAfter.includes('[mcp_servers.blender]'));
    assert.equal(codexAfter.includes('[mcp_servers.lightroom-controller]'), false);

    const claudeAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude.json'), 'utf8'));
    assert.ok(claudeAfter.mcpServers.hermes);
    assert.equal(claudeAfter.mcpServers['lightroom-controller'], undefined);

    const desktopAfter = JSON.parse(fs.readFileSync(path.join(claudeDesktopDir, 'claude_desktop_config.json'), 'utf8'));
    assert.ok(desktopAfter.mcpServers.existingTool);
    assert.equal(desktopAfter.mcpServers['lightroom-controller'], undefined);

    const geminiAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, '.gemini', 'settings.json'), 'utf8'));
    assert.ok(geminiAfter.mcpServers['premiere-pro']);
    assert.equal(geminiAfter.mcpServers['lightroom-controller'], undefined);

    const agyAfter = JSON.parse(fs.readFileSync(path.join(geminiConfigDir, 'mcp_config.json'), 'utf8'));
    assert.ok(agyAfter.mcpServers['davinci-resolve']);
    assert.equal(agyAfter.mcpServers['lightroom-controller'], undefined);

    // 4. Doctor smoke check passes
    const doctorOut = execFileSync('bash', [DOCTOR_SH], {
      encoding: 'utf8',
      env: { ...process.env, LIGHTROOM_MCP_DOCTOR_HOME: fakeHome },
    });
    assert.ok(doctorOut.includes('MCP STDIO initialize + tools/list passed'));
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('Registration handles Unicode paths and detects moved servers without printing settings', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-check-'));
  try {
    const root = path.join(home, '라이트룸 설치');
    const manager = path.join(root, 'scripts', 'manage-client-configs.mjs');
    fs.mkdirSync(path.dirname(manager), { recursive: true });
    fs.copyFileSync(path.join(PROJECT_DIR, 'scripts', 'manage-client-configs.mjs'), manager);
    const server = path.join(root, 'server.mjs');
    fs.writeFileSync(server, '');
    const run = (action) => execFileSync(process.execPath, [manager, action, '--home', home], {
      encoding: 'utf8', stdio: 'pipe',
    });
    run('install');
    const report = JSON.parse(run('check'));
    assert.equal(Object.keys(report).length, 5);
    for (const item of Object.values(report)) assert.deepEqual(item, { registered: true, serverExists: true });
    fs.renameSync(server, server + '.moved');
    assert.throws(() => run('check'), (err) => err.status === 2 && /codex/.test(err.stderr) && /claudeCode/.test(err.stderr));
    assert.equal(JSON.parse(run('status')).antigravity.serverExists, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
