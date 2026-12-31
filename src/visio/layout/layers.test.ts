import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Item, Scene } from '../../core/paint/scene.ts';
import { richText } from '../../core/text/text.ts';
import { setLayer } from '../edit/cells.ts';
import { read, write } from '../files.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { cellsOf, drawingOf, PLACED, rowsOf, shapeOf } from '../testing.ts';
import { accessPage } from './access.ts';
import { paintPage } from './index.ts';
import { standingOn } from '../input/places.ts';

const env = { fonts: fixedFonts() };
const box = (id: string, LayerMember: string, more: Record<string, number> = {}): VisioShape => shapeOf(id, {
  ...PLACED, LayerMember, FillPattern: 1, FillForegnd: '#00ff00', LineColor: '#0000ff', LinePattern: 1, LineWeight: 0.02, ...more,
}, {
  text: richText('X'),
  sections: {
    Character: { rows: { 0: { cells: cellsOf({ Color: '#00a0a0' }) } } },
    Geometry1: rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }], ['LineTo', { X: 2, Y: 1 }], ['LineTo', { X: 0, Y: 0 }]),
  },
});

function drawing(...shapes: VisioShape[]): VisioDocument {
  const base = drawingOf(shapes), page = base.pages[0]!;
  const layers: Record<string, number | string>[] = [
    { Color: '#ff0000' }, { Color: '#FF0000', ColorTrans: 0.5 }, { Color: 2 }, { Color: 255 },
    { Color: 1 }, { Color: '#fefefe' }, { Color: '#0000ff', Visible: 0 }, { Color: 2 },
  ];
  const rows = Object.fromEntries(layers.map((props, id) => [id, { cells: cellsOf({ Name: String(id), ...props }) }]));
  return { ...base, pages: [{ ...page, sheet: { ...page.sheet, sections: { Layer: { rows } } } }] };
}

const flatten = (scene: Scene): Item[] => scene.flatMap((item): Item[] => item.type === 'group' ? flatten(item.items) : [item]);
const painted = (doc: VisioDocument, printing = false) => flatten(paintPage(doc, doc.pages[0]!, printing ? { ...env, printing } : env));
const inks = (doc: VisioDocument, printing = false) => painted(doc, printing).flatMap((item) => {
  if (item.type !== 'path' && item.type !== 'text') return [];
  const paint = item.fill ?? item.stroke?.paint;
  return [paint?.type === 'solid' ? paint.color : paint?.type];
});
const red = [255, 0, 0, 1], white = [255, 255, 255, 1], black = [0, 0, 0, 1];
const original = [[0, 255, 0, 1], [0, 0, 255, 1], [0, 160, 160, 1]], onRed = [white, red, red];

// Visio 16.0 build 20625, layer-paint-native. A palette index and an explicit
// RGB with the same appearance are distinct layer settings.
test('all existing layers must agree on a color, then the first supplies opacity', () => {
  for (const ids of ['0', '0;1', '2;7', '0;40', '40;0']) expect(inks(drawing(box('1', ids))), ids).toEqual(onRed);
  for (const ids of ['', '40', '0;2', '0;3', '0;6']) expect(inks(drawing(box('1', ids))), ids).toEqual(original);
  expect(inks(drawing(box('1', '1;0', { LineColorTrans: 1, FillForegndTrans: 0.9 })))).toEqual(onRed.map((c) => [...c.slice(0, 3), 0.5]));
  expect(inks(drawing(box('1', '4')))).toEqual([black, white, white]);
  expect(inks(drawing(box('1', '5')))[0]).toEqual(white);
});

test('ordinary and text backgrounds change, empty areas stay empty, and gradients become flat', () => {
  const background = { FillPattern: 0, TextBkgnd: 4 };
  expect(inks(drawing(box('1', '4', { ...background, TextBkgndTrans: 0.99 })))).toEqual([white, black, white]);
  expect(inks(drawing(box('1', '0', { ...background, TextBkgndTrans: 1 })))).toEqual([red, red]);
  for (const FillPattern of [0, 1, 8, 254]) expect(inks(drawing(box('1', '0', { FillPattern, FillGradientEnabled: 1, LineGradientEnabled: 1 })))).toEqual(onRed);
  expect(inks(drawing(box('1', '0', { FillPattern: 254 })))).toEqual([red, red, red]);
  const [hatch] = painted(drawing(box('1', '4', { FillPattern: 8 })));
  expect(hatch?.type === 'path' && hatch.fill?.type).toBe('pattern');
});

test('a group does not recolor members, and edits refresh both screen and printed colors while preserving originals', async () => {
  const doc = drawing({ ...box('1', '0', { DisplayMode: 1 }), type: 'group', shapes: [box('2', '')] });
  for (const file of [doc, await read(await write(doc)), await read(await write(doc, 'vdx'))]) {
    expect(inks(file)).toEqual([...onRed, ...original]);
    const changed = applyAll(file, setLayer(file, undefined, ['pages', 0], '0', { color: '#ffffff' }).ops);
    expect(inks(changed, true)).toEqual([black, white, white, ...original]);
    expect(inks(changed)).toEqual(inks(changed, true));
    const cleared = applyAll(changed, setLayer(changed, undefined, ['pages', 0], '0', { color: null }).ops);
    expect(inks(cleared)).toEqual([...original, ...original]);
  }
});

// Visio 16 print-flags-native. Visible and Print may each be supplied by
// a different layer. Missing layer ids do not change either answer.
test('SVG, bitmap and paper output check the applicable layer flags independently', () => {
  let doc = drawing(box('1', '0'), box('2', '6'), box('3', '0;6'), box('4', '6;40'), box('5', '40'), box('6', '2', { NonPrinting: 1 }));
  doc = applyAll(doc, setLayer(doc, undefined, ['pages', 0], '0', { print: false }).ops);
  const shown = (printing: boolean | 'picture') => paintPage(doc, doc.pages[0]!, { ...env, printing }).map(({ source }) => (source as { shape: string }).shape);
  expect(shown(false)).toEqual(['1', '3', '5', '6']);
  expect(shown(true)).toEqual(['2', '3', '4', '5']);
  expect(shown('picture')).toEqual(['3', '5']);
});

test('hidden layers spare nested members while a NonPrinting group suppresses them on paper', () => {
  const inside: VisioShape = { ...box('2', '6'), type: 'group', shapes: [box('3', ''), box('4', '6;40')] };
  const doc = drawing({ ...box('1', '6', { NonPrinting: 1 }), type: 'group', shapes: [inside] });
  expect(inks(doc)).toEqual(original);
  expect(inks(doc, true)).toEqual([]);
  expect(standingOn(doc, ['pages', 0])).toEqual([]);
  const outer = accessPage(doc, doc.pages[0]!, env).children?.[0];
  expect(outer?.children).toHaveLength(1);
  expect(outer?.children?.[0]?.children?.map(({ path }) => path)).toEqual([['shapes', 0]]);
});
