// Reads Visio's drawings, templates and stencils of 2003 to 2010 as one XML file: everything is in one tree, the pictures and
// embedded files as base64. cells.ts reads the sheets; what is here is where they are and what belongs to what.
import { DocumentError, type DocumentProperties, type ReadOptions } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { fromBase64 } from '../../core/base64.ts';
import { Allowance } from '../../core/limits.ts';
import { child, decodePieces, elements, parseXml, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { isCfb } from '../../core/package/cfb.ts';
import { isZip } from '../../core/package/zip.ts';
import { withDocumentLanguage } from '../languages.ts';
import type { Contents, DrawingSettings, Master, ShapeImage, StyleSheet, VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { isTrue } from '../vsdx/cells.ts';
import { checkCopies } from '../vsdx/copies.ts';
import { SETTINGS, SHAPE_TYPES } from '../vsdx/names.ts';
import { numbers, readConnect } from '../vsdx/shared.ts';
import { withThumbnail } from '../vsdx/thumbnail.ts';
import { keep, localName, readSheet, type SheetReader } from './cells.ts';
import { commentsIn } from './comments.ts';
import { withoutInherited } from './inherited.ts';
import { keepProject } from './macros.ts';
import { PROPERTIES, type TextProperty } from './names.ts';
import { keepLists, linkedPages } from './parts.ts';
import { Pictures } from './pictures.ts';
import { readText } from './text.ts';

const known = (names: string): ReadonlySet<string> => new Set(names.split(' '));
const SHAPE = known('ID Type Name NameU UniqueID Master MasterShape Del Text ForeignData Shapes'), STYLE = known('ID Name NameU');
const PAGE = known('ID Name NameU Background BackPage PageSheet Shapes Connects'), MASTER = known('ID Name NameU UniqueID BaseID PageSheet Shapes Connects');
const TYPES = new Map<string, VisioShape['type']>([...Object.entries(SHAPE_TYPES).map(([type, name]) => [name as string, type as VisioShape['type']] as const)]);

function* partsOf(data: Uint8Array): Generator<Uint8Array> {
  const length = 65536;
  for (let at = 0; at < data.length; at += length) yield data.subarray(at, at + length);
}

export function read(data: Uint8Array, options: ReadOptions = {}): VisioDocument {
  const { onWarning: warn = () => {} } = options;
  const fonts = new Map<string, string>();
  const loadFonts = (root: XmlElement): boolean => {
    const names = child(root, 'vdx:FaceNames');
    if (!names) return false;
    for (const { attributes: { ID: id, Name: name } } of elements(names, 'vdx:FaceName')) if (id !== undefined && name) fonts.set(id, name);
    return true;
  };
  const reader: SheetReader = { fonts }, pictures = new Pictures();

  const readShape = (element: XmlElement, claim: (wanted: string | undefined) => string): VisioShape => {
    const { ID, Type: type, Name: name, NameU: universal, UniqueID: uniqueId, Master: master, MasterShape: masterShape, Del: deleted } = element.attributes;
    const id = claim(ID), text = child(element, 'vdx:Text'), foreign = child(element, 'vdx:ForeignData'), inner = child(element, 'vdx:Shapes'), image = foreign && readImage(foreign);
    return {
      id, type: TYPES.get(type ?? '') ?? (inner ? 'group' : 'shape'),
      ...(name !== undefined && { name }), ...(universal !== undefined && universal !== name && { universalName: universal }), ...(uniqueId !== undefined && { uniqueId }),
      ...(master !== undefined && { master }), ...(masterShape !== undefined && { masterShape }), ...(isTrue(deleted) && { deleted: true }),
      ...readSheet(element, reader, SHAPE),
      ...(text && { text: readText(text) }), ...(image && { image }), ...(inner && { shapes: elements(inner, 'vdx:Shape').map((one) => readShape(one, claim)) }),
    };
  };
  // Stencils repeat the full base64 text of large pictures. OLE objects can show a different preview on each shape.
  const encoded = new Map<string, string | Uint8Array>();
  const readImage = (element: XmlElement): ShapeImage => {
    const { attributes } = element, own = Object.keys(attributes).length ? { attributes } : {}, text = textContent(element);
    let file = encoded.get(text);
    if (file === undefined) {
      const bytes = fromBase64(text);
      file = isCfb(bytes) || (attributes['ForeignType'] === 'Object' && isZip(bytes)) ? bytes : pictures.picture(bytes);
      if (file === undefined) { warn({ message: 'A picture could not be read' }); return own; }
      encoded.set(text, file);
    }
    return typeof file === 'string' ? { media: file, ...own } : { ...pictures.object(file, attributes), ...own };
  };

  // Finish one page or stencil master before building the next XML tree.
  // Files with missing or late FaceNames use the ordinary whole-file path.
  const complete = new WeakMap<XmlElement, VisioShape[]>();
  const readShapes = (shapes: XmlElement | undefined): VisioShape[] => {
    const claim = numbers(idsIn(shapes), 1);
    return elements(shapes, 'vdx:Shape').map((one) => readShape(one, claim));
  };
  // Read very large files in blocks so the decoded XML need not fit in one
  // string. Detach labels in smaller files too, or a formula can keep it all.
  let early: boolean | undefined;
  const given = parseXml(data.length >= 64 * 1024 * 1024 ? decodePieces(partsOf(data)) : data, {
    allowance: new Allowance('elements', options), keepCount: true, ownStrings: data.length >= 524288,
    isPiece(name, parents) {
      if (name !== 'vdx:Shapes' || parents.length !== 3 || parents[0]!.name !== 'vdx:VisioDocument') return false;
      const root = parents[0]!, group = parents[1]!, owner = parents[2]!;
      if (!(group.name === 'vdx:Pages' && owner.name === 'vdx:Page' || group.name === 'vdx:Masters' && owner.name === 'vdx:Master')) return false;
      return group === child(root, group.name) && (early ??= loadFonts(root));
    },
    take(piece, parents) {
      const owner = parents[2]!;
      if (!complete.has(owner)) complete.set(owner, readShapes(piece));
    },
  }), root = given.name === 'vdx:VisioDocument' ? given : inNamespace(given);
  if (localName(root.name) !== 'VisioDocument') throw new DocumentError('damaged', 'There is no drawing in the file');
  const part = (name: string): XmlElement | undefined => child(root, `vdx:${name}`), list = (parent: string, name: string): readonly XmlElement[] => elements(part(parent), `vdx:${name}`);

  if (!early) loadFonts(root);
  const readContents = (element: XmlElement, id: string, names: ReadonlySet<string>): Contents => {
    const { Name: name, NameU: universal } = element.attributes, attributes: Record<string, string> = {}, connects = elements(child(element, 'vdx:Connects'), 'vdx:Connect').flatMap(readConnect);
    for (const [key, value] of Object.entries(element.attributes)) if (!names.has(key)) setEntry(attributes, key, value);
    const more = elements(element).filter((node) => !names.has(localName(node.name))).map(keep).join('');
    return {
      id, name: name ?? universal ?? `Page-${id}`, ...(universal !== undefined && universal !== (name ?? universal) && { universalName: universal }),
      sheet: readSheet(child(element, 'vdx:PageSheet'), reader), shapes: complete.get(element) ?? readShapes(child(element, 'vdx:Shapes')),
      ...(connects.length > 0 && { connects }), ...(Object.keys(attributes).length > 0 && { attributes }), ...(more && { extra: more }),
    };
  };

  const masterElements = list('Masters', 'Master'), claimMaster = numbers(masterElements.map(({ attributes: { ID } }) => ID), 0);
  const masters = masterElements.map((element): Master => {
    const { ID: wanted, UniqueID: uniqueId, BaseID: baseId } = element.attributes;
    return { ...readContents(element, claimMaster(wanted), MASTER), ...(uniqueId !== undefined && { uniqueId }), ...(baseId !== undefined && { baseId }) };
  });
  const pageElements = list('Pages', 'Page'), claimPage = numbers(pageElements.map(({ attributes: { ID } }) => ID), 0);
  const pages = pageElements.map((element): VisioPage => {
    const { ID: wanted, Background: background, BackPage: behind } = element.attributes;
    return { ...readContents(element, claimPage(wanted), PAGE), ...(isTrue(background) && { background: true }), ...(behind !== undefined && { behind }) };
  });

  const colors: Record<string, string> = {}, styles: StyleSheet[] = [], styleIds = new Set<string>();
  for (const { attributes: { IX: index, RGB: color } } of list('Colors', 'ColorEntry')) if (index !== undefined && color && /^#[\dA-Fa-f]{6}$/.test(color)) setEntry(colors, index, color.slice(1).toUpperCase());
  for (const element of list('StyleSheets', 'StyleSheet')) {
    const { ID: id, Name: name, NameU: universal } = element.attributes;
    if (id === undefined || styleIds.has(id)) continue;
    styleIds.add(id);
    styles.push({ id, name: name ?? universal ?? id, ...(universal !== undefined && name !== undefined && universal !== name && { universalName: universal }), ...readSheet(element, reader, STYLE) });
  }
  const settings = part('DocumentSettings'), sheet = part('DocumentSheet'), [properties, rest, thumbnail] = readProperties(part('DocumentProperties'));
  const project = part('VBProjectData'), macros = project && keepProject(fromBase64(textContent(project))), kept = keepLists(root, macros);
  if (project && !macros) warn({ message: 'The VBA project could not be read' });
  const extra = elements(root).filter((node) => !(node === project && macros) && !MODELED.has(localName(node.name))).map(keep).join('') + rest + elements(part('Masters')).filter(({ name }) => name === 'vdx:MasterShortcut').map(keep).join('');
  const { drawing, comments } = commentsIn({
    kind: 'visio', pages: linkedPages(root, pages), masters, styles, media: pictures.media, properties, ...(kept && { kept }),
    ...(sheet && { sheet: readSheet(sheet, reader, STYLE) }), ...(Object.keys(colors).length > 0 && { colors }), ...(settings && { settings: readSettings(settings) }), ...(extra && { extra }),
  });
  checkCopies(drawing);
  const result = withDocumentLanguage(withoutInherited({ ...drawing, ...(comments.length > 0 && { comments }) }));
  return withThumbnail(result, thumbnail);
}

const MODELED = known('DocumentProperties DocumentSettings Colors FaceNames StyleSheets DocumentSheet Masters Pages Windows DataConnections DataRecordSets Validation SolutionXML');

// Some programs forget to say what the names mean.
const inNamespace = (element: XmlElement): XmlElement => ({
  ...element, name: element.name.includes(':') ? element.name : `vdx:${element.name}`, children: element.children.map((node) => (typeof node === 'object' && 'name' in node ? inNamespace(node) : node)),
});

function idsIn(shapes: XmlElement | undefined): (string | undefined)[] {
  const ids: (string | undefined)[] = [], open = [shapes];
  for (let list = open.pop(); list; list = open.pop()) {
    for (const shape of elements(list, 'vdx:Shape')) {
      ids.push(shape.attributes['ID']);
      const inner = child(shape, 'vdx:Shapes');
      if (inner) open.push(inner);
    }
  }
  return ids;
}

function readSettings(element: XmlElement): DrawingSettings {
  const settings: { -readonly [K in keyof DrawingSettings]: DrawingSettings[K] } = {}, extra = elements(element).map(keep).join('');
  for (const [key, name] of Object.entries(SETTINGS)) {
    const value = element.attributes[name];
    if (value !== undefined) settings[key as keyof typeof SETTINGS] = value;
  }
  if (extra) settings.extra = extra;
  return settings;
}

// ---- properties of the document ----

function readProperties(element: XmlElement | undefined): [DocumentProperties, string, Uint8Array | undefined] {
  let thumbnail: Uint8Array | undefined;
  const properties: Partial<Record<TextProperty, string>> = {}, custom: Record<string, string | number | boolean> = {}, rest: XmlElement[] = [];
  for (const node of elements(element)) {
    const name = localName(node.name), key = entryOf(PROPERTIES, name), text = textContent(node).trim();
    if (key) { if (text) properties[key] = text; }
    else if (name === 'CustomProps') {
      for (const one of elements(node)) {
        const { Name: label, PropType: type } = one.attributes, value = textContent(one);
        if (label) setEntry(custom, label, type === 'Number' && Number.isFinite(Number(value)) ? Number(value) : type === 'Boolean' ? isTrue(value) || value === '-1' : value);
      }
    } else if (name === 'PreviewPicture') thumbnail = fromBase64(text);
    else rest.push(node);
  }
  return [{ ...properties, ...(Object.keys(custom).length > 0 && { custom }) }, rest.length ? serialize(xml('vdx:DocumentProperties', null, rest)) : '', thumbnail];
}
