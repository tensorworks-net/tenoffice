import { expect, test } from 'vitest';
import type { FontInfo } from '../document/document.ts';
import { readFace, writeFace } from '../drawing/ooxml/fonts.ts';
import { xml } from '../package/xml.ts';
import { noteFont, readLook, writeLook } from './look.ts';

test('the family and the pitch are in one byte', () => {
  expect(readLook(0x22, 0)).toEqual({ charset: '00', family: 'swiss', pitch: 'variable' });
  expect(readLook(0x31, -122)).toEqual({ charset: '86', family: 'modern', pitch: 'fixed' });
  expect([readLook(), readLook(0, 1), readLook(0xf3, 1)]).toEqual([{}, {}, {}]);
  for (const [pitchFamily, charset] of [[0x22, 0], [0x31, 0x86], [0, 1], [0x12, 2]] as const) {
    expect(writeLook(readLook(pitchFamily, charset))).toEqual({ pitchFamily, charset });
  }
});

test('what is said first about a font holds, and what others add', () => {
  const fonts: Record<string, FontInfo> = {};
  noteFont(fonts, 'Foo', { family: 'roman' });
  noteFont(fonts, 'Foo', { family: 'swiss', pitch: 'fixed' });
  for (const name of ['+mn-lt', '', '__proto__']) noteFont(fonts, name, { family: 'swiss' });
  noteFont(fonts, 'constructor', { pitch: 'fixed' });
  expect(fonts).toEqual({ Foo: { family: 'roman', pitch: 'fixed' }, constructor: { pitch: 'fixed' } });
});

test('DrawingML says it with each name', () => {
  const fonts: Record<string, FontInfo> = {};
  const latin = { typeface: 'Meta Pro', panose: '020b0504030101020102', pitchFamily: '34', charset: '-52' };
  const look = readFace(xml('a:latin', latin), { fonts }), silent = xml('a:latin', { typeface: 'Meta Pro' });
  expect(fonts).toEqual({ 'Meta Pro': { panose: '020B0504030101020102', family: 'swiss', pitch: 'variable', charset: 'CC' } });
  expect(writeFace('a:ea', 'Meta Pro', look).attributes).toEqual(latin);
  expect(writeFace('a:latin', 'Other', look).attributes).toEqual({ typeface: 'Other' }); // the font was changed since
  expect(writeFace('a:latin', 'Meta Pro', readFace(silent, { fonts })).attributes).toEqual({ typeface: 'Meta Pro' });
});

test('fonts of signs say so, unless the file did not', () => {
  const signs = { typeface: 'Wingdings', pitchFamily: '2', charset: '2' };
  const silent = readFace(xml('a:buFont', { typeface: 'Wingdings' }), {});
  expect(readFace(xml('a:buFont', signs), {})).toBeUndefined();
  expect(writeFace('a:buFont', 'Wingdings').attributes).toEqual(signs);
  expect(writeFace('a:buFont', 'Wingdings', silent).attributes).toEqual({ typeface: 'Wingdings' });
});
