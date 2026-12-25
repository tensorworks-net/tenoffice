// Masters as a .ppt has them, the opposite of masters.ts: the text styles, the shapes, and the layouts beside them for
// PowerPoint 2007 and later. For a layout that shows more than its master there is a "composite" master besides: older
// versions, which know no layouts, find on it what a slide of this layout stands on.
import type { Media } from '../../core/document/document.ts';
import type { Drawing, ListStyle, Placeholder } from '../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { resolveColor } from '../../core/color.ts';
import { bytes, concat, utf16, writeContainer, writeRecord } from '../../core/ole/records.ts';
import type { Layout, Master, Presentation } from '../model.ts';
import { backgroundOf, onLayout, sheetOfLayout, sheetOfMaster, type Sheet } from '../resolve/index.ts';
import { SCHEME, T, TEXT } from './names.ts';
import { MASTER } from './placeholders.ts';
import { LEVELS } from './styles.ts';
import type { ObjectWriter } from './write-objects.ts';
import type { Parts } from './write-file.ts';
import { writeFooterDefaults, writeRoundTripLayout, writeRoundTripMap, writeRoundTripStyles, writeRoundTripTheme, writeRoundTripTiming } from './write-roundtrip.ts';
import { colorsOn, writePageShapes, writeTag, type WriteDeck } from './write-shapes.ts';
import { characterFields, paragraphFields, writeCharacterFields, writeNineFields, writeParagraphFields, type LevelFields, type StyleLook } from './write-style.ts';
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

const NUMBERED = 5;                        // the kinds from this one on say for each level which it is

export const writeMasterStyle = (kind: number, levels: Base): Uint8Array => writeRecord(T.TextMasterStyle, [
  bytes('u2', levels.length), ...levels.flatMap(({ paragraph, character }, level) => [...(kind >= NUMBERED ? [bytes('u2', level)] : []), writeParagraphFields(paragraph), writeCharacterFields(character)]),
], { instance: kind });

// Numbers and pictures before paragraphs, where a style has them.
const PLAIN = JSON.stringify({ picture: 0xffff, numbered: 0 });
const writeMasterStyle9 = (kind: number, levels: Base): Uint8Array[] => (levels.every(({ nine }) => JSON.stringify(nine) === PLAIN) ? []
  : [writeRecord(T.TextMasterStyle9, concat([bytes('u2', levels.length), ...levels.flatMap(({ nine }) => [writeNineFields(nine), bytes('u4', 0)])]), { instance: kind })]);

// Kinds that begin as another one does.
const LIKE: Readonly<Record<number, number>> = { [TEXT.centerBody]: TEXT.body, [TEXT.centerTitle]: TEXT.title, [TEXT.halfBody]: TEXT.body, [TEXT.quarterBody]: TEXT.body };

export interface MasterText {
  readonly records: readonly Uint8Array[];
  readonly nine: readonly Uint8Array[];
  base(kind: number, level: number): LevelFields;
}

// `general` is what text in no placeholder looks like: the document says it for all masters.
export function writeMasterText({ titleStyle, bodyStyle, otherStyle }: Partial<Master>, notesStyle: ListStyle | undefined, look: StyleLook, general: Base): MasterText {
  const styles = [[TEXT.title, titleStyle], [TEXT.body, bodyStyle], [TEXT.notes, notesStyle], [TEXT.other, otherStyle]] as const;
  const own = new Map<number, Base>(styles.map(([kind, style]) => [kind, baseOf([style], look)]));
  return {
    records: [...[...own].map(([kind, levels]) => writeMasterStyle(kind, levels)), ...Object.keys(LIKE).map((kind) => writeMasterStyle(Number(kind), []))],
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
        page, before: [MASTER_ATOM, writeScheme(of, IN_LIST), ...text.records, writeRoundTripStyles(master, media), show, page.drawing, writeScheme(of), ...(text.nine.length ? [writeTag(9, text.nine)] : []),
          writeRoundTripTheme(of.theme, media), writeRoundTripMap(of.colorMap)],
      };
    };
    const own = shared(sheet, ordered(master.shapes ?? [])), within = (master.layouts ?? []).flatMap((id, at) => {
      const layout = presentation.layouts[id];
      return layout ? [{ id, layout, number: at + 1, ...writeRoundTripLayout(layout, at + 1, media) }] : [];
    });
    const timing = master.timing && writeRoundTripTiming(master.timing, media, { write: (shape) => own.page.shapes.get(shape) ?? 0 });
    const id = add([
      ...own.before, ...(master.headerFooter ? [writeFooterDefaults(master.headerFooter)] : []), timing, ...within.map(({ record }) => record), writeRecord(T.RoundTripOriginalMasterId, bytes('u4', number)), nameRecord(sheet),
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

// Old masters have their placeholders in this order, whose places slides refer to.
const PLACES: readonly Placeholder['type'][] = ['title', 'body', 'date', 'footer', 'slideNumber'];
const placeOf = ({ placeholder }: Drawing): number => (placeholder ? PLACES.indexOf(placeholder.type) : -1);
const ordered = (shapes: readonly Drawing[]): Drawing[] => {
  const known = shapes.filter((shape) => placeOf(shape) >= 0).toSorted((a, b) => placeOf(a) - placeOf(b));
  let next = 0;
  return shapes.map((shape) => (placeOf(shape) >= 0 ? known[next++]! : shape));
};

// What the layout shows of its master and has itself, and the master's placeholders.
const composite = (master: Partial<Master>, layout: Layout): Drawing[] => {
  const fixed = (shapes: readonly Drawing[] = []): Drawing[] => shapes.filter(({ placeholder }) => !placeholder);
  const scoped = (drawing: Drawing): Drawing => ({ ...drawing, id: `master:${drawing.id}` });
  return [...(layout.showMasterShapes === false ? [] : fixed(master.shapes).map(scoped)), ...fixed(layout.shapes), ...ordered((master.shapes ?? []).filter(({ placeholder }) => placeholder)).map(scoped)];
};
