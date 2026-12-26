import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Keep stdout exclusive to MCP. Never bring Lightroom forward on a background start.
export function startRoom(config) {
  if (process.platform !== 'darwin' || !config.studioEnabled ||
      config.stateDir !== join(homedir(), '.config', 'lightroom-controller-mcp') ||
      config.studioHubPort !== 7690 || config.studioUdpPort !== 7691) return;
  const bundle = join(homedir(), 'Applications', 'LightLoom.app');
  if (!existsSync(join(bundle, 'Contents', 'MacOS', 'LightLoom'))) return;
  execFile('/usr/bin/pgrep', ['-x', '-u', String(process.getuid()), 'LightLoom'], {timeout: 2000},
    (err) => {
      if (err?.code !== 1) return;
      execFile('/usr/bin/open', ['-g', bundle, '--args', '--mcp-background'], {timeout: 6000},
        (error) => { if (error) process.stderr.write('LightLoom background launch failed.\n'); });
    });
}
