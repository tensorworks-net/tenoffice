import { expect, test } from 'vitest';
import { namespaces } from '../../../package/namespaces.ts';
import { Package } from '../../../package/opc.ts';
import { parseXml, serialize, type XmlElement } from '../../../package/xml.ts';
import { applyAll, type Edit } from '../../../document/op.ts';
import { paragraph, richText, run } from '../../../text/text.ts';
import type { Drawing, Shape } from '../../model.ts';
import { MediaReader, MediaWriter } from '../../ooxml/context.ts';
import { readLook, writeLook } from '../../ooxml/look.ts';
import { readCharacterProps, writeCharacterProps } from '../../ooxml/text.ts';
import {
  artBorders, BACKGROUND_STYLES, borderChoices, COLOR_SCHEMES, FONT_SCHEMES, LETTER_STYLES, LINE_STYLES, PICTURE_STYLES, setLetterStyle, setPictureStyle, setShapeStyle, SHAPE_STYLES, tableStyles,
} from './index.ts';

const frame = { x: 0, y: 0, width: 10, height: 10 }, red = { type: 'solid', color: { rgb: 'FF0000' } } as const;
const shape = (more: Partial<Shape> = {}): Drawing => ({ type: 'shape', id: '1', frame, ...more }), first = { drawings: [{ path: ['shapes', 0] }] };
const after = (drawing: Drawing, command: (document: { shapes: Drawing[] }) => Edit<unknown>): Drawing => {
  const document = { shapes: [drawing] };
  return applyAll(document, command(document).ops).shapes[0]!;
};
const named = <T extends { readonly name: string }>(choices: readonly T[], name: string): T => choices.find((choice) => choice.name === name)!;

test('every gallery is whole, and every name in it is there once', () => {
  const all = { SHAPE_STYLES, LINE_STYLES, PICTURE_STYLES, LETTER_STYLES, COLOR_SCHEMES, FONT_SCHEMES, BACKGROUND_STYLES, tables: tableStyles() };
  const counts = Object.entries(all).map(([name, choices]) => [name, choices.length, new Set(choices.map((choice) => choice.name)).size]);
  expect(counts).toEqual([['SHAPE_STYLES', 42, 42], ['LINE_STYLES', 21, 21], ['PICTURE_STYLES', 28, 28], ['LETTER_STYLES', 20, 20], ['COLOR_SCHEMES', 24, 24], ['FONT_SCHEMES', 26, 26], ['BACKGROUND_STYLES', 12, 12], ['tables', 74, 74]]);
});

test('a shape gets the style in place of its own look, and a line keeps its ends', () => {
  const { style } = named(SHAPE_STYLES, 'Intense Effect - Accent 2'), text = richText('a');
  expect(after(shape({ fill: red, line: { width: 3, tail: { type: 'triangle' } }, effects: {}, text }), (document) => setShapeStyle(document, first, { name: '', style })))
    .toEqual(shape({ style, line: { tail: { type: 'triangle' } }, text }));
});

test('a picture gets the look of a style and nothing of the one before, and only pictures do', () => {
  const picture: Drawing = { type: 'picture', id: '1', frame, image: { type: 'image', media: 'a', crop: { left: 0.1, top: 0, right: 0, bottom: 0 } } };
  const metal = after(picture, (document) => setPictureStyle(document, first, named(PICTURE_STYLES, 'Metal Oval'))), soft = named(PICTURE_STYLES, 'Soft Edge Rectangle');
  expect(metal).toMatchObject({ image: { crop: { left: 0.1 } }, geometry: { preset: 'ellipse' } });
  expect(after(metal, (document) => setPictureStyle(document, first, soft))).toEqual({ ...picture, ...soft.look });
  expect(after(shape(), (document) => setPictureStyle(document, first, soft))).toEqual(shape());
});

test('letters get the look of a style and keep their font, and an empty box is only got ready', () => {
  const choice = LETTER_STYLES[3]!, text = richText([paragraph([run('a', { size: 40, italic: true, color: { rgb: '00FF00' }, effects: {} })])]);
  const styled = after(shape({ text }), (document) => setLetterStyle(document, first, choice)) as Shape;
  expect(styled.text!.blocks[0]).toMatchObject({ content: [{ props: { size: 40, italic: true, ...choice.character } }] });
  expect(after(shape(), (document) => setLetterStyle(document, first, choice))).not.toHaveProperty('text');
});

test('what the styles say is the same in a file', () => {
  const written = new Package(), read = { package: new Package(), source: '/a.xml', media: new MediaReader(new Package()) }, write = { package: written, source: '/a.xml', media: new MediaWriter(written, {}, '/ppt') };
  const again = (xml: XmlElement): XmlElement => parseXml(serialize(xml).replace(/^<[\w:]+/, (start) => `${start} xmlns:a="${namespaces['a']}" xmlns:p="${namespaces['p']}"`));
  for (const { name, look } of PICTURE_STYLES) {
    const xml = writeLook(look, 'p:spPr', write), back = readLook(again(xml), read);
    expect([name, Object.keys(back).toSorted(), serialize(writeLook(back, 'p:spPr', write))]).toEqual([name, Object.keys(look).toSorted(), serialize(xml)]);
  }
  for (const { name, character } of LETTER_STYLES) {
    const xml = writeCharacterProps(character, 'a:rPr', write);
    expect([name, serialize(writeCharacterProps(readCharacterProps(again(xml), read), 'a:rPr', write))]).toEqual([name, serialize(xml)]);
  }
});

test('the borders of pages have names, and go all around a page', () => {
  const choices = borderChoices(), roses = choices.find(({ style }) => style === 'flowersRedRose')!;
  expect([choices.length, roses.name, roses.takesColor, new Set(choices.map(({ name }) => name)).size]).toEqual([171, 'Flowers Red Rose', false, 171]);
  expect(['stars3d', 'pumpkin1', 'xIllusions', 'balloons3Colors'].map((style) => choices.find((choice) => choice.style === style)!.name)).toEqual(['Stars 3D', 'Pumpkin 1', 'X Illusions', 'Balloons 3 Colors']);
  const black = choices.find(({ style }) => style === 'starsBlack')!, { top, left, offsetFrom } = artBorders(black, { size: 99, color: { rgb: 'FF0000' } });
  expect([top, left, offsetFrom]).toEqual([{ style: 'starsBlack', width: 31, space: 24, color: { rgb: 'FF0000' } }, top, 'page']);
  expect(artBorders(roses, { color: { rgb: 'FF0000' } }).top.color).toBeUndefined();
});
