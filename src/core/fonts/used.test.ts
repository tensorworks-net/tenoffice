import { expect, test } from 'vitest';
import { tinyFont } from '../../../test/tiny-font.ts';
import type { Scene, TextItem } from '../paint/scene.ts';
import { fontsFor } from './document-fonts.ts';
import { fileFonts, readFonts } from './files/index.ts';
import { fontsUsed } from './used.ts';

const text = (family: string, said: string): TextItem => ({ type: 'text', x: 0, y: 0, text: said, font: { family, size: 10 }, width: 1 });
const all = (options = {}) => fileFonts(['Gelasio', 'Liberation Sans', 'Carlito'].flatMap((family) => readFonts(tinyFont({ family }))), options);

test('the fonts of pages with what stands in for them, the most used first', () => {
  const tile: Scene = [text('Verdana', 'AV')], scene: Scene = [text('Calibri', 'AVA'), text('Liberation Sans', ' A '), { type: 'group', items: [text('Calibri', 'VVV'), text('Nowhere', '')] },
    { type: 'path', path: [], fill: { type: 'pattern', tile, width: 1, height: 1 } }];
  expect(fontsUsed([{ scene }, { scene: [text('Calibri', 'A')] }], all())).toEqual([
    { family: 'Calibri', from: 'other', shownIn: 'Carlito', asWide: true, letters: 7 },
    { family: 'Verdana', from: 'other', shownIn: 'Liberation Sans', asWide: true, letters: 2 },
    { family: 'Liberation Sans', from: 'here', shownIn: 'Liberation Sans', asWide: true, letters: 1 },
  ]);
  expect(fontsUsed([{ scene: tile }], all({ likeOffice: false }))[0]).toMatchObject({ family: 'Verdana', asWide: false });
  expect(fontsUsed([{ scene: [text('Unheard Of', 'AV')] }], all())[0]).toMatchObject({ from: 'other', asWide: false });
});

test('one that came with the document is no substitute, and goes by its name', () => {
  const document = { fonts: { Foundry: { embedded: { regular: 'f' } } }, media: { f: { type: 'font/ttf', data: tinyFont({ family: 'Foundry' }) } } };
  expect(fontsUsed([{ scene: [text('Foundry', 'AV')] }], fontsFor(document, all()))).toEqual([{ family: 'Foundry', from: 'document', shownIn: 'Foundry', asWide: true, letters: 2 }]);
});
