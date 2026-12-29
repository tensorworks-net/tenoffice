import { describe, expect, it } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Item } from '../../core/paint/scene.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import { pages } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { headerText } from '../resolve/header-footer.ts';
import { addPage, connectShapes, fitPage, frameOf, growPage, growsByItself, headerFooterOf, holdOf, lockShapes, moveShapes, selectShapes, setHeaderFooter, setPageLook, settled, viewAt } from './index.ts';

const P: Path = ['pages', 0], at = (i: number): Path => [...P, 'shapes', i], done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, settled(drawing, change).ops);
const two = (): VisioDocument => createDrawing({ pages: [{ shapes: [{ x: 40, y: 60, width: 100, height: 60 }, { x: 300, y: 60, width: 80, height: 40 }] }] });
const size = (drawing: VisioDocument) => sizeOf(drawing, drawing.pages[0]!), corner = (drawing: VisioDocument, i: number) => { const { x, y } = frameOf(viewAt(drawing, at(i))!, size(drawing)); return [x, y].map(Math.round); };

describe('a page that grows', () => {
  it.each([[[700, 0], [1, 0], [0, 0]], [[0, 900], [0, 1], [0, 0]], [[-100, 0], [1, 0], [1, 0]], [[0, -100], [0, 1], [0, 1]], [[-900, -100], [2, 1], [2, 1]]] as const)('by whole sheets, when a shape goes %j', (by, sheets, before) => {
    const start = two(), { width, height } = size(start), moved = done(start, moveShapes(start, selectShapes(at(0)), by)), made = growPage(moved, undefined, 0), drawing = done(moved, made), now = size(drawing);
    expect([now.width, now.height].map(Math.round)).toEqual([width * (1 + sheets[0]), height * (1 + sheets[1])]);
    expect(made.by).toEqual([before[0] * width, before[1] * height]);
    expect(corner(drawing, 0)).toEqual([40 + by[0] + made.by[0], 60 + by[1] + made.by[1]]);
    expect(corner(drawing, 1)).toEqual([300 + made.by[0], 60 + made.by[1]]);
    expect(growPage(drawing, undefined, 0).ops).toEqual([]);
  });

  it('goes on by one sheet when it has several', () => {
    let drawing = two();
    const { width } = size(drawing);
    for (const wanted of [2, 3]) { drawing = done(drawing, moveShapes(drawing, selectShapes(at(0)), [width, 0])); drawing = done(drawing, growPage(drawing, undefined, 0)); expect(Math.round(size(drawing).width / width)).toBe(wanted); }
  });

  it('takes along what is locked, and the lines that hold on to it', () => {
    const start = two(), [a, b] = start.pages[0]!.shapes, lined = done(start, connectShapes(start, P, { shape: a!.id }, { shape: b!.id })), locked = done(lined, lockShapes(lined, selectShapes(at(0)), ['move'], true)), moved = done(locked, moveShapes(locked, selectShapes(at(1)), [0, -200])), made = growPage(moved, undefined, 0);
    for (const drawing of [done(moved, made), done(locked, fitPage(locked, undefined, 0)), done(locked, setPageLook(locked, undefined, 0, { height: 1000 }))]) expect([holdOf(viewAt(drawing, at(2))!, 'Begin')?.shape, holdOf(viewAt(drawing, at(2))!, 'End')?.shape]).toEqual([a!.id, b!.id]);
    expect(corner(done(moved, made), 0)).toEqual([40, 60 + made.by[1]]);
  });

  it('is one that is told to', () => {
    const start = two(), fixed = done(start, setPageLook(start, undefined, 0, { grows: false }));
    expect([growsByItself(start, 0), growsByItself(fixed, 0)]).toEqual([true, false]);
  });
});

describe('header and footer', () => {
  const texts = (items: readonly Item[]): string[] => items.flatMap((item) => (item.type === 'group' ? texts(item.items) : item.type === 'text' ? [item.text] : []));

  it('are written, read and changed one by one', async () => {
    const start = two(), first = done(start, setHeaderFooter(start, undefined, { header: { left: 'R&&D <1>', right: '&D' }, footer: { center: 'Page &p of &P' }, footerMargin: 36, size: 12, bold: true, color: 'CC0000' })), wanted = { header: { left: 'R&&D <1>', right: '&D' }, footer: { center: 'Page &p of &P' }, headerMargin: 18, footerMargin: 36, font: 'Arial', size: 12, bold: true, color: 'CC0000' };
    for (const format of ['vsdx', 'vdx'] as const) expect(headerFooterOf(await read(await write(first, format)))).toEqual(wanted);
    const second = done(first, setHeaderFooter(first, undefined, { header: { right: '' } }));
    expect(headerFooterOf(second)).toEqual({ ...wanted, header: { left: 'R&&D <1>' } });
    expect(done(second, setHeaderFooter(second, undefined, { header: { left: '' }, footer: { center: '' } })).extra).toBeUndefined();
    expect(setHeaderFooter(second, undefined, { size: 12 }).ops).toEqual([]);
    const inner = '<vis:HeaderFooter><vis:HeaderLeft>In</vis:HeaderLeft></vis:HeaderFooter>'; // no program writes one in another
    expect(headerFooterOf({ ...start, extra: `<vis:HeaderFooter>${inner}</vis:HeaderFooter>` })).toEqual({ header: { left: 'In' } });
  });

  it('are printed on every page, in the margins', () => {
    const start = done(two(), addPage(two(), undefined)), drawing = done(start, setHeaderFooter(start, undefined, { header: { left: '&n' }, footer: { right: '&p/&P' } })), printed = [...pages(drawing, { fonts: fixedFonts() })];
    expect(printed.map(({ scene }) => texts(scene))).toEqual([['Page-1', '1/2'], ['Page-2', '2/2']]);
  });

  it('say what the codes stand for', () => {
    expect(headerText('&n &p/&P &f&e &d &t && &x', { name: 'Plan', number: 2, count: 3, fileName: 'a.b.vsdx', now: new Date(2026, 11, 28, 15, 4) })).toBe('Plan 2/3 a.b.vsdx 12/28/2026 3:04 PM & &x');
  });
});
