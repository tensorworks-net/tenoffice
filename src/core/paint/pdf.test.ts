import { createCanvas } from '@napi-rs/canvas';
import { expect, test, vi } from 'vitest';
import { profiled } from '../../../test/scenes.ts';
import { tinyFont } from '../../../test/tiny-font.ts';
import type { Rgba } from '../color.ts';
import type { Media } from '../document/document.ts';
import { encodePng } from '../image/png.ts';
import { fileFonts, readFonts } from '../fonts/files/index.ts';
import type { LoadedImage } from './images.ts';
import { type PdfOptions, toPdf } from './pdf.ts';
import { latin, readable } from './pdf/testing.ts';
import { type GradientPaint, type Item, type Page, rectPath, type Scene, solid, type Tag, type TextItem } from './scene.ts';

const BLACK: Rgba = [0, 0, 0, 1], RED: Rgba = [255, 0, 0, 1];
const page = (scene: Scene, more: Partial<Page> = {}): Page => ({ width: 100, height: 200, scene, ...more });
const box = rectPath({ x: 10, y: 20, width: 30, height: 40 });
const newCanvas = (width: number, height: number): OffscreenCanvas => createCanvas(width, height) as unknown as OffscreenCanvas;
const read = (pages: readonly Page[], options?: PdfOptions): string => readable(toPdf(pages, options));
// What the first page draws.
const drawn = (scene: Scene, options?: PdfOptions): string[] => {
  const text = read([page(scene)], options);
  return [...text.matchAll(/stream\n(1 0 0 -1 0 200 cm[^]*?)\nendstream/g)][0]![1]!.split('\n').slice(1);
};

test('the file says where its table of objects is', () => {
  const data = toPdf([page([])]), text = latin(data);
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
  expect(text.slice(start)).toMatch(/^\d+ 0 obj\n<<\/Type \/XRef/);
  expect(text.startsWith('%PDF-1.7\n')).toBe(true);
});

test('the same pages give the same file', () => {
  const pages = [page([{ type: 'path', path: box, fill: solid(RED) }])];
  expect(toPdf(pages)).toEqual(toPdf(pages));
});

test('what is set already is not set again, and is again after a group', () => {
  expect(drawn([
    { type: 'path', path: box, fill: solid(RED) },
    { type: 'path', path: box, fill: solid(RED) },
    { type: 'group', items: [{ type: 'path', path: box, fill: solid(BLACK) }] },
    { type: 'path', path: box, fill: solid(RED) },
  ])).toEqual(['1 0 0 rg', '10 20 30 40 re f', '10 20 30 40 re f', 'q', '0 0 0 rg', '10 20 30 40 re f', 'Q', '10 20 30 40 re f']);
});

test('text is stretched to the width it was laid out with', () => {
  const text = { type: 'text', x: 5, y: 50, text: 'Hé', font: { family: 'Arial', size: 10 }, fill: solid(BLACK) } as const;
  expect(drawn([{ ...text, width: 12.78 }])).toContain('BT 1 0 0 -1 5 50 Tm <48e9> Tj ET');
  expect(drawn([{ ...text, width: 25.56 }])).toContain('BT 2 0 0 -1 5 50 Tm <48e9> Tj ET');
});

test('text without a paint is there to be found, but not seen', () => {
  expect(drawn([{ type: 'text', x: 5, y: 50, text: 'x', width: 5, font: { family: 'Arial', size: 10 } }])).toContain('3 Tr');
});

test('a gradient that fades has a mask, one that does not has none', () => {
  const fill: GradientPaint = { type: 'linear', from: [0, 0], to: [10, 0], stops: [{ at: 0, color: BLACK }, { at: 1, color: RED }] };
  expect(read([page([{ type: 'path', path: box, fill }])])).not.toContain('/SMask');
  expect(read([page([{ type: 'path', path: box, fill: { ...fill, stops: [fill.stops[0]!, { at: 1, color: [255, 0, 0, 0] }] } }])])).toContain('/SMask <</S /Luminosity');
});

test('a printer pattern keeps its dots as one shared image, other patterns keep paths', () => {
  const tile: Scene = [
    { type: 'path', path: rectPath({ x: 0, y: 0, width: 0.24, height: 0.12 }), fill: solid(RED) },
    { type: 'path', path: rectPath({ x: 0, y: 0.12, width: 0.24, height: 0.12 }), fill: solid(BLACK) },
  ];
  const fill = { type: 'pattern', width: 0.24, height: 0.24, tile } as const;
  const bitmap = { width: 2, height: 2, data: Uint8Array.of(255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255) };
  const dots = page([{ type: 'path', path: box, fill: { ...fill, bitmap } }]);
  const pdf = read([dots, { ...dots, height: 400 }]);
  expect(pdf.match(/\/Subtype \/Image/g)).toHaveLength(1);
  expect(pdf).toContain('/Width 2/Height 2');
  expect(pdf).toContain('0.24 0 0 -0.24 0 0.24 cm');
  const paths = read([page([{ type: 'path', path: box, fill }])]);
  expect(paths).not.toContain('/Subtype /Image');
  expect(paths).toContain('0 0 0.24 0.12 re f');
});

test('a JPEG goes in as it is, a PNG with its own compression', () => {
  const jpeg = new Uint8Array(createCanvas(8, 8).toBuffer('image/jpeg')), png = encodePng({ width: 2, height: 1, data: Uint8Array.of(255, 0, 0, 255, 0, 0, 0, 255) });
  const image = (id: string, data: Uint8Array): [string, LoadedImage] => [id, { width: 8, height: 8, media: { type: '', data } }];
  const text = read([page(['a', 'b', 'a'].map((image) => ({ type: 'image', image, bounds: { x: 0, y: 0, width: 10, height: 10 } })))], { images: new Map([image('a', jpeg), image('b', png)]) });
  expect(text).toContain(latin(jpeg));
  expect(text).toContain('/Filter /FlateDecode/DecodeParms <</Predictor 15/Colors 3/BitsPerComponent 8/Columns 2>>');
  expect(text.match(/\/Subtype \/Image/g)).toHaveLength(2);
});

test('pictures with a profile keep their colors by it, and all with the same one share it', () => {
  const image = (id: string, media: Media): [string, LoadedImage] => [id, { width: 40, height: 30, media }];
  const images = new Map([image('a', profiled()), image('b', profiled(20)), image('c', { type: '', data: encodePng({ width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 255) }) })]);
  const text = read([page([...images.keys()].map((image) => ({ type: 'image', image, bounds: { x: 0, y: 0, width: 10, height: 10 } })))], { images });
  const [first, second, ...more] = [...text.matchAll(/ColorSpace \[\/ICCBased (\d+) 0 R\]/g)].map(([, ref]) => ref);
  expect(first).toBeDefined();
  expect([second, more]).toEqual([first, []]);
  expect(text.match(/\/ColorSpace \/DeviceRGB/g)).toHaveLength(1);
  expect(text.split('\n').find((line) => line.startsWith('<</N 3/Alternate /DeviceRGB'))).toBeDefined();
});

test('links lead to addresses and to places in the document', () => {
  const link = (link: object): Scene[number] => ({ type: 'group', items: [], transform: [1, 0, 0, 1, 10, 0], link: { bounds: { x: 0, y: 20, width: 30, height: 10 }, ...link } });
  const text = read([page([link({ url: 'https://example.org/(a)' }), link({ anchor: 'Übersicht' })]), page([], { anchors: { 'Übersicht': [0, 150], a: [0, 0] } })]);
  expect(text).toContain('/Rect [10 170 40 180]/Border [0 0 0]/F 4/StructParent 0/Contents (https://example.org/\\(a\\))/A <</S /URI/URI (https://example.org/\\(a\\))>>');
  expect(text).toContain('/Dest <FEFF00DC006200650072007300690063006800740074>'.replace('0074>', '>'));
  expect(text).toMatch(/\/Dests <<\/Names \[\(a\) \[\d+ 0 R \/XYZ 0 200 null\] <FEFF00DC[^>]*> \[\d+ 0 R \/XYZ 0 50 null\]\]>>/);
});

test('what is in a transparent group fades as one, also in a group in it, and keeps its links', () => {
  const red = { type: 'path', path: box, fill: solid(RED) } as const, link = { url: 'https://example.org', bounds: { x: 0, y: 20, width: 30, height: 10 } };
  const faded = (items: Scene): Scene => [{ type: 'group', opacity: 0.5, transform: [1, 0, 0, 1, 10, 0], items: [{ type: 'group', items, link }] }];
  expect(read([page(faded([red]))])).not.toContain('/S /Transparency');
  const text = read([page(faded([red, red]))]);
  expect(text).toContain('/S /Transparency');
  expect(text).toContain('/Rect [10 170 40 180]');
});

test('what is blended does so in a form of its own', () => {
  const red = { type: 'path', path: box, fill: solid(RED) } as const;
  const text = read([page([{ type: 'group', items: [red, { type: 'group', blend: 'multiply', items: [red] }] }])]);
  expect(text.match(/\/S \/Transparency/g)).toHaveLength(1);
  expect(text).toContain('/BM /Multiply');
});

test('a drawing that is transparent fades as one', () => {
  const drawing = { width: 10, height: 10, media: { type: '', data: new Uint8Array() }, scene: [{ type: 'path', path: box, fill: solid(RED) }] } as const;
  const shown = (opacity: number) => read([page([{ type: 'image', image: 'a', bounds: { x: 0, y: 0, width: 10, height: 10 }, opacity }])], { images: new Map([['a', drawing]]) });
  expect(shown(1)).not.toContain('/S /Transparency');
  expect(shown(0.5)).toContain('/S /Transparency');
});

test('what is transparent and has a shadow fades with it as one', () => {
  const lines = drawn([{ type: 'group', opacity: 0.5, items: [{ type: 'path', path: box, fill: solid(RED) }], effects: [{ type: 'shadow', dx: 5, dy: 5, blur: 2, color: BLACK }] }], { createCanvas: newCanvas });
  expect(lines.filter((line) => line.endsWith(' Do'))).toHaveLength(1);
});

test('shadows are drawn on an OffscreenCanvas if there is one, and else it is said that they are missing', () => {
  const said: string[] = [], onWarning = ({ message }: { readonly message: string }): void => { said.push(message); };
  const group = { type: 'group', items: [{ type: 'path', path: box, fill: solid(BLACK) }] } as const, shaded: Scene = [{ ...group, effects: [{ type: 'shadow', dx: 2, dy: 2, blur: 4, color: BLACK }] }];
  const shadows = (scene: Scene): number => read([page(scene), page(scene)], { onWarning }).match(/\/SMask/g)?.length ?? 0;
  expect([shadows([group]), said.length]).toEqual([0, 0]);
  expect([shadows(shaded), said.length]).toEqual([0, 1]);
  expect(said[0]).toContain('give createCanvas');
  vi.stubGlobal('OffscreenCanvas', function (width: number, height: number) { return newCanvas(width, height); });
  try {
    expect([shadows(shaded) > 0, said.length]).toEqual([true, 1]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a shadow is a mask over one color, and is there once for all pages', () => {
  const group = { type: 'group', effects: [{ type: 'shadow', dx: 2, dy: 2, blur: 4, color: [200, 0, 0, 0.5] }], items: [{ type: 'path', path: box, fill: solid(BLACK) }] } as const;
  const text = read([page([group]), page([group])], { createCanvas: newCanvas });
  expect(text.match(/\/Subtype \/Image/g)).toHaveLength(2);
  expect(text).toMatch(/\/Subtype \/Image\/Width 1\/Height 1[^\n]*\/SMask/);
});

test('an outline counts the lines that are open', () => {
  const text = read([page([])], { outline: [{ title: 'A', page: 0, children: [{ title: 'A1', page: 0 }, { title: 'A2', page: 0 }] }, { title: 'B', page: 0, closed: true, children: [{ title: 'B1', page: 0 }] }] });
  expect(text).toMatch(/\/Type \/Outlines\/First \d+ 0 R\/Last \d+ 0 R\/Count 4/);
  expect(text).toMatch(/\/Title \(A\)[^\n]*\/Count 2/);
  expect(text).toMatch(/\/Title \(B\)[^\n]*\/Count -1/);
});

test('tagged groups make the structure tree, and what has no tag is passed over', () => {
  const text = { type: 'text', x: 5, y: 50, text: 'x', width: 5, font: { family: 'Arial', size: 10 }, fill: solid(BLACK) } as const;
  const scene: Scene = [
    { type: 'path', path: box, fill: solid(RED) },
    { type: 'group', tag: { role: 'H1' }, items: [text] },
    { type: 'group', tag: { role: 'P', id: 'p' }, items: [text, { type: 'group', tag: { role: 'Figure', alt: 'A box' }, items: [{ type: 'path', path: box, fill: solid(RED) }] }, text] },
  ];
  const all = read([page(scene), page([{ type: 'group', tag: { role: 'P', id: 'p', continued: true }, items: [text] }])]);
  expect([...drawn(scene).join('\n').matchAll(/(\/\w+)[^\n]*(BMC|BDC)/g)].map(([, role]) => role)).toEqual(['/Artifact', '/H1', '/P', '/Figure', '/P']);
  expect(all.match(/\/S \/P\/P/g)).toHaveLength(1);      // it goes on, on the second page
  expect(read([page(scene), page(scene)]).match(/\/S \/P\/P/g)).toHaveLength(2); // the same is there twice
  expect(all).toContain('/Alt (A box)');
  expect(drawn([text]).join()).not.toContain('Artifact');
});

// ---- for people who listen, search and copy ----

const said = (text: string, more: Partial<TextItem> = {}): TextItem => ({ type: 'text', x: 5, y: 50, text, width: 5, font: { family: 'Arial', size: 10 }, fill: solid(BLACK), ...more });
// The elements of the structure, without what they refer to: each after those that are in it.
const elements = (all: string): string[] => [...all.matchAll(/<<\/Type \/StructElem\/S \/(\w+)\/P \d+ 0 R(.*)\/K/g)].map(([, role, more]) => role! + more!);

test('the document is in the language of its first text, and what is in another says so', () => {
  const scene = [said('One', { language: 'en-GB' }), said('two', { language: 'en-GB' }), said('drei', { language: 'de-DE' }), said('four', { language: 'en-GB' })];
  expect(read([page(scene)])).toContain('/Lang (en-GB)');
  expect(drawn(scene).filter((line) => line.endsWith('BDC'))).toEqual(['/P <</MCID 0>> BDC', '/P <</MCID 1/Lang (de-DE)>> BDC', '/P <</MCID 2>> BDC']);
  expect(read([page([said('1', { language: 'x-none' }), ...scene])])).toContain('/Lang (en-GB)');
  expect(read([page([said('1', { language: 'x-none' })])])).not.toContain('/Lang');
  expect(read([page(scene)], { properties: { language: 'fr' } })).toMatch(/\/Type \/Catalog.*\/Lang \(fr\)/);
});

test('text without a tag is a paragraph, also in what is transparent, but not what is to be passed over', () => {
  expect(elements(read([page([said('a'), { type: 'group', items: [said('b')], opacity: 0.5 }, { type: 'group', tag: { role: 'Artifact' }, items: [{ type: 'group', items: [said('c')] }] }])]))).toEqual(['P', 'P', 'Document']);
  expect(elements(read([page([{ type: 'path', path: box, fill: solid(RED) }])]))).toEqual([]);
});

test('heads of tables say of what, and cells how many they span', () => {
  const cell = (tag: Tag): Item => ({ type: 'group', tag, items: [said('x')] });
  const row: Item = { type: 'group', tag: { role: 'TR' }, items: [cell({ role: 'TH' }), cell({ role: 'TH', scope: 'Row' }), cell({ role: 'TD', columns: 2, rows: 3 }), cell({ role: 'TD', columns: 1 })] };
  expect(elements(read([page([{ type: 'group', tag: { role: 'Table' }, items: [row] }])]))).toEqual([
    'TH/A <</O /Table/Scope /Column>>', 'TH/A <</O /Table/Scope /Row>>', 'TD/A <</O /Table/ColSpan 2/RowSpan 3>>', 'TD', 'TR', 'Table', 'Document',
  ]);
});

test('a link in several pieces is one element, which knows where to click', () => {
  const link = { url: 'https://example.org/', bounds: { x: 0, y: 0, width: 5, height: 5 } };
  const all = read([page([{ type: 'group', tag: { role: 'P' }, items: [{ type: 'group', link, items: [said('a')] }, { type: 'group', link, items: [said('b')] }, said('c')] }])]);
  expect(elements(all)).toEqual(['Link', 'P', 'Document']);
  expect(all.match(/\/Type \/OBJR/g)).toHaveLength(2);
  expect(all.match(/\/Subtype \/Link[^\n]*\/StructParent \d/g)).toHaveLength(2);
  const inside = read([page([{ type: 'group', link: { ...link, url: undefined, anchor: 'there' }, items: [said('See '), said('there')] }], { anchors: { there: [0, 0] } })]);
  expect(inside).toMatch(/\/Contents \(See there\)\/Dest /); // the words are all there is to say about it
});

test('headings are the bookmarks if there are no others, one level in the other', () => {
  const heading = (level: 1 | 2 | 3, ...items: Item[]): Item => ({ type: 'group', tag: { role: `H${level}` }, items });
  const pages = [page([heading(1, said('Repre'), said('-', { means: '\u00ad' }), said('sentative')), heading(3, said('Deep')), heading(2, said('Less  ')), heading(1, said(' '))]), page([heading(1, said('Last', { y: 70 }))])];
  const titles = (options?: PdfOptions): string[] => [...read(pages, options).matchAll(/\/Title \((\w*)\)\/Parent (\d+) 0 R[^\n]*?(\/Count -?\d)?>>/g)].map(([, title, parent, count]) => `${title} in ${parent}${count ?? ''}`);
  const [deep, less, first, last] = titles();
  expect([first, last].map((title) => title?.split(' ')[0])).toEqual(['Representative', 'Last']);
  expect(deep?.split(' in ')[1]).toBe(less?.split(' in ')[1]);
  expect(titles({ outline: [] })).toEqual([]);
  expect(read(pages)).toContain('/XYZ null 140 null');
});

test('an archive says what its colors are and has its fonts in it', () => {
  expect(() => toPdf([page([])], { archive: 'b' })).toThrow('fonts');
  const fonts = fileFonts(readFonts(tinyFont())), all = read([page([said('A', { font: { family: 'Tiny', size: 10 } }), said('?', { font: { family: 'Tiny', size: 10 } })])], { archive: 'u', fonts });
  expect(all).toContain('/S /GTS_PDFA1');
  expect(all).toMatch(/<pdfaid:part>2<\/pdfaid:part>\s*<pdfaid:conformance>U</);
  expect(all).toMatch(/mntrRGB XYZ [^]{12}acsp/); // the profile of its colors
  const unknown = (archive: 'a' | 'u') => read([page([said('A\uf032', { font: { family: 'Tiny', size: 10 } })])], { archive, fonts }).includes('/Span <</ActualText <FEFF0041FFFD>>> BDC');
  expect([unknown('a'), unknown('u')]).toEqual([true, false]); // a letter that only this font has
  const tagged = (archive: 'a' | 'b') => read([page([])], { archive, fonts }).includes('/MarkInfo');
  expect([tagged('a'), tagged('b')]).toEqual([true, false]); // though there is nothing to say
});
