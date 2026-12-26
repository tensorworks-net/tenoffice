import { expect, test } from 'vitest';
import { fixedFonts } from './core/fonts/fixed-fonts.ts';
import { latin, readable } from './core/paint/pdf/testing.ts';
import { formatsOf, read, write } from './index.ts';
import { createPresentation } from './slides/index.ts';
import { createWorkbook } from './sheets/index.ts';
import { createDocument } from './word/index.ts';

const text = (value: string) => new TextEncoder().encode(value);

test('any document is opened as what it is, whatever its name says', async () => {
  const files = [await write(createDocument('Hello')), await write(createWorkbook()), await write(createPresentation())];
  expect(await Promise.all(files.map(async (data) => (await read(data, { name: 'x.docx' })).kind))).toEqual(['word', 'sheets', 'slides']);
});

test('behind a password too', async () => {
  const files = [
    await write(createDocument('Hello'), 'docx', { password: 'secret' }),
    await write(createWorkbook(), 'xlsx', { password: 'secret' }),
    await write(createPresentation(), 'pptx', { password: 'secret' }),
  ];
  for (const data of files) await expect(read(data)).rejects.toMatchObject({ reason: 'password' });
  await expect(read(files[0]!, { password: 'wrong' })).rejects.toMatchObject({ reason: 'password' });
  expect(await Promise.all(files.map(async (data) => (await read(data, { password: 'secret' })).kind))).toEqual(['word', 'sheets', 'slides']);
});

test('there is a list of what a document can be saved as, and all of it is written', async () => {
  for (const document of [createDocument('Hello'), createWorkbook(), createPresentation()]) {
    const formats = await formatsOf(document);
    expect(formats.length).toBeGreaterThan(5);
    for (const { id, extensions, type } of formats) {
      expect([id, extensions[0], type]).toEqual([id, expect.stringMatching(/^\w+$/), expect.stringMatching(/^[\w-]+\/[\w.+-]+/)]);
      expect((await write(document as never, id as never)).length).toBeGreaterThan(0);
    }
  }
});

test('nothing is saved without protection if a password was given', async () => {
  await expect(write(createDocument('Hello'), 'rtf', { password: 'secret' })).rejects.toThrow('cannot have a password');
  await expect(write(createWorkbook(), 'csv', { password: 'secret' })).rejects.toThrow('cannot have a password');
});

test('what is no office document is refused, and a damaged one is said to be damaged', async () => {
  await expect(read(text('%PDF-1.7'))).rejects.toMatchObject({ reason: 'unsupported' });
  await expect(read(new Uint8Array([1, 2, 3, 0, 255]))).rejects.toMatchObject({ reason: 'unsupported' });
  await expect(read(new Uint8Array([1, 2, 3, 0, 255]), { name: 'x.docx' })).rejects.toMatchObject({ reason: 'damaged' });
});

test('any document is saved as a PDF, with what it says of itself', async () => {
  const fonts = fixedFonts(), title = 'Chairs';
  const documents = [
    { ...createDocument('Hello'), properties: { title } },
    { ...createWorkbook({ sheets: [{ name: 'Orders', rows: [['Hello']] }] }), properties: { title } },
    { ...createPresentation(), properties: { title } },
  ];
  for (const document of documents) {
    const pdf = readable(await write(document, 'pdf', { fonts }));
    expect(pdf).toMatch(/^%PDF-/);
    expect(pdf).toContain('/Title (Chairs)');
    expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(1);
  }
});

test('a PDF has what is asked for: a password, some of the pages, another title', async () => {
  const fonts = fixedFonts(), document = createDocument('Hello');
  const locked = latin(await write(document, 'pdf', { fonts, password: 'secret' }));
  expect([locked.includes('/Filter /Standard'), locked.includes('/Type /Page')]).toEqual([true, false]);
  expect(readable(await write(document, 'pdf', { fonts, title: 'Tables', language: 'en' }))).toMatch(/\/Lang \(en\)[^]*\/Title \(Tables\)/);
  await expect(write(document, 'pdf', { fonts, range: '7-' })).rejects.toThrow('no pages 7-');
});
