import { expect, test } from 'vitest';
import { parseXml, xml } from '../package/xml.ts';
import { readBullet } from './bullets.ts';
import type { OdfInput } from './context.ts';
import { OdfFile } from './package.ts';
import { OdfStyles } from './styles.ts';

const NAMESPACES = 'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';
const file = OdfFile.flat(xml('office:document')), read = (source: string) => readBullet(parseXml(source.replace(/^<\S+/, `$& ${NAMESPACES}`)), { file, styles: OdfStyles.read(file).content } as OdfInput);

test('the room of a bullet, said in either way', () => {
  const place = (inner: string, attributes = '') => read(`<text:list-level-style-bullet text:bullet-char="•"><style:list-level-properties ${attributes}>${inner}</style:list-level-properties></text:list-level-style-bullet>`);
  expect(place('', 'text:space-before="10pt" text:min-label-width="15pt"')).toMatchObject({ space: 10, width: 15 });
  expect(place('<style:list-level-label-alignment fo:margin-left="25pt" fo:text-indent="-15pt"/>')).toMatchObject({ space: 10, width: 15, aligned: true });
});

test('signs of StarBats are the ones of other fonts', () => {
  const sign = (font: string) => read(`<text:list-level-style-bullet text:bullet-char="\uf095"><style:text-properties fo:font-family="${font}"/></text:list-level-style-bullet>`)!.bullet;
  expect(sign('StarBats')).toMatchObject({ type: 'character', text: '•' });
  expect(sign('Wingdings')).toMatchObject({ type: 'character', text: '\uf095' });
});

test('numbers with what is around them', () => {
  const number = (attributes: string) => read(`<text:list-level-style-number ${attributes}/>`)!.bullet;
  expect(number('style:num-format="a" style:num-prefix="(" style:num-suffix=")"')).toEqual({ type: 'number', scheme: 'alphaLcParenBoth' });
  expect(number('style:num-format="1" style:num-suffix="." text:start-value="4"')).toEqual({ type: 'number', scheme: 'arabicPeriod', start: 4 });
  expect(number('style:num-format=""')).toEqual({ type: 'none' });
});
