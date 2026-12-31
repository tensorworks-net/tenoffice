// The parts of the tool that makes fonts for the web: how fonts are divided, what may be passed on, how files are written.
import { expect, test } from 'vitest';
import { readFonts } from '../src/core/fonts/files/index.ts';
import { readSets } from '../src/core/fonts/pack.ts';
import { openFonts } from '../src/core/fonts/sfnt.ts';
import { licenseIn } from '../tools/fonts/hyphens.ts';
import { namesIn, noticeOf } from '../tools/fonts/licenses.ts';
import { drawNames } from '../tools/fonts/names.ts';
import { parseRanges, type Piece, piecesOf } from '../tools/fonts/pieces.ts';
import { setsOf } from '../tools/fonts/sets.ts';
import { toWoff } from '../tools/fonts/woff.ts';
import { tinyFont } from './tiny-font.ts';

const shape = (pieces: readonly Piece[]) => pieces.map(({ name, includes, characters }) => [name, includes, characters.size]);

test('every character is in one piece, and larger alphabets include the smaller ones', () => {
  const characters = parseRanges('20-7e a0-17f 1a0-1a1 1af-1b0 370-3ff 400-45f 4e00-4eff 2500-257f 1e900-1eaff'), pieces = piecesOf(characters, 'text');
  expect(shape(pieces)).toEqual([['latin', undefined, 199], ['latin-2', 'latin', 120], ['vietnamese', 'latin-2', 4], ['greek', undefined, 144], ['cyrillic', undefined, 96],
    ['technical', undefined, 128], ['other-0', undefined, 256], ['other-1', undefined, 256], ['other-2', undefined, 256]]);
  expect(new Set(pieces.flatMap((piece) => [...piece.characters]))).toEqual(characters);
});

test('without an alphabet between them the larger includes the next smaller one; a few signs are no file', () => {
  const pieces = piecesOf(parseRanges('20-7e 1ea0-1ef9 2500-2510'), 'text');
  expect(shape(pieces)).toEqual([['latin', undefined, 95], ['vietnamese', 'latin', 90]]);
});

test('sliced characters are in no piece', () => {
  expect(shape(piecesOf(parseRanges('20-7e 4e00-4eff'), 'text', parseRanges('4e00-4eff')))).toEqual([['latin', undefined, 95]]);
});

test('fonts whose alphabets are nearly alike share a set, which says at least what each has', () => {
  const fonts = ['20-7e a0-ff', '20-7e a0-aa ac-ff', '20-7e', '20-7e a0-ff 100-17f', '20-7e a0-ff 100-150'].map((ranges) => piecesOf(parseRanges(ranges), 'text'));
  const { sets, covers } = setsOf(fonts), read = readSets({ sets });
  expect(covers[0]).toEqual(covers[1]);
  expect(covers[2]!.latin).not.toBe(covers[0]!.latin);
  fonts.forEach((pieces, i) => { for (const { name, characters } of pieces) for (const code of characters) expect(read[covers[i]![name]!]!.has(code)).toBe(true); });
});

test('a font goes into the pack only if anybody may pass it on', () => {
  const said = (text: string) => { const { license, reserved } = noticeOf('X', openFonts(toWoffOf(text))[0]!.table('name')); return [license, reserved]; };
  const toWoffOf = (license: string) => toWoff(tinyFont(), new Map([[0, 'Copyright'], [13, license]]));
  expect(said('This Font Software is licensed under the SIL Open Font License, Version 1.1.')).toEqual(['OFL-1.1', false]);
  expect(said('Copyright X, with Reserved Font Name X. OFL')).toEqual(['OFL-1.1', true]);
  expect(said('GNU General Public License, or the Open Font License')).toEqual(['OFL-1.1', false]);
  expect(said('GNU Affero General Public License')).toEqual([undefined, false]);
  expect(said('All rights reserved')).toEqual([undefined, false]);
  expect(noticeOf('TeX Gyre Bonum', undefined)).toMatchObject({ license: 'GUST-Font-License', reserved: true });
});

test('a name is drawn in its font, from each point to the next, and one that has none in what stands for it', () => {
  const regular = new Map([['AA', readFonts(tinyFont({ family: 'AA' }))[0]!], ['Carlito', readFonts(tinyFont({ family: 'Carlito', wider: 100 }))[0]!]]);
  const { AA, Calibri, ...others } = drawNames(['AA', 'Calibri', 'AA'], regular);
  expect(others).toEqual({});
  // A square of 60 units, 1 from the left, and the same again 70 further on
  expect(AA).toEqual([140, 'm1 0l60 0l0-60l-60 0zm70 0l60 0l0-60l-60 0z']);
  expect(Calibri![0]).toBeGreaterThan(0);
});

test('the license of patterns is all that is indented under its heading', () => {
  expect(licenseIn('% title: X\n% licence:\n%   - name: GPL\n%\n%   - name: MIT\n% hyphenmins:\n%   left: 2\n')).toBe('- name: GPL - name: MIT');
  expect(licenseIn('% licence: none\n% other: MIT')).toBe('none');
});

test('a font is the same in WOFF, but for its names', () => {
  const plain = tinyFont(), packed = toWoff(plain, new Map([[1, 'Other'], [4, 'Other Regular'], [6, 'Other-Regular']]));
  const [font] = readFonts(packed), [same] = readFonts(plain);
  expect([font!.names.family, namesIn(openFonts(packed)[0]!.table('name')).get(1)]).toEqual(['Other', 'Other']);
  expect(font!.shape('AVÁ fi')).toEqual(same!.shape('AVÁ fi'));
  expect(font!.outline(3)).toEqual(same!.outline(3));
});
