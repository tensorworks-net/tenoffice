import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { GroupItem, Scene } from '../../core/paint/scene.ts';
import { createPresentation, read, write, type NewPresentation } from '../index.ts';
import { pages } from './index.ts';

const environment = { fonts: fixedFonts() };
const deck = (count: number, more: NewPresentation = {}) => createPresentation({ slides: Array.from({ length: count }, (_, i) => ({ title: `Slide ${i + 1}`, notes: `Say ${i + 1}`, slideNumber: true })), ...more });
const slidesOn = (scene: Scene): number[][] => scene.filter((item): item is GroupItem => item.type === 'group' && item.transform !== undefined).map(({ transform }) => transform!.map(Math.round)).map(([, , , , x, y]) => [x!, y!]);
const itemsIn = (scene: Scene): GroupItem[] => scene.flatMap((item) => (item.type === 'group' ? [item, ...itemsIn(item.items)] : []));
const linesOn = (scene: Scene): number => scene.filter((item) => item.type === 'path' && item.path.length === 2).length;

test('one slide to a page, and those with notes', () => {
  const all = deck(3), hidden = { ...all, slides: all.slides.map((slide, i) => (i === 1 ? { ...slide, hidden: true } : slide)) };
  expect([...pages(all, environment)].map(({ width, height }) => [width, height])).toEqual([[960, 540], [960, 540], [960, 540]]);
  expect([[...pages(hidden, environment)].length, [...pages(hidden, environment, { hidden: true })].length]).toEqual([2, 3]);
  const [first] = [...pages(all, environment, { what: 'notes' })], text = JSON.stringify(first!.scene);
  expect([first!.width, first!.height, text.includes('Slide 1'), text.includes('Say 1')]).toEqual([540, 720, true, true]);
});

test('notes beside the slide, on a page that lies', () => {
  const bare = deck(1), all = { ...bare, slides: [...bare.slides, { ...bare.slides[0]!, id: 'x', notes: undefined }] as typeof bare.slides };
  const [page, silent] = [...pages(all, environment, { what: 'notes', beside: true })], [slide] = slidesOn(page!.scene);
  const said = page!.scene.findLast((item): item is GroupItem => item.type === 'group' && JSON.stringify(item).includes('Say 1'))!, [, , , , left] = itemsIn([said]).find(({ transform }) => transform)!.transform!;
  expect([page!.width, page!.height]).toEqual([720, 540]);
  expect([slide![0], left > 360, JSON.stringify(silent!.scene).includes('Click')]).toEqual([36, true, false]);
});

test('without colors, as the print settings say', () => {
  const all = deck(2), inBlue = { ...all, slides: all.slides.map((slide) => ({ ...slide, background: { fill: { type: 'solid', color: { rgb: '0000FF' } } } as const })) };
  const hasBackground = (options: Parameters<typeof pages>[2]) => JSON.stringify([...pages(inBlue, environment, options)][0]!.scene).includes('"source":"background"');
  expect([hasBackground({}), hasBackground({ colors: 'gray' }), hasBackground({ colors: 'blackWhite', what: 'handouts' })]).toEqual([true, false, false]);
});

test('handouts in rows or in columns', () => {
  const at = (perPage: 1 | 2 | 3 | 4 | 6 | 9, down = false) => slidesOn([...pages(deck(9), environment, { what: 'handouts', perPage, down })][0]!.scene);
  const rowsAndColumns = (places: number[][]) => [new Set(places.map(([x]) => x)).size, new Set(places.map(([, y]) => y)).size];
  expect([1, 2, 3, 4, 6, 9].map((count) => rowsAndColumns(at(count as 1)))).toEqual([[1, 1], [1, 2], [1, 3], [2, 2], [2, 3], [3, 3]]);
  const [first, second] = at(4), [, below] = at(4, true);
  expect([second![1] === first![1], below![0] === first![0]]).toEqual([true, true]);
  const lying = [...pages(deck(6, { notesWidth: 720, notesHeight: 540 }), environment, { what: 'handouts' })][0]!;
  expect(rowsAndColumns(slidesOn(lying.scene))).toEqual([3, 2]);
});

test('three to a page have lines beside them, and all pages their number', () => {
  const [first, second] = [...pages(deck(4), environment, { what: 'handouts', perPage: 3 })], numbers = (scene: Scene) => JSON.stringify(scene.slice(0, scene.findIndex((item) => item.type === 'group' && item.transform)));
  expect([linesOn(first!.scene), linesOn(second!.scene)]).toEqual([21, 7]);
  expect([numbers(first!.scene).includes('"text":"1"'), numbers(second!.scene).includes('"text":"2"')]).toEqual([true, true]);
  expect(Object.keys(second!.anchors!)).toHaveLength(1);
});

test('how somebody wants it printed is kept in the file', async () => {
  const print = { what: 'handouts', perPage: 9, colors: 'gray', hidden: false, framed: true } as const;
  expect((await read(await write(deck(1, { print })))).print).toEqual(print);
  expect((await read(await write(deck(1, { print: { what: 'notes' } })))).print).toEqual({ what: 'notes' });
});
