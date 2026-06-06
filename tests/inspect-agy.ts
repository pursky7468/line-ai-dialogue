import * as pty from 'node-pty';
import { execSync } from 'child_process';

function resolveCmd(name: string): { cmd: string; wrap: boolean } {
  try {
    const lines = execSync(`where agy`, { encoding: 'utf8' })
      .trim().split('\n').map((l) => l.trim());
    const cmdPath = lines.find((l) => l.toLowerCase().endsWith('.cmd'));
    const exePath = lines.find((l) => l.toLowerCase().endsWith('.exe'));
    if (cmdPath) return { cmd: cmdPath, wrap: true };
    if (exePath) return { cmd: exePath, wrap: false };
    return { cmd: lines[0], wrap: true };
  } catch {
    return { cmd: 'C:\\Users\\User\\AppData\\Local\\agy\\bin\\agy.exe', wrap: false };
  }
}

const agy = resolveCmd('agy');
const spawnArgs = ['inspect'];

console.log(`Executing: ${agy.cmd} ${spawnArgs.join(' ')}`);

const proc = pty.spawn(agy.cmd, spawnArgs, {
  name: 'xterm-color',
  cols: 80,
  rows: 24,
  cwd: process.cwd(),
  env: process.env as Record<string, string>,
});

proc.onData((data) => {
  process.stdout.write(data);
});

proc.onExit(({ exitCode }) => {
  console.log(`\nExit code: ${exitCode}`);
  process.exit(exitCode);
});
