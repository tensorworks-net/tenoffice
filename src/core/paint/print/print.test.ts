import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { tinyFont } from '../../../../test/tiny-font.ts';
import { fileFonts, readFonts } from '../../fonts/files/index.ts';
import type { LoadedImage } from '../images.ts';
import { type Page, solid } from '../scene.ts';
import { printable } from './index.ts';

const page = (text: string, width = 100, height = 200): Page => ({ width, height, scene: [{ type: 'text', x: 5, y: 20, text, width: 0, font: { family: 'Tiny', size: 10 }, fill: solid([0, 0, 0, 1]) }] });
const count = (text: string, what: RegExp): number => text.match(what)?.length ?? 0;

test('each page has a sheet of its size, without margins, and there is one rule for all of a size', () => {
  const html = printable([page('one'), page('two', 200, 100), page('three')], { title: 'A < B', language: 'en-US' });
  expect(html).toContain('@page { size: 100pt 200pt; margin: 0; }');
  expect(html.match(/@page s\d \{ size: [^;]*;/g)).toEqual(['@page s1 { size: 100pt 200pt;', '@page s2 { size: 200pt 100pt;']);
  expect(html.match(/<section class="\w+">/g)).toEqual(['<section class="s1">', '<section class="s2">', '<section class="s1">']);
  expect(html).toContain('<title>A &lt; B</title>');
  expect(html).toContain('<html lang="en-US">');
  expect(printable([page('one')])).not.toContain('<title'); // an empty one would swallow all that follows
});

test('where all sheets are of one size, pages that lie are turned', () => {
  const html = printable([page('one'), page('two', 200, 100)], { isOneSize: true });
  expect(count(html, /@page s\d/g)).toBe(1);
  expect(html).toContain('matrix(0 1 -1 0 100 0)');
});

test('the fonts of all pages come along once', () => {
  const html = printable([page('A'), page('A')], { fonts: fileFonts(readFonts(tinyFont())) });
  expect(count(html, /@font-face/g)).toBe(1);
  expect(count(html, /font-family="F\w+, Tiny"/g)).toBe(2);
});

test('pictures are where the caller says, but for those that are made for printing', () => {
  const image: LoadedImage = { width: 1, height: 1, media: { type: 'image/png', data: Uint8Array.of(1) }, source: createCanvas(1, 1) as unknown as OffscreenCanvas }, bounds = { x: 0, y: 0, width: 9, height: 9 };
  const scene: Page['scene'] = [{ type: 'image', image: 'a', bounds }, { type: 'image', image: 'a', bounds, filters: [{ type: 'recolor', from: [255, 0, 0, 1], to: [0, 0, 0, 1] }] }];
  const html = printable([{ width: 9, height: 9, scene }], { images: new Map([['a', image]]), href: (id) => (id === 'a' ? 'blob:x' : undefined), createCanvas: (width, height) => createCanvas(width, height) as unknown as OffscreenCanvas });
  expect(count(html, /href="blob:x"/g)).toBe(1);
  expect(count(html, /href="data:image\/png/g)).toBe(1);
});

test('some of the pages', () => {
  expect(count(printable([page('one'), page('two'), page('three')], { range: '2-' }), /<section/g)).toBe(2);
});
