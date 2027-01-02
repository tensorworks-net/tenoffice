// Reads a WordprocessingML file: the main part with what its text refers to, and the parts beside it. Parts and elements
// that the model has no place for are kept.
import { DocumentError, type KeptPart, type ReadOptions } from '../../core/document/document.ts';
import { PROPERTY_RELATIONSHIPS, readProperties } from '../../core/document/ooxml-properties.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { chartsOf, forPart } from '../../core/drawing/ooxml/context.ts';
import { readTheme } from '../../core/drawing/ooxml/theme.ts';
import { setEntry } from '../../core/entries.ts';
import { Package } from '../../core/package/opc.ts';
import { child, decodeXml, elements, type XmlElement } from '../../core/package/xml.ts';
import type { RichText } from '../../core/text/text.ts';
import type { Note, NoteSeparators, SectionProps, WordDocument } from '../model.ts';
import { gatherNotes } from '../sections.ts';
import type { Within } from './chunks.ts';
import { readContext, type DrawingReaders, type ReadContext } from './context.ts';
import { withDivisions } from './divisions.ts';
import { readFonts } from './fonts.ts';
import { NoteReader, readComments } from './notes.ts';
import { readNumbering } from './numbering.ts';
import { Loader, MAIN, PARTS } from './parts.ts';
import { documentOf, TextReader, type Shared } from './read-text.ts';
import { lastSection, readSection } from './section.ts';
import { readSettings } from './settings.ts';
import { readSources } from './sources.ts';
import { readStyles } from './styles.ts';
import { readColor } from './values.ts';

// What the main part refers to by an id in its text, which brings it along, and what only says how it was edited.
const REFERRED: ReadonlySet<string> = new Set([
  'header', 'footer', 'image', 'hyperlink', 'oleObject', 'package', 'chart', 'chartEx', 'diagramData', 'diagramLayout', 'diagramQuickStyle', 'diagramColors', 'diagramDrawing', 'control',
  'aFChunk', 'subDocument', 'video', 'audio', 'media', 'frame', 'activeXControlBinary',
]);
const BY_FILE: ReadonlySet<string> = new Set(['officeDocument', ...PROPERTY_RELATIONSHIPS, 'origin']); // origin: of signatures, which a change breaks

// `within`: the files that this one lies in.
export async function read(data: Uint8Array, options: ReadOptions = {}, within?: Within): Promise<WordDocument> {
  const file = Package.read(data, options), { document, hasChunks } = readParts(file, options, await drawingsOf(file));
  return hasChunks ? (await import('./chunks.ts')).withChunks(document, options, within) : document;
}

const mainOf = (file: Package): string => file.relationships('').findLast(({ type }) => type === 'officeDocument')?.target
  ?? file.names.find((name) => /wordprocessingml\.(document|template)\.main\+xml$|ms-word\.\w+\.macroEnabled\w*\.main\+xml$/.test(file.type(name))) ?? MAIN;

// ---- drawings ----

const WITH_TEXT: ReadonlySet<string> = new Set(['header', 'footer', 'footnotes', 'endnotes', 'comments']);
const DRAWINGS = /<(?:[^\s<>/:]+:)?drawing\b/, OLDER = /<(?:[^\s<>/:]+:)?(?:(?:pict|object)\b|background\b[^<>]*[^/<>]>\s*<[^/])/;

// What reads them, if there are any in the text: names of elements stand in a file as they are, whatever else is escaped.
export async function drawingsOf(file: Package): Promise<DrawingReaders | undefined> {
  const main = mainOf(file), parts = [main, ...file.relationships(main).flatMap(({ type, target, external }) => (WITH_TEXT.has(type) && !external ? [target] : []))];
  const has = { newer: false, older: false };
  for (const part of parts) {
    const text = textOf(file, part);
    has.newer ||= DRAWINGS.test(text);
    has.older ||= OLDER.test(text);
  }
  if (!has.newer && !has.older) return undefined;
  const [newer, older, charts] = await Promise.all([has.newer ? import('./read-drawings.ts') : undefined, has.older ? import('./read-vml.ts') : undefined, chartsOf(file)]);
  return { ...newer, ...older, ...(charts && { charts }) };
}

function textOf(file: Package, part: string): string {
  try {
    return decodeXml(file.data(part) ?? new Uint8Array());
  } catch (error) {
    if (error instanceof DocumentError) return ''; // which the reader comes upon as well, and tells
    throw error;
  }
}

function readBackground(element: XmlElement | undefined, context: ReadContext): Pick<WordDocument, 'background' | 'backgroundFill'> {
  if (!element) return {};
  const color = readColor({ ...element, attributes: { ...element.attributes, 'w:val': element.attributes['w:color'] ?? '' } }), filled = child(element, 'v:background');
  const fill = filled && context.drawings?.readBackgroundFill?.(filled, context);
  return { ...(color && { background: color }), ...(fill && { backgroundFill: fill }) };
}

// Files of the preview of Office 2013 have another address for w15. Word 2021 opens none that has both, as ours would beside parts that are kept.
const PREVIEW = 'http://schemas.microsoft.com/office/word/2010/11/wordml', FINAL = 'http://schemas.microsoft.com/office/word/2012/wordml';
function current(part: KeptPart): KeptPart {
  const { type, data } = part, text = new TextDecoder();
  return type.endsWith('xml') && text.decode(data.subarray(0, 4096)).includes(PREVIEW) ? { ...part, data: new TextEncoder().encode(text.decode(data).replaceAll(PREVIEW, FINAL)) } : part;
}

// ---- the document ----

// The files that are to be put into the text (`hasChunks`) stay in it as they are.
export function readParts(file: Package, options: ReadOptions, drawings: DrawingReaders | undefined): { readonly document: WordDocument; readonly hasChunks: boolean } {
  const main = mainOf(file);
  const loader = new Loader(file, main, options.onWarning ?? (() => {}));
  const loaded = loader.load(main);
  if (!loaded || !/^(w|mc):/.test(loaded.name)) throw new DocumentError('damaged', 'There is no document in the file');
  const root = documentOf(loaded), body = child(root, 'w:body')!;

  const parts = new Map(Object.entries(PARTS).map(([key, kind]) => [key as keyof typeof PARTS, loader.partOf(kind)]));
  const sources = readSources(file, main);
  const read = new Set([main, ...parts.values(), ...(sources?.parts ?? [])].flatMap((name) => (name === undefined ? [] : [name.toLowerCase()])));
  const stylesRoot = loader.definitions(parts.get('styles'));
  const properties = readProperties(file, options.onWarning), context = readContext(file, main, read, properties, options, stylesRoot, drawings);
  // One of the parts beside the main one: its root, and the context for reading it.
  const beside = (key: keyof typeof PARTS, load: (name: string | undefined) => XmlElement | undefined = (name) => loader.definitions(name)): [XmlElement | undefined, ReadContext] =>
    [load(parts.get(key)), forPart(context, parts.get(key) ?? main)];

  const { latentStyles, ...styles } = readStyles(...beside('styles', () => stylesRoot));
  const numbering = readNumbering(...beside('numbering'));
  const settings = { ...readSettings(...beside('settings')), ...(latentStyles !== undefined && { latentStyles }) };
  const [themeRoot, themeContext] = beside('theme');
  const fonts = readFonts(...beside('fontTable'));

  // The text. Notes are read where the text refers to them, headers when all sections are known.
  const text = (name: string | undefined) => loader.load(name);
  const [comments, commentContext] = beside('comments', text), notes: Partial<Record<Note['type'], NoteReader>> = {};
  const shared: Shared = {
    comments: new Set([...elements(comments, 'w:comment')].map(({ attributes }) => attributes['w:id'] ?? '')),
    commentSides: new Set(),
    note: (type, id) => notes[type]?.note(id),
    count: { next: 0 },
    bookmarks: new Set(),
    hasChunks: false,
  };
  for (const type of ['footnote', 'endnote'] as const) {
    const [notesRoot, notesContext] = beside(`${type}s`, text);
    notes[type] = new NoteReader(notesRoot, type, notesContext, shared);
  }
  const reader = new TextReader(root, context, shared);
  const content = reader.text(body), section = readSection(lastSection(body), context);
  const headers: Record<string, RichText> = {};
  for (const [part, id] of context.stories) {
    const story = loader.load(part);
    setEntry(headers, id, new TextReader(story ?? NOTHING, forPart(context, part), shared, `${id} `).text(story));
  }
  const allComments = readComments({
    comments, extended: loader.load(parts.get('commentsExtended')), ids: loader.load(parts.get('commentsIds')), extensible: loader.load(parts.get('commentsExtensible')),
  }, commentContext, shared);

  // Without one Word 2021 takes that of 2013 to 2022, though what it takes a text to look like is of today (measured, with and without styles).
  const theme = themeRoot ? readTheme(themeRoot, themeContext) : OFFICE_THEME;
  const separators: NoteSeparators = Object.fromEntries(Object.entries(notes).flatMap(([type, { separators: found }]) => (Object.keys(found).length ? [[type, found]] : [])));
  for (const { id, type, target, uri, external } of file.relationships(main)) {
    if (!external && !REFERRED.has(type) && !read.has(target.toLowerCase())) context.keeper.part(target, { source: MAIN, id, type, ...(uri && { uri }) });
  }
  for (const { id, type, target, uri, external } of file.relationships('')) {
    if (!external && !BY_FILE.has(type)) context.keeper.part(target, { source: '', id, type, ...(uri && { uri }) });
  }
  const kept = Object.fromEntries(Object.entries(context.keeper.parts).map(([name, part]) => [name, current(part)])), document: WordDocument = {
    kind: 'word', body: content, section: section as SectionProps, headers, ...styles, ...numbering, comments: allComments, settings, theme,
    ...(fonts && { fonts }), ...readBackground(child(root, 'w:background'), context), ...(Object.keys(separators).length && { noteSeparators: separators }), ...(sources && { bibliography: sources.bibliography }),
    media: context.media.media, properties, ...(Object.keys(kept).length && { kept: { format: 'docx', parts: kept } }),
  };
  return { document: withDivisions(gatherNotes(document), () => loader.load(file.related(main, 'webSettings'))), hasChunks: shared.hasChunks };
}

const NOTHING: XmlElement = { name: 'w:hdr', attributes: {}, children: [] };
