import { expect, test } from 'vitest';
import type { Chart } from '../../../core/chart/model.ts';
import type { Drawing } from '../../../core/drawing/model.ts';
import { DRAWINGS_TYPE } from '../../../core/edit/clipboard.ts';
import { readDrawings } from '../../../core/edit/clipboard-read.ts';
import { richText } from '../../../core/text/text.ts';
import { environment, workbookOf } from '../../layout/testing.ts';
import type { SheetDrawing } from '../../model.ts';
import { copyDrawings } from './drawings.ts';

const on = (drawing: Drawing, more: Partial<SheetDrawing> = {}, x = 50): SheetDrawing => ({ anchor: { x, y: 20, width: 40, height: 30 }, drawing, ...more });
const box = (text: string, more: Partial<Extract<Drawing, { type: 'shape' }>> = {}): Drawing => ({ type: 'shape', id: '1', geometry: { preset: 'rect' }, text: richText(text), ...more });
const solid = (rgb: string) => ({ type: 'solid', color: { rgb } }) as const;
const media = { 'a.png': { type: 'image/png', data: new Uint8Array([1, 2, 3]) } }, cells = { A1: 'Apples', B1: 3, B2: { value: 5, format: { number: '0.00' } } };
const copyOf = (...drawings: SheetDrawing[]) => copyDrawings({ ...workbookOf({ cells, drawings }), media }, 0, drawings, environment);

test('a shape says where it was and how large its letters are, for the usual size is another one elsewhere', () => {
  const { clip } = copyOf(on(box('Hello')), on(box('Large', { listStyle: { base: { character: { size: 20 } }, levels: [] } }), {}, 100));
  expect(clip.drawings).toMatchObject([
    { frame: { x: 50, y: 20, width: 40, height: 30 }, listStyle: { base: { character: { size: 11 } } } }, { frame: { x: 100 }, listStyle: { base: { character: { size: 20 } } } },
  ]);
});

test('what is taken from cells goes along as it is now', () => {
  const chart: Chart = { plots: [], axes: [], series: [{ index: 0, plot: 'p', name: { formula: 'Sheet1!$A$1', values: ['old'] }, values: { formula: 'Sheet1!$B$1:$B$2', values: [0, 0] } }] };
  const { clip } = copyOf(on(box('old', { formula: 'Sheet1!$B$2' })), on({ type: 'group', id: '2', inner: { x: 0, y: 0, width: 1, height: 1 }, children: [{ type: 'chart', id: '3', frame: { x: 0, y: 0, width: 1, height: 1 }, chart }] }));
  expect(clip.drawings[0]).toMatchObject({ text: richText('5.00') });
  expect(clip.drawings[1]).toMatchObject({ children: [{ chart: { workbook: { edited: true }, series: [{ name: { values: ['Apples'] }, values: { values: [3, 5] } }] } }] });
  expect(JSON.stringify(clip.drawings)).not.toContain('Sheet1');
});

test('other programs get text for a text box, the file for a picture and a painting of all else', () => {
  const textBox = box('To <do>', { textBox: true, fill: solid('FFFFFF'), line: { fill: solid('000000') } }), picture: Drawing = { type: 'picture', id: '2', description: 'A cat', image: { type: 'image', media: 'a.png' } };
  const { clipboard: { 'text/html': page = '', 'text/plain': text } } = copyOf(on(textBox), on(picture), on(box('White', { fill: solid('203040') })));
  expect(page).toMatch(/<p[^>]*><span style="[^"]*font-size:11pt[^"]*">To &lt;do&gt;<\/span><\/p>/);
  expect(page).toMatch(/<img src="data:image\/png;base64,AQID" alt="A cat" width="53" height="40"/);
  expect(page.match(/data:image\/svg\+xml;base64,/g)).toHaveLength(1);
  expect(page).not.toContain('White');
  expect(text).toBe('To <do>\nWhite');
});

test('what only this program or a sheet can show is a picture elsewhere', () => {
  const { clip } = copyOf(on(box('Button'), { control: '<x/>', image: { type: 'image', media: 'a.png' } }),
    on(box(''), { slicer: { caption: 'Fruit', items: { from: 'pivot', list: [{ text: 'Apples', chosen: true }] } } }));
  expect(clip.drawings).toMatchObject([{ type: 'picture', image: { media: 'a.png' } }, { type: 'picture', image: { media: 'slicer-1.svg' } }]);
  expect(clip.media['slicer-1.svg']?.type).toBe('image/svg+xml');
});

test('what is written is what can be read again', () => {
  const { clip, clipboard } = copyOf(on(box('Hello', { fill: solid('FF0000') })), on({ type: 'picture', id: '2', image: { type: 'image', media: 'a.png' } }));
  expect(readDrawings(clipboard[DRAWINGS_TYPE]!)).toEqual(clip);
});
