// Reads a .ppt (MS-PPT, PowerPoint 97 to 2003, and what later versions write for them).
import type { ReadOptions, Warning } from '../../core/document/document.ts';
import { readCustomXml } from '../../core/document/custom-xml.ts';
import { readOleProperties } from '../../core/document/ole-properties.ts';
import type { Drawing, ListStyle, Placeholder, Shape } from '../../core/drawing/model.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { Allowance } from '../../core/limits.ts';
import { maxOf } from '../../core/lists.ts';
import { ArtPictures } from '../../core/ole/art/index.ts';
import { findRecord, records, recordAt, type OleRecord } from '../../core/ole/records.ts';
import type { RichText } from '../../core/text/text.ts';
import type { Layout, Master, Notes, NotesMaster, Presentation, Slide, TimeNode, Timing } from '../model.ts';
import { alikeIn } from './alike.ts';
import { readAnimations } from './animation.ts';
import { Authors, readComments } from './comments.ts';
import { openFile, readProperties, type PptFile } from './file.ts';
import { readFooters, type Footers } from './footers.ts';
import { keepMacros } from './macros.ts';
import { combined, footerText, indexOf, nameOf, readMasters, readMasterStyles, styleFor } from './masters.ts';
import { points, T, TEXT } from './names.ts';
import { readObjects } from './objects.ts';
import { FOOTERS, NOWHERE } from './placeholders.ts';
import { readFooterDefaults, readRoundTripMap, readRoundTripOverride, readRoundTripStyles, readRoundTripTableStyles, readRoundTripTheme, readRoundTripTiming, type TextStyles } from './roundtrip.ts';
import { onLayout, onMaster } from '../resolve/index.ts';
import { PRESENTATION_PART } from '../pptx/names.ts';
import { colorsOf, DEFAULT_SCHEME, mapOf, readScheme, sameScheme, themeOf } from './scheme.ts';
import { GUIDES_OF, readCustomShows, readGuides, readLineBreakRules, readShow } from './settings.ts';
import { readPageShapes, textFromMaster, type Deck, type OutlineText, type Page, type PageShapes, type Placed } from './shapes.ts';
import { readAtom, readSlideList, type Listed } from './slide-atom.ts';
import { readDefaults as readTextDefaults, readStyles, wholeStyle, type Alike } from './styles.ts';
import { added, stringAt } from './tags.ts';
import { readFontInfos, readFonts, type StyleContext } from './text-style.ts';
import { readShowInfo } from './transition.ts';

const FOR_SLIDES = 3, FOR_NOTES = 4;       // instances of the document's headers and footers

export function read(data: Uint8Array, options: ReadOptions = {}): Presentation {
  const warn = options.onWarning ?? (() => {}), file = openFile(data, { ...options, onWarning: warn });
  const document = records(file.document), atom = readDocumentAtom(document);
  const environment = listOf(document, T.Environment), info = listOf(document, T.List), later = { 9: added(info, 9), 10: added(info, 10) };
  const container = findRecord(document, T.DrawingGroup), group = container && records(container)[0];
  const pictures = new ArtPictures(group, file.pictures, warn, undefined, data.length), style = { ...readStyleContext(environment, later, pictures), room: new Allowance('elements', options) };
  const fonts = readFontInfos([...listOf(environment, T.FontCollection), ...listOf(later[10], T.FontCollection10)], (font) => pictures.put(font, 'font'));
  const objects = readObjects(document, file, pictures, warn);

  // ---- the slides that there are ----

  const listed = slidesOf(document, file, warn), slideIds = new Set(listed.map(({ id }) => id));
  const place = (id: number): string | undefined => (slideIds.has(id) ? String(id) : undefined);
  const customShows = readCustomShows(document, place);
  const text = readTextDefaults(environment, later[9], later[10], style), general = readStyles(environment, later[9], later[10], style);
  const footers = readFooters(findRecord(document, T.HeadersFooters, FOR_SLIDES)), notesFooters = readFooters(findRecord(document, T.HeadersFooters, FOR_NOTES));
  const first = firstMaster(document, file);
  const deck: Deck = {
    pictures, style, text, environment: general, objects, warn,
    defaultText: inThemeFonts(first && readRoundTripTheme(first, pictures), first && readRoundTripStyles(first, pictures),
      wholeStyle(TEXT.other, first ? readMasterStyles(first, { style }) : new Map(), general, text, (first && readScheme(first)) ?? DEFAULT_SCHEME)),
    places: { slide: place, show: (name) => customShows.find((show) => show.name === name)?.id },
  };
  const notesStyle = notesStyleOf(first, deck);
  const masters = readMasters(document, file, deck, atom, footers);
  const outline = readOutlineStyles(later);

  // ---- slides ----

  const authors = new Authors(), notesParts = new Map(readSlideList(document, 'notes').map(({ id, part }) => [id, part]));
  function readSlide(list: readonly OleRecord[], { id, texts }: Found, number: number): Slide {
    const own = readAtom(list), under = masters.layoutOf(list, own), layout = entryOf(masters.layouts, under?.id ?? ''), master = entryOf(masters.masters, layout?.master ?? '');
    const scheme = (own.ownScheme && readScheme(list)) || under?.master.scheme || DEFAULT_SCHEME, slideFooters = readFooters(findRecord(list, T.HeadersFooters)) ?? footers;
    const used = new Set<Drawing>(), page: Page = {
      kind: 'slide', styles: under?.master.styles ?? new Map(), scheme, behind: own.masterBackground ? under?.behind : undefined, footers: slideFooters, number, outline: texts.map((of, i): OutlineText => ({ records: of, ...outline.get(`${id} ${i}`) })),
      place: (placed) => ({ ...withoutIndex(placed.known ?? placed.kind), ...placeOnLayout(placed, layout, used) }),
      ...(master && { inherited: (placeholder) => {
        const there = textShape(layout?.shapes, placeholder), below = onMaster(there?.placeholder ?? placeholder, master.shapes);
        return combined(combined(styleFor(placeholder, master), below?.type === 'shape' ? below.listStyle : undefined), there?.listStyle);
      } }),
      alike: master && under?.master.fixed ? alikeOn(entryOf(masters.themes, master.theme), master, layout) : undefined,
      master: (shape) => under?.master.props.get(shape),
      frame: (placeholder) => {
        const there = onLayout(placeholder, layout?.shapes ?? []);
        return there?.frame ?? onMaster(there?.placeholder ?? placeholder, master?.shapes ?? [])?.frame;
      },
    };
    const shown = readPageShapes(list, page, deck), since2002 = added(listOfTags(list), 10), info = readShowInfo(list, objects);
    const showFooters = own.masterShapes && !under?.master.fixed && !(atom.omitTitle && layout?.type === 'title');
    const shapes = showFooters ? [...shown.shapes, ...footerShapes(slideFooters, layout, shown, number, (type) => { const client = under?.clients.get(type); return client && textFromMaster(client, page, deck); })] : shown.shapes;
    const theme = readRoundTripOverride(list, pictures), map = readRoundTripMap(list), timing = readTimings(list, since2002, shown), comments = readComments(since2002, authors);
    const notes = own.notes ? readNotes(file, notesParts.get(own.notes)) : undefined, name = stringAt(list, 3);
    return {
      id: String(id), layout: under?.id ?? '', ...(name && { name }), ...(info.hidden && { hidden: true }), ...(!own.masterShapes && { showMasterShapes: false }),
      ...(shown.background && !own.masterBackground && { background: shown.background }), shapes,
      ...(theme ? { theme } : own.ownScheme && !sameScheme(scheme, under?.master.scheme) ? { theme: { colors: colorsOf(scheme) }, ...(!map && { colorMap: mapOf(scheme) }) } : {}),
      ...(map && { colorMap: map }), ...(info.transition && { transition: info.transition }), ...(timing && { timing }), ...(notes && { notes }),
      ...(comments.length && { comments }),
    };
  }

  // The tree counts, and what stands beside it where both have the same nodes: that says more of their targets.
  function readTimings(list: readonly OleRecord[], since2002: readonly OleRecord[], page: PageShapes): Timing | undefined {
    const tree = readAnimations(since2002, page, objects), beside = tree?.root && readRoundTripTiming(list, pictures, (number) => page.ids.get(Number(number)) ?? number);
    const nodesOf = ({ type, children = [], followers = [] }: TimeNode): string => `${type}(${[...children, ...followers].map(nodesOf).join()})`;
    return beside?.root && nodesOf(beside.root) === nodesOf(tree!.root!) ? beside : tree;
  }

  // ---- notes ----

  const themes: Record<string, Theme> = { ...masters.themes };
  const readNotesMaster = (id: number, type: number, kind: 'notesMaster' | 'handoutMaster'): NotesMaster | undefined => {
    const record = id ? file.part(id, type) : undefined, list = record && records(record);
    if (!list) return undefined;
    const scheme = readScheme(list) ?? DEFAULT_SCHEME, theme = `theme${Object.keys(themes).length + 1}`, { styles } = notesStyle;
    setEntry(themes, theme, readRoundTripTheme(list, pictures) ?? themeOf(scheme, 'Office'));
    const { shapes, background } = readPageShapes(list, { kind, styles, scheme, footers: notesFooters, place: ({ kind: of, known }) => known ?? of, inherited: (placeholder) => (isContent(placeholder) ? notesStyle.text : deck.defaultText) }, deck);
    const textStyle = readRoundTripStyles(list, pictures, T.RoundTripNotesTextStyles)?.bodyStyle ?? (kind === 'notesMaster' ? notesStyle.text : undefined);
    return { theme, colorMap: readRoundTripMap(list) ?? mapOf(scheme), ...(background && { background }), shapes, ...(textStyle && { textStyle }), ...readFooterDefaults(list) };
  };
  const notesMaster = readNotesMaster(atom.notesMaster, T.Notes, 'notesMaster'), handoutMaster = readNotesMaster(atom.handoutMaster, T.Handout, 'handoutMaster');

  const slides = listed.flatMap((entry, i): Slide[] => {
    try {
      return [readSlide(records(entry.record), entry, atom.firstSlideNumber + i)];
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      warn({ message: `Slide ${i + 1} is damaged` });
      return [];
    }
  });

  function readNotes(from: PptFile, part: number | undefined): Notes | undefined {
    const record = part === undefined ? undefined : from.part(part, T.Notes), list = record && records(record);
    if (!list) return undefined;
    const flags = findRecord(list, T.NotesAtom)?.data[4] ?? 7, scheme = readScheme(list) ?? DEFAULT_SCHEME;
    const { shapes, background } = readPageShapes(list, {
      kind: 'notes', styles: notesStyle.styles, scheme, footers: readFooters(findRecord(list, T.HeadersFooters)) ?? notesFooters,
      place: ({ kind, known }) => known ?? { ...kind, ...(kind.type === 'body' && { index: 1 }) }, inherited: (placeholder) => (isContent(placeholder) ? notesStyle.text : deck.defaultText),
      frame: (placeholder) => onMaster(placeholder, notesMaster?.shapes ?? [])?.frame,
    }, deck);
    const colorMap = readRoundTripMap(list);
    return { ...(!(flags & 1) && { showMasterShapes: false }), ...(background && !(flags & 4) && { background }), shapes, ...(colorMap && { colorMap }) };
  }

  const tables = readRoundTripTableStyles(document, pictures), show = readShow(document, customShows);
  const parts = { ...keepMacros(info, file, warn)?.parts, ...readCustomXml(file.storage, PRESENTATION_PART, warn) };
  const guides = readGuides(info, GUIDES_OF.slides), notesGuides = readGuides(info, GUIDES_OF.notes);
  if (!Object.keys(masters.masters).length) warn({ message: 'The master of the slides is missing' });
  return {
    kind: 'slides', width: atom.width, height: atom.height, ...(atom.notesWidth && atom.notesHeight && { notesWidth: atom.notesWidth, notesHeight: atom.notesHeight }),
    slides, layouts: masters.layouts, masters: masters.masters, masterOrder: masters.order, ...(notesMaster && { notesMaster }), ...(handoutMaster && { handoutMaster }), themes,
    defaultText: deck.defaultText, lineBreakRules: readLineBreakRules(environment, later[9]), tableStyles: tables.styles, ...(tables.default && { defaultTableStyle: tables.default }), ...(customShows.length && { customShows }),
    ...(Object.keys(authors.list).length && { commentAuthors: authors.list }), ...(atom.firstSlideNumber !== 1 && { firstSlideNumber: atom.firstSlideNumber }),
    ...(atom.omitTitle && { hideTitleFooters: true }), ...(atom.rtl && { rtl: true }), ...(show && { show }), ...(guides.length && { guides }), ...(notesGuides.length && { notesGuides }),
    ...(Object.keys(fonts).length && { fonts }), media: pictures.media, properties: readOleProperties(...readProperties(file)),
    ...(Object.keys(parts).length && { kept: { format: 'ppt', parts } }),
  };
}

// ---- the document ----

const listOf = (list: readonly OleRecord[], type: number): readonly OleRecord[] => {
  const found = findRecord(list, type);
  return found ? records(found) : [];
};
const listOfTags = (list: readonly OleRecord[]): readonly OleRecord[] => list.filter(({ type }) => type === T.ProgTags);

function readDocumentAtom(document: readonly OleRecord[]) {
  const data = findRecord(document, T.DocumentAtom)?.data;
  if (!data || data.length < 40) return { width: 720, height: 540, notesMaster: 0, handoutMaster: 0, firstSlideNumber: 1, omitTitle: false, rtl: false };
  const view = new DataView(data.buffer, data.byteOffset), length = (at: number): number => Math.max(0, points(view.getInt32(at, true)));
  return {
    width: length(0) || 720, height: length(4) || 540, notesWidth: length(8), notesHeight: length(12), notesMaster: view.getUint32(24, true), handoutMaster: view.getUint32(28, true),
    firstSlideNumber: view.getUint16(32, true), omitTitle: data[37] !== 0, rtl: data[38] !== 0,
  };
}

function readStyleContext(environment: readonly OleRecord[], later: { readonly 9: readonly OleRecord[]; readonly 10: readonly OleRecord[] }, pictures: ArtPictures): StyleContext {
  const bullets = new Map(listOf(later[9], T.BlipCollection).filter(({ type }) => type === T.BlipEntity).map(({ instance, data }) => [instance, recordAt(data, 2)]));
  return {
    fonts: readFonts(listOf(environment, T.FontCollection)), newerFonts: readFonts(listOf(later[10], T.FontCollection10)),
    bullet: (index) => {
      const record = bullets.get(index);
      return record && pictures.add(record);
    },
  };
}

// What later versions add to texts in the outline: by the slide and the text's number there.
function readOutlineStyles(later: { readonly 9: readonly OleRecord[]; readonly 10: readonly OleRecord[] }): Map<string, { nine?: OleRecord; ten?: OleRecord }> {
  const found = new Map<string, { nine?: OleRecord; ten?: OleRecord }>();
  for (const [version, name, type, atom] of [[9, 'nine', T.OutlineTextProps9, T.StyleTextProp9], [10, 'ten', T.OutlineTextProps10, T.StyleTextProp10]] as const) {
    let key: string | undefined;
    for (const record of listOf(later[version], type)) {
      if (record.type === T.OutlineTextHeader && record.data.length >= 4) key = `${new DataView(record.data.buffer, record.data.byteOffset).getUint32(0, true)} ${record.instance}`;
      else if (record.type === atom && key !== undefined) found.set(key, { ...found.get(key), [name]: record });
    }
  }
  return found;
}

const FIRST_SLIDE = 256;

interface Found extends Omit<Listed, 'part'> { readonly record: OleRecord }

// In the order of the list, or if none of its parts is there, as they are in the file.
function slidesOf(document: readonly OleRecord[], file: PptFile, warn: (warning: Warning) => void): Found[] {
  const listed = readSlideList(document, 'slides'), masters = new Set(readSlideList(document, 'masters').map(({ part }) => file.part(part, T.Slide)?.at)), found: Found[] = [];
  let last = maxOf(listed.map(({ id }) => id), FIRST_SLIDE - 1);
  const seen = new Set<number>(), add = (record: OleRecord, id: number, texts: Listed['texts']): void => {
    const own = id && !seen.has(id) ? id : ++last;
    seen.add(own);
    found.push({ record, id: own, texts });
  };
  for (const [i, { part, id, texts }] of listed.entries()) {
    const record = file.part(part, T.Slide);
    if (record) add(record, id, texts);
    else warn({ message: `Slide ${i + 1} is missing` });
  }
  if (!found.length) {
    for (const record of file.all(T.Slide)) if (!masters.has(record.at)) add(record, 0, []);
    if (found.length) warn({ message: 'The list of the slides is damaged; they may be in another order' });
  }
  return found;
}

// The records name the font that plain text has on the first master. Where the DrawingML says that it is the theme's, each
// slide has that of its own theme.
function inThemeFonts(theme: Theme | undefined, { otherStyle }: TextStyles = {}, style: ListStyle): ListStyle {
  if (otherStyle?.levels[0]?.character?.font?.latin !== '+mn-lt') return style;
  const isThemes = (font: string | undefined): boolean => font !== undefined && font === theme?.minor.latin;
  return { ...style, levels: style.levels.map((level) => (
    isThemes(level.character?.font?.latin) ? { ...level, character: { ...level.character, font: { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' } } } : level)) };
}

function firstMaster(document: readonly OleRecord[], file: PptFile): readonly OleRecord[] | undefined {
  for (const { part } of readSlideList(document, 'masters')) {
    const record = file.part(part, T.MainMaster);
    if (record) return records(record);
  }
  const [record] = file.all(T.MainMaster);
  return record && records(record);
}

// Notes are on white paper.
const NOTES_SCHEME = DEFAULT_SCHEME;

function notesStyleOf(master: readonly OleRecord[] | undefined, deck: Deck): { readonly styles: ReturnType<typeof readStyles>; readonly text: ListStyle } {
  const styles = master ? readMasterStyles(master, deck) : new Map();
  return { styles, text: wholeStyle(TEXT.notes, styles, deck.environment, deck.text, NOTES_SCHEME) };
}

const isContent = ({ type }: Placeholder): boolean => type === 'body' || type === 'object';

// ---- placeholders ----

const withoutIndex = ({ index: _, ...rest }: Placeholder): Placeholder => rest;
const isTitle = ({ type }: Placeholder): boolean => type === 'title' || type === 'centeredTitle';

// PowerPoint 2007 and later give the shape on the slide the number that the placeholder has on the layout. What they say in
// DrawingML is often that there is no place, for that has to be understood without the layout.
function placeOnLayout({ position, kind: { type }, id, known }: Placed, layout: Layout | undefined, used: Set<Drawing>): { index?: number } {
  if (type === 'title' || type === 'centeredTitle') {
    const title = layout?.shapes.find((shape) => shape.placeholder && isTitle(shape.placeholder) && !used.has(shape)), index = title ? title.placeholder!.index : known?.index;
    if (title) used.add(title);
    return index === undefined ? {} : { index };
  }
  const open = (layout?.shapes ?? []).filter(({ placeholder }) => placeholder && !isTitle(placeholder));
  const free = open.filter((shape) => !used.has(shape)), find = (test: (placeholder: Placeholder) => boolean): Drawing | undefined => free.find(({ placeholder }) => test(placeholder!));
  const wanted = position > 0 && !(type in FOOTERS) ? indexOf(type, position).index : undefined;
  let there = id === undefined ? undefined : open.find((shape) => shape.id === String(id));
  if (!there && known && (id !== undefined || known.index !== NOWHERE)) there = find(({ index = 0 }) => index === (known.index ?? 0));
  else there ??= (wanted === undefined ? undefined : find((placeholder) => placeholder.index === wanted && !(placeholder.type in FOOTERS))) ?? find((placeholder) => placeholder.type === type)
    ?? (type in FOOTERS || position > 0 ? undefined : find((placeholder) => placeholder.type === 'object'));
  if (there) used.add(there);
  return { index: there ? there.placeholder!.index ?? 0 : NOWHERE };
}

const alikeOn = (theme: Theme | undefined, { colorMap }: Master, layout: Layout | undefined): Alike | undefined => {
  const all = theme && { ...theme, ...layout?.theme };
  return all && alikeIn({ theme: all, colors: { theme: all.colors, map: layout?.colorMap ?? colorMap } });
};

const textShape = (shapes: readonly Drawing[] | undefined, placeholder: Placeholder): Shape | undefined => shapes?.find((shape): shape is Shape => (
  shape.type === 'shape' && shape.placeholder !== undefined && (isTitle(placeholder) ? isTitle(shape.placeholder) : shape.placeholder.index === placeholder.index)
));

// The date, footer and number of older files are shapes of the master, and the slide says which of them are seen. If no one
// has ever said it, PowerPoint shows the footer that has words of its own on the master (seen in its picture of one file).
function footerShapes(
  footers: Footers | undefined, layout: Layout | undefined, { shapes, ids }: PageShapes, page: number, said: (type: Placeholder['type']) => RichText | undefined,
): Shape[] {
  if (!layout) return [];
  let last = Math.max(0, ...[...ids.values()].map(Number).filter(Number.isFinite));
  return (['date', 'footer', 'slideNumber'] as const).flatMap((type): Shape[] => {
    const on = !footers ? type === 'footer' : type === 'slideNumber' ? footers.number : footers[type] !== undefined, there = layout.shapes.find(({ placeholder }) => placeholder?.type === type);
    if (!on || !there || shapes.some(({ placeholder }) => placeholder?.type === type)) return [];
    const text = said(type) ?? (footers && footerText(type, footers, page)), id = String(++last);
    return text ? [{ type: 'shape', id, name: nameOf(type, id), placeholder: there.placeholder!, text }] : [];
  });
}
