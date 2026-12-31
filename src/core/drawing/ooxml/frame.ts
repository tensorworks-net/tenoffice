// What stands in a graphic frame (*:graphicFrame, or the a:graphic of a Word document): a table, a chart, a diagram, an
// embedded object, or something that is only kept.
import { entryOf } from '../../entries.ts';
import type { ChartFrame, DiagramFrame, Drawing, Frame, ObjectFrame, TableFrame } from '../model.ts';
import { attribute, child, decodeXml, elements, isElement, parseXml, xml, type XmlElement } from '../../package/xml.ts';
import { parseLength } from '../../units.ts';
import { forPart, readTarget, relateMedia, relateUrl, type ReadContext, type WriteContext } from './context.ts';
import { isControl } from './controls.ts';
import { digestOfShapes, drawnFrom, isEdited } from '../diagram-shapes.ts';
import { NO_FRAME } from '../geometry/transform.ts';
import type { DrawnDiagram } from '../diagram/write.ts';
import { dataOf, modelData, openDiagram, readContent } from './diagram-data.ts';
import { readDrawn } from './diagram-drawing.ts';
import { withFormulaPoints, withFormulaShapes } from './diagram-text.ts';
import { readDrawings, writeDrawing, writeProperties, type Vocabulary } from './drawing.ts';
import { leftover } from './extra.ts';
import { readImageFill, writeImageFill } from './fill.ts';
import { readFrame, writeFrame } from './geometry.ts';
import { ShapeIds } from './ids.ts';
import { readBackdrop, readLook, writeLook } from './look.ts';
import { inner, readProperties } from './properties.ts';
import { readTable, writeTable } from './table.ts';
import { bool, defined, localName, toLength, unlessEmpty } from './values.ts';

export type FrameDrawing = TableFrame | ChartFrame | DiagramFrame | ObjectFrame;
type Common = ReturnType<typeof readProperties> & { readonly frame?: Frame; readonly extra?: string };

const MS = 'http://schemas.microsoft.com/office/', DRAWINGML = 'http://schemas.openxmlformats.org/drawingml/2006/';

export function readFrameDrawing(element: XmlElement, context: ReadContext, outer?: XmlElement): FrameDrawing | Drawing | undefined {
  const graphic = child(element, 'a:graphic');
  const common = defined<Common>({ ...readProperties(element, context, outer), frame: readFrame(inner(element, 'xfrm')) });
  const read = graphic && readGraphicData(graphic, common, context);
  // The frame can still be a target of animations and have a fallback, even if its chart is missing.
  if (read === null) return { ...common, type: 'object' };
  const known = read && !(read.type === 'object' && read.extra !== undefined);
  const extra = leftover(element, context, known || !graphic ? [] : [graphic]);
  const { extra: _, ...drawing } = read ?? { type: 'object' as const, ...common };
  return extra ? { ...drawing, extra } : drawing;
}

// An object whose `extra` is there is one that this library knows nothing of.
// null means a lost part. Unlike an unrecognized graphic, it cannot be kept as XML.
export function readGraphicData(graphic: XmlElement, common: Common, context: ReadContext): Drawing | undefined | null {
  const content = [...elements(child(graphic, 'a:graphicData'))].map((node) => (node.name === 'mc:AlternateContent' ? alternative(node) : node)).find((node) => node !== undefined);
  if (!content) return undefined;
  switch (localName(content)) {
    case 'tbl': return { ...common, type: 'table', table: readTable(content, context) };
    case 'chart': {
      const found = context.package.relationship(context.source, attribute(content, 'r:id'));
      if (!found || (!found.external && !context.package.has(found.target))) return null;
      const chart = found.external ? undefined : context.charts?.readChart(found.target, context);
      return chart ? { ...common, type: 'chart', chart } : undefined;
    }
    case 'relIds': {
      const diagram: DiagramFrame = { ...common, type: 'diagram', ...readDiagram(content, common.id, context) };
      return { ...diagram, drawn: { ...drawnFrom(diagram), ...(diagram.shapes?.length && { shapes: digestOfShapes(diagram.shapes) }) } };
    }
    case 'oleObj': return { ...common, type: 'object', ...readObject(content, context) };
    case 'lockedCanvas': {
      const [group] = readDrawings({ name: 'x', attributes: {}, children: [content] }, context);
      return group && ({ ...group, ...common, frame: common.frame ?? group.frame } as Drawing);
    }
    default: return { ...common, type: 'object', extra: '' };
  }
}

// Old embedded objects offer their picture as VML first, and as DrawingML in the fallback.
function alternative(element: XmlElement): XmlElement | undefined {
  const [first] = elements(child(element, 'mc:Fallback') ?? child(element, 'mc:Choice'));
  return first;
}

export function writeFrameDrawing(drawing: FrameDrawing, words: Vocabulary, context: WriteContext): XmlElement {
  // A diagram without its data is no more than its shapes; an object without data, or a control anywhere but on a slide
  // (see `writeControls`), no more than its picture. What was kept of an object of another format is not DrawingML.
  if (drawing.type === 'diagram' && !drawing.parts.data) {
    const { shapes: children = [], parts: _, drawn: __, content: ___, background, ...rest } = drawing;
    const box = { ...(rest.frame ?? NO_FRAME), x: 0, y: 0 };
    return writeDrawing({ ...rest, type: 'group', inner: box, children, ...(background && { background }) }, words, context);
  }
  if (drawing.type === 'object' && (isControl(drawing) || ((drawing.data ?? drawing.url) === undefined && !drawing.extra?.includes('<a:graphic')))) {
    const { image = { type: 'image' }, icon: _, extra: __, ...rest } = drawing;
    return writeDrawing({ ...rest, type: 'picture', image }, words, context);
  }
  const prefix = words === 'wps' ? 'wpg' : words;
  const properties = words === 'wps'
    ? [xml('wpg:cNvPr', { id: context.ids?.write(drawing.id) ?? drawing.id, name: drawing.name ?? '' }), xml('wpg:cNvFrPr')]
    : [writeProperties('frame', drawing, words, context)];
  const [uri, content] = writeGraphicData(drawing, words, context);
  return xml(`${prefix}:graphicFrame`, words === 'xdr' ? { macro: '' } : null, properties, writeFrame(drawing.frame ?? NO_FRAME, `${prefix}:xfrm`),
    content && xml('a:graphic', null, xml('a:graphicData', { uri }, content)));
}

function writeGraphicData(drawing: FrameDrawing, words: Vocabulary, context: WriteContext): readonly [uri: string, content: XmlElement | undefined] {
  switch (drawing.type) {
    case 'table': return [`${DRAWINGML}table`, writeTable(drawing.table, context)];
    case 'chart': {
      const { charts } = context, root = context.source.split('/')[1] ?? 'ppt';
      if (!charts) throw new Error('A context without `charts` cannot write one');
      const id = charts.writeChart(drawing.chart, `/${root}/charts`, context);
      return charts.isExtended(drawing.chart) ? [`${MS}drawing/2014/chartex`, xml('cx:chart', { 'r:id': id })] : [`${DRAWINGML}chart`, xml('c:chart', { 'r:id': id })];
    }
    case 'diagram': return [`${DRAWINGML}diagram`, writeDiagram(drawing, context)];
    case 'object': return (drawing.data ?? drawing.url) !== undefined
      ? ['http://schemas.openxmlformats.org/presentationml/2006/ole', writeObject(drawing, words, context)]
      : ['', undefined]; // one that is not known: its a:graphic is in `extra`
  }
}

const REQUIRED: Readonly<Record<string, string>> = { cx: 'cx1', sle: 'a14' }; // what Office itself asks for, where that is another
const LATER_CHARTS: Readonly<Record<string, string>> = { funnel: 'cx2', map: 'cx4' };

// The namespace that older versions of Office lack for what is in a frame.
export function requiredBy(element: XmlElement, drawing?: Drawing): string | undefined {
  const content = localName(element) === 'graphicFrame' ? child(element, 'a:graphic', 'a:graphicData')?.children.find(isElement) : undefined;
  const prefix = content?.name.slice(0, content.name.indexOf(':'));
  return prefix === undefined || ['a', 'c', 'p', 'dgm', 'lc', 'pic', 'mc', 'com'].includes(prefix) ? undefined : (prefix === 'cx' && drawing?.type === 'chart' && entryOf(LATER_CHARTS, drawing.chart.plots[0]?.type ?? '')) || (entryOf(REQUIRED, prefix) ?? prefix);
}

// ---- diagrams (SmartArt) ----

const DIAGRAM_PARTS = [
  ['data', 'r:dm', 'diagramData'], ['layout', 'r:lo', 'diagramLayout'], ['style', 'r:qs', 'diagramQuickStyle'], ['colors', 'r:cs', 'diagramColors'],
] as const;
const DIAGRAM_DRAWING = `${MS}2007/relationships/diagramDrawing`;

function readDiagram(element: XmlElement, id: string, context: ReadContext): Pick<DiagramFrame, 'parts' | 'shapes' | 'content' | 'background'> {
  const parts: Record<string, string | undefined> = Object.fromEntries(DIAGRAM_PARTS.map(([key, name]) => [key, readTarget(attribute(element, name), context).media]));
  const source = context.package.relationship(context.source, attribute(element, 'r:dm'))?.target;
  const raw = source === undefined ? undefined : tryXml(source, context);
  const relationship = [...elements(child(raw, 'dgm:extLst'))].map((extension) => attribute(child(extension, 'dsp:dataModelExt'), 'relId')).find((found) => found);
  const said = context.package.relationship(context.source, relationship);
  // Where the data does not say it, the only one is meant, or the one with the same number.
  const all = context.package.relationships(context.source), drawings = all.filter(({ type }) => type === 'diagramDrawing'), isOnly = drawings.length === 1 && all.filter(({ type }) => type === 'diagramData').length === 1;
  const drawn = (said?.type === 'diagramDrawing' ? said : drawings.find(({ target }) => isOnly || lastNumber(target) === lastNumber(source ?? '')))?.target;
  const drawing = drawn === undefined ? undefined : tryXml(drawn, context);
  const data = raw && modelData(raw, () => drawing).data;
  if (drawn !== undefined && drawing) parts['drawing'] = context.media.add(drawn);
  const [layout, colors] = ['r:lo', 'r:cs'].map((name) => context.package.relationship(context.source, attribute(element, name))?.target)
    .map((part) => (drawing && part !== undefined ? tryXml(part, context) : undefined));
  const shapes = drawing && readDrawn(drawing, { data, layout, colors }, id, forPart(context, drawn!));
  const inData = source === undefined ? context : forPart(context, source);
  const background = data && readBackdrop(child(data, 'dgm:bg'), child(data, 'dgm:whole'), inData);
  return defined({ parts: defined<DiagramFrame['parts']>(parts), shapes, content: data && readContent(data, inData), background: background && unlessEmpty(background) });
}

const lastNumber = (name: string): string => /(?<!\d)(\d*)\.\w+$/.exec(name)?.[1] ?? '';

function tryXml(part: string, context: ReadContext): XmlElement | undefined {
  try {
    return context.package.xml(part);
  } catch (error) {
    context.warn?.({ message: `Cannot read ${part}: ${String(error)}`, where: context.source });
    return undefined;
  }
}

function writeDiagram(diagram: DiagramFrame, context: WriteContext): XmlElement {
  // Without a drawing that is right Office lays it out by itself.
  const isRight = !isEdited(diagram), { drawing: old, ...others } = diagram.parts, parts = isRight ? diagram.parts : others;
  // Copies of a diagram are written with files of their own, as Office does: what the data names is on one slide only.
  for (const media of new Set(Object.values(parts))) {
    const part = context.media.own(media);
    if (part) writeDiagramPart(part, context);
  }
  const data = parts.data === undefined ? undefined : context.media.add(parts.data);
  const made = isRight || data === undefined ? undefined : context.diagram?.(diagram);
  const drawing = made ? writeDiagramDrawing(made, data!, context) : isRight ? relateMedia(old, context, 'diagramDrawing', DIAGRAM_DRAWING) : undefined;
  if (data !== undefined) writeDiagramData(diagram, data, drawing, context, made);
  return xml('dgm:relIds', Object.fromEntries(DIAGRAM_PARTS.map(([key, name, type]) => [name, relateMedia(parts[key], context, type)])));
}

// The package writer emits Transitional OOXML. Normalize the names in Strict
// SmartArt parts too, without rewriting arbitrary text, IDs or link addresses.
function writeDiagramPart(part: string, { package: file, warn }: WriteContext): void {
  const bytes = file.data(part);
  if (!bytes) return;
  try {
    const text = decodeXml(bytes);
    const strict = /\sxmlns(?::[^\s=]+)?\s*=\s*["']http:\/\/purl\.oclc\.org\/ooxml\//.test(text);
    if (!strict && !text.includes('http://schemas.microsoft.com/office/drawing/2010/main')) return;
    const root = parseXml(text), fixed = root.name === 'dsp:drawing' ? withFormulaShapes(root) : root;
    if (strict || fixed !== root) file.set(part, file.type(part), fixed);
  } catch (error) {
    warn?.({ where: part, message: 'Kept the original diagram part. ' + String(error) });
  }
}

function writeDiagramDrawing(made: DrawnDiagram, data: string, context: WriteContext): string {
  const directory = data.slice(0, data.lastIndexOf('/')), number = lastNumber(data);
  let part = `${directory}/drawing${number}.xml`;
  for (let i = 1; context.package.has(part); i++) part = `${directory}/drawing${number}${i}.xml`;
  context.package.set(part, 'application/vnd.ms-office.drawingml.diagramDrawing+xml', '');
  context.package.set(part, context.package.type(part), made.drawing(forPart(context, part)));
  return context.package.relate(context.source, 'diagramDrawing', part, { uri: DIAGRAM_DRAWING });
}

// `drawing` is the relationship to it, from the part with the frame: the data names it.
function writeDiagramData(diagram: DiagramFrame, part: string, drawing: string | undefined, context: WriteContext, made: DrawnDiagram | undefined): void {
  const media = Object.fromEntries(Object.values(diagram.parts).flatMap((id) => { const medium = context.media.get(id); return medium ? [[id, medium]] : []; }));
  const type = context.package.type(part), open = openDiagram(diagram, media), now = dataOf(diagram, { ...open, write: forPart(context, part) });
  if (now && made) return context.package.set(part, type, withFormulaPoints(made.withBoxes(now, drawing!)));
  if (now && now !== open.parts.data) {
    // The boxes in it go by a layout that is no longer theirs, and it names a drawing that is gone.
    const rest = now.children.map((one) => (isElement(one) && one.name === 'dgm:extLst' ? { ...one, children: [...elements(one)].filter((extension) => !child(extension, 'dsp:dataModelExt')) } : one));
    return context.package.set(part, type, withFormulaPoints({ ...now, children: rest.filter((one) => !isElement(one) || one.name !== 'dgm:extLst' || one.children.length > 0) }));
  }
  if (open.repaired) context.package.set(part, type, open.repaired);
  const text = new TextDecoder().decode(context.package.data(part));
  if (drawing !== undefined && text.includes('dataModelExt') && !text.includes(`relId="${drawing}"`)) context.package.set(part, type, text.replace(/\brelId="[^"]*"/, `relId="${drawing}"`));
}

// ---- embedded objects ----

const FOLLOWS: Readonly<Record<string, ObjectFrame['follows']>> = { full: 'scheme', textAndBackground: 'text' };

function readObject(element: XmlElement, context: ReadContext): Omit<ObjectFrame, 'type' | 'id'> {
  const target = readTarget(attribute(element, 'r:id'), context);
  const picture = child(element, 'p:pic'), fill = child(picture, 'p:blipFill');
  const look = readLook(child(picture, 'p:spPr'), context);
  const { geometry: _, ...rest } = look;
  return defined<Omit<ObjectFrame, 'type' | 'id'>>({
    program: attribute(element, 'progId') || undefined,
    label: attribute(element, 'name') || undefined,
    data: target.media,
    url: target.url,
    icon: bool(attribute(element, 'showAsIcon')) || undefined,
    follows: entryOf(FOLLOWS, attribute(child(element, 'p:embed'), 'followColorScheme') ?? 'none'),
    image: fill && (fill.children.some(isElement) || Object.keys(fill.attributes).length) ? readImageFill(fill, context) : legacyPicture(attribute(element, 'spid'), context).image,
    look: unlessEmpty(rest),
  });
}

// Before Office 2010 the picture of an object was only in the VML drawing beside the slide.
export function legacyPicture(id: string | undefined, context: ReadContext): Pick<ObjectFrame, 'image' | 'frame'> {
  const part = context.package.related(context.source, 'vmlDrawing') ?? context.package.related(context.source, 'legacyDrawing');
  const drawing = id && part !== undefined ? tryXml(part, context) : undefined;
  const named = (name: string | undefined): boolean => name === id || name === `_x0000_s${id}`;
  const shape = [...elements(drawing)].find((element) => named(attribute(element, 'id')) || named(attribute(element, 'o:spid')));
  const image = child(shape, 'v:imagedata');
  const media = image && readTarget(attribute(image, 'o:relid') ?? attribute(image, 'r:id'), forPart(context, part!)).media;
  const style = Object.fromEntries((attribute(shape, 'style') ?? '').split(';').map((rule) => rule.split(':').map((word) => word.trim())));
  const [x, y, width, height] = ['left', 'top', 'width', 'height'].map((name) => parseLength(style[name]) ?? 0) as [number, number, number, number];
  return { ...(media !== undefined && { image: { type: 'image', media } }), ...(width > 0 && height > 0 && { frame: { x, y, width, height } }) };
}

// The MIME type for an OLE storage itself also starts with
// application/vnd.openxmlformats-officedocument.
export function objectRelationship(type: string): 'package' | 'oleObject' {
  return /openxmlformats-officedocument\.(?:package|spreadsheetml|wordprocessingml|presentationml)\b|^application\/vnd\.ms-(?:excel|word|powerpoint)\..*macroEnabled/i.test(type)
    ? 'package' : 'oleObject';
}

function writeObject(object: ObjectFrame, words: Vocabulary, context: WriteContext): XmlElement {
  const frame = object.frame ?? NO_FRAME;
  const embedded = object.data === undefined ? undefined : context.media.add(object.data);
  const type = embedded === undefined ? 'oleObject' : objectRelationship(context.package.type(embedded));
  const id = relateMedia(object.data, context, type) ?? relateUrl(object.url, context, 'oleObject');
  return xml('p:oleObj', { name: object.label ?? '', showAsIcon: object.icon, 'r:id': id, imgW: toLength(frame.width), imgH: toLength(frame.height), progId: object.program },
    object.url !== undefined && object.data === undefined ? xml('p:link', { updateAutomatic: 1 }) : xml('p:embed', { followColorScheme: Object.entries(FOLLOWS).find(([, follows]) => follows === object.follows)?.[0] }),
    // PowerPoint 2021 refuses the whole file if an OLE object lacks p:pic
    // (tdf#169979). An empty preview needs no image or relationship.
    (object.image || words === 'p') && xml('p:pic', null,
      xml('p:nvPicPr', null, xml('p:cNvPr', { id: 0, name: '', descr: object.image ? undefined : '' }), xml('p:cNvPicPr'), xml('p:nvPr')),
      object.image ? writeImageFill(object.image, 'p:blipFill', context) : xml('p:blipFill'),
      object.image || object.look ? writeLook({ ...object.look, geometry: { preset: 'rect' } }, 'p:spPr', context, frame) : xml('p:spPr')));
}
