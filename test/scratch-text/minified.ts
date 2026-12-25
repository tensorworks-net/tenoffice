// `write` notes the minified form of the files, `compare` says which of them differ from it.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { transformSync } from 'esbuild';
const [mode, ...files] = process.argv.slice(2), at = `${homedir()}/tenoffice/tmp/text/min.json`;
const now = Object.fromEntries(files.map((file) => [file, transformSync(readFileSync(file, 'utf8'), { loader: 'ts', minify: true }).code]));
if (mode === 'write') { writeFileSync(at, JSON.stringify(now)); console.log(files.length, 'noted'); }
else { const old = JSON.parse(readFileSync(at, 'utf8')) as Record<string, string>; const bad = files.filter((f) => old[f] !== now[f]); console.log(files.length - bad.length, 'the same;', 'differ:', bad.join(' ') || 'none'); for (const f of bad) { const a = old[f] ?? '', b = now[f]!; let i = 0; while (a[i] === b[i] && i < a.length) i++; let x = a.length, y = b.length; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; } console.log(`${f}\n   was ${JSON.stringify(a.slice(Math.max(0, i - 40), x + 20)).slice(0, 420)}\n   now ${JSON.stringify(b.slice(Math.max(0, i - 40), y + 20)).slice(0, 420)}`); } }
