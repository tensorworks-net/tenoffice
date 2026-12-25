// Our texts in charts against those that Word and PowerPoint drew: `./dev node tools/charts/office-texts.ts [part of a
// name]…` prints how far the beginnings of their baselines are from ours, in points, by what they belong to, and with names
// for each text.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { layoutChart } from '../../src/core/chart/paint/paint.ts';
import { chartsIn } from './find.ts';
import { officeData, readJson } from './office-data.ts';
import { chartEnvironment } from './show.ts';
import { textsIn } from './texts.ts';

interface Drawn { readonly box: readonly [x: number, y: number, width: number, height: number]; readonly texts: readonly { readonly text: string; readonly x: number; readonly y: number }[] }

// Where the drawings are, and the files they were made of.
const DRAWINGS = [
  { of: 'word-pdf', files: 'probes', endings: ['-styled.xlsx', '.xlsx'] }, { of: 'powerpoint-pdf', files: 'probes', endings: ['.pptx'] },
  { of: 'office/word-pdf', files: 'office', endings: ['.docx'] }, { of: 'office/powerpoint-pdf', files: 'office', endings: ['.pptx'] },
];

const names = process.argv.slice(2), folder = officeData();
for (const { of, files, endings } of DRAWINGS) {
  const off = new Map<string, { readonly x: number; readonly y: number }[]>();
  for (const file of readdirSync(join(folder, of)).toSorted()) {
    const name = file.replace('.json', ''), path = endings.map((ending) => join(folder, files, name + ending)).find(existsSync), [found] = path ? chartsIn(path) : [];
    if (!found || (names.length && !names.some((part) => name.includes(part)))) continue;
    const { box: [, , width, height], texts } = readJson<Drawn>(join(folder, of, file)), own = [...textsIn(layoutChart(found.chart, width, height, await chartEnvironment(found)).scene)];
    for (const { text, x, y } of texts) {
      const [nearest] = own.filter((one) => one.text === text.trim()).toSorted((one, other) => Math.hypot(one.x - x, one.y - y) - Math.hypot(other.x - x, other.y - y));
      if (!nearest) continue;
      const by = { x: nearest.x - x, y: nearest.y - y };
      off.set(nearest.part, [...off.get(nearest.part) ?? [], by]);
      if (names.length) console.log(`${name.padEnd(32)} ${nearest.part.padEnd(18)} ${by.x.toFixed(2).padStart(7)} ${by.y.toFixed(2).padStart(7)}  ${text}`);
    }
  }
  console.log(`\n${of}: a tenth, half and nine tenths are off by less than`);
  for (const [part, all] of off) {
    const at = (axis: 'x' | 'y'): string => { const sorted = all.map((by) => by[axis]).toSorted((a, b) => a - b); return [0.1, 0.5, 0.9].map((share) => sorted[Math.floor(share * (sorted.length - 1))]!.toFixed(2).padStart(7)).join(''); };
    console.log(`${part.padEnd(22)}${String(all.length).padStart(6)}  across ${at('x')}  down ${at('y')}`);
  }
}
