import { describe, expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { createDrawing, type NewConnector, type NewShape } from '../create.ts';
import { read, write } from '../files.ts';
import { measuring, sizeOf } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import * as edit from './index.ts';

const measure = measuring({ fonts: fixedFonts() }), P: Path = ['pages', 0];
const done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, edit.settled(drawing, change, measure).ops);
const box = (x: number, y: number, name: string): NewShape => ({ x, y, width: 72, height: 36, name, text: name });
const drawn = (shapes: readonly NewShape[], lines: readonly NewConnector[] = []): VisioDocument => createDrawing({ pages: [{ width: 800, height: 600, shapes, lines }], measure });
const idOf = (drawing: VisioDocument, name: string): string => drawing.pages[0]!.shapes.find((shape) => shape.name === name)!.id;
const pathOf = (drawing: VisioDocument, id: string): Path => edit.pathTo(drawing, P, id)!, view = (drawing: VisioDocument, id: string) => edit.viewAt(drawing, pathOf(drawing, id))!;
const some = (drawing: VisioDocument, ...ids: string[]) => edit.selectShapes(...ids.map((id) => pathOf(drawing, id)));
const at = (drawing: VisioDocument, id: string): number[] => { const { x, y, width, height } = edit.frameOf(view(drawing, id), sizeOf(drawing, drawing.pages[0]!)); return [x, y, width, height].map((value) => Math.round(value * 100) / 100); };
const names = (views: readonly { readonly shape: unknown }[]): unknown[] => views.map(({ shape }) => (shape as { name?: string }).name);

const start = drawn([box(100, 100, 'a'), box(200, 200, 'b'), box(500, 400, 'c')], [{ from: 'a', to: 'b' }]), [a, b, c] = ['a', 'b', 'c'].map((name) => idOf(start, name)) as [string, string, string];
const made = edit.makeContainer(start, some(start, a, b), { title: 'Site' }), held = done(start, made), [site] = made.ids as [string];

describe('containers', () => {
  test('wrapping a selected container together with its contents keeps the inner memberships', () => {
    const wrapped = edit.makeContainer(held, some(held, a, b, site, c), { title: 'All' });
    const larger = done(held, wrapped), outer = wrapped.ids[0]!;
    expect(edit.membersOf(view(larger, outer)).map(({ id }) => id)).toEqual([site, c]);
    expect(edit.membersOf(view(larger, site)).map(({ id }) => id)).toEqual([a, b]);
    const moved = edit.putInto(held, some(held, c), pathOf(held, site));
    const together = done(held, moved);
    expect(edit.viewAt(together, moved.selection.shapes[0]!.path)?.id).toBe(c);
    expect(edit.membersOf(view(together, site)).map(({ id }) => id)).toEqual([a, b, c]);
  });

  test('inserting into an outer container keeps selected descendants in their own group', () => {
    const added = edit.insertContainer(held, P, { x: 0, y: 0, width: 500, height: 400 });
    const drawing = done(held, added), outer = added.ids[0]!, selected = some(drawing, site, a, b);
    const after = done(drawing, edit.putInto(drawing, selected, pathOf(drawing, outer)));
    expect(edit.membersOf(view(after, outer)).map(({ id }) => id)).toEqual([site]);
    expect(edit.membersOf(view(after, site)).map(({ id }) => id)).toEqual([a, b]);
  });

  test('go around the selected shapes, behind them, with room for the heading', () => {
    expect(at(held, site)).toEqual([91, 73, 190, 172]);
    expect(names(edit.membersOf(view(held, site)))).toEqual(['a', 'b']);
    expect(edit.containersOf(view(held, a)).map(({ id }) => id)).toEqual([site]);
    expect(pathOf(held, site)).toEqual(['pages', 0, 'shapes', 0]);
    expect(edit.headingAt(held, pathOf(held, site))).toEqual(['pages', 0, 'shapes', 0, 'shapes', 0]);
  });

  test('take what is in them along, and lines between that', () => {
    const moved = done(held, edit.moveShapes(held, some(held, site), [50, 20]));
    expect([at(moved, a), at(moved, b), at(moved, c)]).toEqual([[150, 120, 72, 36], [250, 220, 72, 36], [500, 400, 72, 36]]);
    const line = moved.pages[0]!.shapes.find(({ name }) => name?.startsWith('Dynamic'))!;
    expect(edit.endsOf(view(moved, line.id), sizeOf(moved, moved.pages[0]!))[0].map(Math.round)).toEqual(edit.endsOf(view(held, line.id), sizeOf(held, held.pages[0]!))[0].map((value, i) => Math.round(value + [50, 20][i]!)));
  });

  test('are deleted and copied with it, or alone', () => {
    expect(names(done(held, edit.deleteShapes(held, some(held, site))).pages[0]!.shapes.map((shape) => ({ shape })))).toEqual(['c']);
    const twice = done(held, edit.duplicateShapes(held, some(held, site), [300, 0])), copies = twice.pages[0]!.shapes.slice(5), other = copies.find(({ type }) => type === 'group')!;
    expect(names(edit.membersOf(view(twice, other.id)))).toEqual(['a', 'b']);
    expect(edit.membersOf(view(twice, other.id)).every(({ id }) => id !== a && id !== b)).toBe(true);
    const free = done(held, edit.disbandContainers(held, some(held, site)));
    expect([free.pages[0]!.shapes.length, edit.containersOf(view(free, a))]).toEqual([4, []]);
  });

  test('a drag puts shapes in, and out again', () => {
    expect(edit.dropPlace(held, some(held, c), [-300, -200])).toMatchObject({ container: site, as: 'member' });
    expect(edit.dropPlace(held, some(held, c), [100, 0])).toBeUndefined();
    const inside = done(held, edit.dropShapes(held, some(held, c), [-300, -200]));
    expect(names(edit.membersOf(view(inside, site)))).toEqual(['a', 'b', 'c']);
    const outside = done(inside, edit.dropShapes(inside, some(inside, a), [-90, 300]));
    expect(names(edit.membersOf(view(outside, site)))).toEqual(['b', 'c']);
  });

  test('grow as they have to, or fit always, or stay', () => {
    const wide = done(held, edit.moveShapes(held, some(held, b), [100, 0]));
    expect(at(wide, site)).toEqual([91, 73, 290, 172]);
    const back = done(wide, edit.moveShapes(wide, some(wide, b), [-100, 0]));
    expect(at(back, site)).toEqual([91, 73, 290, 172]);
    expect(at(done(back, edit.fitContainers(back, some(back, site))), site)).toEqual([91, 73, 190, 172]);
    const fits = done(back, edit.setContainer(back, some(back, site), { size: 'fit', margin: 18 }));
    expect(at(fits, site)).toEqual([82, 64, 208, 190]);
    const fixed = done(fits, edit.setContainer(fits, some(fits, site), { size: 'fixed' }));
    expect(at(done(fixed, edit.moveShapes(fixed, some(fixed, b), [100, 0])), site)).toEqual([82, 64, 208, 190]);
  });

  test('that are locked keep what they have', () => {
    const locked = done(held, edit.setContainer(held, some(held, site), { locked: true }));
    expect(edit.dropPlace(locked, some(locked, c), [-300, -200])).toBeUndefined();
    const dragged = done(locked, edit.dropShapes(locked, some(locked, a), [300, 0]));
    expect(names(edit.membersOf(view(dragged, site)))).toEqual(['a', 'b']);
    expect(edit.takeOut(locked, some(locked, a)).ops).toEqual([]);
  });

  test('stand in others, and everything goes along', () => {
    const outer = edit.makeContainer(held, some(held, site), { title: 'Plant' }), both = done(held, outer), [plant] = outer.ids as [string];
    expect(edit.containersOf(view(both, site)).map(({ id }) => id)).toEqual([plant]);
    expect(at(both, plant)).toEqual([82, 46, 208, 208]);
    const moved = done(both, edit.moveShapes(both, some(both, plant), [10, 10]));
    expect([at(moved, a), at(moved, site)]).toEqual([[110, 110, 72, 36], [101, 83, 190, 172]]);
    // What is moved inside makes both larger
    expect(at(done(both, edit.moveShapes(both, some(both, b), [0, 100])), plant)).toEqual([82, 46, 208, 308]);
  });

  test('a group of what is in one is in it, and its parts are when it is taken apart', () => {
    const grouped = done(held, edit.groupShapes(held, some(held, a, b))), [group] = edit.membersOf(view(grouped, site));
    expect(group?.type).toBe('group');
    const apart = done(grouped, edit.ungroupShapes(grouped, some(grouped, group!.id)));
    expect(names(edit.membersOf(view(apart, site))).sort()).toEqual(['a', 'b']);
  });

  test('formulas ask about them', () => {
    const cell = (name: string, formula: string, id: string) => done(held, edit.setCell(held, undefined, pathOf(held, id), name, { formula }));
    const wide = cell('User.Wide', 'CONTAINERSHEETREF(1)!Width', a), count = cell('User.Count', 'CONTAINERSHEETREF(1)!CONTAINERMEMBERCOUNT()', a), none = cell('User.None', 'IFERROR(CONTAINERSHEETREF(1)!Width,7)', c);
    expect([Math.round(view(wide, a).number(edit.cellNamed('User.Wide')) * 72), view(count, a).number(edit.cellNamed('User.Count')), view(none, c).number(edit.cellNamed('User.None'))]).toEqual([190, 2, 7]);
    const more = done(count, edit.dropShapes(count, some(count, c), [-300, -200]));
    expect(view(more, a).number(edit.cellNamed('User.Count'))).toBe(3);
  });

  test('all of it is in the file, on both sides', async () => {
    const back = await read(await write(held));
    expect(back.pages[0]!.shapes.find(({ id }) => id === site)!.cells['Relationships']).toEqual({ value: 0, formula: `SUM(DEPENDSON(1,Sheet.${a}!SheetRef(),Sheet.${b}!SheetRef()))` });
    expect(back.pages[0]!.shapes.find(({ id }) => id === a)!.cells['Relationships']).toEqual({ value: 0, formula: `SUM(DEPENDSON(4,Sheet.${site}!SheetRef()))` });
    expect(names(edit.membersOf(view(back, site)))).toEqual(['a', 'b']);
  });
});

describe('lists', () => {
  const listed = edit.makeContainer(start, some(start, b, a, c), { list: true, title: 'Steps' }), row = done(start, listed), [list] = listed.ids as [string];

  test('keep their items one below another', () => {
    expect(names(edit.itemsOf(view(row, list)))).toEqual(['a', 'b', 'c']);
    expect([a, b, c].map((id) => at(row, id))).toEqual([[100, 100, 72, 36], [100, 145, 72, 36], [100, 190, 72, 36]]);
    expect(at(row, list).slice(3)).toEqual([18 + 5 * 9 + 3 * 36 - 9]);
  });

  test('a new container around several items takes their place in the outer list', () => {
    const wrapped = edit.makeContainer(row, some(row, b, c)), after = done(row, wrapped);
    expect(edit.itemsOf(view(after, list)).map(({ id }) => id)).toEqual([a, wrapped.ids[0]]);
    expect(names(edit.membersOf(view(after, wrapped.ids[0]!)))).toEqual(['b', 'c']);
  });

  test('a drag says where in the row, and the others make room', () => {
    const place = edit.dropPlace(row, some(row, c), [0, -80]);
    expect(place).toMatchObject({ container: list, as: 'item', index: 1 });
    expect(place!.bar![0][1]).toBeCloseTo(140.5, 3);
    const moved = done(row, edit.dropShapes(row, some(row, c), [0, -80]));
    expect(names(edit.itemsOf(view(moved, list)))).toEqual(['a', 'c', 'b']);
    expect([a, c, b].map((id) => at(moved, id)[1])).toEqual([100, 145, 190]);
  });

  test('close up when one is deleted, and go across as well', () => {
    const less = done(row, edit.deleteShapes(row, some(row, a)));
    expect([b, c].map((id) => at(less, id)[1])).toEqual([100, 145]);
    const across = done(row, edit.setContainer(row, some(row, list), { direction: 'right', spacing: 20, align: 1 }));
    expect([a, b, c].map((id) => at(across, id)[0])).toEqual([100, 192, 284]);
  });
});

describe('lanes', () => {
  const lanes = edit.insertLanes(start, P, { x: 60, y: 40, width: 600, height: 218 }, { lanes: ['Sales', 'Works'], title: 'Order' }), drawing = done(start, lanes), [list] = lanes.ids as [string], [sales, works] = edit.itemsOf(view(drawing, list));

  test('are as long as the list, and take shapes', () => {
    expect([at(drawing, sales!.id), at(drawing, works!.id)]).toEqual([[60, 58, 600, 100], [60, 158, 600, 100]]);
    const wide = done(drawing, edit.resizeShapes(drawing, some(drawing, list), 'e', [50, 0]));
    expect(at(wide, works!.id)).toEqual([60, 158, 650, 100]);
    expect(edit.dropPlace(drawing, some(drawing, a))).toMatchObject({ container: sales!.id, as: 'member' });
  });

  test('that change places take along what is in them', () => {
    const filled = done(drawing, edit.dropShapes(drawing, some(drawing, a), [0, 0])), swapped = done(filled, edit.putInto(filled, some(filled, works!.id), pathOf(filled, list), 0));
    expect([at(swapped, works!.id)[1], at(swapped, sales!.id)[1], at(swapped, a)]).toEqual([58, 158, [100, 200, 72, 36]]);
  });

  test('another one is like its neighbor, and empty', () => {
    const filled = done(drawing, edit.dropShapes(drawing, some(drawing, a), [0, 0])), more = done(filled, edit.insertItem(filled, pathOf(filled, list), 1, { title: 'Store' }));
    expect(edit.itemsOf(view(more, list)).map((lane) => [at(more, lane.id)[1], edit.membersOf(lane).length])).toEqual([[58, 1], [158, 0], [258, 0]]);
  });
});

describe('callouts', () => {
  const called = edit.addCallout(start, pathOf(start, a), { text: 'New', at: [220, 60] }), drawing = done(start, called), [callout] = called.ids as [string];
  const tip = (now: VisioDocument): number[] => { const { x, y } = JSON.parse(view(now, callout).string(edit.cellNamed('User.msvSDTargetIntersection')).replace(/PNT\((.*),(.*)\)/, '{"x":$1,"y":$2}')) as { x: number; y: number }; return [x * 72, 600 - y * 72].map(Math.round); };

  test('a blank callout already has an editable label in its insertion', () => {
    const added = edit.addCallout(start, pathOf(start, a)), now = done(start, added);
    const path = pathOf(now, added.ids[0]!);
    expect(edit.openText(now, path)).toMatchObject({ ops: [], selection: { focus: { path: [...path, 'text'], offset: 0 } } });
  });

  test('point at the edge of their shape and go where it goes', () => {
    expect(edit.targetOf(view(drawing, callout))?.id).toBe(a);
    expect(tip(drawing)).toEqual([172, 108]);
    const moved = done(drawing, edit.moveShapes(drawing, some(drawing, a), [10, 30]));
    expect([at(moved, callout), tip(moved)]).toEqual([[230, 90, 108, 36], [182, 138]]);
  });

  test('stay behind when moved alone, are deleted with their shape, and may be about another one', () => {
    const away = done(drawing, edit.moveShapes(drawing, some(drawing, callout), [0, 200]));
    expect(at(away, a)).toEqual([100, 100, 72, 36]);
    expect(done(drawing, edit.deleteShapes(drawing, some(drawing, a))).pages[0]!.shapes.some(({ id }) => id === callout)).toBe(false);
    const other = done(drawing, edit.attachCallout(drawing, pathOf(drawing, callout), c));
    expect([edit.calloutsOf(view(other, c)).length, edit.calloutsOf(view(other, a)).length]).toEqual([1, 0]);
  });
});
