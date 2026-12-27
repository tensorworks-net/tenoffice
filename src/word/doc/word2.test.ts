import { describe, expect, it } from 'vitest';
import { Bytes } from './bytes.ts';
import { read } from './read.ts';
import { characterPrls, readStyles2, WORD_2 } from './word2.ts';

const shown = (prls: ReturnType<typeof characterPrls>): readonly (readonly [string, readonly number[]])[] => prls.map(({ code, value }) => [code.toString(16), [...value]]);

// A file with one paragraph for each text, all of the same formatting, and one header or footer.
const HEADER = 'Page\r\n\r\n';
function file(texts: readonly string[], { character = [], paragraph = [], section = [] }: { readonly [K in 'character' | 'paragraph' | 'section']?: readonly number[] }): Uint8Array {
  const main = texts.map((one) => `${one}\r\n`).join(''), text = main + HEADER, start = 0x180, end = start + text.length, data = new Uint8Array(0xa00), view = new DataView(data.buffer);
  const parts: Record<number, readonly number[]> = {
    6: [...new Bytes().u32(0, main.length).u16(0).u32(0x900).take()],
    11: [...new Bytes().u32(0, HEADER.length - 2, HEADER.length).take()], 31: [0, 0],
    12: [...new Bytes().u32(start, end).u16(3).take()], 13: [...new Bytes().u32(start, end).u16(2).take()],
    15: [9, 0, 7, 0x22, 0, ...new TextEncoder().encode('Arial\0')],
  };
  data.set([0xdb, 0xa5, 45, 0, 0, 0, 9, 4]);
  view.setUint32(24, start, true);
  view.setUint32(28, end, true);
  view.setUint32(0x34, main.length, true);
  view.setUint32(0x34 + 8, HEADER.length, true);
  data.set(new TextEncoder().encode(text), start);
  const page = (at: number, entry: readonly number[]): void => {
    data.set([...new Bytes().u32(start, end).take(), 100], at);
    data.set(entry, at + 200);
    data[at + 511] = 1;
  };
  page(0x400, [Math.ceil((7 + paragraph.length) / 2), 0, 0, 0, 0, 0, 0, 0, ...paragraph]);
  page(0x600, [character.length, ...character]);
  data.set([section.length, ...section], 0x900);
  let at = 0x800;
  for (const [index, part] of Object.entries(parts)) {
    view.setUint32(0x58 + Number(index) * 6, at, true);
    view.setUint16(0x58 + Number(index) * 6 + 4, part.length, true);
    data.set(part, at);
    at += part.length;
  }
  return data;
}

describe('Word 2', () => {
  it.each([[0x9b, 33, 31], [0xdb, 45, 33]])('reads a quick save with a short piece table, signature %i', (id, version, index) => {
    // The edit inserts "new " before "text" in a separate piece of the same file.
    const table = new Bytes().u32(0, 4, 10).u16(0).u32(0x200).u16(0, 0).u32(0x180).u16(0).take();
    const pieces = new Bytes().u8(2).u16(table.length).bytes(table).take();
    const data = new Bytes().zeros(0x180).setU16(0, 0xa500 + id).setU16(2, version).setU16(10, 4)
      .setU32(24, 0x180).setU32(28, 0x186).setU32(0x34, 10).setU32(0x58 + index * 6, 0x204).setU16(0x58 + index * 6 + 4, pieces.length)
      .bytes(new TextEncoder().encode('text\r\n')).align(0x200).bytes(new TextEncoder().encode('new ')).bytes(pieces).take();
    expect(read(data).body.blocks).toMatchObject([{ content: [{ text: 'new text' }] }]);
  });

  it('has bits and values for characters, not codes', () => {
    expect(shown(characterPrls(Uint8Array.of(1, 4, 6, 0, 2, 0, 24, 0)))).toEqual([['835', [0x81]], ['837', [0x81]], ['4a4f', [2, 0]], ['4a51', [2, 0]], ['4a43', [24, 0]]]);
    expect(shown(characterPrls(Uint8Array.of(0, 0, 0x10, 0, 0, 0, 0, 0, 0, 0, 0xfa)))).toEqual([['4845', [0xfa, 0xff]]]);
  });
  it('numbers the formatting of sections and tables otherwise than Word 6', () => {
    expect(shown(WORD_2.prls(Uint8Array.of(139, 0xe0, 0x3d, 148, 70, 0, 5, 1)))).toEqual([['b01f', [0xe0, 0x3d]], ['9602', [70, 0]], ['2403', [1]]]);
  });
  it('has styles whose numbers go down from 255 if they are built in', () => {
    // Two built-in ones, heading 1 and Normal Indent, then Normal, and one of the user's.
    const names = [0, 0xff, 0, 3, 65, 66, 67], characters = [2, 1, 0, 0xff, 0xff, 0xff], paragraphs = [9, 0, 0, 0, 0, 0, 0, 0, 5, 1, 0xff, 0xff, 0xff], section = (data: number[]): number[] => [data.length + 2, 0, ...data];
    const { heads } = readStyles2(Uint8Array.from([2, 0, ...section(names), ...section(characters), ...section(paragraphs), 4, 0, 0, 0, 0, 0, 0, 0, 1, 254]), 1252);
    expect([254, 255, 0, 1].map((index) => heads[index] && [heads[index].id, heads[index].base])).toEqual([['Heading1', 0], undefined, ['Normal', 0xfff], ['ABC', 254]]);
    expect(heads[254]!.formatting.map((data) => [...data])).toEqual([[0, 0, 5, 1], [1, 0]]);
  });
  it('is read with its page, fonts and formatting, and the footer that the section says it has', () => {
    const { body, section, headers } = read(file(['One', 'Two'], { character: [2, 0, 6, 0, 0, 0, 28, 0], paragraph: [5, 1], section: [139, 0xe0, 0x3d, 140, 0xd0, 0x2f, 128, 8] }));
    expect(headers[section.footers!.default!]!.blocks[0]).toMatchObject({ content: [{ text: 'Page' }] });
    expect(section).toMatchObject({ width: 792, height: 612 });
    expect(body.blocks).toHaveLength(2);
    expect(body.blocks[0]).toMatchObject({ props: { align: 'center' }, content: [{ text: 'One', props: { italic: true, size: 14, font: { latin: 'Arial' } } }] });
  });
});
