// What the examples of README.md find in a browser, for test/readme.test.ts to run them in Node: a page to put a canvas on, and
// a server with a document and a font.
import { createCanvas } from '@napi-rs/canvas';
import { report } from '../examples/word/report.ts';
import { write } from '../src/word/index.ts';
import { tinyFont } from './tiny-font.ts';

const canvases: { width: number; height: number }[] = [];
const files: Readonly<Record<string, () => Promise<Uint8Array<ArrayBuffer>>>> = {
  '/report.docx': async () => write(report()),
  '/fonts/Carlito-Regular.ttf': async () => tinyFont(), // any font will do
};
Object.assign(globalThis, {
  OffscreenCanvas: class { constructor(width: number, height: number) { return createCanvas(width, height); } },
  document: { createElement: () => createCanvas(1, 1), body: { appendChild: (canvas: { width: number; height: number }) => { canvases.push(canvas); return canvas; } } },
  fetch: async (url: string) => new Response(await files[url]!()),
  canvases,
});
