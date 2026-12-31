// Writes Visio's drawings of 2003 to 2010 as one XML file. Visio reads files that do not say everything: what is missing comes
// from the master and the styles, as in the model.
import type { DocumentProperties, Media, WriteOptions } from '../../core/document/document.ts';
import { toBase64 } from '../../core/base64.ts';
import { entryOf } from '../../core/entries.ts';
import { isBmp } from '../../core/image/dib-header.ts';
import { sniff } from '../../core/image/sniff.ts';
import { child, elements, fragmentWithin, isElement, parseXml, writeXmlPieces, xml, type XmlElement } from '../../core/package/xml.ts';
import { withDocumentLanguage } from '../languages.ts';
import type { Contents, DrawingComment, DrawingSettings, Master, Section, Sheet, VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { drawingColor } from '../resolve/colors.ts';
import { displayedPicture } from '../resolve/pictures.ts';
import { initialsOf } from '../vsdx/comments.ts';
import { SETTINGS, SHAPE_TYPES } from '../vsdx/names.ts';
import { writeConnect } from '../vsdx/shared.ts';
import { previewPicture } from '../vsdx/thumbnail.ts';
import { writeGroups, writeSections, type SheetWriter } from './cells.ts';
import { projectOf } from './macros.ts';
import { isShared, PROPERTIES } from './names.ts';
import { inlineLists } from './parts.ts';
import { aspectOf, CONTROL, metafileData, withoutFileHeader, withPreview } from './pictures.ts';
import { plainer } from './plain.ts';
import { writeText } from './text.ts';

const VERSION = '14.0', COLORS = 24;       // that every drawing has
// The attributes that are kept and written again, for later versions have others.
const ATTRIBUTES: ReadonlySet<string> = new Set('UniqueID ViewScale ViewCenterX ViewCenterY ReviewerID AssociatedPage MatchByName IconSize PatternFlags Prompt Hidden IconUpdate AlignName'.split(' '));
const attributesOf = ({ attributes = {} }: Sheet | Contents) => Object.fromEntries(Object.entries(attributes).filter(([key]) => ATTRIBUTES.has(key)));

// What stands after the pages, in this order.
const LAST = ['Windows', 'EventList', 'HeaderFooter', 'VBProjectData', 'EmailRoutingData', 'SolutionXML', 'DataConnections', 'DataRecordSets'];

export function write(given: VisioDocument, { onWarning }: WriteOptions = {}): Uint8Array<ArrayBuffer> {
  const warn = (message: string): void => onWarning?.({ message }), drawing = withComments(plainer(withDocumentLanguage(given), warn)), { pages, masters, styles, sheet, settings, media } = drawing;
  const lists = inlineLists(drawing, warn), recordsets = lists.some(({ name }) => name === 'vx:DataRecordSets');
  const fonts = new Map<string, number>(), writer: SheetWriter = { recordsets, font: (name) => fonts.get(name) ?? fonts.set(name, fonts.size + 1).get(name)! };

  const sheetOf = (name: string, one: Sheet, own: Readonly<Record<string, string | number | undefined>> = {}, ...more: (XmlElement | undefined)[]): XmlElement => xml(name, {
    ...own, ...attributesOf(one), LineStyle: one.lineStyle, FillStyle: one.fillStyle, TextStyle: one.textStyle,
  }, writeGroups(one.cells, writer), writeSections(one.sections, writer), kept(one.extra), more);

  const encoded: Encoded = { pictures: new Map(), objects: new Map() };
  const shapeOf = (shape: VisioShape): XmlElement => {
    const { id, name, universalName, uniqueId, master, masterShape, deleted, text, image, shapes } = shape, picture = image && pictureOf(shape, media, encoded, warn);
    return sheetOf('vdx:Shape', shape, {
      ID: id, NameU: universalName ?? name, Name: name, Type: SHAPE_TYPES[shape.type], UniqueID: uniqueId, Master: master, MasterShape: masterShape, Del: deleted && 1,
    }, text && writeText(text), picture, shapes && xml('vdx:Shapes', null, shapes.map(shapeOf)));
  };
  const contentsOf = (name: string, contents: Contents, own: Readonly<Record<string, string | number | undefined>>): XmlElement => {
    const { id, universalName, sheet: page, shapes, connects = [], extra } = contents;
    return xml(name, { ID: id, NameU: universalName ?? contents.name, Name: contents.name, ...own, ...attributesOf(contents) }, sheetOf('vdx:PageSheet', page), shapes.length > 0 && xml('vdx:Shapes', null, shapes.map((shape) => fragmentWithin('vdx', shapeOf(shape)))),
      kept(extra), connects.length > 0 && xml('vdx:Connects', null, connects.map((one) => writeConnect(one, 'vdx:Connect'))));
  };

  const more = kept(drawing.extra), named = (name: string): XmlElement[] => more.filter((one) => one.name === `vdx:${name}`), rank = ({ name }: XmlElement): number => LAST.indexOf(name.replace(/^\w+:/, ''));
  more.push(...lists);
  const project = projectOf(drawing);
  if (project && !named('VBProjectData').length) more.push(xml('vdx:VBProjectData', null, toBase64(project)));
  const shortcuts = named('MasterShortcut'), known = [...shortcuts, ...named('DocumentProperties'), ...named('PrintSetup'), ...named('Fonts')];
  const content = [
    styles.length > 0 && xml('vdx:StyleSheets', null, styles.map((style) => sheetOf('vdx:StyleSheet', style, { ID: style.id, NameU: style.universalName ?? style.name, Name: style.name }))),
    sheet && sheetOf('vdx:DocumentSheet', sheet, { NameU: 'TheDoc', Name: 'TheDoc' }),
    (masters.length > 0 || shortcuts.length > 0) && xml('vdx:Masters', null, masters.map((master: Master) => contentsOf('vdx:Master', master, { UniqueID: master.uniqueId, BaseID: master.baseId })), shortcuts),
    xml('vdx:Pages', null, pages.map((page: VisioPage) => contentsOf('vdx:Page', page, { Background: page.background && 1, BackPage: page.behind }))),
  ];
  const root = xml('vdx:VisioDocument', { version: VERSION, 'xml:space': 'preserve' },
    writeProperties(drawing.properties, named('DocumentProperties')[0], previewPicture(drawing)), settings && writeSettings(settings), writeColors(drawing), named('PrintSetup'), named('Fonts'),
    xml('vdx:FaceNames', null, [...fonts].map(([name, id]) => xml('vdx:FaceName', { ID: id, Name: name }))), content,
    more.filter((one) => !known.includes(one)).sort((a, b) => (rank(a) < 0 ? LAST.length : rank(a)) - (rank(b) < 0 ? LAST.length : rank(b))));
  return asBytes(writeXmlPieces(root, { prefix: 'vdx' }));
}

// VDX repeats pictures as text on every shape. Count the extra UTF-8
// bytes in runs of non-ASCII characters and write straight into the result.
// Each piece contains complete XML tokens, never half of a surrogate pair.
function asBytes(pieces: readonly string[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  let size = 0;
  for (const part of pieces) size += part.length;
  if (size < 524288) return encoder.encode(pieces.join(''));
  const wide = /[^\x00-\x7f]+/g;
  for (const part of pieces) {
    let block: RegExpExecArray | null;
    while ((block = wide.exec(part))) {
      for (const character of block[0]) size += character.charCodeAt(0) < 0x800 ? 1 : 2;
    }
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of pieces) at += encoder.encodeInto(part, out.subarray(at)).written;
  return out;
}

// XML that was kept, if it is of these formats or the same in all.
function kept(text: string | undefined): XmlElement[] {
  if (!text) return [];
  return elements(parseXml(`<kept>${text}</kept>`)).flatMap((element) => {
    if (element.name.startsWith('vis:')) return isShared(element.name.slice(4)) ? [renamed(element)] : [];
    return element.name.startsWith('r:') ? [] : [element];
  });
}
const renamed = (element: XmlElement): XmlElement => ({ ...element, name: element.name.replace('vis:', 'vdx:'), children: element.children.map((node) => (isElement(node) ? renamed(node) : node)) });

const writeSettings = (settings: DrawingSettings): XmlElement =>
  xml('vdx:DocumentSettings', Object.fromEntries(Object.entries(SETTINGS).map(([key, name]) => [name, settings[key as keyof typeof SETTINGS]])), kept(settings.extra));

const writeColors = (drawing: VisioDocument): XmlElement => {
  const count = Object.keys(drawing.colors ?? {}).map(Number).reduce((most, index) => (index < 1e4 ? Math.max(most, index + 1) : most), COLORS);
  return xml('vdx:Colors', null, Array.from({ length: count }, (_, i) => xml('vdx:ColorEntry', { IX: i, RGB: drawingColor(drawing, i) })));
};

// Times without a zone, as Visio writes them.
const timeOf = (date: string): string => date.replace(/(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?$/, '');

function writeProperties(properties: DocumentProperties, more: XmlElement | undefined, thumbnail: Uint8Array | undefined): XmlElement | false {
  const own = Object.entries(PROPERTIES).flatMap(([name, key]) => { const value = properties[key]; return value ? [xml(`vdx:${name}`, null, name.startsWith('Time') ? timeOf(value) : value)] : []; });
  const custom = Object.entries(properties.custom ?? {}).map(([name, value]) => xml('vdx:CustomProp', { Name: name, PropType: typeof value === 'number' ? 'Number' : typeof value === 'boolean' ? 'Boolean' : 'String' }, String(typeof value === 'boolean' ? Number(value) : value)));
  const all = [...own, ...(custom.length ? [xml('vdx:CustomProps', null, custom)] : []), ...elements(more)];
  if (thumbnail) all.push(xml('vdx:PreviewPicture', { Size: thumbnail.length }, toBase64(thumbnail)));
  return all.length > 0 && xml('vdx:DocumentProperties', null, all);
}

// ---- pictures ----

const COMPRESSIONS: Readonly<Record<string, string>> = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/gif': 'GIF', 'image/tiff': 'TIFF' };

// VDX repeats the data on every shape. An object can have different pictures and show either its contents or its icon.
interface Encoded {
  readonly pictures: Map<Media, { readonly attributes: Readonly<Record<string, string>>; readonly text: string }>;
  readonly objects: Map<Media, Map<string, string>>;
}

function pictureOf({ image = {} }: VisioShape, media: Readonly<Record<string, Media>>, encoded: Encoded, warn: (message: string) => void): XmlElement | undefined {
  const { ForeignType: _, CompressionType: __, ...attributes } = image.attributes ?? {}, object = image.object === undefined ? undefined : entryOf(media, image.object);
  const id = displayedPicture(media, image.media), picture = id === undefined ? undefined : entryOf(media, id);
  if (object) {
    let copies = encoded.objects.get(object);
    if (!copies) encoded.objects.set(object, copies = new Map());
    const key = picture ? `${aspectOf(attributes)}:${id}` : '';
    let text = copies.get(key);
    if (text === undefined) copies.set(key, text = toBase64(withPreview(object, picture?.data, attributes)));
    // VDX requires ObjectType on objects. 0x8000 is OLE2, with 0x400 for controls or 0x200 for embedded data.
    const ObjectType = attributes['ObjectType'] || (object.type === CONTROL ? '33792' : '33280');
    return xml('vdx:ForeignData', { ForeignType: 'Object', ...attributes, ObjectType }, { raw: text, prefixes: [], qualified: false });
  }
  if (!picture) return undefined;
  let saved = encoded.pictures.get(picture);
  if (!saved) {
    const { data } = picture, type = sniff(data)?.type ?? picture.type, compression = entryOf(COMPRESSIONS, type);
    if (type === 'image/x-emf') saved = { attributes: { ForeignType: 'EnhMetaFile' }, text: toBase64(data) };
    else if (type === 'image/x-wmf') saved = { attributes: { ForeignType: 'MetaFile' }, text: toBase64(metafileData(data)) };
    // A bitmap without a compression type is an uncompressed DIB. DIB itself is not a compression type.
    else if (type === 'image/bmp') saved = { attributes: { ForeignType: 'Bitmap' }, text: toBase64(isBmp(data) ? withoutFileHeader(data) : data) };
    else if (compression) saved = { attributes: { ForeignType: 'Bitmap', CompressionType: compression }, text: toBase64(data) };
    else { warn(`Visio had no pictures of the type ${type} before 2013: one is left out`); return undefined; }
    encoded.pictures.set(picture, saved);
  }
  return xml('vdx:ForeignData', { ...saved.attributes, ...attributes }, { raw: saved.text, prefixes: [], qualified: false });
}

// ---- comments ----

// In rows of the sheets, see read.ts. Those about a shape stand where it is, and say no more that they are about it.
function withComments(drawing: VisioDocument): VisioDocument {
  const { comments = [], sheet = { cells: {}, sections: {} } } = drawing;
  if (!comments.length) return drawing;
  const people = new Map<string, { name: string; initials: string; id: number; count: number }>();
  const byPage = new Map<string, { comment: DrawingComment; reviewer: number; index: number }[]>();
  for (const comment of comments) {
    const { author: name, initials = initialsOf(name), page } = comment, key = JSON.stringify([name, initials]);
    let person = people.get(key), list = byPage.get(page);
    if (!person) people.set(key, person = { name, initials, id: people.size + 1, count: 0 });
    if (!list) byPage.set(page, list = []);
    list.push({ comment, reviewer: person.id, index: ++person.count });
  }
  const reviewers: Section = { rows: Object.fromEntries([...people.values()].map(({ name, initials, id, count }, i) => [String(i), { cells: {
    Name: { value: name, unit: 'STR' }, Initials: { value: initials, unit: 'STR' }, Color: { value: i % COLORS }, ReviewerID: { value: id }, CurrentIndex: { value: count },
  } }])) };
  const sectionFor = (page: VisioPage): Section | undefined => {
    const own = byPage.get(page.id);
    if (!own) return undefined;
    const positions = new Map(page.shapes.map(({ id, cells }) => [id, cells]));
    return { rows: Object.fromEntries(own.map(({ comment, reviewer, index }, i) => {
      const [x, y] = placeOfComment(comment, page.sheet, positions);
      return [String(i), { cells: {
        X: { value: x }, Y: { value: y }, ReviewerID: { value: reviewer }, MarkerIndex: { value: index }, ...(comment.date && { Date: { value: timeOf(comment.date), unit: 'DATE' } }), Comment: { value: comment.text, unit: 'STR' }, LangID: { value: 'en-US' },
      } }];
    })) };
  };
  return {
    ...drawing, sheet: { ...sheet, sections: { ...sheet.sections, Reviewer: reviewers } },
    pages: drawing.pages.map((page) => { const section = sectionFor(page); return section ? { ...page, sheet: { ...page.sheet, sections: { ...page.sheet.sections, Annotation: section } } } : page; }),
  };
}

function placeOfComment({ shape, extra }: DrawingComment, sheet: Sheet, positions: ReadonlyMap<string, Sheet['cells']>): readonly [number, number] {
  const said = extra?.startsWith('<vdx:Annotation') ? parseXml(extra) : undefined, known = (name: string): number => Number(child(said, `vdx:${name}`)?.children[0] ?? Number.NaN);
  if (Number.isFinite(known('X')) && Number.isFinite(known('Y'))) return [known('X'), known('Y')];
  const about = shape === undefined ? undefined : positions.get(shape), at = (cells: Sheet['cells'] | undefined, name: string): number => Number(entryOf(cells, name)?.value ?? 0);
  return about ? [at(about, 'PinX'), at(about, 'PinY')] : [0.25, at(sheet.cells, 'PageHeight') - 0.25];
}

