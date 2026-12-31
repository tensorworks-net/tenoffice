// The texts of all cells, each once: the shared string table (SST), and beside it where in the file its parts begin.
import type { CharacterProps } from '../../../core/text/properties.ts';
import { isParagraph, isRichText, type RichText } from '../../../core/text/text.ts';
import { equal } from '../../../core/equal.ts';
import type { Theme } from '../../../core/drawing/theme.ts';
import type { CellFont } from '../../model.ts';
import { LONGEST_TEXT, textEnd } from '../../text-limit.ts';
import { isLatin } from '../../../core/ole/biff/text.ts';
import { Writer } from '../../../core/ole/biff/bytes.ts';
import { writePhonetics } from '../../biff/phonetics.ts';
import { MOST, RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import type { RichString } from '../text.ts';
import type { Losses } from './losses.ts';

const NOTHING = new Uint8Array();
export type FontNumber = (font: CellFont) => number;

// Rich text as a string and the fonts from some of its characters on. `base` is the font of the cell, which holds for
// what runs do not say.
export function richString(
  value: string | RichText, base: CellFont, fontNumber: FontNumber,
  { most = LONGEST_TEXT, losses }: { most?: number; losses?: Losses } = {},
): RichString {
  const fit = (text: string): string => {
    if (text.length <= most) return text;
    losses?.add('text');
    return text.slice(0, textEnd(text, most));
  };
  if (!isRichText(value)) return { text: fit(value) };
  const runs: (readonly [at: number, font: number])[] = [];
  let text = '', last: CharacterProps | undefined;
  const add = (part: string, props: CharacterProps): void => {
    if (!part) return;
    if (!last ? Object.keys(props).length > 0 : last !== props && !equal(last, props)) {
      runs.push([text.length, fontNumber(fontOf(props, base))]);
    }
    if (last || runs.length) last = props;
    text += part;
  };
  value.blocks.forEach((block, i) => {
    if (!isParagraph(block)) return;
    for (const { text: part, props } of block.content) if (part) add(part.replaceAll('\v', '\n'), props);
    if (i < value.blocks.length - 1) add('\n', block.mark ?? block.content.at(-1)?.props ?? {});
  });
  text = fit(text);
  const kept = runs.filter(([at]) => at < text.length);
  return kept.length ? { text, runs: kept } : { text };
}

// The length is only in String. Each Continue starts with its own character width flag.
export function writeFormulaString(records: RecordWriter, text: string): void {
  if (!text.length) return records.record(RECORD.String, (out) => out.u16(0).u8(0));
  const wide = !isLatin(text);
  for (let at = 0; at < text.length; ) {
    const room = MOST - (at ? 1 : 3);
    const end = textEnd(text, at + (wide ? room >> 1 : room));
    records.record(at ? RECORD.Continue : RECORD.String, (out) => {
      if (!at) out.u16(text.length);
      const part = text.slice(at, end);
      if (wide) out.u8(1).utf16(part);
      else out.u8(0).latin(part);
    });
    at = end;
  }
}

export function fontOf(props: CharacterProps, base: CellFont): CellFont {
  const { font, size, bold, italic, underline, strike, color, script, shadow, outline } = props;
  const { scheme, family, charset, ...rest } = base;
  return {
    ...rest,
    ...(!font && {
      ...(scheme && { scheme }), ...(family !== undefined && { family }), ...(charset !== undefined && { charset }),
    }),
    ...(font && { font }), ...(size !== undefined && { size }), ...(bold !== undefined && { bold }),
    ...(italic !== undefined && { italic }),
    ...(underline && { underline }), ...(strike && { strike }), ...(color && { color }), ...(script && { script }),
    ...(shadow !== undefined && { shadow }), ...(outline && { outline: true }),
  };
}

// With the name of a font instead of its place in the theme.
export function named(props: CharacterProps, { major, minor }: Pick<Theme, 'major' | 'minor'>): CharacterProps {
  const role = /^\+m([jn])-/.exec(props.font?.latin ?? '')?.[1];
  return role ? { ...props, font: { latin: (role === 'j' ? major : minor).latin } } : props;
}

export const withNames = (text: RichText, theme: Theme): RichText => ({
  blocks: text.blocks.map((block) => (!isParagraph(block) ? block
    : {
      ...block, content: block.content.map((one) => ({ ...one, props: named(one.props, theme) })),
      ...(block.mark && { mark: named(block.mark, theme) }),
    })),
});

export class StringTable {
  readonly #numbers = new Map<string, number>();
  readonly #strings: RichString[] = [];
  #uses = 0;

  number(string: RichString): number {
    const { text, runs, phonetics } = string, key = runs || phonetics ? JSON.stringify(string) : text;
    let number = this.#numbers.get(key);
    if (number === undefined) this.#numbers.set(key, (number = this.#strings.push(string) - 1));
    this.#uses++;
    return number;
  }

  // Only a text itself may be cut where a record is full; what is in front of it, and a run, has to stay in one piece.
  write(records: RecordWriter): void {
    const { out } = records, strings = this.#strings, inSet = Math.max(8, Math.floor(strings.length / 128) + 1);
    const sets: { at: number; from: number }[] = [];
    let start = out.length;
    out.u16(RECORD.SST).u16(0).u32(this.#uses).u32(strings.length);
    const close = (): void => out.setU16(start + 2, out.length - start - 4);
    const next = (): void => {
      close();
      start = out.length;
      out.u16(RECORD.Continue).u16(0);
    };
    const room = (): number => MOST - (out.length - start - 4);
    strings.forEach(({ text, runs = [], phonetics }, i) => {
      const wide = isLatin(text) ? 0 : 1, sounds = phonetics && new Writer(), head = 3 + (runs.length ? 2 : 0) + (sounds ? 4 : 0);
      if (sounds) writePhonetics(sounds, phonetics);
      if (room() < head + (text ? text.codePointAt(0)! > 0xffff ? 4 : 2 : 0)) next();
      if (i % inSet === 0) sets.push({ at: out.length, from: out.length - start });
      out.u16(text.length).u8(wide | (sounds ? 4 : 0) | (runs.length ? 8 : 0));
      if (runs.length) out.u16(runs.length);
      if (sounds) out.u32(sounds.length);
      for (let at = 0; at < text.length; ) {
        if (at && room() < 3) next();
        if (at && out.length === start + 4) out.u8(wide);
        const part = text.slice(at, textEnd(text, at + (wide ? room() >> 1 : room())));
        if (wide) out.utf16(part);
        else out.latin(part);
        at += part.length;
        if (at < text.length) next();
      }
      for (const [at, font] of runs) {
        if (room() < 4) next();
        out.u16(at).u16(font);
      }
      for (let rest = sounds?.done ?? NOTHING; rest.length; ) {
        if (room() < 1) next();
        const part = rest.subarray(0, room());
        out.bytes(part);
        rest = rest.subarray(part.length);
      }
    });
    close();
    records.record(RECORD.ExtSST, (out) => {
      out.u16(inSet);
      for (const { at, from } of sets) out.u32(at).u16(from).u16(0);
    });
  }
}

