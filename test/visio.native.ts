// Compare readings from Microsoft Visio with those of the original file
// and a fresh calculation after saving. node test/visio.native.ts [--fetch] [--root directory]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseRgb, toHex } from '../src/core/color.ts';
import { read, write } from '../src/visio/files.ts';
import { placeOf, type CellPlace } from '../src/visio/formula/parse.ts';
import { gradientOf } from '../src/visio/layout/fills.ts';
import { drawingColor } from '../src/visio/resolve/colors.ts';
import { pageSheets, type SheetView } from '../src/visio/resolve/sheets.ts';
import { rgbaIn, themeOf } from '../src/visio/resolve/theme-part.ts';
import { LAB } from '../tools/corpus/source.ts';
import { hasLabFonts } from '../tools/lab-fonts.ts';
import { checkGraphics } from './interop/visio-graphics.ts';
import { checkJumps } from './interop/visio-jumps.ts';
import { checkOperations, checkThinPieces } from './interop/visio-operations.ts';
import { input, type Source } from './interop/visio-source.ts';
import { checkDecorations, checkMixed, checkPositions, checkScales, checkVertical } from './interop/visio-text.ts';

const { values: { root = join(LAB, 'cache/visio-native'), fetch: download } } = parseArgs({ options: {
  root: { type: 'string' }, fetch: { type: 'boolean' },
} });
const base = 'https://raw.githubusercontent.com/ChristopherVR/ooxml/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/';
const files = new Map<string, Source>();
for (const line of readFileSync(new URL('./interop/visio-native.tsv', import.meta.url), 'utf8').trimEnd().split(/\r?\n/)) {
  const [, hash, file] = /^([0-9a-f]{64})\t([a-z0-9-]+\.(?:vsdx|json))$/.exec(line) ?? [];
  assert.ok(hash && file && !files.has(file), line);
  files.set(file, { file, hash, url: base + file });
}
const bytes = (name: string) => input(root, download, files.get(name)!);
const readings = async <T>(stem: string): Promise<T> => JSON.parse(new TextDecoder().decode(await bytes(stem + '.json')));

type Stop = readonly [string, number, number];
type Values = Readonly<Record<string, string | number | readonly Stop[]>>;
interface ThemeCases { common: Values; cases: readonly { name: string; cells: Values }[] }

const near = (actual: number, expected: number, about: string, tolerance = 0.000001) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${about} gave ${actual}, expected ${expected}`);
function color(view: SheetView, place: CellPlace): string {
  const value = view.value(place);
  return (typeof value === 'number' ? drawingColor(view.page.common.drawing, value) : String(value)).toLowerCase();
}

function checkCells(view: SheetView, name: string, values: Values): number {
  for (const [key, expected] of Object.entries(values)) {
    const about = name + ' ' + key;
    if (typeof expected === 'string' || typeof expected === 'number') {
      const place = key.startsWith('Char.') ? placeOf(key.slice(5), 'Character', '0') : placeOf(key);
      if (typeof expected === 'string') assert.equal(color(view, place), expected, about);
      else near(Number(view.value(place)), expected, about);
      continue;
    }
    // The COM measurements queried the first four rows, including
    // inactive rows and excluding those explicitly deleted.
    const section = key.slice(0, -5) + 'Gradient';
    let seen = 0;
    for (let i = 0; i < 4; i++) {
      const cell = (suffix: string) => placeOf('GradientStop' + suffix, section, String(i));
      if (!view.find(cell('Color'))) continue;
      const stop: Stop | undefined = expected[seen++];
      assert.ok(stop, about + ' unexpected stop ' + i);
      assert.equal(color(view, cell('Color')), stop[0], about + ' ' + i);
      near(Number(view.value(cell('ColorTrans'))), stop[1], about, 0.00005);
      near(Number(view.value(cell('Position'))), stop[2], about, 0.00005);
    }
    assert.equal(seen, expected.length, about);
  }
  return Object.keys(values).length;
}

const themes = await readings<ThemeCases>('theme-paint-native');
const original = await read(await bytes('theme-paint-native.vsdx'));
assert.equal(themes.cases.length, 172);
for (const drawing of [original, await read(await write(original))]) {
  const seen = new Set<number>();
  let count = 0;
  for (const page of drawing.pages) for (const view of pageSheets(drawing, page, drawing !== original).all()) {
    const id = Number(view.id), row = themes.cases[id - 1];
    if (!row) continue; // enclosing groups and registration marks
    seen.add(id);
    count += checkCells(view, row.name, { ...themes.common, ...row.cells });
    if (id >= 62 && id <= 64) assert.equal(gradientOf(view, 'Fill')?.stops.length, id === 63 ? 3 : 2, row.name);
    if (id === 72) assert.equal(gradientOf(view, 'Fill'), undefined, row.name);
  }
  assert.equal(seen.size, themes.cases.length);
  assert.equal(count, 5676);
}

interface Directions { direction: number; angle: number; turns: number }
for (const stem of ['theme-shared-font-native', 'theme-oversaturated-native', 'gradient-settings-themed-native']) {
  const doc = await read(await bytes(stem + '.vsdx'));
  const expected = await readings<Record<string, string | Directions>>(stem);
  for (const drawing of [doc, await read(await write(doc))]) {
    const page = pageSheets(drawing, drawing.pages[0]!, drawing !== doc);
    for (const [name, value] of Object.entries(expected)) {
      const view = page.shapes.find((shape) => shape.shape?.name === name);
      assert.ok(view, stem + ' ' + name);
      if (typeof value !== 'string') {
        assert.equal(view.number('FillGradientDir'), value.direction, name);
        near(view.number('FillGradientAngle'), value.angle, name, 0.00005);
        assert.equal(view.number('RotateGradientWithShape'), value.turns, name);
      } else if (value.startsWith('#')) assert.equal(color(view, placeOf('FillForegnd')), value, name);
      else assert.equal(view.string(placeOf('Font', 'Character', '0')), value, name);
    }
  }
}

interface Transform { transforms: readonly [string, number][]; colors: Record<string, string> }
const theme = themeOf(original.themeParts![0]!)!;
let compared = 0, rounded = 0;
for (const { transforms, colors } of await readings<Transform[]>('theme-color-native')) {
  const changes = transforms.map(([key, by]) => [key, by / 100_000] as const);
  for (const [rgb, hex] of Object.entries(colors)) {
    const actual = rgbaIn({ rgb, changes }, theme), expected = parseRgb(hex);
    const error = Math.max(...actual.map((v, i) => Math.abs(v - expected[i]!)));
    assert.ok(error <= 1, `${rgb} ${changes} gave ${toHex(actual)}, expected ${hex}`);
    if (error) rounded++;
    compared++;
  }
}
assert.equal(compared, 1288);
assert.ok(rounded <= 32, `${rounded} colors differ by one level`);
console.log({ shapes: themes.cases.length, values: 5676, reopens: 4, colors: compared, rounded });
await checkJumps(readings, await bytes('native-cached-line-jumps.vsdx'));
await checkOperations(await bytes('operations-native.vsdx'), await readings('operations-native'));
assert.equal(checkThinPieces(await readings('operations-thin-native')), 40);
await checkGraphics(await bytes('data-graphic-owners-resaved.vsdx'), await readings('data-graphic-owners-native'));
if (hasLabFonts) {
  await checkScales(await bytes('character-scale-native.vsdx'), await readings('character-scale-native'));
  await checkPositions(await bytes('text-lines-native.vsdx'), await readings('text-lines-native'), 44);
  await checkPositions(await bytes('text-fonts-native.vsdx'), await readings('text-fonts-native'), 318);
  await checkVertical(await bytes('vertical-text-native.vsdx'), await readings('vertical-text-native'));
  await checkDecorations(await bytes('text-decorations-native.vsdx'), await readings('text-decorations-native'), false);
  await checkDecorations(await bytes('vertical-lines-native.vsdx'), await readings('vertical-lines-native'), true);
  await checkMixed(await bytes('mixed-direction-native.vsdx'), await readings('mixed-direction-native'));
} else console.log('Text controls need the lab fonts');
