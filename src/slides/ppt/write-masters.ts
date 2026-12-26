// Masters as a .ppt has them, the opposite of masters.ts: the text styles, the shapes, and the layouts beside them for
// PowerPoint 2007 and later. For a layout that shows more than its master there is a "composite" master besides: older
// versions, which know no layouts, find on it what a slide of this layout stands on.
import type { Media } from '../../core/document/document.ts';
import type { Drawing, ListStyle, Placeholder } from '../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { resolveColor } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { bytes, concat, utf16, writeContainer, writeRecord } from '../../core/ole/records.ts';
import type { Layout, Master, Presentation } from '../model.ts';
import { backgroundOf, onLayout, sheetOfLayout, sheetOfMaster, type Sheet } from '../resolve/index.ts';
import { SCHEME, T, TEXT } from './names.ts';
import { MASTER } from './placeholders.ts';
import { LEVELS } from './styles.ts';
import type { ObjectWriter } from './write-objects.ts';
import type { Parts } from './write-file.ts';
import { writeRoundTripLayout, writeRoundTripMap, writeRoundTripStyles, writeRoundTripTheme, writeRoundTripTiming } from './write-roundtrip.ts';
import { colorsOn, writePageShapes, writeTags, type WriteDeck } from './write-shapes.ts';
import { characterFields, differing, paragraphFields, writeCharacterFields, writeNineFields, writeParagraphFields, type LevelFields, type StyleLook } from './write-style.ts';
import { writeShowInfo } from './transition.ts';

// ---- text styles ----

type Base = readonly LevelFields[];

export const lookOn = (sheet: Sheet, { fonts, bullet }: Pick<WriteDeck, 'fonts' | 'bullet'>): StyleLook => ({ theme: sheet.theme, colors: colorsOn(sheet), fonts, bullet });

// What a bullet would look like if there were one: the same as its text.
const HIDDEN_BULLET = { bulletChar: 0x2022, bulletSize: 100 } as const;

// Each level of a style with all there is to say, for older versions take what is missing from nowhere.
export function baseOf(styles: readonly (ListStyle | undefined)[], look: StyleLook): Base {
  return Array.from({ length: LEVELS }, (_, level) => {
    const { paragraph, nine } = paragraphFields(cascadeParagraph(styles, level, {}), look), character = characterFields(cascadeCharacter(styles, level), look);
    return { paragraph: { ...HIDDEN_BULLET, bulletFont: character['font']!, bulletColor: character['color']!, ...paragraph }, nine, character };
  });
}

// Text that is in no placeholder has in PowerPoint 2021 only the indents of its level, and all else from the first one (measured with sizes,
// colors, bold, alignment and spaces). So the document's style says no more, and a text says itself what else its level looks like.
export const alikeOnAllLevels = (levels: Base): Base => levels.map(({ paragraph: { leftMargin, indent } }) =>
  ({ ...levels[0]!, paragraph: { ...levels[0]!.paragraph, leftMargin: leftMargin!, indent: indent! } }));

// Kinds that begin as another one does. They say for each level which it is, and here nothing else.
const LIKE: Readonly<Record<number, number>> = { [TEXT.centerBody]: TEXT.body, [TEXT.centerTitle]: TEXT.title, [TEXT.halfBody]: TEXT.body, [TEXT.quarterBody]: TEXT.body };
const levelsOf = (kind: number): number => (kind === TEXT.title || kind === TEXT.centerTitle ? 1 : LEVELS); // that PowerPoint writes, always

// A level has all that the one above it has, and says only what is different: LibreOffice cannot read deeper ones that say
// it all, as PowerPoint never writes them.
export const writeMasterStyle = (kind: number, levels: Base): Uint8Array => writeRecord(T.TextMasterStyle, [
  bytes('u2', levelsOf(kind)), ...levels.slice(0, levelsOf(kind)).flatMap(({ paragraph, character }, level) => {
    const above = levels[level - 1];
    return [writeParagraphFields(above ? differing(paragraph, above.paragraph) : paragraph), writeCharacterFields(above ? differing(character, above.character) : character)];
  }),
], { instance: kind });
const writeLike = (kind: number): Uint8Array =>
  writeRecord(T.TextMasterStyle, [bytes('u2', levelsOf(kind)), ...Array.from({ length: levelsOf(kind) }, (_, level) => bytes('u2 u4 u4', level, 0, 0))], { instance: kind });

// Numbers and pictures before paragraphs, where a style has them.
const PLAIN = JSON.stringify({ picture: 0xffff, numbered: 0 });
const writeMasterStyle9 = (kind: number, levels: Base): Uint8Array[] => (levels.every(({ nine }) => JSON.stringify(nine) === PLAIN) ? []
  : [writeRecord(T.TextMasterStyle9, concat([bytes('u2', levelsOf(kind)), ...levels.slice(0, levelsOf(kind)).flatMap(({ nine }) => [writeNineFields(nine), bytes('u4', 0)])]), { instance: kind })]);

export interface MasterText {
  readonly records: readonly Uint8Array[];
  readonly nine: readonly Uint8Array[];
  base(kind: number, level: number): LevelFields;
}

// `general` is what text in no placeholder looks like: the document says it for all masters.
export function writeMasterText({ titleStyle, bodyStyle, otherStyle }: Partial<Master>, notesStyle: ListStyle | undefined, look: StyleLook, general: Base): MasterText {
  const styles = [[TEXT.title, titleStyle], [TEXT.body, bodyStyle], [TEXT.notes, notesStyle], [TEXT.other, otherStyle]] as const;
  const own = new Map<number, Base>(styles.map(([kind, style]) => {
    const levels = baseOf([style], look);
    return [kind, levels.map((level, i) => levels[Math.min(i, levelsOf(kind) - 1)] ?? level)];
  }));
  return {
    records: [...[...own].map(([kind, levels]) => writeMasterStyle(kind, levels)), ...Object.keys(LIKE).map((kind) => writeLike(Number(kind)))],
    nine: [...own].flatMap(([kind, levels]) => writeMasterStyle9(kind, levels)),
    base: (kind, level) => (kind === TEXT.other ? general : own.get(LIKE[kind] ?? kind) ?? general)[level]!,
  };
}

// ---- colors ----

const ON_PAGE = 1, IN_LIST = 6;

export const writeScheme = (sheet: Sheet, instance = ON_PAGE): Uint8Array =>
  writeRecord(T.ColorScheme, SCHEME.flatMap((theme) => { const [red, green, blue] = resolveColor({ theme }, colorsOn(sheet)); return [bytes('u1', red, green, blue, 0)]; }), { instance });

// ---- masters ----

export interface MasterContext {
  readonly presentation: Presentation;
  readonly media: Readonly<Record<string, Media>>;
  readonly parts: Parts;
  readonly objects: ObjectWriter;
  readonly deck: WriteDeck;
  readonly general: Base;
}

// What slides of a layout refer to: the master that older versions take for them, and how newer ones find the layout.
export interface WrittenLayout {
  readonly master: number;
  readonly reference: Uint8Array;
  readonly text: MasterText;
  number(placeholder: Placeholder): number | undefined;
}

export interface WrittenMasters {
  readonly listed: readonly { readonly part: number; readonly id: number }[];
  readonly layouts: ReadonlyMap<string, WrittenLayout>;
}

const FIRST_ID = 0x80000000;
// SlideAtom: one title and one body, then the kinds of the five placeholders there may be, and the scheme as its own.
const MASTER_ATOM = writeRecord(T.SlideAtom, bytes('u4 u1 u1 u1 u1 u1 u1 u1 u1 u4 u4 u2 u2', 1, MASTER.title, MASTER.body, MASTER.date, MASTER.footer, MASTER.slideNumber, 0, 0, 0, 0, 0, 2, 0), { version: 2 });

export function writeMasters(context: MasterContext): WrittenMasters {
  const { presentation, media, parts, objects, deck, general } = context, listed: { part: number; id: number }[] = [], layouts = new Map<string, WrittenLayout>();
  const notesStyle = presentation.notesMaster?.textStyle;
  const add = (records: readonly (Uint8Array | undefined)[]): number => {
    const id = FIRST_ID + listed.length;
    listed.push({ part: parts.add(writeContainer(T.MainMaster, records)), id });
    return id;
  };
  const order = presentation.masterOrder.length ? presentation.masterOrder : Object.keys(presentation.masters).length ? Object.keys(presentation.masters) : [''];

  for (const [i, masterId] of order.entries()) {
    const sheet = sheetOfMaster(presentation, masterId), master: Partial<Master> = sheet.master ?? {}, number = i + 1;
    const text = writeMasterText(master, notesStyle, lookOn(sheet, deck), general);
    const shared = (of: Sheet, shapes: readonly Drawing[]) => {
      const page = writePageShapes(shapes, { kind: 'master', sheet: of, base: text.base }, deck, backgroundOf(of));
      const show = writeShowInfo(of.layout?.transition ?? master.transition, false, (sound, name) => objects.sound(sound, name));
      return {
        page, before: [MASTER_ATOM, writeScheme(of, IN_LIST), ...text.records, writeRoundTripStyles(master, media), show, page.drawing, writeScheme(of), ...writeTags({ 9: text.nine }),
          writeRoundTripTheme(of.theme, media), writeRoundTripMap(of.colorMap)],
      };
    };
    const own = shared(sheet, master.shapes ?? []), within = (master.layouts ?? []).flatMap((id, at) => {
      const layout = entryOf(presentation.layouts, id);
      return layout ? [{ id, layout, number: at + 1, ...writeRoundTripLayout(layout, at + 1, media) }] : [];
    });
    const timing = master.timing && writeRoundTripTiming(master.timing, media, { write: (shape) => own.page.shapes.get(shape) ?? 0 });
    const id = add([
      ...own.before, timing,
      ...within.filter(({ layout }) => !addsTo(layout)).map(({ record }) => record), writeRecord(T.RoundTripOriginalMasterId, bytes('u4', number)), nameRecord(sheet),
    ]);
    for (const { id: layoutId, layout, number: instance, record, ids } of within) {
      const placeNumber = (placeholder: Placeholder): number | undefined => {
        const there = onLayout(placeholder, layout.shapes);
        return there && ids.write(there.id);
      };
      if (!addsTo(layout)) {
        layouts.set(layoutId, { master: id, text, number: placeNumber, reference: writeRecord(T.RoundTripLayoutId, bytes('u4 u2 u2', number, instance, 0)) });
        continue;
      }
      const on = sheetOfLayout(presentation, layoutId), { before } = shared(on, composite(master, layout));
      const composed = add([...before, record, writeRecord(T.RoundTripCompositeMasterId, bytes('u4', number)), nameRecord(sheet)]);
      layouts.set(layoutId, { master: composed, text, number: placeNumber, reference: writeRecord(T.RoundTripCompositeMasterId, bytes('u4', number)) });
    }
  }
  return { listed, layouts };
}

const NAME = 2;
const nameRecord = ({ theme }: Sheet): Uint8Array => writeRecord(T.String, utf16(theme.name || 'Default Design'), { instance: NAME });

const addsTo = ({ shapes, background, showMasterShapes, theme, colorMap }: Layout): boolean =>
  shapes.some(({ placeholder }) => !placeholder) || background !== undefined || showMasterShapes === false || theme !== undefined || colorMap !== undefined;

// What the layout shows of its master and has itself, and the master's placeholders.
const composite = (master: Partial<Master>, layout: Layout): Drawing[] => {
  const fixed = (shapes: readonly Drawing[] = []): Drawing[] => shapes.filter(({ placeholder }) => !placeholder);
  const scoped = (drawing: Drawing): Drawing => ({ ...drawing, id: `master:${drawing.id}` });
  return [...(layout.showMasterShapes === false ? [] : fixed(master.shapes).map(scoped)), ...fixed(layout.shapes), ...(master.shapes ?? []).filter(({ placeholder }) => placeholder).map(scoped)];
};
