// Writes a document as Word 2007 does. The texts come first, for they decide what the tables have in them; then styles and
// lists; then all of it is put into the streams, with the FIB at the start saying what is where ([MS-DOC] 2.5).
import { resolveColor, type ColorContext } from '../../core/color.ts';
import type { WriteOptions } from '../../core/document/document.ts';
import { writeCustomXml } from '../../core/document/write-custom-xml.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { writeOleProperties } from '../../core/document/ole-properties.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { readCfb, writeCfb } from '../../core/package/cfb.ts';
import { newRc4 } from '../../core/package/crypto/binary.ts';
import { writeHiddenProperties } from '../../core/ole/encrypted-summary.ts';
import type { Spacing } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import type { InlineDrawing, ListLevel, NoteSeparator, SectionProps, Settings, WordDocument } from '../model.ts';
import { themeFont } from '../resolve/character.ts';
import { withStoredSources } from '../docx/sources.ts';
import { withPlainLevels } from '../resolve/levels.ts';
import { definitionOf, styleSheet } from '../resolve/styles.ts';
import { colorMapData, themeData } from '../rtf/theme.ts';
import { withNotes } from '../sections.ts';
import { PICTURE_BULLETS } from './anchored.ts';
import { Bytes } from './bytes.ts';
import type { WriteContext } from './context.ts';
import { ASSOCIATED, ASSOCIATED_STRINGS, MACROS, NOBODY, PARTS, STORIES, VBA, type Part, type Story as StoryName } from './fib.ts';
import { writeFontFiles, writeFonts } from './fonts.ts';
import { writePages, type Formatted } from './pages.ts';
import { writePlc, writeStrings } from './plc.ts';
import { HIDDEN_PROPERTIES, lockStreams } from './protect.ts';
import { HEADER_KINDS, writeSection } from './section.ts';
import { writeSettings } from './settings.ts';
import { writeSmartTags } from './smart-tags.ts';
import { Story } from './story.ts';
import { writeDate } from './values.ts';
import { writeBookmarks, writeComments, writePermissions } from './write-anchored.ts';
import { DrawingWriter } from './write-drawings.ts';
import { placeStyles, withDefaultStyle, writeLists, writeStyles } from './write-styles.ts';
import { TextWriter, type Place } from './write-text.ts';

const PAGE = 512, TEXT = 0x800, WORDS = 14, LONGS = 22, PAIRS = 0xb7;
const VERSION = 0xc1, VERSION_2007 = 0x112, BACK = 0xbf, ENGLISH = 0x409;
const TEMPLATE = 1, HAS_PICTURES = 8, NO_QUICK_SAVES = 0xf0, ENCRYPTED = 0x100, IN_1TABLE = 0x200, UNICODE = 0x1000;
const CLASS = '00020906-0000-0000-C000-000000000046';
const USUAL_FONT = 'Times New Roman', MATH_FONT = 'Cambria Math', USUAL_BULLET = { width: 9, height: 9 };
const NOTHING: RichText = { blocks: [] };

const isOther = (space: Spacing | undefined): boolean => space !== undefined && typeof space !== 'number';

export function write(given: WordDocument, isTemplate = false, { password, onWarning }: WriteOptions = {}): Uint8Array<ArrayBuffer> {
  const document = withPlainLevels(withDefaultStyle(given)), { body, section, headers, settings, properties } = document, lock = password ? newRc4(password) : undefined;
  const losses = new Set<string>(), lost = (what: string): void => {
    if (!losses.has(what)) onWarning?.({ message: `${what} cannot be written in this format` });
    losses.add(what);
  }, sheet = styleSheet(document);
  if (Object.values(document.comments).some(({ resolved }) => resolved)) lost('Which comments are resolved');
  const colors: ColorContext = { theme: document.theme.colors, ...(settings.colorMap && { map: settings.colorMap }) };

  // ---- what formatting refers to ----
  const fonts = new Map<string, number>(), authors = new Map([[NOBODY, 0]]), places = placeStyles(document.styles), styleNumbers = new Map(places.flatMap((place, i) => (place?.id === undefined ? [] : [[place.id, i]])));
  // A definition may leave its levels to a list style, which there is no way to say here: its lists get the one of the style.
  const listDefinitions = { ...document.listDefinitions }, definitionNames = new Map(Object.entries(listDefinitions).map(([name, definition]) => [definition, name]));
  const lists = Object.fromEntries(Object.entries(document.lists).flatMap(([id, list]) => {
    const definition = definitionOf(document, id), name = definition && definitionNames.get(definition);
    return name === undefined ? [] : [[id, { ...list, definition: name }]];
  }));
  const listNumbers = new Map(Object.keys(lists).map((id, i) => [id, i + 1]));
  const listNumber = (id: string): number | undefined => {
    // Some are not in the document and are shown all the same: here they have to be there. (Names that are no numbers stay in order.)
    const definition = listNumbers.has(id) ? undefined : definitionOf(document, id), name = `list ${id}`;
    if (definition) {
      setEntry(listDefinitions, name, definition);
      setEntry(lists, name, { definition: name });
      listNumbers.set(id, listNumbers.size + 1);
    }
    return listNumbers.get(id);
  };
  const numberIn = (all: Map<string, number>, name: string): number => {
    if (!all.has(name)) all.set(name, all.size);
    return all.get(name)!;
  };
  const style: WriteContext['style'] = (id, type) => (entryOf(document.styles, id)?.type === type ? styleNumbers.get(id) : undefined);
  const context: WriteContext = {
    font: (name) => numberIn(fonts, (name.startsWith('+') ? themeFont(name, document) : name) || USUAL_FONT), author: (name) => (name === undefined ? 0 : numberIn(authors, name)), style, list: listNumber,
    styleOf: ({ style: own }) => [own, sheet.paragraphStyle].map((id) => (id === undefined ? undefined : style(id, 'paragraph'))).find((number) => number !== undefined) ?? 0,
    isRtl: (style) => (sheet.chain(style ?? sheet.paragraphStyle).findLast(({ paragraph }) => paragraph?.rtl !== undefined)?.paragraph ?? document.defaults.paragraph).rtl ?? false,
    rgb: (color) => resolveColor(color, colors).slice(0, 3).map((part) => Math.round(part).toString(16).padStart(2, '0')).join('').toUpperCase(),
    hasOtherSpace: [document.defaults, ...Object.values(document.styles)].some(({ paragraph: { spaceBefore, spaceAfter } = {} }) => isOther(spaceBefore) || isOther(spaceAfter)),
    lost,
  };
  // The first ones are where every document has them.
  for (const name of [USUAL_FONT, 'Symbol', 'Arial']) context.font(name);

  // ---- the texts ----
  const stories = Object.fromEntries(STORIES.map((name) => [name, new Story()])) as Record<StoryName, Story>, data = new Bytes();
  const drawings = new DrawingWriter(document, colors, lock !== undefined), writer = new TextWriter(document, context, data, stories, drawings);
  drawings.writer = writer;
  // The pictures of lists are hidden at the end of the text, for a list to refer to by their number.
  const bullets = bulletsOf(document);
  writer.write('main', body, 0, bullets.length ? () => { writer.hidePictures(PICTURE_BULLETS, bullets.map(({ drawing }) => drawing)); return { mark: '\r', more: {} }; } : undefined);
  const main = stories.main, sections = [...writer.sections, { end: main.length, props: section }].map(({ end, props }) => ({ end, props: withNotes(props, settings) }));
  if (sections.some(({ props: { footnotes: { position } = {} } }) => position === 'sectionEnd' || position === 'documentEnd')) lost('Footnotes that are not on their page');
  const headerPlaces = writeHeaders(writer, sections.map(({ props }) => props), headers, document.noteSeparators);
  const commentStarts = [...writer.comments.keys()].map((id) => {
    const start = stories.comments.length, comment = entryOf(document.comments, id);
    stories.comments.put('\x05', writer.look({ special: true } as never));
    writer.write('comments', comment?.content ?? NOTHING);
    return start;
  });
  // Each but the main text ends with one more paragraph than it needs.
  for (const name of STORIES) {
    if (name === 'main' || !stories[name].length) continue;
    stories[name].put('\r');
    stories[name].endParagraph(new Uint8Array(2));
  }
  const styles = writeStyles(places, document, context), { definitions, overrides, names } = writeLists(listDefinitions, lists, context, (level) => bullets.findIndex(({ levels }) => levels.includes(level)));

  // ---- the document stream ----
  const starts = {} as Record<StoryName, number>, hasMore = STORIES.some((name) => name !== 'main' && stories[name].length > 0);
  let length = 0;
  for (const name of STORIES) {
    starts[name] = length;
    length += stories[name].length;
  }
  const word = new Bytes().zeros(TEXT);
  for (const name of STORIES) word.text(stories[name].text);
  if (hasMore) word.text('\r');
  const textEnd = word.length, all = (kind: 'characters' | 'paragraphs'): Formatted[] => [
    ...STORIES.flatMap((name) => stories[name][kind].map(({ end, data: look }) => ({ end: TEXT + (starts[name] + end) * 2, data: look }))),
    // With other stories Word reads the formatting of the main text's last paragraph and its mark here.
    ...(hasMore ? [{ end: textEnd, data: main[kind].at(-1)!.data }] : []),
  ];
  const sectionPlaces = sections.map(({ props }) => {
    const look = new Bytes();
    writeSection(look, props, context);
    word.align(2);
    const at = word.length;
    word.u16(look.length).bytes(look.take());
    return at;
  });
  const table = new Bytes().bytes(lock?.header ?? []), parts = new Map<Part, readonly [number, number]>();
  const put = (part: Part, content: Uint8Array | undefined, length = content?.length ?? 0): void => {
    if (!content?.length) return;
    parts.set(part, [table.length, length]); // nothing between them: Word does not open a file with room after a list of one level
    table.bytes(content);
  };
  // First, for these can be at the very start. To Word, the pages of formatting are not there if that is where their list is, and
  // it does not open the file.
  put('styles', styles);
  for (const kind of ['characters', 'paragraphs'] as const) {
    const { pages, borders } = writePages(all(kind), TEXT, kind === 'paragraphs'), first = word.align(PAGE).length / PAGE;
    word.bytes(pages);
    put(kind, writePlc(borders, borders.slice(1).map((_, i) => new Bytes().u32(first + i).take())));
  }
  const drawn = drawings.finish(word.length, document.backgroundFill ?? (document.background && { type: 'solid', color: document.background }));
  word.bytes(drawn.pictures);

  // ---- the tables ----
  const total = length + (hasMore ? 1 : 0), positionOf = ({ story, at }: Place): number => starts[story] + at;
  put('fonts', writeFonts([...fonts.keys()], document.fonts ?? {}));
  put('fontFiles', writeFontFiles([...fonts.keys()], document.fonts ?? {}, document.media, word, context.lost));
  put('pieces', new Bytes().u8(2).u32(16).u32(0, total).u16(0).u32(TEXT).u16(0).take());
  put('sections', writePlc([0, ...sections.map(({ end }) => end)], sectionPlaces.map((at) => new Bytes().u16(0).u32(at).u16(0).u32(0xffffffff).take())));
  put('headers', headerPlaces.length ? writePlc([...headerPlaces, stories.headers.length - 1, stories.headers.length]) : undefined);
  // Word itself does not read these two, but takes the colors that everything says in full.
  if (!equal(document.theme, OFFICE_THEME)) put('theme', themeData(document.theme, document.media));
  if (settings.colorMap) put('colorMap', colorMapData(settings.colorMap));
  put('settings', writeSettings({ settings, mathFont: fonts.get(MATH_FONT) ?? 0, dates: { created: writeDate(properties.created), modified: writeDate(properties.modified), printed: writeDate(properties.printed) } }));
  put('authors', writeStrings([...authors.keys()]));
  put('associated', writeStrings(Array.from({ length: ASSOCIATED_STRINGS }, (_, i) => (ASSOCIATED[i] && properties[ASSOCIATED[i]])?.slice(0, 255) ?? '')));
  if (listNumbers.size || Object.keys(document.listDefinitions).length) {
    put('lists', definitions, 2 + names.length * 28);
    put('listOverrides', overrides);
    put('listNames', writeStrings(names));
  }
  for (const [type, marks, texts, story] of [['footnote', 'footnoteMarks', 'footnotes', 'footnotes'], ['endnote', 'endnoteMarks', 'endnotes', 'endnotes']] as const) {
    const notes = writer.notes[type], { length: end } = stories[story];
    if (!notes.length) continue;
    put(marks, writePlc([...notes.map(({ at }) => at), main.length], notes.map(({ isNumbered }, i) => new Bytes().u16(isNumbered ? i + 1 : 0).take())));
    put(texts, writePlc([...notes.map(({ start }) => start), end - 1, end]));
  }
  for (const [part, story] of [
    ['fields', 'main'], ['headerFields', 'headers'], ['footnoteFields', 'footnotes'], ['commentFields', 'comments'], ['endnoteFields', 'endnotes'],
    ['textBoxFields', 'textBoxes'], ['headerTextBoxFields', 'headerTextBoxes'],
  ] as const) {
    const { fields, length: end } = stories[story];
    if (fields.length) put(part, writePlc([...fields.map(({ at }) => at), end], fields.map(({ data: about }) => about)));
  }
  const target = { writer, total, positionOf, put };
  writeBookmarks(target);
  writePermissions(target);
  writeSmartTags(target);
  writeComments(target, document.comments, commentStarts);
  put('drawings', drawn.group);
  (['shapes', 'headerShapes'] as const).forEach((part, i) => put(part, drawn.places[i]));
  (['textBoxes', 'headerTextBoxes'] as const).forEach((part, i) => put(part, drawn.boxes[i]));
  (['textBoxBreaks', 'headerTextBoxBreaks'] as const).forEach((part, i) => put(part, drawn.breaks[i]));
  if (settings.variables && Object.keys(settings.variables).length) {
    const values = new Bytes();
    for (const value of Object.values(settings.variables)) values.u16(value.length).text(value);
    put('variables', new Bytes().bytes(writeStrings(Object.keys(settings.variables), Object.keys(settings.variables).map(() => [0, 0, 0, 0]))).bytes(values.take()).take());
  }

  // ---- the start of the file ----
  const flags = (isTemplate ? TEMPLATE : 0) | (data.length || drawn.group ? HAS_PICTURES : 0) | (lock ? ENCRYPTED : 0) | IN_1TABLE | UNICODE | NO_QUICK_SAVES;
  const fib = new Bytes().u16(0xa5ec, VERSION, 0, ENGLISH, 0, flags, BACK).u32(lock?.header.length ?? 0).u8(0, 0x10).u16(0, 0).u32(TEXT, textEnd);
  fib.u16(WORDS).zeros((WORDS - 1) * 2).u16(ENGLISH).u16(LONGS);
  const lengths = [stories.main, stories.footnotes, stories.headers, stories.macros, stories.comments, stories.endnotes, stories.textBoxes, stories.headerTextBoxes].map((story) => story.length);
  fib.u32(word.length, 0, 0, ...lengths).zeros((LONGS - 11) * 4).u16(PAIRS);
  const pairs = fib.length;
  fib.zeros(PAIRS * 8).u16(5, VERSION_2007, 0, ENGLISH, 0, 0);
  for (const [part, [at, size]] of parts) fib.setU32(pairs + PARTS[part] * 8, at).setU32(pairs + PARTS[part] * 8 + 4, size);
  const stream = word.take();
  stream.set(fib.take());

  const macros = Object.values(document.kept?.parts ?? {}).find(({ type }) => type === VBA);
  const store = writeCustomXml({ format: 'doc', parts: withStoredSources(document) });
  if (store.length && lock) onWarning?.({ message: 'Custom XML cannot be encrypted in this format: it can be read without the password' });
  if (macros && lock) onWarning?.({ message: 'Macros cannot be encrypted in this format: they can be read without the password' });
  const plain = { main: stream, table: table.take(), data: data.take() }, streams = lock ? lockStreams(plain, lock) : plain;
  return writeCfb({
    clsid: CLASS,
    entries: [
      ['WordDocument', streams.main], ['1Table', streams.table], ...(streams.data.length ? [['Data', streams.data] as const] : []),
      ...(lock ? writeHiddenProperties(properties, HIDDEN_PROPERTIES, lock.cipher) : writeOleProperties(properties)),
      ...store,
      ...(drawings.objects.size ? [['ObjectPool', { entries: drawings.objects }] as const] : []), ...(macros ? [[MACROS, readCfb(macros.data)] as const] : []),
    ],
  });
}

interface Bullet {
  readonly levels: ListLevel[];
  readonly drawing: InlineDrawing;
}
function bulletsOf({ listDefinitions, lists }: WordDocument): readonly Bullet[] {
  const bullets = new Map<string, Bullet>(), levels = [
    ...Object.values(listDefinitions).flatMap(({ levels: own }) => own), ...Object.values(lists).flatMap(({ overrides = {} }) => Object.values(overrides).flatMap(({ level }) => level ?? [])),
  ];
  for (const level of levels) {
    const { picture: media, pictureSize: { width, height } = USUAL_BULLET } = level, key = `${media} ${width} ${height}`, known = bullets.get(key);
    if (media === undefined) continue;
    if (known) known.levels.push(level);
    else bullets.set(key, { levels: [level], drawing: { type: 'drawing', drawing: { type: 'picture', id: `bullet${bullets.size}`, frame: { x: 0, y: 0, width, height }, image: { type: 'image', media } } } as InlineDrawing });
  }
  return [...bullets.values()];
}

// ---- headers ----

const LINE: RichText = { blocks: [{ type: 'paragraph', props: {}, content: [{ embed: { type: 'separator' }, props: {} }] }] };
const LINE_CONTINUED: RichText = { blocks: [{ type: 'paragraph', props: {}, content: [{ embed: { type: 'separator', continued: true } as never, props: {} }] }] };

// Where each begins: six between text and notes, and six for each section, of which empty ones are as in the one before.
function writeHeaders(writer: TextWriter, sections: readonly SectionProps[], headers: WordDocument['headers'], separators: WordDocument['noteSeparators']): number[] {
  const story = writer.stories.headers, places: number[] = [], isUsed = sections.some((section) => section.headers || section.footers);
  if (!isUsed && !separators) return [];
  const put = (text: RichText | undefined): void => {
    places.push(story.length);
    if (!text) return;
    writer.write('headers', text);
    writer.guard('headers');
  };
  for (const type of ['footnote', 'endnote'] as const) {
    const own: NoteSeparator = separators?.[type] ?? {};
    put(own.first ?? LINE);
    put(own.continued ?? LINE_CONTINUED);
    put(own.notice);
  }
  for (const section of sections) {
    for (const [place, page] of HEADER_KINDS) {
      const id = section[place]?.[page];
      put(id === undefined ? undefined : entryOf(headers, id));
    }
  }
  return places;
}
