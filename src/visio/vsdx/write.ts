// Writes Visio's files since 2013. What a shape says goes into the file as it is, so everything in it that was not touched
// comes out as it went in.
import type { Warning } from '../../core/document/document.ts';
import { restore, separateKeptParts, writeKeptParts } from '../../core/document/kept.ts';
import { writeProperties } from '../../core/document/ooxml-properties.ts';
import { MediaWriter } from '../../core/drawing/ooxml/context.ts';
import { isCfb } from '../../core/package/cfb.ts';
import { Package } from '../../core/package/opc.ts';
import { elements, parseXml, writeXml, xml, type XmlElement } from '../../core/package/xml.ts';
import { withDocumentLanguage } from '../languages.ts';
import type { Contents, DrawingSettings, ShapeImage, Sheet, VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { sheetAttributes, sheetContent } from './cells.ts';
import { COMMENTS_PART, writeComments } from './comments.ts';
import { DOCUMENT_ORDER, DOCUMENT_PART, relationshipOf, SETTINGS, SHAPE_TYPES, SHORTCUT, THEME_TYPE, typeOf } from './names.ts';
import { writeConnect } from './shared.ts';
import { writeText } from './text.ts';
import { UpdateIndex, withUpdates } from './triggers.ts';
import { defaultWindows, WINDOWS } from './windows.ts';

export interface WriteSettings {
  readonly type: string;                   // of the main part: a drawing, a template, a stencil
  readonly macros: boolean;                // whether the format may have any
  readonly onWarning?: ((warning: Warning) => void) | undefined;
}

const PAGES = '/visio/pages/pages.xml', MASTERS = '/visio/masters/masters.xml';
// Kept parts that were out of the way of these before stay where they are.
const RESERVED = /^\/visio\/(document\.xml|comments\.xml|(pages|masters|theme)\/(?!kept\d+-)[^/]+)$/i;

const OLDER = /^(?:vdx|vx|v14):/;            // what a file of before 2013 had, and these do not

// ForeignType is required even on pictures created in memory. Keep any explicit type the author supplied.
function imageAttributes(image: ShapeImage, media: MediaWriter): Readonly<Record<string, string>> {
  if (image.attributes?.['ForeignType']) return image.attributes;
  const object = image.object !== undefined && media.get(image.object);
  const type = image.media !== undefined && !object ? media.get(image.media)?.type ?? '' : '';
  const foreign = /^image\/(x-)?emf$/i.test(type) ? 'EnhMetaFile' : /^image\/(x-)?wmf$/i.test(type) ? 'MetaFile'
    : /^image\/(bmp|jpe?g|png|gif|tiff?)$/i.test(type) ? 'Bitmap' : type === 'application/inkml+xml' ? 'Ink' : 'Object';
  return { ...image.attributes, ForeignType: foreign };
}

export function write(given: VisioDocument, { type, macros, onWarning }: WriteSettings): Promise<Uint8Array<ArrayBuffer>> {
  const drawing = withDocumentLanguage(given), file = new Package(), { pages, masters, styles, themeParts = [], sheet, colors, settings } = drawing;
  const { parts, place: placed } = separateKeptParts(drawing.kept?.format === 'vsdx' ? drawing.kept.parts : {}, (part) => RESERVED.test(part));
  const place = (part: string): string | undefined => (part === 'officeDocument' ? DOCUMENT_PART : placed(part));
  const allowed = Object.fromEntries(Object.entries(parts).filter(([, part]) => macros || !/vbaProject|vbaData/.test(part.type)));
  if (Object.keys(allowed).length < Object.keys(parts).length) onWarning?.({ message: 'Macros are left out: this format may not have any' });
  writeKeptParts(allowed, file, place, (part) => (part === DOCUMENT_PART ? part : place(part)));
  const media = new MediaWriter(file, drawing.media, '/visio');

  const updates = new UpdateIndex(drawing);
  const kept = (text: string | undefined, part: string): XmlElement[] => {
    const restored = text && restore(text, file, part, place);
    return restored ? elements(parseXml(`<kept>${restored}</kept>`)).filter(({ name }) => !OLDER.test(name)) : [];
  };
  const set = (part: string, name: string, root: XmlElement): void => file.set(part, typeOf(name), writeXml({ ...root, attributes: { ...root.attributes, 'xml:space': 'preserve' } }, { prefix: 'vis' }));
  const sheetElement = (name: string, one: Sheet, part: string, own: Record<string, string | undefined> = {}, page?: Contents): XmlElement => {
    const content = sheetContent(one, updates), needed = page ? updates.forPage(page) : name === 'vis:DocumentSheet' ? updates.document : undefined;
    return xml(name, { ...own, ...sheetAttributes(one) }, content, withUpdates(kept(one.extra, part), updates.pages, needed));
  };

  // ---- pages and masters ----

  const writeShape = (shape: VisioShape, part: string): XmlElement => {
    const { id, name, universalName, uniqueId, master, masterShape, deleted, text, image, shapes } = shape;
    const more = kept(shape.extra, part), relation = image && relateImage(shape, part);
    if (image && relation === undefined) onWarning?.({ message: `Shape ${id} has no picture to embed`, where: part });
    return xml('vis:Shape', {
      ID: id, Type: SHAPE_TYPES[shape.type], NameU: universalName ?? name, Name: name, UniqueID: uniqueId, Master: master, MasterShape: masterShape, Del: deleted, ...sheetAttributes(shape),
    }, sheetContent(shape, updates), more.filter((element) => element.name === 'vis:Trigger'), text && writeText(text), more.filter((element) => element.name !== 'vis:Trigger'),
    image && relation !== undefined && xml('vis:ForeignData', imageAttributes(image, media), xml('vis:Rel', { 'r:id': relation })),
    shapes && xml('vis:Shapes', null, shapes.map((one) => writeShape(one, part))));
  };
  // The preview relationship belongs to the object part. A copy shown as an icon can use a
  // different picture, so share a part only among copies with the same presentation.
  const presentations = new Map<string, Map<string | undefined, string>>();
  const relateImage = ({ image = {} }: VisioShape, part: string): string | undefined => {
    const id = image.object, object = id === undefined ? undefined : media.get(id);
    if (!object || id === undefined) {
      const target = image.media === undefined ? undefined : media.add(image.media);
      return target && file.relate(part, 'image', target);
    }
    const shown = image.media === undefined ? undefined : media.add(image.media);
    let copies = presentations.get(id);
    if (!copies) presentations.set(id, copies = new Map());
    let target = copies.get(shown);
    if (target === undefined) {
      target = copies.size ? media.own(id) : media.add(id);
      if (target === undefined) return undefined;
      copies.set(shown, target);
      if (shown !== undefined) {
        const previous = file.relationships(target).find(({ type, external }) => type === 'image' && !external);
        if (previous?.target !== shown) {
          if (previous) file.unrelate(target, previous.id);
          file.relate(target, 'image', shown, previous ? { id: previous.id } : {});
        }
      }
    }
    if (object.type === 'application/vnd.ms-office.activeX') return file.relate(part, 'activeXControlBinary', target, { uri: 'http://schemas.microsoft.com/office/2006/relationships/activeXControlBinary' });
    // Binary Word and Excel objects can have their original media type instead of the generic oleObject type.
    return file.relate(part, isCfb(object.data) || /oleObject|octet-stream/.test(object.type) ? 'oleObject' : 'package', target);
  };

  const writeList = (list: readonly Contents[], one: 'page' | 'master', part: string, own: (contents: Contents) => Record<string, string | boolean | undefined>, more: XmlElement[] = []): void => {
    if (!list.length && !more.length) return;
    const name = one === 'page' ? 'vis:Page' : 'vis:Master', masterParts = new Map(masters.map(({ id }, index) => [id, `/visio/masters/master${index + 1}.xml`]));
    set(part, `${one}s`, xml(`${name}s`, null, list.map((contents, index) => {
      const target = `/visio/${one}s/${one}${index + 1}.xml`, { id, universalName, shapes, connects = [] } = contents;
      if (one === 'page') for (const master of mastersOf(shapes)) if (masterParts.has(master)) file.relate(target, 'master', masterParts.get(master)!, { uri: relationshipOf('master') });
      set(target, one, xml(`${name}Contents`, null,
        shapes.length > 0 && xml('vis:Shapes', null, shapes.map((shape) => writeShape(shape, target))),
        connects.length > 0 && xml('vis:Connects', null, connects.map((one) => writeConnect(one))),
        kept(contents.contentExtra, target)));
      return xml(name, { ID: id, NameU: universalName ?? contents.name, Name: contents.name, ...own(contents), ...contents.attributes },
        sheetElement('vis:PageSheet', contents.sheet, part, {}, one === 'page' ? contents : undefined), kept(contents.extra, part), xml('vis:Rel', { 'r:id': file.relate(part, one, target, { uri: relationshipOf(one) }) }));
    }), more));
    file.relate(DOCUMENT_PART, `${one}s`, part, { uri: relationshipOf(`${one}s`) });
  };
  const more = kept(drawing.extra, DOCUMENT_PART);
  writeList(masters, 'master', MASTERS, (contents) => {
    const { uniqueId, baseId } = contents as VisioDocument['masters'][number];
    return { UniqueID: uniqueId, BaseID: baseId };
  }, more.filter(({ name }) => name === SHORTCUT));
  writeList(pages, 'page', PAGES, (contents) => {
    const { background, behind } = contents as VisioPage;
    return { Background: background, BackPage: behind };
  });

  // ---- the document ----

  if (!file.related(DOCUMENT_PART, 'windows')) {
    if (!file.has(WINDOWS)) file.set(WINDOWS, typeOf('windows'), defaultWindows(pages, settings?.topPage));
    file.relate(DOCUMENT_PART, 'windows', WINDOWS, { uri: relationshipOf('windows') });
  }
  for (const { id, xml: text } of themeParts) {
    const part = `/visio/theme/${id}.xml`;
    file.set(part, THEME_TYPE, text);
    file.relate(DOCUMENT_PART, 'theme', part);
  }
  writeComments(drawing, file, set, (text) => kept(text, COMMENTS_PART));
  const own = [
    settings && writeSettings(settings, kept(settings.extra, DOCUMENT_PART)),
    colors && xml('vis:Colors', null, Object.entries(colors).map(([index, color]) => xml('vis:ColorEntry', { IX: index, RGB: `#${color}` }))),
    styles.length > 0 && xml('vis:StyleSheets', null, styles.map((style) => sheetElement('vis:StyleSheet', style, DOCUMENT_PART, { ID: style.id, NameU: style.universalName ?? style.name, Name: style.name }))),
    (sheet || updates.document.size > 0) && sheetElement('vis:DocumentSheet', sheet ?? { cells: {}, sections: {} }, DOCUMENT_PART),
  ].filter((element) => typeof element === 'object');
  const rank = ({ name }: XmlElement): number => { const at = DOCUMENT_ORDER.findIndex((one) => one === name); return at < 0 ? DOCUMENT_ORDER.length : at; };
  const root = xml('vis:VisioDocument', null, [...own, ...more.filter(({ name }) => name !== SHORTCUT)].sort((a, b) => rank(a) - rank(b)));
  file.set(DOCUMENT_PART, type, writeXml({ ...root, attributes: { 'xml:space': 'preserve' } }, { prefix: 'vis' }));
  file.relate('', 'document', DOCUMENT_PART, { uri: relationshipOf('document') });
  writeProperties(file, drawing.properties);
  return file.writeAside();
}

const writeSettings = (settings: DrawingSettings, more: XmlElement[]): XmlElement =>
  xml('vis:DocumentSettings', Object.fromEntries(Object.entries(SETTINGS).map(([key, name]) => [name, settings[key as keyof typeof SETTINGS]])), more);

// Every page names the masters that its shapes are copies of.
function mastersOf(shapes: readonly VisioShape[], into = new Set<string>()): ReadonlySet<string> {
  for (const { master, shapes: inner } of shapes) {
    if (master !== undefined) into.add(master);
    if (inner) mastersOf(inner, into);
  }
  return into;
}
