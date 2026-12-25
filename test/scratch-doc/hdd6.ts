import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { open } from '../../src/word/doc/open.ts';
import { readPlc } from '../../src/word/doc/plc.ts';
const dir = join(homedir(), 'tenoffice/tmp/doc/in');
let n = 0;
for (const name of readdirSync(dir)) {
  const data = readFileSync(join(dir, name));
  let opened: ReturnType<typeof open>;
  try { opened = open(data, {}); } catch { continue; }
  const { fib, streams } = opened;
  if (fib.isWord97 || !fib.lengths.headers) continue;
  const part = (p: 'headers' | 'sections' | 'settings'): Uint8Array => { const [at, length] = fib.parts.get(p) ?? [0, 0]; return streams.table.subarray(at, at + length); };
  const { positions } = readPlc(part('headers'), 0), sections = readPlc(part('sections'), 12), flags = sections.entries.map((e) => {
    const at = e[2]! | (e[3]! << 8) | (e[4]! << 16), size = streams.main[at]! | (streams.main[at + 1]! << 8), sepx = streams.main.subarray(at + 2, at + 2 + size);
    const i = sepx.indexOf(153); return i < 0 ? '-' : sepx[i + 1]!.toString(2);
  });
  const dop = part('settings');
  console.log(name, 'version', fib.version, 'stories', positions.length - 2, 'dop', (dop[1] ?? 0).toString(2), 'dop0', (dop[0] ?? 0).toString(2), 'sections', flags.join(','), positions.slice(0, 14).join(' '));
  if (++n > 45) break;
}
