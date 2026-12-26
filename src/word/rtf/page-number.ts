// The number of the page at a place of its own, as older programs have it in every tenth file: \\pgnx from the right edge of the page to that of the
// number, \\pgny from the top. Word makes a frame in the header of it that looks like Normal (asked of Word 2021 with 24 files): beside
// the header that the section has, or as one that has nothing else, not even a line that takes room. That goes on in later sections until one has its own, and another place is added to it.
import { setEntry } from '../../core/entries.ts';
import { embedded, paragraph, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { FieldStart } from '../model.ts';
import type { Reader } from './reader.ts';
import type { RawSection } from './section.ts';

export interface NumberPlace { readonly right: number; readonly top: number }

const EDGE = 36;                           // where the file gives one of the two only
const WIDTH = 36;                          // Word has it as wide as the number is, which no frame of ours can be that is placed by its right edge

export function placeNumber(reader: Reader, { width = 0, numberX, numberY }: Partial<RawSection>): void {
  const { headers, stories } = reader, kinds = reader.document.evenAndOddHeaders ? ['default', 'even'] as const : ['default'] as const;
  if (headers.default !== undefined) reader.numberPlaces = [];
  if (!numberX && !numberY) return;
  const place = { right: width - (numberX ?? EDGE), top: numberY ?? EDGE }, others = reader.numberPlaces.filter(({ right, top }) => right !== place.right || top !== place.top);
  const places = reader.numberPlaces = [place, ...others], added = `header${Object.keys(stories).length + 1}`;
  for (const kind of kinds) {
    if (headers[kind] === undefined) setEntry(stories, added, { blocks: [] });
    const id = headers[kind] ?? added;
    reader.headers = { ...reader.headers, [kind]: id };
    reader.numbered.set(id, places);
  }
}

const numberAt = ({ right, top }: NumberPlace): Paragraph => paragraph(
  [embedded({ type: 'fieldStart', instruction: 'PAGE' } as FieldStart), { text: '1', props: {} }, embedded({ type: 'fieldEnd' })],
  { align: 'right', frame: { width: WIDTH, x: { relativeTo: 'page', offset: right - WIDTH }, y: { relativeTo: 'page', offset: top } } });

export const withNumbers = (headers: Readonly<Record<string, RichText>>, numbered: Reader['numbered']): Record<string, RichText> =>
  Object.fromEntries(Object.entries(headers).map(([id, { blocks }]) => [id, { blocks: [...(numbered.get(id) ?? []).map(numberAt), ...blocks] }]));
