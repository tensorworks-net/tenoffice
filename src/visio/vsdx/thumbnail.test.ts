import { expect, test } from 'vitest';
import { toBase64 } from '../../core/base64.ts';
import { SUMMARY, writeOleProperties } from '../../core/document/ole-properties.ts';
import { bytesOf } from '../../core/ole/biff/bytes.ts';
import { writeCfb } from '../../core/package/cfb.ts';
import { Package } from '../../core/package/opc.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { list, streamOf } from '../vsd/testing.ts';

const picture = bytesOf((out) => out.u32(1).u32(88).zeros(24).u32(2540).u32(1270).u32(0x464d4520).zeros(44).u32(14).u32(20).zeros(8).u32(20));
const xml = (locked = 0, content = toBase64(picture)) => new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core">
  <DocumentProperties><PreviewPicture Size="${picture.length}"> ${content} </PreviewPicture></DocumentProperties>
  <DocumentSheet><DocProps><LockPreview>${locked}</LockPreview></DocProps></DocumentSheet>
  <Pages><Page ID="0"><PageSheet/></Page></Pages>
</VisioDocument>`);

async function preview(document: VisioDocument): Promise<Uint8Array | undefined> {
  const file = Package.read(await write(document)), part = file.related('', 'thumbnail');
  return part && file.type(part) === 'image/x-emf' ? file.data(part) : undefined;
}

test('both versions of Visio XML preserve an unedited thumbnail, including in an empty template', async () => {
  const document = await read(xml());
  for (const format of ['vdx', 'vtx', 'vsdx', 'vstx'] as const) {
    const copy = await read(await write(document, format));
    expect(await preview(copy)).toEqual(picture);
    const legacy = new TextDecoder().decode(await write(copy, 'vdx'));
    expect(legacy).toContain(`<PreviewPicture Size="${picture.length}">${toBase64(picture)}</PreviewPicture>`);
  }
  expect(await preview(await read(xml(0, 'invalid')))).toBeUndefined();
});

test('an edit removes an outdated thumbnail unless its author locked it', async () => {
  for (const locked of [0, 1]) {
    const document = await read(await write(await read(xml(locked))));
    const changed = { ...document, pages: [] };
    expect(await preview(changed)).toEqual(locked ? picture : undefined);
    expect(await preview(await read(await write(changed, 'vdx')))).toEqual(locked ? picture : undefined);
    expect(await preview(document)).toEqual(picture);
  }
});

test('an explicit request for no preview takes precedence over keeping a locked thumbnail', async () => {
  const drawing = await read(xml(1));
  const hidden = { ...drawing, sheet: { ...drawing.sheet!, cells: { ...drawing.sheet!.cells, PreviewScope: { value: 1 } } } };
  expect(await preview(hidden)).toBeUndefined();
  const copy = await read(await write(hidden, 'vdx'));
  expect(copy.sheet?.cells['PreviewScope']?.value).toBe(1);
  expect(await preview(copy)).toBeUndefined();
  expect(await preview(drawing)).toEqual(picture);
});

test('a binary drawing can carry its preview in a clipboard property', async () => {
  const header = writeOleProperties({ title: 'Preview' })[0]![1].subarray(0, 48);
  const summary = bytesOf((out) => out.bytes(header).u32(32 + picture.length).u32(1).u32(17).u32(16)
    .u32(71).u32(8 + picture.length).u32(0xffffffff).u32(14).bytes(picture));
  const file = writeCfb({ entries: [[SUMMARY, summary], ['VisioDocument', streamOf(11, list(0x14, []))]] });
  expect(await preview(await read(file))).toEqual(picture);
});
