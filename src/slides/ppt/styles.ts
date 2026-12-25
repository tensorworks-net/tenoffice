// The text styles of the document and of its masters: for each kind of text (title, body, notes…) and level of the
// outline what it looks like. A master says what differs from the document's, and a level what differs from the one above.
import type { ListStyle, TextLevel } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { findRecord, type OleRecord } from '../../core/ole/records.ts';
import { Reader } from '../../core/image/reader.ts';
import { isEmpty } from '../../core/text/text.ts';
import { T, TEXT } from './names.ts';
import type { Scheme } from './scheme.ts';
import { shadowOn, TEXT_SHADOW } from './text-shadow.ts';
import {
  NO_LEVEL, overPptLevel, readCharacter, readCharacter10, readCharacter9, readParagraph, readParagraph9, readSpecialInfo, settle, type PptLevel, type StyleContext,
} from './text-style.ts';

export type Styles = ReadonlyMap<number, readonly (PptLevel | undefined)[]>; // by the number of the kind

export const LEVELS = 5;

export function readStyles(list: readonly OleRecord[], nine: readonly OleRecord[], ten: readonly OleRecord[], context: StyleContext): Styles {
  const styles = new Map<number, (PptLevel | undefined)[]>();
  const read = (from: readonly OleRecord[], type: number, one: (reader: Reader) => Partial<PptLevel>, numbered: boolean): void => {
    for (const { data, instance } of from.filter((record) => record.type === type)) {
      const reader = new Reader(data), levels = styles.get(instance) ?? [];
      styles.set(instance, levels);
      guarded(() => {
        const count = Math.min(reader.u16(), LEVELS);
        for (let i = 0; i < count; i++) {
          const level = numbered && instance >= TEXT.centerBody ? reader.u16() : i;
          const value = { ...NO_LEVEL, ...one(reader) };
          if (level < LEVELS) levels[level] = overPptLevel(levels[level] ?? NO_LEVEL, value);
        }
      });
    }
  };
  read(list, T.TextMasterStyle, (reader) => ({ paragraph: readParagraph(reader, context), character: readCharacter(reader, context).props }), true);
  read(nine, T.TextMasterStyle9, (reader) => {
    const paragraph = readParagraph9(reader, context);
    readCharacter9(reader);
    return { paragraph };
  }, false);
  read(ten, T.TextMasterStyle10, (reader) => ({ character: readCharacter10(reader, context) }), false);
  for (const [kind, levels] of styles) {
    if (kind in BASED_ON) continue;
    for (let i = 1; i < LEVELS; i++) levels[i] = overPptLevel(levels[i - 1] ?? NO_LEVEL, levels[i]);
  }
  return styles;
}

// Damaged data ends where it cannot be read further.
export function guarded(read: () => void): void {
  try {
    read();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
}

// What holds for all text of the document that says nothing else.
export function readDefaults(environment: readonly OleRecord[], nine: readonly OleRecord[], ten: readonly OleRecord[], context: StyleContext): PptLevel {
  let result = NO_LEVEL;
  const read = (from: readonly OleRecord[], type: number, one: (reader: Reader) => Partial<PptLevel>): void => {
    const record = findRecord(from, type);
    if (record) guarded(() => { result = overPptLevel(result, { ...NO_LEVEL, ...one(new Reader(record.data)) }); });
  };
  read(environment, T.TextCharDefaults, (reader) => ({ character: readCharacter(reader, context).props }));
  read(environment, T.TextParagraphDefaults, (reader) => ({ paragraph: readParagraph(reader.skip(2), context) }));
  read(environment, T.TextSpecialInfoDefaults, (reader) => ({ character: readSpecialInfo(reader) }));
  read(nine, T.TextDefaults9, (reader) => {
    readCharacter9(reader);
    return { paragraph: readParagraph9(reader, context) };
  });
  read(ten, T.TextDefaults10, (reader) => ({ character: readCharacter10(reader, context) }));
  return result;
}

// Kinds that differ from another one in some things only.
const BASED_ON: Readonly<Record<number, number>> = {
  [TEXT.centerBody]: TEXT.body, [TEXT.halfBody]: TEXT.body, [TEXT.quarterBody]: TEXT.body, [TEXT.centerTitle]: TEXT.title,
};

// All that a kind of text looks like on a master. `own` are the master's styles, `all` the document's. Text that is in no
// placeholder has the document's, which a person can change; a master's own is what its design had before.
export function levelsOf(kind: number, own: Styles, all: Styles, defaults: PptLevel): PptLevel[] {
  const base = BASED_ON[kind], pair = (of: number) => (of === TEXT.other ? [own.get(of), all.get(of)] : [all.get(of), own.get(of)]);
  const chain = [...(base === undefined ? [] : pair(base)), ...pair(kind)];
  return Array.from({ length: LEVELS }, (_, level) => chain.reduce((under, style) => overPptLevel(under, style?.[level]), defaults));
}

export const asListStyle = (levels: readonly PptLevel[], scheme: Scheme): ListStyle => ({
  levels: levels.map(({ paragraph, character: { emboss, ...character } }) => ({
    paragraph: settle(paragraph), character: { ...character, ...(emboss && { emboss }), ...(character.effects === TEXT_SHADOW && { effects: shadowOn(scheme, character.color) }) },
  })),
});

export const wholeStyle = (kind: number, own: Styles, all: Styles, defaults: PptLevel, scheme: Scheme): ListStyle => asListStyle(levelsOf(kind, own, all, defaults), scheme);

// What one style says otherwise than another, level by level; undefined if nothing.
export function difference(style: ListStyle, from: ListStyle, alike: Alike = same): ListStyle | undefined {
  const levels = style.levels.map((level, i): TextLevel => {
    const paragraph = changed(level.paragraph, from.levels[i]?.paragraph, alike), character = changed(level.character, from.levels[i]?.character, alike);
    return { ...(paragraph && { paragraph }), ...(character && { character }) };
  });
  return levels.some((level) => !isEmpty(level)) ? { levels } : undefined;
}

function changed<P extends object>(props: P | undefined, from: P | undefined, alike: Alike): P | undefined {
  const entries = Object.entries(props ?? {}).filter(([name, value]) => !alike(value, entryOf(from as Readonly<Record<string, unknown>> | undefined, name), name));
  return entries.length ? Object.fromEntries(entries) as P : undefined;
}
export type Alike = (a: unknown, b: unknown, name: string) => boolean;
const same: Alike = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
