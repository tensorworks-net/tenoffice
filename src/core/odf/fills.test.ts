import { expect, test } from 'vitest';
import type { GradientFill } from '../drawing/model.ts';
import { encodePng } from '../image/png.ts';
import { parseXml, xml, type XmlElement } from '../package/xml.ts';
import type { OdfInput } from './context.ts';
import { readFill, writeFill } from './fills.ts';
import type { OdfOutput } from './output.ts';
import { OdfFile } from './package.ts';
import { OdfStyles } from './styles.ts';
import { angle } from './values.ts';

const NAMESPACES = 'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"';
const gradient = (fade: string): GradientFill => {
  const file = OdfFile.flat(xml('office:document', null, xml('office:styles', null, parseXml(`<x ${NAMESPACES}><style:default-style style:family="graphic"/>
    <draw:gradient draw:name="G" draw:style="linear" draw:start-color="#000000" draw:end-color="#ffffff" draw:angle="0"/>${fade}</x>`).children)));
  return readFill({ 'draw:fill': 'gradient', 'draw:fill-gradient-name': 'G', 'draw:opacity-name': 'O' }, undefined, { file, styles: OdfStyles.read(file).content } as OdfInput) as GradientFill;
};
const looks = ({ stops }: GradientFill) => stops.map(({ at, color }) => [at, color]);
const clear = (rgb: string, share: number) => ({ rgb, changes: [['alpha', share]] });

test('a gradient with the opacity of another one', () => {
  expect(looks(gradient('<draw:opacity draw:name="O" draw:style="linear" draw:start="100%" draw:end="50%" draw:angle="0"/>'))).toEqual([[0, { rgb: '000000' }], [1, clear('FFFFFF', 0.5)]]);
});

test('a picture that is said to be as large as the shape is there once', () => {
  const file = OdfFile.flat(xml('office:document', null)), data = encodePng({ width: 4, height: 4, data: new Uint8Array(64) });
  const input = { file, styles: { named: () => xml('draw:fill-image', { 'xlink:href': 'a.png' }) }, media: { add: () => 'a', data: () => undefined, media: { a: { type: 'image/png', data } } } } as unknown as OdfInput;
  const fill = (width: string) => readFill({ 'draw:fill': 'bitmap', 'draw:fill-image-name': 'a', 'draw:fill-image-width': width, 'draw:fill-image-height': width }, undefined, input, undefined, { width: 200, height: 100 });
  expect(fill('100%')).toEqual({ type: 'image', media: 'a', crop: { left: 0, top: 0, right: 0, bottom: 0 } });
  expect(fill('50%')).toMatchObject({ tile: { scaleX: 33.333, scaleY: 16.667 } });
});

test('an opacity that goes the other way counts from the other end', () => {
  expect(looks(gradient('<draw:opacity draw:name="O" draw:style="linear" draw:start="100%" draw:end="0%" draw:angle="180deg"/>'))).toEqual([[0, clear('000000', 0)], [1, { rgb: 'FFFFFF' }]]);
});

test('an opacity that begins later than the colors has a stop of its own', () => {
  const found = looks(gradient('<draw:opacity draw:name="O" draw:style="linear" draw:start="100%" draw:end="0%" draw:angle="0" draw:border="50%"/>'));
  expect(found.map(([at]) => at)).toEqual([0, 0.5, 1]);
  expect(found[1]![1]).toEqual({ rgb: '808080' });
});

test('two opacity stops at the same offset keep a sharp edge between interpolated colors', () => {
  const edge = (angle: number) => gradient(`<draw:opacity xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"
    xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" draw:name="O" draw:style="linear" draw:angle="${angle}deg">
    <loext:opacity-stop svg:offset="0" svg:stop-opacity="0"/>
    <loext:opacity-stop svg:offset="0.5" svg:stop-opacity="0"/>
    <loext:opacity-stop svg:offset="0.5" svg:stop-opacity="1"/>
    <loext:opacity-stop svg:offset="1" svg:stop-opacity="1"/>
  </draw:opacity>`);
  expect(looks(edge(0))).toEqual([[0, clear('000000', 0)], [0.5, clear('808080', 0)], [0.5, { rgb: '808080' }], [1, { rgb: 'FFFFFF' }]]);
  expect(looks(edge(180))).toEqual([[0, { rgb: '000000' }], [0.5, { rgb: '808080' }], [0.5, clear('808080', 0)], [1, clear('FFFFFF', 0)]]);
});

// PowerPoint 2021 reads '90deg' as 9 degrees and '900grad' as 90, which is what it is: 810 degrees.
test('angles say the same to those who go by the unit and to those who count tenths', () => {
  const written = (angle: number): string => {
    let found = '';
    writeFill({ type: 'gradient', stops: [{ at: 0, color: { rgb: '000000' } }, { at: 1, color: { rgb: 'FFFFFF' } }], angle }, {}, {
      rgb: () => '000000', define: (_kind: string, build: (name: string) => XmlElement) => { found = build('G').attributes['draw:angle']!; return 'G'; },
    } as unknown as OdfOutput, []);
    return found;
  };
  expect([0, 45, 90, 180, 30].map(written)).toEqual(['900grad', '450grad', '0grad', '2700grad', '60deg']);
  for (const turn of [0, 45, 90, 180, 30]) expect((450 - turn) % 360).toBeCloseTo((360 - angle(written(turn))!) % 360);
});
