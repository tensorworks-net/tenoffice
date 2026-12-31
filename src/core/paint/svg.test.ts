import { expect, test } from 'vitest';
import type { Rgba } from '../color.ts';
import { rectPath, type Scene, solid } from './scene.ts';
import { toSvg, type SvgOptions } from './svg.ts';

const BLACK: Rgba = [0, 0, 0, 1], RED: Rgba = [255, 0, 0, 1];
const box = rectPath({ x: 10, y: 10, width: 20, height: 5 });

// What is inside the <svg>, without the indentation that is the same everywhere.
const svg = (scene: Scene, options?: SvgOptions) => toSvg({ width: 100, height: 50, scene }, options).split('\n').slice(1, -2).map((line) => line.slice(2)).join('\n');

test('the drawing has the size of the page, in points', () => {
  expect(toSvg({ width: 612, height: 792, scene: [] })).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="612pt" height="792pt" viewBox="0 0 612 792"/>\n');
});

test('rectangles and lines are written as what they are, anything else as a path', () => {
  expect(svg([
    { type: 'path', path: box, fill: solid(RED) },
    { type: 'path', path: [['M', 0, 0], ['L', 10, 0]], stroke: { paint: solid(BLACK), width: 0.5, dash: [2, 1] } },
    { type: 'path', path: [['M', 0, 0], ['Q', 5, 5.00049, 1 / 3, 0], ['Z']], fill: solid([0, 0, 255, 0.5]), rule: 'evenodd' },
  ])).toMatchInlineSnapshot(`
    "<rect x="10" y="10" width="20" height="5" fill="#ff0000"/>
    <line x1="0" y1="0" x2="10" y2="0" fill="none" stroke="#000000" stroke-width="0.5" stroke-miterlimit="10" stroke-dasharray="2 1"/>
    <path d="M0 0Q5 5 0.333 0Z" fill="#0000ff" fill-opacity="0.5" fill-rule="evenodd"/>"
  `);
});

test('text carries the width it was laid out with, and keeps its spaces', () => {
  expect(svg([
    { type: 'text', x: 1, y: 2, text: 'a <b>', width: 30, font: { family: 'Calibri', size: 11, bold: true }, fill: solid(BLACK) },
    { type: 'text', x: 1, y: 2, text: 'שלום ', width: 30, rtl: true, font: { family: 'Arial', size: 11 }, fill: solid(BLACK), spacing: 1, features: ['smcp', '-liga'] },
  ], { fonts: { resolve: (family) => (family === 'Calibri' ? 'Carlito' : family) } })).toMatchInlineSnapshot(`
    "<text x="1" y="2" font-family="Carlito" font-size="11" font-weight="bold" textLength="30" lengthAdjust="spacingAndGlyphs" fill="#000000">a &lt;b&gt;</text>
    <text x="1" y="2" font-family="Arial" font-size="11" style="font-variant-caps: small-caps; font-feature-settings: 'liga' 0" letter-spacing="1" direction="rtl" text-anchor="end" textLength="30" lengthAdjust="spacingAndGlyphs" xml:space="preserve" fill="#000000">שלום </text>"
  `);
});

test('letters that a font has only in parts are written as these, and ligatures are left to CSS', () => {
  const fonts = { resolve: (family: string) => family, written: (text: string, _font: object, options?: object) => (options ? 'not this' : text.normalize('NFD')) };
  const text = svg([{ type: 'text', x: 0, y: 0, text: '\u1eb7fi', width: 10, font: { family: 'A', size: 10 }, fill: solid(BLACK), features: ['-liga'] }], { fonts });
  expect(text).toContain(`font-feature-settings: 'liga' 0`);
  expect(text).toContain('>a\u0323\u0306fi</text>');
});

test('a gradient that is used twice is defined once', () => {
  const fill = { type: 'linear', from: [0, 0], to: [10, 0], stops: [{ at: 0, color: BLACK }, { at: 1, color: RED }] } as const;
  const text = svg([{ type: 'path', path: box, fill }, { type: 'path', path: box, stroke: { paint: { ...fill }, width: 1 } }]);
  expect(text.match(/<linearGradient/g)).toHaveLength(1);
  expect(text.match(/url\(#gradient1\)/g)).toHaveLength(2);
});

test('sharing stops keeps the kind, coordinates, focus and transform of each gradient', () => {
  const stops = [{ at: 0, color: BLACK }, { at: 1, color: RED }];
  const fill = { type: 'radial', center: [0, 0], radius: 10, stops } as const;
  const text = svg([fill, fill, { ...fill, focus: [0, 2] as const }, { ...fill, transform: [2, 0, 0, 2, 0, 0] as const },
    { ...fill, radius: 20 }, { type: 'linear', from: [0, 0], to: [10, 0], stops } as const,
  ].map((paint) => ({ type: 'path', path: box, fill: paint })));
  expect(text.match(/<radialGradient/g)).toHaveLength(4);
  expect(text.match(/<linearGradient/g)).toHaveLength(1);
  expect(text.match(/url\(#gradient1\)/g)).toHaveLength(2);
});

test('a group that changes nothing leaves no trace', () => {
  expect(svg([{ type: 'group', transform: [1, 0, 0, 1, 0, 0], opacity: 1, items: [{ type: 'path', path: box, fill: solid(RED) }] }]))
    .toBe('<rect x="10" y="10" width="20" height="5" fill="#ff0000"/>');
});

test('what is blended does so within its group', () => {
  const red = { type: 'path', path: box, fill: solid(RED) } as const;
  expect(svg([{ type: 'group', items: [red, { type: 'group', blend: 'multiply', items: [red] }] }]).replace(/\s*<rect[^>]*>\s*/g, '.').replace(/\n\s*/g, ''))
    .toBe('<g style="isolation:isolate">.<g style="mix-blend-mode:multiply">.</g></g>');
});

test('a picture is cut by a clip, and its data goes in where it is known', () => {
  const scene: Scene = [{ type: 'image', image: 'a.png', bounds: { x: 0, y: 0, width: 10, height: 10 }, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } }];
  expect(svg(scene)).toContain('<image x="-10" y="0" width="20" height="10" preserveAspectRatio="none" data-missing="a.png"/>');
  expect(svg(scene, { images: new Map([['a.png', { width: 1, height: 1, media: { type: 'image/png', data: Uint8Array.of(1, 2, 3) } }]]) })).toContain('href="data:image/png;base64,AQID"');
});

test('a skewed shadow is a second use of the group, behind it', () => {
  expect(svg([{
    type: 'group', items: [{ type: 'path', path: box, fill: solid(RED) }],
    effects: [{ type: 'shadow', dx: 1, dy: 2, blur: 0, color: [0, 0, 0, 0.5], transform: [1, 0, 0.5, 1, 0, 0] }],
  }]).split('</defs>\n')[1]).toMatchInlineSnapshot(`
    "<use href="#group1" transform="matrix(1 0 0.5 1 1 2)" filter="url(#filter1)"/>
    <g id="group1">
      <rect x="10" y="10" width="20" height="5" fill="#ff0000"/>
    </g>"
  `);
});

test('binary glows and soft edges expand the silhouette before blurring even a single thin line', () => {
  const output = svg([{ type: 'group', items: [{ type: 'path', path: box, fill: solid(RED) }], effects: [
    { type: 'softEdge', radius: 2, spread: 1.75, threshold: 0.125 }, { type: 'glow', color: BLACK, radius: 10, threshold: 0.01 },
  ] }]);
  expect(output).toContain('<feMorphology operator="dilate" radius="1.75"');
  expect(output).toContain('<feMorphology operator="dilate" radius="4.5"');
  expect(output).toContain('<feComponentTransfer in="SourceAlpha"');
});

test('letters with a shadow stay letters, for only the shadow goes through a filter', () => {
  const letters: Scene = [{ type: 'group', items: [{ type: 'text', x: 0, y: 0, text: 'A', width: 5, font: { family: 'Arial', size: 9 }, fill: solid(RED) }], effects: [{ type: 'shadow', dx: 1, dy: 2, blur: 0, color: [0, 0, 0, 0.5] }] }];
  expect(svg(letters).split('</defs>\n')[1]).toMatch(/^<use href="#group1" filter="url\(#filter1\)"\/>\n<g id="group1">\n\s*<text [^>]*>A<\/text>\n<\/g>$/);
});

test('links surround what they are on', () => {
  expect(svg([{ type: 'group', link: { url: 'https://example.org/?a&b', bounds: { x: 0, y: 0, width: 5, height: 5 } }, items: [] }])).toMatchInlineSnapshot(`
    "<a href="https://example.org/?a&amp;b">
      <rect x="0" y="0" width="5" height="5" fill="none" pointer-events="all"/>
    </a>"
  `);
});
