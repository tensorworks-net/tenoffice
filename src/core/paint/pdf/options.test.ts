import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { tinyFont } from '../../../../test/tiny-font.ts';
import type { Warning } from '../../document/document.ts';
import { fileFonts, readFonts } from '../../fonts/files/index.ts';
import { encodePng } from '../../image/png.ts';
import type { LoadedImage } from '../images.ts';
import { type PdfOptions, toPdf, toPdfDecoding } from '../pdf.ts';
import { type Field, type Item, type Page, type Scene, solid, type Tag } from '../scene.ts';
import { readable } from './testing.ts';

const BLACK = [0, 0, 0, 1] as const;
const page = (scene: Scene = [], more: Partial<Page> = {}): Page => ({ width: 100, height: 200, scene, ...more });
const said = (text: string, y = 50): Item => ({ type: 'text', x: 5, y, text, width: 20, font: { family: 'Tiny', size: 10 }, fill: solid(BLACK) });
const tagged = (role: Tag['role'], ...items: Item[]): Item => ({ type: 'group', items, tag: { role } });
const read = (pages: readonly Page[], options?: PdfOptions): string => readable(toPdf(pages, options));
const count = (text: string, what: RegExp): number => text.match(what)?.length ?? 0;
const box: Scene = [{ type: 'path', path: [['M', 0, 0], ['L', 10, 10]], fill: solid(BLACK) }];
const fonts = fileFonts(readFonts(tinyFont()));

test('some of the pages, and never none', () => {
  expect(count(read([page(), page(), page()], { range: '2-' }), /\/Type \/Page\b/g)).toBe(2);
  expect(() => read([page()], { range: '4' })).toThrow('There are no pages 4');
});

test('bookmarks may be left out, or be open further down', () => {
  const pages = [page([tagged('H1', said('One')), tagged('H2', said('Two')), tagged('H3', said('Three'))])], outline = (options: PdfOptions) => /\/Type \/Outlines[^\n]*\/Count (\d)/.exec(read(pages, options))?.[1];
  expect([outline({}), outline({ view: { openLevels: 3 } }), outline({ outline: false })]).toEqual(['1', '3', undefined]);
});

test('what the reader shows first', () => {
  const text = read([page(), page()], { properties: { title: 'T' }, view: { page: 2, zoom: 'width', layout: 'pairs', cover: true, panel: 'thumbnails', hide: ['toolbar'], window: 'fit' } });
  expect(text).toMatch(/\/OpenAction \[\d+ 0 R\/FitH null\]\/PageLayout \/TwoColumnRight\/PageMode \/UseThumbs|\/OpenAction \[\d+ 0 R \/FitH null\]\/PageLayout \/TwoColumnRight\/PageMode \/UseThumbs/);
  expect(text).toMatch(/\/ViewerPreferences <<\/DisplayDocTitle true\/HideToolbar true\/FitWindow true>>/);
  expect(read([page()], { view: { fullScreen: true } })).toContain('/PageMode /FullScreen');
  expect(read([page()])).not.toMatch(/OpenAction|PageMode|PageLayout/);
});

test('files are inside of it, by name', () => {
  const data = new TextEncoder().encode('a;b'), text = read([page()], { attachments: [{ name: 'z.csv', data, type: 'text/csv', relation: 'Data' }, { name: 'a.txt', data }] });
  expect(text).toMatch(/\/EmbeddedFiles <<\/Names \[\(a\.txt\) \d+ 0 R ?\(z\.csv\)/);
  expect(text).toContain('/Subtype /text#2fcsv');
  expect(text).toMatch(/\/F \(z\.csv\)[^\n]*\/AFRelationship \/Data/);
  expect(count(text, /stream\na;b\nendstream/g)).toBe(2);
});

test('an archive with files in it is PDF/A-3', () => {
  const part = (attachments: PdfOptions['attachments']) => /<pdfaid:part>(\d)/.exec(read([page()], { archive: 'b', fonts, attachments }))![1];
  expect([part([]), part([{ name: 'a', data: Uint8Array.of(1) }])]).toEqual(['2', '3']);
});

// ---- pictures ----

const noise = (width: number, height: number): LoadedImage => {
  let last = 1;
  const next = (): number => { last = (last * 48271) % 2147483647; return last & 255; };
  const data = new Uint8Array(width * height * 4).map((_, i) => (i % 4 === 3 ? 255 : next())), canvas = createCanvas(width, height);
  const image = canvas.getContext('2d').createImageData(width, height);
  image.data.set(data);
  canvas.getContext('2d').putImageData(image, 0, 0);
  return { width, height, media: { type: 'image/png', data: encodePng({ width, height, data }) }, source: canvas as unknown as OffscreenCanvas };
};
const newCanvas = (width: number, height: number) => createCanvas(width, height) as unknown as OffscreenCanvas;

test('pictures are made as fine as they are shown largest', () => {
  const shown = (width: number): Item => ({ type: 'image', image: 'a', bounds: { x: 0, y: 0, width, height: width / 2 } });
  const images = new Map([['a', noise(400, 200)]]), widths = (options: PdfOptions, ...items: Item[]) => [...read([page(items)], { images, createCanvas: newCanvas, ...options }).matchAll(/\/Subtype \/Image\/Width (\d+)/g)].map(([, width]) => Number(width));
  expect(widths({}, shown(72))).toEqual([400]);
  expect(widths({ pictures: { density: 100 } }, shown(36), shown(72))).toEqual([100]);
  expect(widths({ pictures: { density: 1000 } }, shown(72))).toEqual([400]);
  expect(widths({ pictures: { density: 380 } }, shown(72))).toEqual([400]); // not worth it
});

test('a quality makes JPEG of what gets much smaller by it', () => {
  const images = new Map([['noise', noise(64, 64)], ['flat', { width: 64, height: 64, media: { type: '', data: encodePng({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(255) }) } }]]);
  const text = read([page([...images.keys()].map((image) => ({ type: 'image', image, bounds: { x: 0, y: 0, width: 50, height: 50 } })))], { images, createCanvas: newCanvas, pictures: { quality: 0.3 } });
  expect([count(text, /\/DCTDecode/g), count(text, /\/Subtype \/Image/g)]).toEqual([1, 2]);
});

// ---- forms and notes ----

const field = (more: Partial<Field>): Item => ({ type: 'group', items: [said('Ann')], field: { kind: 'text', name: 'Name', bounds: { x: 5, y: 40, width: 60, height: 12 }, ...more } });

test('a place that is hidden, and so has no size, is none to be filled in', () => {
  expect(read([page([field({ bounds: { x: 5, y: 40, width: 60, height: 0 } })])], { forms: true })).not.toContain('/Widget');
});

test('places are filled in only where that is asked for', () => {
  const text = read([page([field({ value: 'Ann', label: 'Your name', required: true, longest: 9 })])], { forms: true });
  expect(text).toMatch(/\/Subtype \/Widget\/Rect \[5 148 65 160\]/);
  expect(text).toMatch(/\/T \(Name\)\/TU \(Your name\)\/FT \/Tx\/Ff 2\/V \(Ann\)\/MaxLen 9\/DA \(\/Helvetica 11 Tf 0 0 0 rg\)/);
  expect(text).toMatch(/\/AcroForm <<\/Fields \[\d+ 0 R\]/);
  expect(read([page([field({})])])).not.toContain('AcroForm');
});

test('those of one name are one field, unless they are of another kind', () => {
  const text = read([page([field({}), field({}), field({ kind: 'choice', choices: [{ text: 'One', value: '1' }, { text: 'Two' }], value: 'One' })])], { forms: true });
  expect(count(text, /\/T \(Name\)/g)).toBe(1);
  expect(text).toMatch(/\/Kids \[\d+ 0 R \d+ 0 R\]/);
  expect(text).toMatch(/\/T \(Name 2\)[^\n]*\/V \(1\)\/Opt \[\[\(1\) ?\(One\)\] ?\(Two\)\]/);
});

test('boxes and buttons have both looks', () => {
  const box = (kind: 'checkbox' | 'radio', checked: boolean): Item => field({ kind, checked, name: kind, other: [] }), text = read([page([box('checkbox', true), box('radio', false), box('radio', true)])], { forms: true });
  expect(text).toMatch(/\/AP <<\/N <<\/Yes \d+ 0 R\/Off \d+ 0 R>>>>\/AS \/Yes/);
  expect(text).toMatch(/\/AP <<\/N <<\/Off \d+ 0 R\/Choice1 \d+ 0 R>>>>\/AS \/Off/);
  expect(text).toMatch(/\/T \(radio\)[^\n]*\/V \/Choice2/);
});

test('remarks are notes, on words or beside them, and are printed only in an archive', () => {
  const notes = [{ text: 'Why?', author: 'Ann', date: '2026-01-02T03:04:05Z', x: 10, y: 20, on: [{ x: 10, y: 20, width: 30, height: 10 }] }, { text: 'Hm', x: 50, y: 60 }];
  const text = read([page(box, { notes })]);
  expect(text).toMatch(/\/Subtype \/Highlight\/Rect \[10 170 40 180\]\/Contents \(Why\?\)\/T \(Ann\)\/M \(D:20260102030405Z\)[^\n]*\/F 0\/[^\n]*\/QuadPoints \[10 180 40 180 10 170 40 170\]/);
  expect(text).toMatch(/\/Subtype \/Text\/Rect \[50 124 66 140\]/);
  expect(read([page(box, { notes })], { archive: 'b', fonts })).toMatch(/\/Subtype \/Highlight[^\n]*\/F 4/);
});

// ---- reading aloud ----

function told(pages: readonly Page[], options: PdfOptions = {}): { readonly text: string; readonly missing: readonly string[] } {
  const missing: string[] = [];
  return { text: read(pages, { accessible: true, fonts, ...options, onWarning: ({ message, where }: Warning) => { missing.push(where ? `${message}: ${where}` : message); } }), missing };
}

test('it says that it can be read aloud only if nothing is missing', () => {
  const figure = (alt?: string): Item => ({ type: 'group', items: box, tag: { role: 'Figure', ...(alt && { alt }) } }), properties = { title: 'T', language: 'en' };
  const good = told([page([figure('A line')])], { properties }), bad = told([page([figure()]), page(), page([figure()])]);
  expect([good.text.includes('<pdfuaid:part>1'), good.missing]).toEqual([true, []]);
  expect([bad.text.includes('pdfuaid:part>1'), bad.missing]).toEqual([false, ['Pictures without a description: pages 1, 3', 'The document does not say its language', 'The document has no title']]);
});

test('the first heading is the title if there is no other', () => {
  const { text, missing } = told([page([tagged('H1', said('Chairs'))])], { properties: { language: 'en' } });
  expect([text.includes('/Title (Chairs)'), missing]).toEqual([true, []]);
});

test('what can be opened is in the tree, also a link in a header, and a note says something even if it is empty', () => {
  const link: Item = { type: 'group', items: [said('Home')], link: { url: 'https://example.org', bounds: { x: 0, y: 0, width: 9, height: 9 } } };
  const { text } = told([page([tagged('Artifact', link), tagged('P', said('A'))], { notes: [{ x: 5, y: 5, text: '' }] })]);
  expect([count(text, /\/S \/Link/g), count(text, /\/Subtype \/Link[^\n]*\/StructParent \d/g), count(text, /\/Contents <FEFF2026>/g)]).toEqual([1, 1, 1]);
  expect(read([page([tagged('Artifact', link), tagged('P', said('A'))])])).not.toMatch(/\/S \/Link/);
  const picture: Item = { type: 'group', items: box, link: { anchor: 'top', bounds: { x: 0, y: 0, width: 9, height: 9 } } };
  expect(told([page([picture])]).text).toMatch(/\/Subtype \/Link[^\n]*\/Contents \(top\)/);
});

test('no level of headings is left out, and rows of tables are of one length', () => {
  const cell = (role: 'TH' | 'TD', columns = 1): Item => ({ type: 'group', items: [said('A')], tag: { role, columns } });
  const { text } = told([page([tagged('H2', said('A')), tagged('H5', said('B')), tagged('H3', said('C')), tagged('Table', tagged('TR', cell('TH', 3)), tagged('TR', cell('TD')))])]);
  expect([...text.matchAll(/\/S \/(H\d)/g)].map(([, level]) => level)).toEqual(['H1', 'H2', 'H2']);
  expect(count(text, /\/S \/TD/g)).toBe(3);
});

test('pictures are decoded one after the other, and only those that cannot stay as they are', async () => {
  const canvas = createCanvas(80, 80);
  canvas.getContext('2d').fillRect(0, 0, 80, 80);
  const jpeg: LoadedImage = { width: 80, height: 80, media: { type: 'image/jpeg', data: new Uint8Array(canvas.toBuffer('image/jpeg')) } };
  const other: LoadedImage = { width: 8, height: 8, media: { type: 'image/webp', data: new Uint8Array(canvas.toBuffer('image/webp')) } }, asked: LoadedImage[] = [];
  const images = new Map([['jpeg', jpeg], ['copy', { ...jpeg, media: { ...jpeg.media, data: jpeg.media.data.slice() } }], ['webp', other]]), bounds = { x: 0, y: 0, width: 36, height: 36 };
  const scene: Item[] = [...images.keys()].map((image) => ({ type: 'image', image, bounds }));
  const written = (options: PdfOptions) => toPdfDecoding([{ ...page(), scene }], { images, createCanvas: newCanvas, ...options }, async (image) => { asked.push(image); return canvas as unknown as OffscreenCanvas; });
  const pdf = readable(await written({}));
  expect(asked).toEqual([other]);
  expect(count(pdf, /\/Subtype \/Image/g)).toBe(2); // the copy is the same picture
  asked.length = 0;
  await written({ pictures: { density: 36 } });
  expect(asked).toEqual([jpeg, other]);
});
