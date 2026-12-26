import { expect, test } from 'vitest';
import { OdfFile } from './package.ts';
import { OdfStyles, overlay } from './styles.ts';

test('what a style says takes the place of the same said otherwise below it', () => {
  expect(overlay([{ 'style:use-window-font-color': 'true', 'fo:padding-left': '1cm' }, { 'fo:color': '#ffffff', 'fo:padding': '0cm' }])).toEqual({ 'fo:color': '#ffffff', 'fo:padding': '0cm' });
});

test('one layer may say a thing for all sides and for one', () => {
  expect(overlay([{}, { 'fo:padding-left': '1cm', 'fo:padding': '0cm' }])).toEqual({ 'fo:padding-left': '1cm', 'fo:padding': '0cm' });
});

test('older LibreOffice means left by start, and right by end, also where text runs from right to left', async () => { // tdf37128-start-end-to-left-right.fodt
  const NAMES = ['office', 'style', 'meta'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ');
  const style = (name: string, look: string, parent = ''): string =>
    `<style:style style:name="${name}" style:family="paragraph"${parent && ` style:parent-style-name="${parent}"`}><style:paragraph-properties ${look}/></style:style>`;
  const sides = async (generator: string): Promise<Record<string, string | undefined>> => {
    const flat = `<office:document ${NAMES} xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"><office:meta><meta:generator>${generator}</meta:generator></office:meta>
      <office:styles>${style('Left', 'fo:text-align="start"')}${style('Hebrew', 'fo:text-align="end" style:writing-mode="rl-tb"')}</office:styles><office:automatic-styles>
      ${style('across', 'style:writing-mode="rl-tb"', 'Left')}${style('back', 'style:writing-mode="lr-tb"', 'Hebrew')}${style('other', 'fo:text-align="start"', 'Hebrew')}
      ${style('middle', 'fo:text-align="center"', 'Hebrew')}${style('inherits', 'fo:margin-left="1cm"', 'Hebrew')}</office:automatic-styles></office:document>`;
    const { content } = OdfStyles.read(await OdfFile.open(new TextEncoder().encode(flat)));
    return Object.fromEntries(['Left', 'Hebrew', 'across', 'back', 'other', 'middle', 'inherits'].map((name) =>
      [name, content.attributes(content.find('paragraph', name), 'style:paragraph-properties')['fo:text-align']]));
  };
  const meant = { Left: 'start', Hebrew: 'start', across: 'end', back: 'end', other: 'end', middle: 'center', inherits: 'start' };
  expect(await sides('LibreOffice/25.8.3.2$Linux_X86_64')).toEqual(meant);
  expect(await sides('OpenOffice/4.1.6$Unix')).toEqual(meant);
  const said = { Left: 'start', Hebrew: 'end', across: 'start', back: 'end', other: 'start', middle: 'center', inherits: 'end' };
  expect(await sides('LibreOffice/26.2.3.2$Linux_X86_64')).toEqual(said);
  expect(await sides('Somebody/3.1')).toEqual(said);
});
