// Reads Visio's binary drawings, stencils and templates of Visio 1 to 2010. container.ts finds the parts of a file, chunks.ts the
// records in them, records.ts the cells in those. What is here is what the parts are: the pages, the masters, the styles, and what all of
// them refer to by number.
import { readCustomXml } from '../../core/document/custom-xml.ts';
import type { ReadOptions } from '../../core/document/document.ts';
import { DOCUMENT_SUMMARY, readOleCodepage, readOleProperties, readOleThumbnail, SUMMARY } from '../../core/document/ole-properties.ts';
import { setEntry } from '../../core/entries.ts';
import { DamagedError, DocumentError } from '../../core/error.ts';
import { charsetFor, decodeCharacters } from '../../core/image/charsets.ts';
import { isWmf } from '../../core/image/wmf-header.ts';
import { isCfb, readCfb, readStream } from '../../core/package/cfb.ts';
import { xml } from '../../core/package/xml.ts';
import { withDocumentLanguage } from '../languages.ts';
import type { DrawingSettings, Master, Sheet, StyleSheet, VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { rememberPageCount } from '../resolve/preview.ts';
import { commentsIn } from '../vdx/comments.ts';
import { withoutInherited } from '../vdx/inherited.ts';
import { keepLists, linkedPages } from '../vdx/parts.ts';
import { asMetafile, Pictures } from '../vdx/pictures.ts';
import { checkCopies } from '../vsdx/copies.ts';
import { DOCUMENT_PART } from '../vsdx/names.ts';
import { withThumbnail } from '../vsdx/thumbnail.ts';
import { isOld, treeAt, type Chunk } from './chunks.ts';
import { readContainer, viewOf, type Container, type Part, type Pointer } from './container.ts';
import { extensionsOf } from './extensions.ts';
import { scalesFor, type Names } from './formulas.ts';
import { iconOf } from './icon.ts';
import { layoutsFor } from './layouts.ts';
import { EARLY_NAMES, guidOf, namesIn, readSheet, wordsIn, type NamedRow, type SheetReader } from './records.ts';
import { readContents, stylesOf, type ShapeReader } from './shapes.ts';

export const STREAM = 'VisioDocument';
const COLORS = 0x16, OLD_FONTS = 0x18, OLD_FONT = 0x19, STYLES = 0x1a, MASTERS = 0x1d, MASTER = 0x1e, PAGES = 0x27, PAGE = 0x15, DOCUMENT = 0x31, NAMES = 0x32, NAME = 0x33, FONTS = 0xd8, FONT = 0xd7;
const STYLE = 0x4a, DOCUMENT_SHEET = 0x4f, NAME_LIST = 0xc9, PROMPT = 0x0a, ICON = 0x23;
const OLDEST = 1, NEWEST = 11, LONGEST_NAME = 255;

export function read(data: Uint8Array, { onWarning: warn = () => {}, first = Infinity }: ReadOptions = {}): VisioDocument {
  const file = isCfb(data) ? readCfb(data) : undefined, stream = file ? readStream(file, STREAM) : data;
  if (!stream) throw new DamagedError('There is no drawing in the file');
  let lost = 0, told = 0;
  const container = readContainer(stream, () => { lost++; }), { version, root, open } = container;
  if (version < OLDEST || version > NEWEST) throw new DocumentError('unsupported', `Drawings of Visio version ${version} cannot be read`);
  if (version < 5 && (!root.parts.length || root.type !== 0x14)) throw new DamagedError('The parts of the drawing cannot be found');
  const list = (type: number, from: Part | undefined = root): Part | undefined => open(from?.parts.find((one) => one.type === type));
  // One part that is damaged takes nothing else with it. What is said of it is said once.
  const each = <T, Of>(what: string, all: Iterable<Of>, make: (one: Of) => T | undefined): T[] => {
    const result: T[] = [];
    for (const one of all) {
      const before = lost;
      try {
        const made = make(one);
        if (made !== undefined) {
          if (lost > before) { told += lost - before; warn({ message: `${what} could not be read completely` }); }
          result.push(made);
          continue;
        }
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
      told += lost - before;
      warn({ message: `${what} could not be read` });
    }
    return result;
  };
  const those = (part: Part | undefined, type: number): (readonly [number, Pointer])[] => (part?.parts ?? []).flatMap((one, i) => (one.type === type && one.length ? [[i, one] as const] : [])); // what was deleted has no length

  const summary = file && readStream(file, SUMMARY), documentSummary = file && readStream(file, DOCUMENT_SUMMARY);
  // The ANSI and default font charsets use the system code page of the machine that saved the file.
  const charset = container.isWide ? undefined : charsetFor(readOleCodepage(summary, documentSummary) ?? 0);
  const fonts = fontsOf(container, list(FONTS), treeAt(container, root.parts.find(({ type }) => type === OLD_FONTS)), charset ?? 0);
  // Early Visio used the system double-byte encoding even for labels in a default ANSI font.
  const regional = isOld(version) && new Set([...fonts.values()].map(({ charset }) => charset).filter((value) => [128, 129, 130, 134, 136].includes(value)));
  const fallback = charset ?? (regional && regional.size === 1 ? [...regional][0]! : 0), names = namesOf(container, list(NAMES), fallback);
  const namesOfList = (part: Part | undefined): ReadonlyMap<number, NamedRow> => namesIn((part?.parts ?? []).flatMap((one) => (one.type === NAME_LIST || (names.isOld && one.type === EARLY_NAMES) ? treeAt(container, one) ?? [] : [])), names);
  const pageList = list(PAGES), pageNames = namesOfList(pageList), pagesInFile = new Map(those(pageList, PAGE));
  const pageName = (id: number): string | undefined => pagesInFile.has(id) ? pageNames.get(id)?.name ?? `Page-${id + 1}` : undefined;
  const sheets: SheetReader = { names: { ...names, pageName }, layouts: layoutsFor(version), scale: scalesFor(names.isOld), inherits: true, fontOf: (number) => fonts.get(number)?.name, spend: container.spend }, known = new Map<string, ReadonlyMap<string, VisioShape>>();
  const reader: ShapeReader = { sheets, pictures: new Pictures(), masters: known, warn, charsetOf: (font) => fontCharset(fonts.get(font)?.charset, fallback) };

  const styleTree = treeAt(container, root.parts.find(({ type }) => type === STYLES)), styleNames = namesIn(styleTree?.children ?? [], names);
  const styles = each('A style', (styleTree?.children ?? []).flatMap((chunk) => (chunk.type === STYLE && chunk.id !== undefined ? [[chunk.id, chunk] as const] : [])), ([id, chunk]): StyleSheet =>
    ({ id: String(id), ...titled(styleNames.get(id), BUILT_IN[id] ?? `Style-${id}`), ...stylesOf(chunk, names.isOld), ...readSheet(chunk, sheets) }));

  const masterList = list(MASTERS), masterNames = namesOfList(masterList);
  const masters = each('A master', those(masterList, MASTER), ([id, pointer]): Master | undefined => {
    const part = open(pointer);
    if (!part) return undefined;
    const chunks = part.parts.flatMap((one, i) => treeAt(container, one, i) ?? []), contents = readContents(chunks, reader);
    const prompt = chunks.find(({ type, id }) => type === PROMPT && id === 2)?.data, icon = chunks.find(({ type, id }) => type === ICON && id === 1)?.data;
    const extra = icon && iconOf(icon, container.spend);
    const header = masterHeader(part.data, names.isOld), attributes = masterAttributes(header, names.isOld, prompt && wordsIn(prompt, container.isWide, fallback));
    known.set(String(id), byId(contents.shapes));
    return { id: String(id), ...titled(masterNames.get(id), `Master-${id}`), ...contents, ...(extra && { extra }), ...(!names.isOld && idsOf(header)), ...(attributes && { attributes }) };
  });

  // Those that only lie behind others are not in the order.
  const front = new Set(pageList?.order.filter((id) => pagesInFile.has(id)));
  // For a preview, the set grows as each page names its background. A set also bounds a cycle of backgrounds.
  const order = [...front, ...[...pagesInFile.keys()].filter((id) => !front.has(id))];
  const wanted = first >= 1 && first >= front.size ? undefined : new Set(order.slice(0, Math.max(0, first)));
  const selected = each('A page', wanted ?? order, (id): VisioPage | undefined => {
    const page = treeAt(container, pagesInFile.get(id));
    if (!page) return undefined;
    const at = names.isOld ? 0 : BEHIND_AT, behind = page.data.length < at + (names.isOld ? 2 : 4) ? -1 : names.isOld ? viewOf(page.data).getInt16(at, true) : viewOf(page.data).getInt32(at, true);
    if (wanted && pagesInFile.has(behind)) wanted.add(behind);
    return { id: String(id), ...titled(pageNames.get(id), `Page-${id + 1}`), ...readContents(page.children, reader), ...(!front.has(id) && { background: true }), ...(behind >= 0 && { behind: String(behind) }) };
  });

  const pages = wanted ? inOrder(selected, order) : selected;
  // Version 1 shares the early pointer and row tables. Only recognize
  // that layout when a page or stencil master can actually be recovered.
  if (version === 1 && !masters.some((master) => master.shapes.length)) {
    const readable = first < 1 ? pagesInFile.size > 0 : pages.some((page) => page.shapes.length || Object.keys(page.sheet.cells).length);
    if (!readable) throw new DocumentError('unsupported', 'There are no readable pages or masters in this Visio 1 drawing');
  }
  const [sheet] = each('What is said about the document', root.parts.filter(({ type }) => type === DOCUMENT).slice(0, 1), (pointer): Sheet => {
    const chunk = treeAt(container, pointer)?.children.find(({ type }) => type === DOCUMENT_SHEET);
    return chunk ? readSheet(chunk, { ...sheets, inherits: false }) : { cells: {}, sections: {} };
  }), colors = colorsOf(list(COLORS)), settings = settingsOf(root.data, names.isOld);
  const more = extensionsOf(container, (message) => warn({ message }));
  const parts = file && readCustomXml(file, DOCUMENT_PART, warn), custom = parts && Object.keys(parts).length ? { format: 'vsdx', parts } : undefined;
  const extra = more.length ? xml('vdx:VisioDocument', null, more) : undefined, kept = extra ? keepLists(extra, custom) : custom;
  if (lost > told) warn({ message: 'Some of what the drawing refers to could not be found' });
  const { drawing, comments } = commentsIn({
    kind: 'visio', pages: extra ? linkedPages(extra, pages) : pages, masters: inOrder(masters, masterList?.order), styles, media: reader.pictures.media,
    properties: file ? readOleProperties(summary, documentSummary) : {},
    ...(kept && { kept }), ...(sheet && { sheet }), ...(Object.keys(colors).length > 0 && { colors }), ...(settings && { settings }),
  });
  checkCopies(drawing);
  const document = withDocumentLanguage(withoutInherited({ ...drawing, ...(comments.length > 0 && { comments }) }));
  const result = withThumbnail(document, pictureIn(summary));
  if (wanted) rememberPageCount(result, front.size);
  return result;
}

function pictureIn(summary: Uint8Array | undefined): Uint8Array | undefined {
  const thumbnail = readOleThumbnail(summary);
  if (thumbnail?.format !== 3) return thumbnail?.data;
  // A 16-bit METAFILEPICT precedes the Windows metafile in an old thumbnail.
  const { data } = thumbnail;
  if (!isWmf(data.subarray(8))) return undefined;
  const view = viewOf(data);
  return asMetafile(data.subarray(8), Math.abs(view.getInt16(2, true)), Math.abs(view.getInt16(4, true)));
}

const BEHIND_AT = 8, BUILT_IN = ['No Style', 'Text Only', 'None', 'Normal']; // the first styles of every drawing, which have no names in the file

const titled = (named: NamedRow | undefined, fallback: string): { readonly name: string; readonly universalName?: string } =>
  (named ? { name: named.local, ...(named.name !== named.local && { universalName: named.name }) } : { name: fallback });

// Restore the order in the drawing after following references to masters and background pages.
// Keep items even if their position is missing, and ignore references to deleted items.
function inOrder<T extends Master | VisioPage>(items: T[], order: readonly number[] = []): T[] {
  if (!order.some((id, i) => id !== Number(items[i]?.id))) return items;
  const rest = new Map(items.map((item) => [Number(item.id), item])), result: T[] = [];
  for (const id of order) {
    const item = rest.get(id);
    if (item) { result.push(item); rest.delete(id); }
  }
  return result.concat([...rest.values()]);
}

function byId(shapes: readonly VisioShape[]): ReadonlyMap<string, VisioShape> {
  const all = new Map<string, VisioShape>(), add = (list: readonly VisioShape[]): void => { for (const one of list) { all.set(one.id, one); if (one.shapes) add(one.shapes); } };
  add(shapes);
  return all;
}

// ---- what all refer to by number ----

const LIST_AT = 4;

// Names of rows, shapes, pages and masters. A drawing has thousands of them, many of which nothing refers to.
function namesOf({ open, isWide, version }: Container, part: Part | undefined, fallback: number): Names {
  const known = new Map<number, string | undefined>();
  if (isOld(version)) return { isWide, isOld: true, charset: fallback, nameOf: oldNamesOf(part?.data ?? new Uint8Array(), fallback) };
  return {
    isWide, isOld: false, charset: fallback,
    nameOf: (number) => {
      if (known.has(number)) return known.get(number);
      const pointer = part?.parts[number], name = pointer?.type === NAME ? wordsIn(open(pointer)?.data.subarray(LIST_AT, LIST_AT + (LONGEST_NAME + 1) * 2) ?? new Uint8Array(), isWide, fallback).slice(0, LONGEST_NAME) : '';
      known.set(number, name || undefined);
      return name || undefined;
    },
  };
}

// Through version 5 all in one part, each at a multiple of four after how often it is used. Four bytes are left of one that nothing uses any
// more, which keeps its number; the first of these is what the part begins with. Before that one such bytes are none, and do not count.
function oldNamesOf(data: Uint8Array, fallback: number): Names['nameOf'] {
  const starts: (number | undefined)[] = [], view = viewOf(data), firstFree = data.length < LIST_AT ? -1 : view.getInt32(0, true), SPACE = 32;
  for (let at = LIST_AT; at + 4 < data.length;) {
    const next = data[at + 4]!, isFree = view.getUint16(at, true) === 0 && (!data[at + 2] || !data[at + 3] || next < SPACE);
    if (isFree) {
      if (firstFree >= 0 && starts.length >= firstFree) starts.push(undefined);
      at += 4;
      continue;
    }
    starts.push(at + 2);
    const end = data.indexOf(0, at + 2);
    if (end < 0) break;
    at = end + 4 & ~3;
  }
  return (number) => {
    const start = starts[number];
    return start === undefined ? undefined : oldName(data.subarray(start, start + 2 * LONGEST_NAME), fallback) || undefined;
  };
}

function oldName(data: Uint8Array, charset: number): string {
  const end = data.indexOf(0), bytes = end < 0 ? data : data.subarray(0, end);
  if (charset && charset !== 2) {
    const decoded = decodeCharacters(bytes, charset);
    if (!decoded.includes('\ufffd')) return decoded.slice(0, LONGEST_NAME);
  }
  return wordsIn(bytes, false).slice(0, LONGEST_NAME);
}

interface Font { readonly name: string; readonly charset: number }

const fontCharset = (charset: number | undefined, fallback: number): number => charset && charset !== 1 ? charset : fallback;

function fontsOf({ open, isWide, version }: Container, part: Part | undefined, old: Chunk | undefined, fallback: number): ReadonlyMap<number, Font> {
  const fonts = new Map<number, Font>(), put = (number: number, name: string, charset = 0): void => { if (name) fonts.set(number, { name: name.slice(0, LONGEST_NAME), charset }); };
  for (const [i, pointer] of (part?.parts ?? []).entries()) if (pointer.type === FONT) put(i, wordsIn(open(pointer)?.data.subarray(LIST_AT) ?? new Uint8Array(), isWide, fallback));
  for (const { type, id, data } of old?.children ?? []) if (type === OLD_FONT && id !== undefined) {
    const at = isOld(version) ? 4 : 6, charset = data[2] ?? 0;
    put(id, oldName(data.subarray(at, at + 2 * LONGEST_NAME), fontCharset(charset, fallback)), charset);
  }
  return fonts;
}

function colorsOf(part: Part | undefined): Record<string, string> {
  const colors: Record<string, string> = {}, data = part?.data ?? new Uint8Array(), hex = (byte: number): string => byte.toString(16).toUpperCase().padStart(2, '0');
  for (let i = 0; i < (data[2] ?? 0) && 8 + i * 4 <= data.length; i++) setEntry(colors, String(i), Array.from(data.subarray(4 + i * 4, 7 + i * 4), hex).join(''));
  return colors;
}

// What new shapes get.
const SETTINGS = ['lineStyle', 'fillStyle', 'textStyle', 'guideStyle'], SETTINGS_AT = 24, OLD_SETTINGS = ['fillStyle', 'lineStyle', 'textStyle'], OLD_SETTINGS_AT = 14;
const settingsOf = (data: Uint8Array, isOld: boolean): DrawingSettings | undefined =>
  (data.length < SETTINGS_AT + 16 ? undefined : Object.fromEntries((isOld ? OLD_SETTINGS : SETTINGS).map((name, i) => [name, String(isOld ? viewOf(data).getUint16(OLD_SETTINGS_AT + i * 2, true) : viewOf(data).getUint32(SETTINGS_AT + i * 4, true))])));

// A short header must not take its pattern flags or IDs from the table of child parts that follows it.
function masterHeader(data: Uint8Array, old: boolean): Uint8Array {
  if (old) return data.subarray(0, 52);
  const end = data.length >= 4 ? viewOf(data).getUint32(0, true) - 4 : 0;
  return data.subarray(0, end >= 0 && end <= data.length ? end : 0);
}

function masterAttributes(header: Uint8Array, old: boolean, prompt: string | undefined): Master['attributes'] {
  const at = old ? 28 : 40, view = viewOf(header);
  if (at + 10 > header.length) return prompt === undefined ? undefined : { Prompt: prompt };
  const word = (offset: number): string => String(view.getUint16(offset, true));
  return {
    AlignName: word(old ? 4 : 12), IconUpdate: word(at), IconSize: word(at + 2), MasterType: word(at + 4),
    MatchByName: word(at + 6), PatternFlags: word(at + 8), ...(prompt !== undefined && { Prompt: prompt }),
  };
}

// By which one knows a master in other files. Only a part of each is in the file at one place.
const UNIQUE_AT = 18, BASE_END_AT = 32, BASE_AT = 52, UNIQUE_END = [0x8e, 0x40, 0x00, 0x60, 0x8c, 0xf3, 0x05, 0xb2];
function idsOf(data: Uint8Array): Pick<Master, 'uniqueId' | 'baseId'> {
  if (data.length < BASE_AT + 8) return {};
  const unique = Uint8Array.from([...data.subarray(UNIQUE_AT, UNIQUE_AT + 8), ...UNIQUE_END]), base = Uint8Array.from([...data.subarray(BASE_AT + 4, BASE_AT + 8), ...data.subarray(BASE_AT, BASE_AT + 4), ...data.subarray(BASE_END_AT, BASE_END_AT + 8)]);
  return { uniqueId: guidOf(unique), ...(base.some((byte) => byte) && { baseId: guidOf(base) }) };
}
