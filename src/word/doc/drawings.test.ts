import { expect, it } from 'vitest';
import { readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import type { Paragraph } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { InlineDrawing } from '../model.ts';
import { Bytes } from './bytes.ts';
import { Drawings } from './drawings.ts';
import { read } from './read.ts';
import { write } from './write.ts';

const NOTHING = { positions: [], entries: [] }, OLE = 'application/vnd.openxmlformats-officedocument.oleObject';
const METAFILE = new Bytes().u16(1, 9, 0x300).u32(12).u16(0).u32(3).u16(0).u32(3).u16(0).take(); // with nothing in it

it('shows an object with the picture in its own storage, where Word 95 has it', () => {
  const sizes = new Bytes().u32(76, 0).u16(0, 8).u32(3528, 1764, 2000, 1000, 0, 0, 0, 0, 500, 500).zeros(24).take(), picture = new Bytes().u16(8, 3528, 1764, 0).bytes(METAFILE).take();
  const file = readCfb(writeCfb({ entries: [['ObjectPool', { entries: [['_5', { entries: [['\x03PIC', sizes], ['\x03META', picture]] }]] }]] }));
  const drawings = new Drawings({
    main: new Uint8Array(), data: new Uint8Array(), group: undefined, shapes: [NOTHING, NOTHING], headersFrom: 0, headersTo: 0, file, size: 0, text: () => undefined, textOf: () => undefined, theme: () => undefined, warn: () => {},
  });
  expect(drawings.object('EMBED Word.Picture.6', 5, undefined)?.drawing).toMatchObject({ type: 'object', program: 'Word.Picture.6', frame: { width: 50, height: 25 }, image: { type: 'image' } });
});
it('finds the text in a shape by the number of the shape', () => {
  const data = writeCfb({ entries: [['Workbook', new Uint8Array([1])]] }), media = { o: { type: OLE, data } };
  const drawing = { type: 'object', id: '1', frame: { x: 0, y: 0, width: 40, height: 30 }, program: 'Excel.Sheet.8', data: 'o' }, embed = { type: 'drawing', drawing, anchor: { x: {}, y: {}, wrap: 'square' } } as unknown as InlineDrawing;
  const file = readCfb(write(createDocument({ blocks: [{ type: 'paragraph', props: {}, content: [{ embed, props: {} }] }] }, { media }))), table = Buffer.from(readStream(file, '1Table')!);
  // Neither the property of the shape nor the record says it any more.
  for (const [said, instead] of [['800000000100', 'ff0300000100'], ['0df004000000', 'fff004000000']] as const) table.set(Buffer.from(instead, 'hex'), table.indexOf(Buffer.from(said, 'hex')));
  const [block] = read(writeCfb({ entries: [...file.entries, ['1Table', table]] })).body.blocks;
  expect((block as Paragraph).content[0]!.embed).toMatchObject({ drawing: { type: 'object', program: 'Excel.Sheet.8' } });
});
