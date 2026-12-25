// Where the time goes: runs a script under V8's sampling profiler and prints the lines that took most of it.
//   ./dev node tools/bench/profile.ts <script.ts> [arguments]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

interface Profile {
  readonly nodes: readonly { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; positionTicks?: readonly { line: number; ticks: number }[] }[];
}

const directory = mkdtempSync('profile-');
try {
  spawnSync(process.execPath, ['--cpu-prof', `--cpu-prof-dir=${directory}`, ...process.argv.slice(2)], { stdio: 'inherit' });
  const functions = new Map<string, number>(), lines = new Map<string, number>();
  let total = 0;
  for (const file of readdirSync(directory)) {
    const { nodes } = JSON.parse(readFileSync(join(directory, file), 'utf8')) as Profile;
    for (const { callFrame, positionTicks = [] } of nodes) {
      const name = callFrame.url.split('/').slice(-2).join('/');
      for (const { line, ticks } of positionTicks) {
        total += ticks;
        const inFunction = `${callFrame.functionName || '(anonymous)'} ${name}:${callFrame.lineNumber + 1}`, inLine = `${name}:${line}`;
        functions.set(inFunction, (functions.get(inFunction) ?? 0) + ticks);
        lines.set(inLine, (lines.get(inLine) ?? 0) + ticks);
      }
    }
  }
  for (const counts of [functions, lines]) {
    console.log();
    for (const [name, ticks] of [...counts].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`${((ticks / total) * 100).toFixed(1).padStart(5)}%  ${name}`);
  }
} finally {
  rmSync(directory, { recursive: true });
}
