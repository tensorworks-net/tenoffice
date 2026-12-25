// Puts what a stranger could think of (slides-risky.ts) into a presentation, if `fits` lets it: everything has to be painted,
// played, written, read, and put right without an error and within some seconds. `./dev node test/risky.corpus.ts [part of
// a name] [--formats pptx,ppt,odp] [--out file] [--last file]`.
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { applyAll } from '../src/core/document/op.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { fits, repair } from '../src/slides/edit/index.ts';
import { createPresentation } from '../src/slides/index.ts';
import type { Presentation } from '../src/slides/model.ts';
import { FORMATS, troubleWith } from './slides-bear.ts';
import { misfits } from './misfits.ts';
import { risky } from './slides-risky.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { formats: { type: 'string', default: 'pptx,ppt,odp' }, last: { type: 'string', default: '' }, out: { type: 'string', default: '' } } });
const blank = createPresentation(), layout = Object.keys(blank.layouts)[6]!, fonts = fixedFonts(), PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const formats = values.formats.split(',').filter((one): one is keyof typeof FORMATS => Object.hasOwn(FORMATS, one)), counts = { tried: 0, refused: 0, trouble: 0 }, problems = new Map<string, string[]>();
let stopped = false;
process.on('SIGTERM', () => { stopped = true; });
for (const [name, slide, rest] of risky(blank)) {
  if (!name.includes(wanted)) continue;
  await new Promise(setImmediate);
  if (stopped) break;
  const document: Presentation = { ...blank, media: { 'p.png': { type: 'image/png', data: PNG } }, slides: [{ shapes: [], layout, ...slide, id: '256' }], ...rest };
  const found = Array.from(misfits(fits, [], document), ([place]) => place);
  counts.tried++;
  if (found.length) { counts.refused++; if (wanted) console.log(`refused: ${name}: ${found.join(', ')}`); continue; }
  if (values.last) writeFileSync(values.last, name);
  const trouble = await troubleWith(document, fonts, 1, 4000, formats) ?? (repair(applyAll(document, repair(document))).length ? 'the repair is never done' : undefined);
  if (!trouble) continue;
  counts.trouble++;
  const kind = trouble.replace(/\d{3,}/g, '#');
  problems.set(kind, [...(problems.get(kind) ?? []), name]);
}
const report = [JSON.stringify(counts), ...[...problems].sort((a, b) => b[1].length - a[1].length).map(([problem, names]) => `${names.length} × ${problem}\n    ${names.slice(0, 3).join('\n    ')}`)].join('\n');
if (values.out) writeFileSync(values.out, `${report}\n`);
console.log(report);
