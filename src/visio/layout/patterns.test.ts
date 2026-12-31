import { describe, expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Item, Scene } from '../../core/paint/scene.ts';
import { toSvg } from '../../core/paint/svg.ts';
import { newPage } from '../blank.ts';
import { read, write } from '../files.ts';
import type { Master, VisioDocument } from '../model.ts';
import { drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';
import { paintPage } from './paint.ts';

const environment = { fonts: fixedFonts() };
const painted = (drawing: VisioDocument): Scene => paintPage(drawing, drawing.pages[0]!, environment);
const all = (scene: Scene): Item[] => scene.flatMap((item) => item.type === 'group' ? [item, ...all(item.items)] : [item]);
const box = rowsOf(['RelMoveTo', { X: 0, Y: 0 }], ['RelLineTo', { X: 1, Y: 0 }], ['RelLineTo', { X: 1, Y: 1 }], ['RelLineTo', { X: 0, Y: 1 }], ['RelLineTo', { X: 0, Y: 0 }]);
const small = { ...PLACED, Width: 0.5, Height: 0.5, PinX: 0.25, PinY: 0.25, LocPinX: 0.25, LocPinY: 0.25, FillPattern: 1, FillForegnd: 0, LinePattern: 0 };
const stamp = shapeOf('1', small, { sections: { Geometry1: box } });
const guid = '{4C1610B4-0006-0000-8E40-00608CF305B2}';
const master = (flags: number, more?: Partial<Master>): Master => ({
  ...newPage('8', 'Locale'), universalName: 'Hatch', uniqueId: guid, attributes: { PatternFlags: String(flags) }, shapes: [stamp], ...more,
});
const owner = (id: string, formula = 'USE("Hatch")', color = 2) => shapeOf(id, {
  ...PLACED, FillPattern: [254, formula], FillBkgnd: color, FillBkgndTrans: 0.25, FillForegnd: 1, LinePattern: 0,
}, { sections: { Geometry1: box } });
const fills = (scene: Scene) => all(scene).flatMap((item) => item.type === 'path' ? item.fill ?? [] : []);

describe('a fill from the drawing’s stencil', () => {
  test('the tile starts at the lower left and takes its black ink from the shape', () => {
    const drawing = drawingOf([owner('1'), owner('2', 'GUARD(THEMEGUARD(USE("hatch")))'), owner('3', 'USE("Locale")', 4)], { masters: [master(4)] });
    const scene = painted(drawing), tiles = fills(scene).filter((fill) => fill.type === 'pattern');
    expect(tiles).toHaveLength(3);
    expect(tiles[0]).toMatchObject({ width: 36, height: 36, transform: [1, 0, 0, 1, 0, 72] });
    expect(tiles[1]!.tile).toBe(tiles[0]!.tile);
    expect(fills(tiles[0]!.tile)).toEqual([{ type: 'solid', color: [255, 0, 0, 0.75] }]);
    expect(fills(tiles[2]!.tile)).toEqual([{ type: 'solid', color: [0, 0, 255, 0.75] }]);
    expect(all(tiles[0]!.tile).some((item) => item.source)).toBe(false);
    expect(toSvg({ width: 300, height: 400, scene })).toContain('<pattern');
  });

  test('a style supplies the formula without a saved value, and scaling follows the page', () => {
    const { cells: { FillPattern: _, ...cells }, ...shape } = owner('4'), blank = drawingOf([]);
    const drawing = drawingOf([{ ...shape, cells, fillStyle: '14' }], {
      masters: [master(0x4004)], styles: [...blank.styles, { id: '14', name: 'Print', cells: { FillPattern: { formula: 'USE("Hatch")' } }, sections: {} }],
    });
    const page = drawing.pages[0]!, smallPage = { ...page, sheet: { ...page.sheet, cells: { ...page.sheet.cells, DrawingScale: { value: 2 } } } };
    expect(viewIn(drawing, '4', true).number('FillPattern')).toBe(254);
    expect(fills(painted({ ...drawing, pages: [smallPage] }))).toMatchObject([{ type: 'pattern', transform: [0.5, 0, 0, 0.5, 0, 36] }]);
  });

  test.each(['vsdx', 'vdx'] as const)('the drawing still uses the master on reopening %s', async (format) => {
    const drawing = drawingOf([owner('1')], { masters: [master(4)] });
    const reopened = await read(await write(drawing, format));
    expect(fills(painted(reopened))).toMatchObject([{ type: 'pattern', width: 36, height: 36 }]);
  });

  test.each([[4100, [1, 0, 0, 1, 54, 18]], [8196, [4, 0, 0, 2, 0, 0]]] as const)('a single copy is clipped to the outline for flags %i', (flags, transform) => {
    const hole = rowsOf(['RelMoveTo', { X: 0.25, Y: 0.25 }], ['RelLineTo', { X: 0.75, Y: 0.25 }], ['RelLineTo', { X: 0.5, Y: 0.75 }], ['RelLineTo', { X: 0.25, Y: 0.25 }]);
    const withHole = { ...owner('1', 'USE("' + guid + '")'), sections: { Geometry1: box, Geometry2: hole } };
    const scene = painted(drawingOf([withHole], { masters: [master(flags)] })), clip = all(scene).find((item) => item.type === 'group' && item.clip);
    expect(clip).toMatchObject({ clipRule: 'evenodd', items: [{ transform }] });
    expect(clip?.type === 'group' && clip.clip?.filter(([kind]) => kind === 'Z')).toHaveLength(2);
  });

  test('a missing, mismatched or empty pattern falls back to the ordinary fill, and a recursive pattern stops', () => {
    for (const masters of [[], [master(1)], [master(4, { shapes: [] })], [master(4, { shapes: [shapeOf('1', { ...small, Width: 0 }, { sections: { Geometry1: box } })] })]]) {
      expect(fills(painted(drawingOf([owner('1')], { masters })))).toEqual([{ type: 'solid', color: [255, 255, 255, 1] }]);
    }
    const [fill] = fills(painted(drawingOf([owner('1')], { masters: [master(4, { shapes: [owner('2')] })] })));
    expect(fill?.type === 'pattern' && fills(fill.tile)).toEqual([{ type: 'solid', color: [255, 255, 255, 1] }]);
  });
});
