// What is in every file that PowerPoint itself wrote (661 of the corpus were looked through), and so in ours.
import { expect, test } from 'vitest';
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import type { Shape } from '../../core/drawing/model.ts';
import { createPresentation } from '../create.ts';
import type { Presentation } from '../model.ts';
import { openFile, type PptFile } from './file.ts';
import { T, TEXT } from './names.ts';
import { write } from './write.ts';

const SHAPES = 0xf003, SHAPE = 0xf004, OPTIONS = 0xf00b, LAST_OPTIONS = 0xf122, CLIENT = 0xf011, METRO = 937, NAME = 896, COMPLEX = 0x8000, BLIP = 0x4000;
const blank = createPresentation(), [slide] = blank.slides, [masterId = ''] = blank.masterOrder;
const open = async (presentation: Presentation): Promise<PptFile> => openFile(await write(presentation), {});
const u16 = ({ data }: OleRecord, at = 0): number => data[at]! | (data[at + 1]! << 8);
// All records of a kind, at any depth.
const all = (inside: OleRecord, type: number): OleRecord[] => records(inside).flatMap((record) => [...(record.type === type ? [record] : []), ...(record.version === 15 ? all(record, type) : [])]);
const properties = (table: OleRecord): Map<number, number> => new Map(Array.from({ length: table.instance }, (_, i) => [u16(table, i * 6) & 0x3fff, u16(table, i * 6)]));

test('a master has one level for titles and five for all else, also where kinds of text say nothing of their own', async () => {
  const [master] = (await open(blank)).all(T.MainMaster), styles = records(master!).filter(({ type }) => type === T.TextMasterStyle);
  expect(new Map(styles.map((style) => [style.instance, u16(style)]))).toEqual(new Map([
    [TEXT.title, 1], [TEXT.body, 5], [TEXT.notes, 5], [TEXT.other, 5], [TEXT.centerBody, 5], [TEXT.centerTitle, 1], [TEXT.halfBody, 5], [TEXT.quarterBody, 5],
  ]));
});

test('what is longer than a number has both marks in the table of properties', async () => {
  const box: Shape = { type: 'shape', id: '2', name: 'A name', frame: { x: 0, y: 0, width: 72, height: 72 }, geometry: { preset: 'rect' } };
  const [page] = (await open({ ...blank, slides: [{ ...slide!, shapes: [box] }] })).all(T.Slide);
  expect(all(page!, OPTIONS).flatMap((table) => properties(table).get(NAME) ?? [])).toEqual([NAME | COMPLEX | BLIP]);
});

test('the DrawingML of a background is where that of shapes is', async () => {
  const fill = { type: 'gradient', angle: 45, stops: [{ at: 0, color: { theme: 'accent1', changes: [['lumMod', 0.6]] } }, { at: 1, color: { theme: 'accent2' } }] } as const;
  const [page] = (await open({ ...blank, slides: [{ ...slide!, shapes: [], background: { fill } }] })).all(T.Slide), drawing = records(all(page!, T.Drawing)[0]!)[0]!;
  const background = records(drawing).find(({ type }) => type === SHAPE)!, has = (type: number): boolean => records(background).some((table) => table.type === type && properties(table).has(METRO));
  expect(records(drawing).map(({ type }) => type)).toContain(SHAPES);
  expect([has(OPTIONS), has(LAST_OPTIONS)]).toEqual([false, true]);
});

test('says how far away slides are seen, and the languages of a text that says none', async () => {
  const { document } = await open({ ...blank, guides: [{ direction: 'vertical', at: 100 }] }), views = all(document, T.SlideViewInfo).map((view) => records(view).map(({ type }) => type));
  expect(views.length).toBeGreaterThan(0);
  for (const view of views) expect(view.slice(0, 2)).toEqual([T.SlideViewInfoAtom, T.ZoomViewInfoAtom]);
  expect(all(document, T.TextSpecialInfoDefaults).map(({ data }) => data.length)).toEqual([10]);
});

test('placeholders of a master say how large they are', async () => {
  const [master] = (await open(blank)).all(T.MainMaster), sizes = all(master!, CLIENT).flatMap((client) => { const atom = findRecord(records(client), T.Placeholder); return atom ? [[atom.data[4], atom.data[5]]] : []; });
  const types = blank.masters[masterId]!.shapes.flatMap(({ placeholder }) => placeholder?.type ?? []);
  expect(types).toEqual(['title', 'body', 'date', 'footer', 'slideNumber']);
  expect(sizes).toEqual([[1, 0], [2, 0], [7, 1], [9, 2], [8, 2]]);
});
