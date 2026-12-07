import { spawn } from 'node:child_process';

export function openBrowser(url) {
  try {
    let cmd; let args;
    if (process.platform === 'win32') { cmd = 'cmd'; args = ['/c', 'start', '""', url]; }
    else if (process.platform === 'darwin') { cmd = 'open'; args = [url]; }
    else { cmd = 'xdg-open'; args = [url]; }
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: process.platform === 'win32' });
    child.on('error', () => {});
    child.unref();
  } catch { /* best effort */ }
}
