import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import type { Rgba } from '../color.ts';
import { encodePng } from '../image/png.ts';
import { unzlib } from '../package/inflate.ts';
import type { LoadedImage } from './images.ts';
import { type PdfOptions, toPdf } from './pdf.ts';
import { type GradientPaint, type Page, rectPath, type Scene, solid } from './scene.ts';

const BLACK: Rgba = [0, 0, 0, 1], RED: Rgba = [255, 0, 0, 1];
const page = (scene: Scene, more: Partial<Page> = {}): Page => ({ width: 100, height: 200, scene, ...more });
const box = rectPath({ x: 10, y: 20, width: 30, height: 40 });
const newCanvas = (width: number, height: number): OffscreenCanvas => createCanvas(width, height) as unknown as OffscreenCanvas;
const latin = (data: Uint8Array): string => Buffer.from(data).toString('latin1');

// The file as text, with its streams unpacked: an object to a line where they were packed together.
function read(pages: readonly Page[], options?: PdfOptions): string {
  const data = toPdf(pages, options);
  return latin(data).replace(/<<([^\n]*)>>\nstream\n([^]*?)\nendstream/g, (all, dictionary: string, body: string) =>
    (/FlateDecode/.test(dictionary) && !/XRef|Image/.test(dictionary) ? `<<${dictionary}>>\nstream\n${latin(unzlib(Buffer.from(body, 'latin1')))}\nendstream` : all));
}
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

test('a JPEG goes in as it is, a PNG with its own compression', () => {
  const jpeg = new Uint8Array(createCanvas(8, 8).toBuffer('image/jpeg')), png = encodePng({ width: 2, height: 1, data: Uint8Array.of(255, 0, 0, 255, 0, 0, 0, 255) });
  const image = (id: string, data: Uint8Array): [string, LoadedImage] => [id, { width: 8, height: 8, media: { type: '', data } }];
  const text = read([page(['a', 'b', 'a'].map((image) => ({ type: 'image', image, bounds: { x: 0, y: 0, width: 10, height: 10 } })))], { images: new Map([image('a', jpeg), image('b', png)]) });
  expect(text).toContain(latin(jpeg));
  expect(text).toContain('/Filter /FlateDecode/DecodeParms <</Predictor 15/Colors 3/BitsPerComponent 8/Columns 2>>');
  expect(text.match(/\/Subtype \/Image/g)).toHaveLength(2);
});

test('links lead to addresses and to places in the document', () => {
  const link = (link: object): Scene[number] => ({ type: 'group', items: [], transform: [1, 0, 0, 1, 10, 0], link: { bounds: { x: 0, y: 20, width: 30, height: 10 }, ...link } });
  const text = read([page([link({ url: 'https://example.org/(a)' }), link({ anchor: 'Übersicht' })]), page([], { anchors: { 'Übersicht': [0, 150], a: [0, 0] } })]);
  expect(text).toContain('/Rect [10 170 40 180]/Border [0 0 0]/F 4/Contents (https://example.org/\\(a\\))/A <</S /URI/URI (https://example.org/\\(a\\))>>');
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
  const all = read([page(scene), page([{ type: 'group', tag: { role: 'P', id: 'p' }, items: [text] }])]);
  expect([...drawn(scene).join('\n').matchAll(/(\/\w+)[^\n]*(BMC|BDC)/g)].map(([, role]) => role)).toEqual(['/Artifact', '/H1', '/P', '/Figure', '/P']);
  expect(all.match(/\/S \/P\/P/g)).toHaveLength(1);      // it goes on, on the second page
  expect(all).toContain('/Alt (A box)');
  expect(drawn([text]).join()).not.toContain('Artifact');
});
