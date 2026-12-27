import { expect, test } from 'vitest';
import { plainText, richText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import { odt } from './index.ts';

test('a document of OpenDocument has the lines of Writer, but as high as Word has them if it came from there', async () => {
  const document = createDocument(richText('a'));
  const settingsOf = async (written: typeof document) => (await odt.read!(await odt.write!(written) as Uint8Array)).settings;
  expect(document.settings.textRules).toBeUndefined();
  const fromWord = await settingsOf(document);
  expect([fromWord.textRules, fromWord.plainEastAsianLines]).toEqual(['writer', 'inGrid']);
});

test('how words are divided goes to OpenDocument and back', async () => {
  const document = createDocument(richText('a')), hyphenation = { auto: true, zone: 24, consecutive: 3, caps: false, before: 3, after: 4, word: 7, lastWord: false };
  const back = async (written: typeof document) => (await odt.read!(await odt.write!(written) as Uint8Array)).settings.hyphenation;
  expect(await back({ ...document, settings: { ...document.settings, hyphenation } })).toEqual(hyphenation);
  expect(await back({ ...document, settings: { ...document.settings, hyphenation: { auto: true } } })).toEqual({ auto: true });
  expect(await back(document)).toBeUndefined();
});

test('page-bottom hyphenation keeps both Word 2013 modes distinct through ODT (tdf#160518)', async () => {
  const doc = createDocument('one two three');
  for (const allow of [false, true]) {
    const flags = { useWord2013TrackBottomHyphenation: '1', ...(allow && { allowHyphenationAtTrackBottom: '1' }) };
    const settings = { ...doc.settings, compatibility: flags, hyphenation: { auto: true } };
    const back = await odt.read!(await odt.write!({ ...doc, settings }));
    expect(back.settings.compatibility.useWord2013TrackBottomHyphenation).toBe('1');
    expect(back.settings.compatibility.allowHyphenationAtTrackBottom).toBe(allow ? '1' : undefined);
  }
});

test('kept settings that somebody has broken are left out', async () => {
  const kept = { format: 'odf', parts: { 'office:settings': { type: 'text/xml', data: new TextEncoder().encode('<a><b>') } } };
  const back = await odt.read!(await odt.write!({ ...createDocument('x'), kept }));
  expect(plainText(back.body)).toBe('x');
});
