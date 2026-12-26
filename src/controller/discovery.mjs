import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DEFAULT_LIGHTROOM_PORT } from '../config/defaults.mjs';

const EXTERNAL_CONTROLLER_PATTERNS = [
  { name: 'TourBox Console', pattern: /TourBox/i },
  { name: 'Loupedeck', pattern: /Loupedeck|LogiPluginService/i },
];

export function readConnectionsFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return { exists: false, port: null, error: null, path: filePath };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const port = parsed?.port;
    if (Number.isInteger(port) && port > 0 && port < 65536) {
      return { exists: true, port, error: null, path: filePath };
    }
    return { exists: true, port: null, error: 'connections.json does not contain a valid integer port', path: filePath };
  } catch (err) {
    return { exists: true, port: null, error: err.message, path: filePath };
  }
}

export function inspectMacLightroomInstallation(config) {
  const appPath = config.lightroomAppPath;
  const installed = fs.existsSync(appPath);
  let bundleVersion = null;
  let bundleId = null;

  if (installed && process.platform === 'darwin') {
    const plistPath = `${appPath}/Contents/Info.plist`;
    try {
      bundleVersion = execFileSync('defaults', ['read', plistPath, 'CFBundleShortVersionString'], {
        encoding: 'utf8',
        timeout: 2000,
      }).trim();
    } catch {
      bundleVersion = null;
    }
    try {
      bundleId = execFileSync('defaults', ['read', plistPath, 'CFBundleIdentifier'], {
        encoding: 'utf8',
        timeout: 2000,
      }).trim();
    } catch {
      bundleId = null;
    }
  }

  let externalControllersEnabled = null;
  if (process.platform === 'darwin') {
    try {
      const val = execFileSync('defaults', ['read', config.lightroomBundleId, 'ExternalControllers_enabled'], {
        encoding: 'utf8',
        timeout: 2000,
      }).trim();
      externalControllersEnabled = val === '1' || val.toLowerCase() === 'true';
    } catch {
      externalControllersEnabled = null;
    }
  }

  const pids = findLightroomPids();
  const connectionInfo = readConnectionsFile(config.connectionsFile);

  return {
    installed,
    appPath,
    bundleId,
    bundleVersion,
    running: pids.length > 0,
    pids,
    externalControllersEnabled,
    connectionsFile: connectionInfo,
    resolvedPort: config.explicitPort ?? connectionInfo.port ?? DEFAULT_LIGHTROOM_PORT,
    portSource: config.explicitPort
      ? 'env'
      : connectionInfo.port
        ? 'connections.json'
        : 'default-fallback',
  };
}

export function findLightroomPids() {
  if (process.platform !== 'darwin') return [];
  try {
    const out = execFileSync('pgrep', ['-f', 'Adobe Lightroom.app/Contents/MacOS/Adobe Lightroom'], {
      encoding: 'utf8',
      timeout: 2000,
    });
    return out
      .split('\n')
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}

export function detectRunningExternalControllers() {
  if (process.platform !== 'darwin') return [];
  try {
    const out = execFileSync('ps', ['-axo', 'comm='], {
      encoding: 'utf8',
      timeout: 2000,
    });
    const found = new Set();
    for (const line of out.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      for (const item of EXTERNAL_CONTROLLER_PATTERNS) {
        if (item.pattern.test(trimmed)) {
          found.add(item.name);
        }
      }
    }
    return [...found];
  } catch {
    return [];
  }
}
