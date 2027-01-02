// Reads a document of Word 97 to 2003, or an older one: the tables first, which formatting refers to by number, then the
// texts, one after the other.
import type { ReadOptions } from '../../core/document/document.ts';
import { readCustomXml } from '../../core/document/custom-xml.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { setEntry } from '../../core/entries.ts';
import { Reader } from '../../core/image/reader.ts';
import { Allowance } from '../../core/limits.ts';
import { findStorage, writeCfb } from '../../core/package/cfb.ts';
import { codepageOfLanguage } from '../../core/text/languages.ts';
import type { RichText } from '../../core/text/text.ts';
import type { Comment, FontInfo, InlineDrawing, ListLevel, NoteSeparator, SectionProps, Settings, WordDocument } from '../model.ts';
import { strictIfSame } from '../resolve/strict.ts';
import { MAIN } from '../docx/parts.ts';
import { storedSources } from '../docx/sources.ts';
import { readThemeFiles } from '../rtf/theme.ts';
import { marksOf, readBookmarks, readComments, readFields, readNotes, readPermissions, storyStarts, type PartOf } from './anchored.ts';
import { AutoNumbers } from './auto-numbers.ts';
import { Characters, WORD_97, type Dialect } from './characters.ts';
import type { ReadContext } from './context.ts';
import { Drawings } from './drawings.ts';
import { readDrawn } from './drawn.ts';
import { ASSOCIATED, MACROS, NOBODY, VBA, VERSION_2000, VERSION_2002 } from './fib.ts';
import { fontDecoder, readFontFiles, readFonts } from './fonts.ts';
import { binaryData, readForm } from './forms.ts';
import { listIds, readLists } from './lists.ts';
import { open } from './open.ts';
import { readPlc, readStrings, type Plc } from './plc.ts';
import { TextReader, type Attached } from './read-text.ts';
import { readSmartTags } from './smart-tags.ts';
import { DEFAULT_SECTION, HEADER_KINDS, readSection } from './section.ts';
import { readSettings } from './settings.ts';
import type { Mutable } from './sprm.ts';
import { paragraphPrls, readStyleHeads, readStyles, styleIds } from './styles.ts';
import { readDate } from './values.ts';
import { readStyles2, upgradeFonts, WORD_2 } from './word2.ts';
import { HEADERS_THERE, WORD_95 } from './word6.ts';

const DATES = { created: 20, modified: 24, printed: 28 } as const;

export function read(data: Uint8Array, options: ReadOptions = {}): WordDocument {
  const { file, fib, streams, properties } = open(data, options), dialect = fib.isWord97 ? WORD_97 : fib.isWord2 ? WORD_2 : WORD_95;
  // The names in older files are in the characters of the language that they were written in.
  const codepage = fib.isWord97 ? undefined : codepageOfLanguage(fib.language);
  const told = new Set<string>(), warn = (message: string): void => {
    if (told.has(message)) return;
    told.add(message);
    options.onWarning?.({ message });
  };
  const characters = new Characters(streams, fib, dialect, warn), part: PartOf = (name) => characters.part(fib, name);
  const starts = storyStarts(fib), { lengths } = fib;

  // The tables.
  const table = part('fonts'), fonts = readFonts(table && fib.isWord2 ? upgradeFonts(table) : table, codepage);
  const heads = fib.isWord2 ? readStyles2(part('styles'), codepage ?? 1252) : readStyleHeads(part('styles'), codepage), definitions = part('lists'), overrides = part('listOverrides');
  const context: ReadContext = {
    fonts: fonts.map(({ name }) => name), authors: readStrings(part('authors'), codepage, codepage === undefined).texts.map((name, i) => (i || name !== NOBODY ? name : undefined)),
    styles: styleIds(heads), lists: listIds(definitions, overrides), hasTableStyles: heads.heads.some((head) => head?.style.type === 'table'), isBefore2000: fib.version < VERSION_2000, isBefore2002: fib.version < VERSION_2002, warn,
  };
  const sheet = readStyles(heads, context, dialect);
  const known = readLists(definitions, overrides, readStrings(part('listNames')).texts, context), numbers = fib.isWord97 ? undefined : new AutoNumbers(fonts, paragraphPrls(heads, dialect.prls));
  const settings: Mutable<Settings> = readSettings(part('settings'), fib.version, heads.latent);
  const names = part('variables'), variables = names && readVariables(names);
  if (variables && Object.keys(variables).length) settings.variables = variables;

  // What stands in the text.
  const count = { next: 0 }, bookmarks = readBookmarks(part, count, codepage), commented = readComments(part, starts.comments, lengths.comments, codepage);
  const boxes = (['textBoxes', 'headerTextBoxes'] as const).map((story) => {
    // What a shape has in it is said there, or here by the shape's number. Before Word 97 they are only in the same order.
    const { positions, entries } = readPlc(part(story), fib.isWord97 ? 22 : 0);
    return { story, positions, shapes: new Map(entries.flatMap((entry, i) => (!entry.length || entry[8] ? [] : [[new Reader(entry, 14).u32(), i]]))) };
  });
  const textIn = (isHeader: boolean, index: number): RichText | undefined => {
    const { story, positions } = boxes[isHeader ? 1 : 0]!, start = positions[index], end = positions[index + 1];
    return start === undefined || end === undefined || end > lengths[story] ? undefined : reader.text(starts[story] + start, beforeGuard(characters.text, starts[story] + start, starts[story] + end));
  };
  const drawings = new Drawings({
    ...streams, group: part('drawings'), shapes: [readPlc(part('shapes'), 26), readPlc(part('headerShapes'), 26)], headersFrom: starts.headers, headersTo: starts.headers + lengths.headers, file, size: data.length, warn,
    textOf: (isHeader, shape) => boxes[isHeader ? 1 : 0]!.shapes.get(shape),
    text: textIn, theme: () => theme,
  });
  const { theme, colorMap } = readThemeFiles(part('theme'), part('colorMap'), (medium) => drawings.pictures.put(medium), warn);
  const drawn = fib.isWord97 ? undefined : readDrawn({
    main: streams.main, tables: [readPlc(part('drawnObjects'), 6), readPlc(part('headerDrawnObjects'), 6)], text: textIn,
    host: { pictures: drawings.pictures, scheme: () => undefined, id: () => drawings.newId() },
  });
  const shapeAt = (position: number): InlineDrawing | undefined => {
    if (!drawn) return drawings.floating(position);
    const isHeader = position >= starts.headers;
    return position < starts.headers + lengths.headers ? drawn(isHeader, isHeader ? position - starts.headers : position) : undefined;
  };
  const sections = readSections(readPlc(part('sections'), dialect.sectionSize), streams.main, lengths.main, context, dialect);
  const attached: Attached = {
    marks: marksOf([...bookmarks.ranges, ...commented.ranges, ...readPermissions(part, count), ...readSmartTags(part, characters.text)]),
    sections: new Map(sections.slice(0, -1).map((section) => [section.end - 1, section])),
    notes: readNotes(part, starts, lengths), comments: commented.points, ...readFields(characters.text, starts, fib, part),
    picture: (at) => drawings.inline(at), shape: shapeAt, object: (...object) => drawings.object(...object),
    form: (at) => { const content = binaryData(streams.data, at); return content && readForm(content, codepageOfLanguage(fib.language)); },
    symbolFont: (number) => context.fonts[number], ...(numbers && { numbers }), ...(bookmarks.pictureBullets && { hidden: bookmarks.pictureBullets }),
    ...(dialect.rawText && { decode: fontDecoder(fonts, fib.isWide, warn) }),
  };
  const reader = new TextReader(characters, context, sheet, attached, new Allowance('elements', options));

  // The texts. Headers come first, for the sections say which are theirs.
  const headers: Record<string, RichText> = {}, noteSeparators = readHeaders(fib.isWord97 ? undefined : part('settings')?.[1] ?? 0, readPlc(part('headers'), 0).positions, starts.headers, lengths.headers, sections, headers, reader, characters.text);
  const body = reader.text(0, lengths.main), comments: Record<string, Comment> = {}, extras = readPlc18(part('commentExtras'));
  commented.comments.forEach(({ id, start, end, author, initials }, i) => {
    const { date, parent } = extras[i] ?? {}, written = date ? readDate(date) : undefined;
    setEntry(comments, id, { author, ...(initials && { initials }), ...(written && { date: written }), content: reader.text(start, end), ...(parent !== undefined && commented.comments[parent] && { parent: String(parent) }) });
  });
  const bullets = bookmarks.pictureBullets;
  if (bullets) for (const { position, level } of known.pictures) if (bullets.start + position < bullets.end) pictureBullet(level, reader.picture(bullets.start + position));

  const { listDefinitions, lists } = numbers?.result() ?? known;
  const info = part('settings'), dates = Object.fromEntries(Object.entries(DATES).flatMap(([key, at]) => {
    const date = info && info.length >= at + 4 ? readDate(new Reader(info, at).u32()) : undefined;
    return date ? [[key, date]] : [];
  }));
  const associated = Object.fromEntries(readStrings(part('associated'), codepage, codepage === undefined).texts.flatMap((value, i) => (value && ASSOCIATED[i] ? [[ASSOCIATED[i], value]] : [])));
  const macros = file && findStorage(file, MACROS);
  const kept = file ? readCustomXml(file, MAIN, options.onWarning) : {};
  const sources = storedSources(kept);
  if (macros) setEntry(kept, MACROS, { type: VBA, data: writeCfb(macros) });
  if (colorMap) settings.colorMap = colorMap;
  const styles = numbers?.withLists(sheet.styles) ?? sheet.styles;
  const files = readFontFiles(part('fontFiles'), streams.main, fonts, (medium) => drawings.pictures.put(medium, 'font'), warn);
  return {
    kind: 'word', body, section: sections.at(-1)!.props, headers, styles, defaults: sheet.defaults, listDefinitions, lists, comments, settings: strictIfSame(settings, styles), theme: theme ?? OFFICE_THEME,
    ...(fonts.length && { fonts: Object.fromEntries(fonts.filter(({ name }) => name).map(({ name, info: known }): [string, FontInfo] => { const embedded = files.get(name); return [name, embedded ? { ...known, embedded } : known]; })) }),
    ...(noteSeparators && { noteSeparators }), media: drawings.pictures.media, properties: { ...associated, ...dates, ...properties },
    ...drawings.background(), ...(Object.keys(kept).length && { kept: { format: 'doc', parts: kept } }), ...(sources && { bibliography: sources.bibliography }),
  };
}

// ---- sections and their headers ----

interface Section {
  readonly end: number;
  readonly headers: number;                // before Word 97: a bit for each that it has
  props: SectionProps;
}

function readSections({ positions, entries }: Plc, main: Uint8Array, length: number, context: ReadContext, { prls, sectionHead }: Dialect): Section[] {
  const sections = entries.flatMap((entry, i): Section[] => {
    const at = new Reader(entry).skip(2).u32(), size = at < main.length - 1 ? main[at]! | (sectionHead === 2 ? main[at + 1]! << 8 : 0) : 0;
    const end = Math.min(length, positions[i + 1]!);
    if (end <= positions[i]!) return [];
    const own = prls(main.subarray(at + sectionHead, at + sectionHead + size));
    return [{ end, headers: own.findLast(({ code }) => code === HEADERS_THERE)?.value[0] ?? 0, props: readSection(own, context, DEFAULT_SECTION) }];
  });
  return sections.length ? sections : [{ end: length, headers: 0, props: DEFAULT_SECTION }];
}

// Where a header or the text of a shape ends: behind each stands one mark more, which is not part of it ([MS-DOC] 2.3.3).
const beforeGuard = (text: string, start: number, end: number): number => (end - start > 1 && text[end - 1] === '\r' ? end - 1 : end);

const SEPARATORS = [['footnote', 'first'], ['footnote', 'continued'], ['footnote', 'notice'], ['endnote', 'first'], ['endnote', 'continued'], ['endnote', 'notice']] as const;

// First what stands between the text and the notes, then six for each section. Empty ones are as in the section before.
// `there`: which of the first there are if not all are in the list, as before Word 97.
function readHeaders(there: number | undefined, positions: readonly number[], from: number, length: number, sections: readonly Section[], headers: Record<string, RichText>, reader: TextReader, text: string): WordDocument['noteSeparators'] {
  const known = there === undefined ? undefined : [there, ...sections.map((section) => section.headers)].flatMap((bits, i) => [0, 1, 2, 3, 4, 5].flatMap((k) => ((bits >> k) & 1 ? [i * 6 + k] : [])));
  const story = (wanted: number): RichText | undefined => {
    const index = known ? known.indexOf(wanted) : wanted, start = positions[index], end = positions[index + 1];
    return start === undefined || end === undefined || end > length || end - start < 2 ? undefined : reader.text(from + start, beforeGuard(text, from + start, from + end));
  };
  sections.forEach((section, i) => {
    HEADER_KINDS.forEach(([place, page], k) => {
      const found = story(6 + i * 6 + k);
      if (!found) return;
      const id = `${place === 'headers' ? 'header' : 'footer'}${Object.keys(headers).length + 1}`;
      setEntry(headers, id, found);
      section.props = { ...section.props, [place]: { ...section.props[place], [page]: id } };
    });
  });
  const separators: Record<string, Mutable<NoteSeparator>> = {};
  SEPARATORS.forEach(([notes, kind], i) => {
    const found = story(i);
    if (found && !isUsual(found, kind)) (separators[notes] ??= {})[kind] = found;
  });
  return Object.keys(separators).length ? separators : undefined;
}

// Whether it is only the line that is there anyway.
function isUsual({ blocks }: RichText, kind: keyof NoteSeparator): boolean {
  const [first] = blocks, content = first?.type === 'paragraph' && 'content' in first ? first.content : [];
  if (blocks.length !== 1 || kind === 'notice') return false;
  return content.length === 1 && content[0]?.embed?.type === 'separator' && ((content[0].embed as { readonly continued?: boolean }).continued ?? false) === (kind === 'continued');
}

// ---- smaller things ----

// The dates of comments, and which they answer.
function readPlc18(data: Uint8Array | undefined): { readonly date: number; readonly parent?: number }[] {
  const reader = new Reader(data ?? new Uint8Array()), found: { date: number; parent?: number }[] = [];
  while (reader.left >= 18) {
    const date = reader.u32(), depth = reader.skip(2).u32(), back = reader.i32();
    reader.skip(4);
    found.push({ date, ...(depth > 0 && back && { parent: found.length + back }) });
  }
  return found;
}

// Names, and after them as many values.
function readVariables(data: Uint8Array): Record<string, string> {
  const { texts, end } = readStrings(data), reader = new Reader(data).skip(end), values: Record<string, string> = {};
  for (const name of texts) {
    if (reader.left < 2) break;
    setEntry(values, name, String.fromCharCode(...reader.list(Math.min(reader.u16(), reader.left >> 1), 2, (inner) => inner.u16())));
  }
  return values;
}

function pictureBullet(level: Mutable<ListLevel>, picture: InlineDrawing | undefined): void {
  const drawing = picture?.drawing;
  if (drawing?.type !== 'picture' || !drawing.image.media) return;
  level.picture = drawing.image.media;
  if (drawing.frame) level.pictureSize = { width: drawing.frame.width, height: drawing.frame.height };
}
