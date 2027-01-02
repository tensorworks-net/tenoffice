// Reads Visio's files since 2013: the document with its styles, the masters, and the pages with their shapes. All of them are
// sheets of cells, which cells.ts reads; what is here is where they are and what belongs to what.
import { DocumentError, type ReadOptions, type Warning } from '../../core/document/document.ts';
import { documentKeeper } from '../../core/document/kept.ts';
import { PROPERTY_RELATIONSHIPS, readProperties } from '../../core/document/ooxml-properties.ts';
import { MediaReader } from '../../core/drawing/ooxml/context.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { Package } from '../../core/package/opc.ts';
import { child, decodeXml, elements, XmlError, type XmlElement } from '../../core/package/xml.ts';
import { withDocumentLanguage } from '../languages.ts';
import type { Contents, DrawingSettings, Master, ShapeImage, Sheet, StyleSheet, ThemePart, VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { rememberPageCount } from '../resolve/preview.ts';
import { Pictures } from '../vdx/pictures.ts';
import { isTrue, readSheet } from './cells.ts';
import { readComments } from './comments.ts';
import { checkCopies } from './copies.ts';
import { DOCUMENT_PART, SETTINGS, SHAPE_TYPES, SHORTCUT, THEME_TYPE } from './names.ts';
import { nestedMasters } from './nested.ts';
import { numbers, readConnect } from './shared.ts';
import { readText } from './text.ts';
import { withThumbnail } from './thumbnail.ts';
import { defaultWindows, WINDOWS } from './windows.ts';

// Relationships that the model has a place for. What else the document leads to is kept: windows, macros, data.
const MODELED: ReadonlySet<string> = new Set(['pages', 'masters', 'theme', 'comments']);
const MODELED_BY_FILE: ReadonlySet<string> = new Set(['document', ...PROPERTY_RELATIONSHIPS, 'origin']); // origin: of signatures, which a change breaks
const OWN_PARTS = /^application\/vnd\.ms-visio\.(pages?|masters?)\+xml$/;

const SHAPE = new Set(['ID', 'Type', 'Name', 'NameU', 'UniqueID', 'Master', 'MasterShape', 'Del', 'vis:Text', 'vis:ForeignData', 'vis:Shapes']);
const NAMED = new Set(['ID', 'Name', 'NameU']);
const PAGE = new Set(['ID', 'Name', 'NameU', 'Background', 'BackPage']), MASTER = new Set(['ID', 'Name', 'NameU', 'UniqueID', 'BaseID']);
const PICTURE = new Set(['image', 'oleObject', 'package', 'activeXControlBinary']);

type Keep = (element: XmlElement) => string;

export function read(data: Uint8Array, options: ReadOptions = {}): VisioDocument {
  const file = Package.read(data, options), warn = options.onWarning ?? (() => {}), load = loader(file, warn);
  const source = file.related('', 'document') ?? DOCUMENT_PART, root = load(source, 'drawing');
  if (root?.name !== 'vis:VisioDocument') throw new DocumentError('damaged', 'There is no drawing in the file');

  const media = new MediaReader(file), previews = new Pictures(media.media), keeper = documentKeeper(file, source, (part) => OWN_PARTS.test(file.type(part)));
  const keeping = (part: string): Keep => (element) => keeper.keep(element, part);
  let extra = '';

  // What a list has, each with the part that holds its shapes
  const listed = (part: string | undefined, what: string, entry: string): { element: XmlElement; part: string | undefined }[] => {
    const list = load(part, what);
    for (const node of elements(list)) if (node.name === SHORTCUT) extra += keeper.keep(node, part!);
    return elements(list, entry).map((element) => ({ element, part: file.relationship(part!, child(element, 'vis:Rel')?.attributes['r:id'])?.target }));
  };
  const readContents = ({ element, part }: { element: XmlElement; part: string | undefined }, id: string, list: string, known: ReadonlySet<string>, repair?: ShapeContext['repair']): Contents => {
    const { Name: name, NameU: universal } = element.attributes, content = load(part, 'content of a page'), keep = keeping(part ?? list);
    const sheet = child(element, 'vis:PageSheet'), attributes: Record<string, string> = {};
    for (const key of Object.keys(element.attributes)) if (!known.has(key)) setEntry(attributes, key, entryOf(element.attributes, key)!);
    const more = elements(element).filter((node) => node.name !== 'vis:PageSheet' && node.name !== 'vis:Rel').map(keeping(list)).join('');
    const beside = elements(content).filter((node) => node.name !== 'vis:Shapes' && node.name !== 'vis:Connects').map(keep).join('');
    const connects = elements(child(content, 'vis:Connects'), 'vis:Connect').flatMap(readConnect);
    return {
      id,
      name: name ?? universal ?? `Page-${id}`,
      ...(universal !== undefined && universal !== (name ?? universal) && { universalName: universal }),
      sheet: sheet ? readSheet(sheet, keeping(list)) : EMPTY_SHEET,
      shapes: readShapes(child(content, 'vis:Shapes'), { file, part: part ?? list, media, previews, keep, repair, claim: claimer(content) }),
      ...(connects.length > 0 && { connects }),
      ...(Object.keys(attributes).length > 0 && { attributes }),
      ...(more && { extra: more }),
      ...(beside && { contentExtra: beside }),
    };
  };

  // ---- masters and pages ----

  const mastersPart = file.related(source, 'masters'), pagesPart = file.related(source, 'pages');
  const masterEntries = listed(mastersPart, 'list of masters', 'vis:Master'), claimMaster = numbers(masterEntries.map(({ element }) => element.attributes['ID']), 0);
  const masters = masterEntries.map((entry): Master => {
    const { ID: wanted, UniqueID: uniqueId, BaseID: baseId } = entry.element.attributes;
    return { ...readContents(entry, claimMaster(wanted), mastersPart!, MASTER), ...(uniqueId && { uniqueId }), ...(baseId && { baseId }) };
  });
  const repair = masters.length > 1 ? nestedMasters(masters, warn) : undefined;
  const pageEntries = listed(pagesPart, 'list of pages', 'vis:Page'), claimPage = numbers(pageEntries.map(({ element }) => element.attributes['ID']), 0);
  const selected = firstOf(pageEntries, options.first), pages = selected.map((entry): VisioPage => {
    const { ID: wanted, Background: background, BackPage: behind } = entry.element.attributes;
    return { ...readContents(entry, claimPage(wanted), pagesPart!, PAGE, repair), ...(isTrue(background) && { background: true }), ...(behind !== undefined && { behind }) };
  });

  checkCopies({ pages, masters });

  // ---- the document ----

  const keep = keeping(source), colors: Record<string, string> = {}, styles: StyleSheet[] = [], styleIds = new Set<string>();
  let settings: DrawingSettings | undefined, sheet: Sheet | undefined;
  for (const element of elements(root)) {
    if (element.name === 'vis:DocumentSettings') settings = readSettings(element, keep);
    else if (element.name === 'vis:Colors') {
      for (const { attributes: { IX: index, RGB: color } } of elements(element, 'vis:ColorEntry')) {
        if (index !== undefined && color && /^#[\dA-Fa-f]{6}$/.test(color)) setEntry(colors, index, color.slice(1).toUpperCase());
      }
    } else if (element.name === 'vis:StyleSheets') {
      for (const style of elements(element, 'vis:StyleSheet')) {
        const { ID: id, Name: name, NameU: universal } = style.attributes;
        if (id === undefined || styleIds.has(id)) continue;
        styleIds.add(id);
        styles.push({ id, name: name ?? universal ?? id, ...(universal !== undefined && name !== undefined && universal !== name && { universalName: universal }), ...readSheet(style, keep, NAMED) });
      }
    } else if (element.name === 'vis:DocumentSheet') sheet = readSheet(element, keep);
    else extra += keep(element);
  }

  // Some third-party exporters supply the theme and its content type, but omit the document relationship.
  // Only recover standard parts when none of the explicit links works. A package may contain unused themes.
  const linked = file.relationships(source).filter(({ type, external, target }) => type === 'theme' && !external && file.has(target)).map(({ target }) => target);
  const themes = linked.length ? linked : file.names.filter((part) => /^\/visio\/theme\/theme\d+\.xml$/i.test(part) && file.type(part) === THEME_TYPE);
  const themeParts: ThemePart[] = themes.map((target) => ({
    id: target.slice(target.lastIndexOf('/') + 1).replace(/\.\w+$/, ''),
    xml: decodeXml(file.data(target)!),
  }));

  const wanted = selected === pageEntries ? undefined : new Set(pages.map(({ id }) => id));
  const commentsPart = file.related(source, 'comments'), comments = commentsPart === undefined || wanted?.size === 0 ? [] : readComments(load(commentsPart, 'list of comments'), keeping(commentsPart), wanted);

  // Last, for much of this is kept by now, with the XML that refers to it
  for (const { id, type, target, external, uri } of file.relationships(source)) {
    if (!external && !MODELED.has(type)) keeper.part(target, { source: DOCUMENT_PART, id, type, ...(uri && { uri }) });
  }
  for (const { id, type, target, external, uri } of file.relationships('')) {
    if (!external && !MODELED_BY_FILE.has(type)) keeper.part(target, { source: '', id, type, ...(uri && { uri }) });
  }

  const windows = entryOf(keeper.parts, WINDOWS);
  if (windows?.from?.type === 'windows' && !windows.relationships?.length && equal(windows.data, defaultWindows(pages, settings?.topPage))) delete keeper.parts[WINDOWS];
  const drawing = withThumbnail(withDocumentLanguage({
    kind: 'visio',
    pages, masters, styles,
    ...(sheet && { sheet }),
    ...(themeParts.length > 0 && { themeParts }),
    ...(Object.keys(colors).length > 0 && { colors }),
    ...(settings && { settings }),
    ...(comments.length > 0 && { comments }),
    media: media.media,
    properties: readProperties(file, warn),
    ...(Object.keys(keeper.parts).length > 0 && { kept: { format: 'vsdx', parts: keeper.parts } }),
    ...(extra && { extra }),
  }));
  if (wanted) rememberPageCount(drawing, pageEntries.reduce((count, { element }) => count + Number(!isTrue(element.attributes['Background'])), 0));
  return drawing;
}

const EMPTY_SHEET: Sheet = { cells: {}, sections: {} };

// A drawing can do without most of its parts, so what cannot be read is only told of.
const loader = (file: Package, warn: (warning: Warning) => void) => (part: string | undefined, what: string): XmlElement | undefined => {
  if (part === undefined) return undefined;
  try {
    const root = file.xml(part, { compact: true });
    if (root) return root;
    warn({ message: `The ${what} is missing`, where: part });
  } catch (error) {
    if (!(error instanceof XmlError || error instanceof DocumentError)) throw error;
    warn({ message: `The ${what} could not be read: ${error.message}`, where: part });
  }
  return undefined;
};

// The first pages, and those that lie behind them.
function firstOf<E extends { readonly element: XmlElement }>(entries: readonly E[], count = Infinity): readonly E[] {
  if (count >= entries.length) return entries;
  if (!(count >= 1)) return [];
  const front = entries.filter(({ element }) => !isTrue(element.attributes['Background']));
  if (count >= front.length) return entries;
  const wanted = new Set<E>(front.slice(0, count)), byId = new Map<string, E>();
  for (const entry of entries) {
    const id = entry.element.attributes['ID'];
    if (id !== undefined && !byId.has(id)) byId.set(id, entry);
  }
  for (const { element } of wanted) { // it grows as this goes on
    const behind = element.attributes['BackPage'], back = behind === undefined ? undefined : byId.get(behind);
    if (back) wanted.add(back);
  }
  return entries.filter((entry) => wanted.has(entry));
}

function readSettings(element: XmlElement, keep: Keep): DrawingSettings {
  const settings: { -readonly [K in keyof DrawingSettings]: DrawingSettings[K] } = {}, extra = elements(element).map(keep).join('');
  for (const [key, name] of Object.entries(SETTINGS)) {
    const value = element.attributes[name];
    if (value !== undefined) settings[key as keyof typeof SETTINGS] = value;
  }
  if (extra) settings.extra = extra;
  return settings;
}

// ---- shapes ----

interface ShapeContext {
  readonly file: Package;
  readonly part: string;
  readonly media: MediaReader;
  readonly previews: Pictures;
  readonly keep: Keep;
  readonly repair: ReturnType<typeof nestedMasters> | undefined;
  readonly claim: (wanted: string | undefined) => string;
}

function claimer(content: XmlElement | undefined): (wanted: string | undefined) => string {
  const ids: (string | undefined)[] = [], open = [child(content, 'vis:Shapes')];
  for (let list = open.pop(); list; list = open.pop()) {
    for (const shape of elements(list, 'vis:Shape')) {
      ids.push(shape.attributes['ID']);
      const inner = child(shape, 'vis:Shapes');
      if (inner) open.push(inner);
    }
  }
  return numbers(ids, 1);
}

const readShapes = (list: XmlElement | undefined, context: ShapeContext): VisioShape[] => elements(list, 'vis:Shape').map((element) => readShape(element, context));

const TYPES = new Map(Object.entries(SHAPE_TYPES).map(([type, name]) => [name as string, type as VisioShape['type']]));

function readShape(element: XmlElement, context: ShapeContext): VisioShape {
  const { ID, Type: type, Name: name, NameU: universal, UniqueID: uniqueId, Master: master, MasterShape: masterShape, Del: deleted } = element.attributes;
  const id = context.claim(ID), text = child(element, 'vis:Text'), foreign = child(element, 'vis:ForeignData'), inner = child(element, 'vis:Shapes');
  const shapes = inner && readShapes(inner, context);
  if (master !== undefined && shapes?.length) context.repair?.(master, shapes);
  return {
    id,
    type: TYPES.get(type ?? '') ?? (inner ? 'group' : 'shape'),
    ...(name !== undefined && { name }),
    ...(universal !== undefined && universal !== name && { universalName: universal }),
    ...(uniqueId !== undefined && { uniqueId }),
    ...(master !== undefined && { master }),
    ...(masterShape !== undefined && { masterShape }),
    ...(isTrue(deleted) && { deleted: true }),
    ...readSheet(element, context.keep, SHAPE),
    ...(text && { text: readText(text) }),
    ...(foreign && { image: readImage(foreign, context) }),
    ...(shapes && { shapes }),
  };
}

function readImage(element: XmlElement, { file, part, media, previews }: ShapeContext): ShapeImage {
  const relationship = file.relationship(part, child(element, 'vis:Rel')?.attributes['r:id']);
  const id = relationship && !relationship.external && PICTURE.has(relationship.type) ? media.add(relationship.target) : undefined;
  // An embedded object leads to the picture of it
  const isObject = relationship ? relationship.type !== 'image' : element.attributes['ForeignType'] === 'Object';
  const object = isObject && id !== undefined ? entryOf(media.media, id) : undefined;
  const picture = isObject ? object && (object.relationships?.find(({ type, external }) => type === 'image' && !external)?.target ?? previews.preview(object.data, element.attributes)) : id;
  return { ...(picture && { media: picture }), ...(isObject && id && { object: id }), ...(Object.keys(element.attributes).length > 0 && { attributes: element.attributes }) };
}
