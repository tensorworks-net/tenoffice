import { expect, test } from 'vitest';
import { Draft } from '../drawing/edit/draft.ts';
import type { Drawing } from '../drawing/model.ts';
import { richText } from '../text/text.ts';
import { readDrawings } from './clipboard-read.ts';
import { bringDrawings, clipOf, DRAWINGS_TYPE, drawingsFrom, withDrawings, writeDrawings } from './clipboard.ts';

const frame = { x: 10, y: 20, width: 30, height: 40 }, png = { type: 'image/png', data: new Uint8Array([1, 2, 3]), name: 'pen.png' };
const picture: Drawing = { type: 'picture', id: '1', frame, image: { type: 'image', media: 'a.png' } };
const shape: Drawing = { type: 'shape', id: '2', frame, geometry: { preset: 'rect' }, text: richText('a.png'), formula: 'S!$A$1', extra: '<x/>' };
const chart: Drawing = { type: 'chart', id: '3', frame, chart: { plots: [], axes: [], series: [{ index: 0, plot: 'p', values: { formula: 'S!$A$1:$A$2', values: [1, 2] } }] } };

test('drawings bring along the files they need, and nothing of the cells and parts they had', () => {
  const { drawings, media } = clipOf([{ type: 'group', id: '4', frame, inner: frame, children: [picture, shape] }, chart], { 'a.png': png, 'b.png': png });
  expect(Object.keys(media)).toEqual(['a.png']);
  expect(drawings[0]).toEqual({ type: 'group', id: '4', frame, inner: frame, children: [picture, { type: 'shape', id: '2', frame, geometry: { preset: 'rect' }, text: richText('a.png') }] });
  expect(drawings[1]).toMatchObject({ chart: { workbook: { edited: true }, series: [{ values: { values: [1, 2] } }] } });
  expect(JSON.stringify(drawings)).not.toContain('S!');
});

test('they come through as text, and get the files of the document where they go', () => {
  const clip = clipOf([picture, shape], { 'a.png': png }), read = readDrawings(writeDrawings(clip))!;
  expect(read).toEqual(clip);
  const draft = new Draft<unknown>({ media: { 'other.png': { ...png, name: 'same.png' }, 'a.png': { type: 'image/png', data: new Uint8Array([9]) } } });
  const [own, words] = bringDrawings(draft, read);
  expect(own).toMatchObject({ image: { media: 'other.png' } }); // it is there already
  expect(words).toMatchObject({ text: richText('a.png') });
  const empty = new Draft<{ media: Record<string, unknown> }>({ media: {} }), [again] = bringDrawings(empty, read);
  expect(empty.document.media[(again as { image: { media: string } }).image.media]).toEqual(png);
});

test('a part that leads to others leads to them there too', () => {
  const data = { type: 'application/xml', data: new Uint8Array([5]), name: '/ppt/diagrams/data1.xml', relationships: [{ id: 'rId1', type: 'image', target: 'a.png' }] };
  const clip = clipOf([{ type: 'diagram', id: '1', frame, parts: { data: 'data.xml' } }], { 'data.xml': data, 'a.png': png });
  expect(Object.keys(clip.media).sort()).toEqual(['a.png', 'data.xml']);
  const draft = new Draft<{ media: Record<string, typeof data> }>({ media: {} }), [diagram] = bringDrawings(draft, readDrawings(writeDrawings(clip))!), { media } = draft.document;
  const { name, relationships: [one] = [] } = media[(diagram as unknown as { parts: { data: string } }).parts.data]!;
  expect([name, media[one!.target]?.name]).toEqual([undefined, 'pen.png']);
});

test.each([
  ['no text of ours', 'x'], ['another version', '{"tenoffice":2,"drawings":[]}'], ['none', '{"tenoffice":1,"drawings":[]}'],
  ['what no drawing is', JSON.stringify({ tenoffice: 1, drawings: [{ type: 'shape', id: '1', frame, geometry: 5 }] })],
  ['one that is nowhere', JSON.stringify({ tenoffice: 1, drawings: [{ type: 'shape', id: '1' }] })],
  ['a file that is none', JSON.stringify({ tenoffice: 1, drawings: [shape].map(({ formula: _, extra: __, ...one }) => one), media: { a: { type: 5, data: 'AAAA' } } })],
])('%s is not taken', (_, source) => expect(readDrawings(source)).toBeUndefined());

test('where a browser drops types of our own, the drawings copied last are known by their mark', async () => {
  const clip = clipOf([picture], { 'a.png': png }), { [DRAWINGS_TYPE]: own, ...known } = withDrawings({ 'text/html': '<p>x</p>' }, clip);
  expect(await drawingsFrom({ 'text/html': `<html><body>${known['text/html']}</body></html>` })).toBe(clip);
  expect(await drawingsFrom({ [DRAWINGS_TYPE]: own! })).toEqual(clip);
  withDrawings({}, clip);                  // something else was copied since
  expect(await drawingsFrom(known)).toBeUndefined();
});
