import { expect, test } from 'vitest';
import { encryptOdf } from './crypto/odf.ts';
import { encryptOoxml } from './crypto/ooxml.ts';
import { unlockOdf, unlockOoxml } from './unlock.ts';
import { readZip, writeZip } from './zip.ts';

const text = (value: string) => new TextEncoder().encode(value);

test('OOXML: what has no password comes back as it is, the rest needs the right one', async () => {
  const plain = writeZip([{ name: 'a', data: text('b') }]);
  expect(await unlockOoxml(plain)).toBe(plain);
  const locked = encryptOoxml(plain, 'secret', 'standard');
  expect(await unlockOoxml(locked, 'secret')).toEqual(plain);
  await expect(unlockOoxml(locked)).rejects.toMatchObject({ reason: 'password' });
});

test('OpenDocument, alike', async () => {
  const manifest = '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="content.xml"/></manifest:manifest>';
  const files = [{ name: 'content.xml', data: text('<a/>') }, { name: 'META-INF/manifest.xml', data: text(manifest) }];
  const plain = readZip(writeZip(files)), locked = readZip(writeZip(await encryptOdf(files, 'secret')));
  expect(await unlockOdf(plain)).toBe(plain);
  expect((await unlockOdf(locked, 'secret')).get('content.xml')!.read()).toEqual(files[0]!.data);
  await expect(unlockOdf(locked, 'x')).rejects.toMatchObject({ reason: 'password' });
});
