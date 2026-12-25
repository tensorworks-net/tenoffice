import { describe, expect, test } from 'vitest';
import { readOleProperties } from '../../core/document/ole-properties.ts';
import { bytes, concat, writeContainer, writeRecord } from '../../core/ole/records.ts';
import { findStorage, readCfb, readStream } from '../../core/package/cfb.ts';
import { openFile, readProperties } from './file.ts';
import { T } from './names.ts';
import { Parts, writeFile } from './write-file.ts';

const PNG = 0xf01e, data = Uint8Array.from({ length: 300 }, (_, i) => i & 255);
const picture = writeRecord(PNG, concat([new Uint8Array(16).fill(7), Uint8Array.of(255), data]), { instance: 0x6e0 });

// A document whose one picture is where its list of them says.
const document = writeContainer(T.Document, [writeContainer(T.DrawingGroup, [writeContainer(0xf000, [
  writeContainer(0xf001, [writeRecord(0xf007, concat([new Uint8Array(20), bytes('u4 u4 u4 u4', picture.length, 1, 0, 0)]), { instance: 6, version: 2 })]),
])])]);
const slide = writeContainer(T.Slide, [writeRecord(T.SlideAtom, new Uint8Array(24), { version: 2 })]);

function write(password?: string): { file: Uint8Array; slide: number } {
  const parts = new Parts(), number = parts.add(slide);
  return { file: writeFile({ parts, document, lastSlide: 256, pictures: picture, properties: { title: 'Quiet plans', lastAuthor: 'Ada Lovelace' }, password }), slide: number };
}
const contains = (file: Uint8Array, text: string): boolean => Buffer.from(file).includes(Buffer.from(text, 'latin1')) || Buffer.from(file).includes(Buffer.from(text, 'utf16le'));

describe('the container', () => {
  test('gives back the parts, the pictures and the properties', () => {
    const { file, slide: number } = write(), opened = openFile(file, {});
    expect(opened.encrypted).toBe(false);
    expect(opened.part(number, T.Slide)?.data).toEqual(slide.subarray(8));
    expect(opened.pictures).toEqual(picture);
    expect(readOleProperties(...readProperties(opened))).toMatchObject({ title: 'Quiet plans', lastAuthor: 'Ada Lovelace' });
  });

  test('gives back the same behind a password', () => {
    const { file, slide: number } = write('secret'), opened = openFile(file, { password: 'secret' });
    expect(opened.encrypted).toBe(true);
    expect(opened.document.data).toEqual(document.subarray(8));
    expect(opened.part(number, T.Slide)?.data).toEqual(slide.subarray(8));
    expect(opened.pictures).toEqual(picture);
    expect(readOleProperties(...readProperties(opened))).toMatchObject({ title: 'Quiet plans', lastAuthor: 'Ada Lovelace' });
  });

  test('does not open without the password', () => {
    const { file } = write('secret');
    expect(() => openFile(file, {})).toThrow();
    expect(() => openFile(file, { password: 'other' })).toThrow();
  });

  test('says nothing outside of the encryption, neither the title nor who saved it', () => {
    expect(contains(write().file, 'Quiet plans') && contains(write().file, 'Ada Lovelace')).toBe(true);
    const { file } = write('secret');
    expect([contains(file, 'Quiet plans'), contains(file, 'Ada Lovelace')]).toEqual([false, false]);
    expect(readStream(readCfb(file), 'Pictures')).not.toEqual(picture);
    expect(findStorage(readCfb(file), '\x05SummaryInformation')).toBeUndefined();
  });

  test('shortens the name of who saved it to what its length can say', () => {
    const file = writeFile({ parts: new Parts(), document, lastSlide: 0, pictures: new Uint8Array(), properties: { lastAuthor: 'x'.repeat(400) } });
    expect(new DataView(readStream(readCfb(file), 'Current User')!.buffer).getUint16(20, true)).toBeLessThanOrEqual(255);
  });
});
