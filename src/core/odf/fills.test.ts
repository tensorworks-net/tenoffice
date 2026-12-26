import { expect, test } from 'vitest';
import type { GradientFill } from '../drawing/model.ts';
import { parseXml, xml } from '../package/xml.ts';
import type { OdfInput } from './context.ts';
import { readFill } from './fills.ts';
import { OdfFile } from './package.ts';
import { OdfStyles } from './styles.ts';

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

test('an opacity that goes the other way counts from the other end', () => {
  expect(looks(gradient('<draw:opacity draw:name="O" draw:style="linear" draw:start="100%" draw:end="0%" draw:angle="180deg"/>'))).toEqual([[0, clear('000000', 0)], [1, { rgb: 'FFFFFF' }]]);
});

test('an opacity that begins later than the colors has a stop of its own', () => {
  const found = looks(gradient('<draw:opacity draw:name="O" draw:style="linear" draw:start="100%" draw:end="0%" draw:angle="0" draw:border="50%"/>'));
  expect(found.map(([at]) => at)).toEqual([0, 0.5, 1]);
  expect(found[1]![1]).toEqual({ rgb: '808080' });
});
