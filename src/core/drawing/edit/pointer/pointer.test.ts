import { describe, expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../../document/op.ts';
import type { Drawing, Frame, Group, Picture, Shape } from '../../model.ts';
import { boundsOf } from '../transform.ts';
import { shape } from '../insert.ts';
import type { DrawingSelection } from '../places.ts';
import { DrawingPointer, paintGrips, type HeldKeys, type PointerOptions, type Tool } from './index.ts';
import { cropping, eraser, highlighter, PointEditing, pen, pointByPoint, scribble } from './modes/index.ts';

interface Page { readonly shapes: readonly Drawing[]; readonly media?: unknown }

const frame = (x: number, y: number, width = 100, height = 50, more: Partial<Frame> = {}): Frame => ({ x, y, width, height, ...more });
const box = (id: string, own: Frame, more: Partial<Shape> = {}): Shape => ({ type: 'shape', id, name: id, geometry: { preset: 'rect' }, frame: own, ...more });
const group = (id: string, children: Drawing[], own: Frame): Group => ({ type: 'group', id, name: id, children, frame: own, inner: { x: own.x, y: own.y, width: own.width, height: own.height } });
const two: Page = { shapes: [box('a', frame(100, 100)), box('b', frame(300, 300))] };
const grouped: Page = { shapes: [group('g', [box('a', frame(100, 100)), box('b', frame(300, 100))], frame(100, 100, 300, 50)), box('c', frame(100, 300))] };

// What is there by the boxes alone.
const hit = ({ shapes }: Page, [x, y]: readonly [number, number]): Path[] => {
  const find = (drawings: readonly Drawing[], list: Path): Path[] => {
    for (const [i, drawing] of [...drawings.entries()].reverse()) {
      const at = [...list, i], own = boundsOf(drawing.frame!);
      if (drawing.type === 'group') { const inner = find(drawing.children, [...at, 'children']); if (inner.length) return [at, ...inner]; }
      else if (x >= own.x && y >= own.y && x <= own.x + own.width && y <= own.y + own.height) return [at];
    }
    return [];
  };
  return find(shapes, ['shapes']);
};

const KEYS: HeldKeys = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
type At = readonly [number, number];

// Somebody with a mouse, who sees `page` and has `selection` selected.
class Hand {
  selection: DrawingSelection | undefined;
  steps = 0;
  page: Page;
  readonly pointer: DrawingPointer<Page>;
  constructor(page: Page, options: Partial<PointerOptions<Page>> = {}) {
    this.page = page;
    this.pointer = new DrawingPointer<Page>({ hit, list: () => ['shapes'], rectangle: true, ...options });
  }
  tell(at: At, phase: 'down' | 'drag' | 'up', keys: Partial<HeldKeys> = {}): Edit<DrawingSelection> | undefined {
    const edit = this.pointer.point(this.page, this.selection, { at, phase, event: { ...KEYS, ...keys } });
    if (edit?.ops.length) { this.steps++; this.page = applyAll(this.page, edit.ops); }
    if (edit) this.selection = edit.selection;
    return edit;
  }
  click(at: At, keys?: Partial<HeldKeys>): this { this.tell(at, 'down', keys); this.tell(at, 'up', keys); return this; }
  drag(from: At, to: At, keys?: Partial<HeldKeys>): this {
    this.tell(from, 'down', keys);
    this.tell([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], 'drag', keys);
    this.tell(to, 'drag', keys);
    this.tell(to, 'up', keys);
    return this;
  }
  get selected(): string[] { return (this.selection?.drawings ?? []).map(({ path }) => path.filter((key) => key !== 'shapes' && key !== 'children').join('.')); }
  frame(index = 0): Frame { return this.page.shapes[index]!.frame!; }
}

describe('selecting', () => {
  test('a click selects, with Shift or Ctrl one more, and again one less', () => {
    const hand = new Hand(two).click([150, 120]);
    expect(hand.selected).toEqual(['0']);
    expect(hand.click([350, 320], { shiftKey: true }).selected).toEqual(['0', '1']);
    expect(hand.click([150, 120], { ctrlKey: true }).selected).toEqual(['1']);
    expect(hand.click([150, 120]).selected).toEqual(['0']);
    expect(hand.click([10, 10]).selected).toEqual([]);
    expect(hand.steps).toBe(0);
  });

  test('of several the one that is clicked remains, but only when the button is let go of', () => {
    const hand = new Hand(two).click([150, 120]).click([350, 320], { shiftKey: true });
    hand.tell([140, 120], 'down');
    expect(hand.selected).toEqual(['0', '1']);
    hand.tell([140, 120], 'up');
    expect(hand.selected).toEqual(['0']);
  });

  test('a group first, then what is in it, and there the others at once', () => {
    const hand = new Hand(grouped).click([150, 120]);
    expect(hand.selected).toEqual(['0']);
    expect(hand.click([150, 120]).selected).toEqual(['0.0']);
    expect(hand.click([350, 120]).selected).toEqual(['0.1']);
    expect(hand.click([150, 120], { shiftKey: true }).selected).toEqual(['0.1', '0.0']);
    expect(hand.click([150, 320], { shiftKey: true }).selected).toEqual(['1']); // which is not in the group
    expect(hand.click([350, 120]).selected).toEqual(['0']);
  });

  test('a rectangle selects what is wholly in it', () => {
    const hand = new Hand(two);
    hand.tell([50, 50], 'down');
    hand.tell([420, 340], 'drag');
    expect(hand.pointer.dragged(hand.page, hand.selection)).toMatchObject({ box: { x: 50, y: 50, width: 370, height: 290 }, edit: { ops: [], selection: { drawings: [{ path: ['shapes', 0] }] } } });
    hand.tell([420, 360], 'up');
    expect(hand.selected).toEqual(['0', '1']);
    expect(hand.drag([50, 50], [220, 160]).selected).toEqual(['0']);
    expect(hand.drag([280, 280], [420, 360], { shiftKey: true }).selected).toEqual(['0', '1']);
  });

  test('and besides that what was selected, unless another has deleted it meanwhile', () => {
    const hand = new Hand(two).click([350, 320]);
    hand.drag([80, 80], [210, 160], { shiftKey: true });
    expect(hand.selected).toEqual(['1', '0']);
    hand.click([350, 320]).tell([80, 80], 'down', { shiftKey: true });
    hand.page = { shapes: [two.shapes[0]!] };
    hand.selection = { drawings: [] };     // as the editor maps it
    hand.tell([210, 160], 'drag', { shiftKey: true });
    hand.tell([210, 160], 'up', { shiftKey: true });
    expect(hand.selected).toEqual(['0']);
  });

  test('beside the drawings it is not up to the pointer where text or cells are', () => {
    const hand = new Hand(two, { rectangle: false }).click([150, 120]);
    expect(hand.tell([10, 10], 'down')).toBeUndefined();
    expect(hand.tell([20, 10], 'drag')).toBeUndefined();
    expect(hand.selected).toEqual(['0']);
  });

  test('what is locked against it is not selected', () => {
    expect(new Hand({ shapes: [box('a', frame(100, 100), { locks: ['select'] })] }).click([150, 120]).selected).toEqual([]);
  });
});

describe('moving', () => {
  test('is one edit, made when the button is let go of', () => {
    const hand = new Hand(two);
    hand.tell([150, 120], 'down');
    hand.tell([160, 130], 'drag');
    expect(hand.page).toBe(two);
    const dragged = hand.pointer.dragged(hand.page, hand.selection)!;
    expect(applyAll(hand.page, dragged.edit.ops).shapes[0]!.frame).toMatchObject({ x: 110, y: 110 });
    hand.tell([170, 150], 'drag');
    hand.tell([170, 150], 'up');
    expect(hand.steps).toBe(1);
    expect(hand.frame()).toMatchObject({ x: 120, y: 130 });
    expect(hand.pointer.dragged(hand.page, hand.selection)).toBeUndefined();
  });

  test('goes on from where another has moved it meanwhile', () => {
    const hand = new Hand(two);
    hand.tell([150, 120], 'down');
    hand.tell([160, 120], 'drag');
    hand.page = applyAll(hand.page, [{ path: ['shapes', 0, 'frame', 'y'], set: 200 }]);
    hand.tell([160, 120], 'up');
    expect(hand.frame()).toMatchObject({ x: 110, y: 200 });
  });

  test('a hand that trembles does not move anything', () => {
    const hand = new Hand(two);
    hand.tell([150, 120], 'down');
    hand.tell([151, 121], 'drag');
    hand.tell([151, 121], 'up');
    expect([hand.steps, hand.selected]).toEqual([0, ['0']]);
  });

  test('with Shift along one axis, with Ctrl a copy', () => {
    expect(new Hand(two).drag([150, 120], [190, 130], { shiftKey: true }).frame()).toMatchObject({ x: 140, y: 100 });
    const hand = new Hand(two).drag([150, 120], [190, 130], { ctrlKey: true });
    expect(hand.page.shapes.map(({ frame }) => frame!.x)).toEqual([100, 300, 140]);
    expect(hand.selected).toEqual(['2']);
  });

  test('snaps to the others, and with Alt does not', () => {
    const options = { snap: () => ({}) }, hand = new Hand(two, options);
    hand.tell([150, 120], 'down');
    hand.tell([347, 120], 'drag');
    expect(hand.pointer.dragged(hand.page, hand.selection)!.lines!.map(({ axis, at }) => [axis, at])).toEqual([['x', 300], ['x', 350], ['x', 400]]);
    hand.tell([347, 120], 'up');
    expect(hand.frame()).toMatchObject({ x: 300, y: 100 });
    expect(new Hand(two, options).drag([150, 120], [347, 120], { altKey: true }).frame()).toMatchObject({ x: 297 });
  });

  test('a copy is aligned with what it is a copy of', () => {
    const options = { snap: () => ({ within: { x: 0, y: 0, width: 306, height: 600 } }) }; // whose middle is 3 beside that of the first
    expect(new Hand(two, options).drag([150, 120], [150, 320], { ctrlKey: true }).page.shapes[2]!.frame).toMatchObject({ x: 100, y: 300 });
    expect(new Hand(two, options).drag([150, 120], [150, 320]).frame()).toMatchObject({ x: 103 });
  });

  test('Escape calls it off, whatever the hand does then', () => {
    const hand = new Hand(two);
    hand.tell([150, 120], 'down');
    hand.tell([250, 120], 'drag');
    expect(hand.pointer.cancel()).toBe(true);
    hand.tell([260, 120], 'drag');
    hand.tell([260, 120], 'up');
    expect([hand.steps, hand.selected]).toEqual([0, ['0']]);
    expect(hand.pointer.cancel()).toBe(false);
    expect(hand.drag([150, 120], [250, 120]).steps).toBe(1);
  });
});

describe('the handles', () => {
  test('of a corner and of a side size it, with Shift in proportion and with Ctrl about the middle', () => {
    const sized = (from: At, to: At, keys?: Partial<HeldKeys>) => new Hand(two).click([150, 120]).drag(from, to, keys).frame();
    expect(sized([200, 150], [230, 160])).toMatchObject({ x: 100, y: 100, width: 130, height: 60 });
    expect(sized([100, 125], [80, 170])).toMatchObject({ x: 80, y: 100, width: 120, height: 50 });
    expect(sized([200, 150], [300, 200], { shiftKey: true })).toMatchObject({ width: 200, height: 100 });
    expect(sized([200, 125], [210, 125], { ctrlKey: true })).toMatchObject({ x: 90, width: 120 });
  });

  test('sizing snaps the side that moves, in proportion only the nearer one', () => {
    const page: Page = { shapes: [box('a', frame(100, 100)), box('b', frame(303, 420))] }, options = { snap: () => ({}) };
    expect(new Hand(page, options).click([150, 120]).drag([200, 125], [301, 125]).frame()).toMatchObject({ x: 100, width: 203 });
    const inProportion = new Hand(page, options).click([150, 120]).drag([200, 150], [301, 201], { shiftKey: true }).frame();
    expect(inProportion.width).toBeCloseTo(203, 2);
    expect(inProportion.height).toBeCloseTo(101.5, 2);
  });

  test('sizing goes as far as another is wide, and shows that they are', () => {
    const page: Page = { shapes: [box('a', frame(100, 100)), box('b', frame(500, 420, 160, 90))] }, options = { snap: () => ({}) };
    const hand = new Hand(page, options).click([150, 120]);
    hand.tell([200, 125], 'down');
    hand.tell([258, 125], 'drag');
    expect(hand.pointer.dragged(hand.page, hand.selection)).toMatchObject({ gaps: [{ axis: 'x', from: 500, to: 660 }, { axis: 'x', from: 100, to: 260 }] });
    hand.tell([258, 125], 'up');
    expect(hand.frame()).toMatchObject({ x: 100, width: 160 });
    expect(new Hand(page, options).click([150, 120]).drag([200, 125], [228, 125], { ctrlKey: true }).frame()).toMatchObject({ x: 72, width: 156 }); // both sides move
  });

  test('the one above turns it, with Shift in steps', () => {
    const [grip] = new Hand(two).pointer.grips(two, { drawings: [{ path: ['shapes', 0] }] }).grips.filter(({ grip }) => grip.does === 'rotate');
    expect(grip!.at).toEqual([150, 80]);
    expect(new Hand(two).click([150, 120]).drag([150, 80], [300, 125]).frame().rotation).toBeCloseTo(90, 5);
    expect(new Hand(two).click([150, 120]).drag([150, 80], [297, 140], { shiftKey: true }).frame().rotation).toBeCloseTo(90, 5);
  });

  test('two fingers size it, move it with their middle and turn it once they mean to', () => {
    const hand = new Hand(two).click([150, 120]), pinch = (from: readonly [At, At], to: readonly [At, At]): boolean => {
      const { page, pointer } = hand, down = pointer.pinch(page, hand.selection, 'down', from, from);
      pointer.pinch(page, hand.selection, 'drag', from, to);
      const seen = pointer.dragged(page, hand.selection), up = pointer.pinch(page, hand.selection, 'up', from, to);
      if (down && up) hand.page = applyAll(page, up.ops);
      expect(seen?.edit.ops).toEqual(down && up?.ops);
      return down !== undefined;
    };
    expect(pinch([[125, 125], [175, 125]], [[110, 145], [210, 145]])).toBe(true); // twice as far apart, and 10 and 20 further on
    expect(hand.frame()).toMatchObject({ x: 60, y: 95, width: 200, height: 100 });
    pinch([[110, 145], [210, 145]], [[110, 142], [210, 148]]);
    expect(hand.frame().rotation ?? 0).toBe(0); // fingers are never quite level
    pinch([[110, 145], [210, 145]], [[160, 95], [160, 195]]);
    expect([Math.round(hand.frame().width), Math.round(hand.frame().height), hand.frame().rotation]).toEqual([200, 100, 90]);
    expect(pinch([[400, 100], [450, 100]], [[400, 100], [500, 100]])).toBe(false); // beside it they are for the page
  });

  test('several are sized together, by the box around them', () => {
    const hand = new Hand(two).click([150, 120]).click([350, 320], { shiftKey: true }).drag([400, 350], [700, 600]);
    expect(hand.page.shapes.map(({ frame }) => frame)).toMatchObject([{ x: 100, y: 100, width: 200, height: 100 }, { x: 500, y: 500, width: 200, height: 100 }]);
  });

  test('the yellow ones change the form', () => {
    const page: Page = { shapes: [box('a', frame(100, 100, 100, 100), { geometry: { preset: 'star4', adjust: { adj: 10000 } } })] };
    // Where the handle is, the grips say; without presets there is none.
    const grips = new Hand(page).pointer.grips(page, { drawings: [{ path: ['shapes', 0] }] }).grips;
    expect(grips.filter(({ grip }) => grip.does === 'adjust')).toEqual([]);
  });

  test('something small can still be moved, and has no handles between its corners', () => {
    const small: Page = { shapes: [box('a', frame(100, 100, 12, 12))] }, hand = new Hand(small).click([106, 106]);
    expect(hand.pointer.grips(small, hand.selection).grips).toHaveLength(5);
    expect(hand.drag([106, 106], [206, 106]).frame()).toMatchObject({ x: 200, width: 12 });
  });

  test('what is locked has none of them', () => {
    const page: Page = { shapes: [box('a', frame(100, 100), { locks: ['resize', 'rotate', 'move'] })] }, hand = new Hand(page).click([150, 120]);
    expect(hand.pointer.grips(page, hand.selection)).toMatchObject({ outlines: [{}], grips: [] });
    expect(hand.drag([150, 120], [250, 120]).steps).toBe(0);
    expect(hand.pointer.cursor(page, hand.selection, [150, 120])).toBe('default');
  });

  test('the arrows of the cursor are turned with the drawing', () => {
    const page: Page = { shapes: [box('a', frame(100, 100, 100, 100, { rotation: 45 }))] }, { pointer, selection } = new Hand(page).click([150, 120]);
    expect(pointer.cursor(two, { drawings: [{ path: ['shapes', 0] }] }, [200, 125])).toBe('ew-resize');
    expect(pointer.cursor(page, selection, [185.4, 114.6])).toBe('nesw-resize');
    expect(pointer.cursor(page, selection, [150, 150])).toBe('move');
    expect(pointer.cursor(page, selection, [500, 500])).toBeUndefined();
  });

  test('are where the drawing is seen, if that is elsewhere', () => {
    const matrix = () => [2, 0, 0, 2, 1000, 0] as const, hand = new Hand(two, { matrix, hit: () => [['shapes', 0]] });
    hand.click([1250, 220]);
    expect(hand.pointer.grips(two, hand.selection).outlines[0]!.corners[0]).toEqual([1200, 200]);
    expect(hand.drag([1400, 300], [1420, 320]).frame()).toMatchObject({ width: 110, height: 60 });
    expect(hand.drag([1250, 240], [1270, 240]).frame()).toMatchObject({ x: 110, y: 100 });
  });
});

describe('connectors', () => {
  const linked: Page = { shapes: [box('a', frame(100, 100)), box('b', frame(300, 300)), box('l', frame(10, 10, 50, 50), { geometry: { preset: 'line' }, connector: {} })] };

  test('an end holds on to what it is dragged to', () => {
    const hand = new Hand(linked).click([12, 12]);
    expect(hand.pointer.grips(hand.page, hand.selection)).toMatchObject({ outlines: [], grips: [{ at: [10, 10] }, { at: [60, 60] }] });
    hand.tell([60, 60], 'down');
    hand.tell([102, 124], 'drag');
    expect(hand.pointer.dragged(hand.page, hand.selection)!.sites).toHaveLength(4);
    hand.tell([102, 124], 'up');
    expect((hand.page.shapes[2] as Shape).connector).toMatchObject({ end: { shape: 'a' } });
    expect(hand.frame(2)).toMatchObject({ width: 90, height: 115 });
    expect(hand.pointer.grips(hand.page, hand.selection).grips[1]).toMatchObject({ isHeld: true });
  });

  test('a new one from shape to shape', () => {
    const hand = new Hand(two);
    hand.pointer.draw({ line: { arrow: 'end' } });
    hand.drag([200, 125], [350, 300]);
    expect((hand.page.shapes[2] as Shape).connector).toMatchObject({ start: { shape: 'a' }, end: { shape: 'b' } });
    expect(hand.pointer.tool).toBeUndefined();
  });
});

describe('drawing', () => {
  const tool: Tool = { make: (own) => shape('ellipse', own) };

  test('from corner to corner, with Shift as wide as high, with Ctrl from the middle', () => {
    const drawn = (keys?: Partial<HeldKeys>) => { const hand = new Hand(two); hand.pointer.draw(tool); return hand.drag([500, 500], [560, 480], keys); };
    expect(drawn().frame(2)).toMatchObject({ x: 500, y: 480, width: 60, height: 20 });
    expect(drawn({ shiftKey: true }).frame(2)).toMatchObject({ x: 500, y: 440, width: 60, height: 60 });
    expect(drawn({ ctrlKey: true }).frame(2)).toMatchObject({ x: 440, y: 480, width: 120, height: 40 });
    expect(drawn().selected).toEqual(['2']);
  });

  test('a click gives it a size, and one tool can draw more', () => {
    const hand = new Hand(two);
    hand.pointer.draw({ ...tool, size: [30, 20], stays: true });
    hand.click([500, 500]).click([10, 10]);
    expect(hand.page.shapes).toHaveLength(4);
    expect(hand.frame(3)).toMatchObject({ x: 10, y: 10, width: 30, height: 20 });
    expect([hand.pointer.cancel(), hand.pointer.tool]).toEqual([true, undefined]);
  });
});

test('a pen writes stroke after stroke, a highlighter over them, and an eraser takes away what they made and nothing else', () => {
  const hand = new Hand({ shapes: [box('a', frame(100, 100))] }), draw = (...way: At[]): void => { hand.tell(way[0]!, 'down'); for (const at of way.slice(1)) hand.tell(at, 'drag'); hand.tell(way.at(-1)!, 'up'); };
  const names = (): (string | undefined)[] => hand.page.shapes.map(({ name }) => name);
  hand.pointer.draw(pen({ color: { rgb: 'C00000' }, width: 2 }));
  draw([110, 110], [120, 130], [130, 110]);
  expect(hand.selection).toEqual({ drawings: [] });
  draw([140, 110], [140.1, 110]);
  expect(hand.page.shapes.slice(1)).toMatchObject([
    { geometry: { custom: {} }, fill: { type: 'none' }, line: { fill: { type: 'solid', color: { rgb: 'C00000' } }, width: 2, cap: 'round', join: 'round' } },
    { geometry: { preset: 'ellipse' }, frame: { x: 139, y: 109, width: 2, height: 2 }, fill: { type: 'solid', color: { rgb: 'C00000' } } },
  ]);
  hand.pointer.draw(highlighter());
  draw([100, 300], [200, 300]);
  expect(hand.page.shapes[3]).toMatchObject({ line: { fill: { color: { rgb: 'FFFF00', changes: [['alpha', 0.5]] } }, width: 12 } });
  const steps = hand.steps;
  hand.pointer.draw(eraser());
  hand.tell([120, 90], 'down');
  hand.tell([120, 120], 'drag');
  expect(applyAll(hand.page, hand.pointer.dragged(hand.page, hand.selection)!.edit.ops).shapes).toHaveLength(3);
  hand.tell([140, 110], 'drag');
  hand.tell([160, 110], 'drag');
  expect(names()).toHaveLength(4);
  hand.tell([160, 110], 'up');
  expect([names(), hand.steps]).toEqual([['a', 'Ink 3'], steps + 1]);
  hand.pointer.cancel();
  expect(hand.pointer.tool).toBeUndefined();
});

test('copies made one after the other are as far apart as the first was put from the original, and have names of their own', () => {
  const hand = new Hand({ shapes: [box('a', frame(100, 100), { name: 'Oval 3' }), box('b', frame(100, 200))] });
  const again = (): void => { const edit = hand.pointer.duplicate(hand.page, hand.selection!); hand.page = applyAll(hand.page, edit.ops); hand.selection = edit.selection; };
  hand.click([150, 125]);
  hand.drag([150, 125], [280, 125], { ctrlKey: true });
  again();
  again();
  expect(hand.page.shapes.map(({ name, frame }) => [name, frame!.x, frame!.y])).toEqual([['Oval 3', 100, 100], ['b', 100, 200], ['Oval 4', 230, 100], ['Oval 5', 360, 100], ['Oval 6', 490, 100]]);
  hand.click([150, 225]);
  again();
  expect(hand.page.shapes.at(-1)!.frame).toMatchObject({ x: 118, y: 218 });
  hand.drag([160, 240], [160, 340]);
  again();
  expect(hand.page.shapes.at(-1)!.frame).toMatchObject({ x: 136, y: 436 });
});

test('what the hand draws is a smooth line of few points, and closed where it comes back to the beginning', () => {
  const by = (along: (share: number) => At, count = 200): { readonly shape: Shape; readonly points: number } => {
    const hand = new Hand({ shapes: [] }), way = Array.from({ length: count + 1 }, (_, i) => along(i / count));
    hand.pointer.draw(scribble());
    hand.tell(way[0]!, 'down');
    for (const at of way.slice(1)) hand.tell(at, 'drag');
    hand.tell(way.at(-1)!, 'up');
    const shape = hand.page.shapes[0] as Shape, commands = shape?.geometry && 'custom' in shape.geometry ? shape.geometry.custom.paths[0]!.commands : [];
    return { shape, points: commands.length };
  };
  const wave = by((share) => [100 + 300 * share, 200 + 50 * Math.sin(share * 4 * Math.PI)]);
  expect(wave.shape).toMatchObject({ fill: { type: 'none' }, frame: { x: 100, y: expect.closeTo(150, -1), width: 300, height: expect.closeTo(100, -1) } });
  expect(wave.points).toBeLessThan(15);
  const ring = by((share) => [200 + 50 * Math.cos(share * 2 * Math.PI), 200 + 50 * Math.sin(share * 2 * Math.PI)]);
  expect(ring.shape.fill).toBeUndefined();
  expect(ring.shape.frame).toMatchObject({ x: expect.closeTo(150, -0.4), y: expect.closeTo(150, -0.4), width: expect.closeTo(100, -1) });
  expect(by((share) => [share, 0]).shape).toBeUndefined();
});

describe('from click to click', () => {
  const start = (tool = pointByPoint()): Hand => {
    const hand = new Hand({ shapes: [] });
    hand.pointer.draw(tool);
    return hand.click([100, 100]).click([200, 100]).click([200, 200]);
  };

  test('a shape is closed by a click on its first point, and all of it is one step', () => {
    const hand = start();
    expect([hand.steps, hand.pointer.tool !== undefined]).toEqual([0, true]);
    hand.click([101, 101]);
    expect([hand.steps, hand.pointer.tool, hand.selected, hand.frame()]).toEqual([1, undefined, ['0'], frame(100, 100, 100, 100)]);
    expect((hand.page.shapes[0] as Shape).fill).toBeUndefined();
  });

  test('a line ends with a second click on its last point, or with Enter', () => {
    const twice = start().click([200, 200]), entered = start();
    entered.page = applyAll(entered.page, entered.pointer.finish(entered.page, undefined)!.ops);
    for (const { page } of [twice, entered]) expect(page.shapes).toMatchObject([{ fill: { type: 'none' }, frame: { x: 100, y: 100, width: 100, height: 100 } }]);
    expect(entered.pointer.finish(entered.page, undefined)).toBeUndefined();
    expect(start().click([200, 200]).pointer.finish(twice.page, undefined)).toBeUndefined();
  });

  test('one sees where it would go next, with the button held or not', () => {
    const hand = start(), width = (): number => applyAll(hand.page, hand.pointer.dragged(hand.page, undefined)!.edit.ops).shapes[0]!.frame!.width;
    expect(hand.pointer.over([400, 200])).toBe(true);
    expect(width()).toBe(300);
    hand.tell([400, 200], 'down');
    hand.tell([500, 210], 'drag', { shiftKey: true });
    expect(width()).toBeCloseTo(400, -1);
    expect(hand.page.shapes).toHaveLength(0);
  });

  test('Escape gives up the points first, and then the tool', () => {
    const { pointer } = start();
    expect([pointer.cancel(), pointer.tool !== undefined, pointer.over([0, 0]), pointer.cancel(), pointer.tool, pointer.cancel()]).toEqual([true, true, false, true, undefined, false]);
  });

  test('a curve goes through its points, and a double click at the beginning draws nothing', () => {
    const hand = start(pointByPoint({}, { curved: true })).click([200, 200]), { geometry } = hand.page.shapes[0] as Shape;
    expect(JSON.stringify(geometry)).toContain('cubicTo');
    const none = new Hand({ shapes: [] });
    none.pointer.draw(pointByPoint());
    none.click([10, 10]).click([10, 10]);
    expect([none.page.shapes, none.pointer.tool !== undefined]).toEqual([[], true]);
  });
});

describe('modes', () => {
  test('the points of a shape are moved, and new ones are made on its outline', () => {
    const hand = new Hand(two).click([150, 120]), points = new PointEditing();
    hand.pointer.edit(points);
    expect(hand.pointer.grips(hand.page, hand.selection).grips).toHaveLength(4);
    hand.drag([200, 150], [250, 180]);
    expect(hand.frame()).toMatchObject({ x: 100, y: 100, width: 150, height: 80 });
    hand.drag([140, 100], [140, 60]);
    expect(hand.frame()).toMatchObject({ x: 100, y: 60, height: 120 });
    expect(hand.pointer.grips(hand.page, hand.selection).grips).toHaveLength(5);
    expect(points.node).toEqual({ contour: 0, node: 1 });
    hand.click([350, 320]);
    expect(hand.pointer.mode).toBeUndefined();
  });

  test('a picture is cut at its sides, and moved behind them', () => {
    const picture: Picture = { type: 'picture', id: 'p', name: 'p', frame: frame(100, 100, 100, 100), image: { type: 'image', media: 'm' } }, hand = new Hand({ shapes: [picture] }).click([150, 120]);
    hand.pointer.edit(cropping);
    hand.drag([200, 150], [150, 150]);
    expect(hand.page.shapes[0]).toMatchObject({ frame: { width: 50 }, image: { crop: { left: 0, right: 0.5 } } });
    hand.drag([125, 150], [115, 150]);
    expect(hand.page.shapes[0]).toMatchObject({ frame: { x: 100, width: 50 }, image: { crop: { left: 0.1, right: 0.4 } } });
  });
});

test('the grips are painted as large at every zoom, and while dragging not those that would be in the way', () => {
  const { pointer, page, selection } = new Hand(two).click([150, 120]), grips = pointer.grips(page, selection);
  const width = (zoom: number): number => { const item = paintGrips(grips, undefined, { zoom }).at(-1); return item?.type === 'path' ? item.stroke!.width * zoom : 0; };
  expect(width(1)).toBe(width(4));
  expect(paintGrips(grips)).toHaveLength(1 + 1 + 9);
  expect(paintGrips(grips, { edit: { ops: [], selection: { drawings: [] } }, lines: [{ axis: 'x', at: 5, from: 0, to: 9 }] })).toHaveLength(2);
});
