// Drawings in slides (p:sp), sheets (xdr:sp), charts (cdr:sp), diagrams (dsp:sp) and Word documents (wps:wsp). They are read
// by the local names of their elements, which are the same everywhere; for writing one says whose words to use.
import { entryOf } from '../../entries.ts';
import { withBackdrop } from '../backdrop.ts';
import { digestOf } from '../diagram-shapes.ts';
import { frameInParent, NO_FRAME } from '../geometry/transform.ts';
import { pictureOfInk, reaching } from '../ink.ts';
import type { Connector, Drawing, Geometry, Group, InkDrawing, ObjectFrame, Picture, Shape } from '../model.ts';
import { forOffice } from '../object-charts.ts';
import { chooseAlternates } from '../../package/opc.ts';
import { attribute, child, elements, isElement, textContent, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import { EMPTY_TEXT, isParagraph, type RichText } from '../../text/text.ts';
import { readTarget, relateMedia, type ReadContext, type WriteContext } from './context.ts';
import { powerPointConnector } from './connectors.ts';
import { leftover, withExtra } from './extra.ts';
import { readImageFill, writeImageFill } from './fill.ts';
import { readFrameDrawing, readGraphicData, requiredBy, writeFrameDrawing, type FrameDrawing } from './frame.ts';
import { readFrame, readInnerFrame, writeFrame } from './geometry.ts';
import { readBackdrop, readLook, readStyle, writeBackdrop, writeLook, writeStyle } from './look.ts';
import { inner, propertiesOf, readPlayback, readProperties, writeApplication, writeCommon, writeLocks } from './properties.ts';
import { readBody, readText, writeBody, writeText } from './text.ts';
import { attributesOfNamespaces, bool, defined, localName, number, unlessEmpty } from './values.ts';

// Whose words: 'wps' is Word, where groups and pictures have prefixes of their own.
export type Vocabulary = 'p' | 'xdr' | 'cdr' | 'wps';

// ---- reading ----

// Namespaces that a choice of mc:AlternateContent may require and be read all the same.
const UNDERSTOOD: ReadonlySet<string> = new Set(
  'a14 a15 a16 asvg adec c14 c15 c16 c16r2 c16r3 cx cx1 cx2 cx3 cx4 cx5 cx6 cx7 cx8 p14 p15 w14 w15 wp14 wpg wps wpc wpi xdr14 x14 x15 dsp aink ask a18hc ahyp'.split(' '));

type Reader = (element: XmlElement, context: ReadContext, outer?: XmlElement) => Drawing | undefined;
const READERS: Readonly<Record<string, Reader>> = {
  sp: readShape, wsp: readShape, cxnSp: readShape,
  pic: readPicture,
  grpSp: readGroup, wgp: readGroup, wpc: readGroup, lockedCanvas: readGroup,
  graphicFrame: readFrameDrawing,
  contentPart: readInk,
};

// Not every namespace with such names is the one that is meant: betas of Office had their own.
const PREFIXES: ReadonlySet<string> = new Set(['p', 'xdr', 'cdr', 'dsp', 'a', 'lc', 'pic', 'wps', 'wpg', 'wpc', 'w14']);

export const readDrawing: Reader = (element, context, outer) =>
  (PREFIXES.has(element.name.slice(0, element.name.indexOf(':'))) ? entryOf(READERS, localName(element))?.(element, context, outer) : undefined);

// All drawings that are children of an element, from the back to the front.
export function readDrawings(parent: XmlElement | undefined, context: ReadContext): Drawing[] {
  return [...elements(parent)].flatMap((element) => (element.name === 'mc:AlternateContent' ? readAlternates(element, context) : readDrawing(element, context) ?? []));
}

// The first choice that is understood, else the fallback. Either may be there for the other: ink and unknown objects (the
// slicers of a sheet, a 3D model) are shown as their fallback, a picture or a shape. A chart has a picture there for older programs.
export function readAlternates(element: XmlElement, context: ReadContext): Drawing[] {
  const fallback = child(element, 'mc:Fallback');
  const choices = [...elements(element, 'mc:Choice')];
  const requires = (choice: XmlElement): string[] => (attribute(choice, 'Requires') ?? '').split(/\s+/).filter(Boolean);
  const understood = choices.find((choice) => requires(choice).every((prefix) => UNDERSTOOD.has(prefix)));
  const chosen = readDrawings(understood, context);
  const unseen = (drawing: Drawing): drawing is InkDrawing | ObjectFrame => drawing.type === 'ink' ||
    (drawing.type === 'object' && !drawing.image && (drawing.extra !== undefined || !(drawing.data ?? drawing.url)));
  if (chosen.length && !chosen.some((drawing) => unseen(drawing) || drawing.type === 'chart')) return chosen;
  const instead = readDrawings(fallback, context);
  const [seen] = instead;
  const shown = (drawing: Drawing): Drawing => {
    if (drawing.type === 'chart' && seen?.type === 'picture') return { ...drawing, standIn: { image: seen.image, of: digestOf(drawing.chart) } };
    if (!unseen(drawing)) return drawing;
    if (drawing.type === 'object' && drawing.extra === undefined && seen) return { ...seen, id: drawing.id, frame: drawing.frame ?? seen.frame };
    if (seen?.type === 'picture') return { ...drawing, image: { ...seen.image, ...(drawing.type === 'ink' && reaching(seen.frame, drawing.frame)) } };
    return drawing.type === 'object' && seen?.type === 'shape' ? { ...drawing, instead: seen } : drawing;
  };
  if (chosen.length) return chosen.map(shown);

  // An object of an unknown kind is kept with its picture; but a frame that only wants VML has all it needs in the fallback.
  const unknown = choices.find((choice) => !requires(choice).includes('v'));
  const frame = [...elements(unknown)].find((node) => localName(node) === 'graphicFrame');
  if (!frame || (seen?.type !== 'picture' && seen?.type !== 'shape')) return instead;
  const object = readFrameDrawing({ ...frame, attributes: { ...attributesOfNamespaces(unknown!), ...frame.attributes } }, context);
  return object?.type === 'object' ? [shown(object)] : instead;
}

// PowerPoint for the Mac offers a picture's file in two versions, as a PDF for itself. Alternates of drawings are not meant here.
const choose = (element: XmlElement): XmlElement => {
  const isPart = (node: XmlNode): node is XmlElement => isElement(node) && node.name === 'mc:AlternateContent';
  if (!element.children.some(isPart)) return element;
  const children = element.children.flatMap((node) => (isPart(node) ? chooseAlternates({ ...element, children: [node] }, UNDERSTOOD).children : [node]));
  return { ...element, children };
};

function readShape(element: XmlElement, context: ReadContext, outer?: XmlElement): Shape {
  // Some writers wrap these in nvSpPr as in a slide (tdf147485). Word wants them directly on wsp.
  if (element.name === 'wps:wsp' && child(element, 'wps:nvSpPr')) {
    element = { ...element, children: element.children.flatMap((node) => isElement(node) && node.name === 'wps:nvSpPr' ? node.children : [node]) };
  }
  const { specific } = propertiesOf(element);
  const connector = specific && /^cNvCx?nS?p?Pr$/.test(localName(specific)) ? readConnector(specific, context) : undefined;
  const look = inner(element, 'spPr'), body = inner(element, 'txBody') ?? child(element, 'a:txSp', 'a:txBody'), box = child(element, 'wps:txbx'), linked = child(element, 'wps:linkedTxbx');
  const word = element.name === 'wps:wsp';
  const contents = child(box, 'w:txbxContent'), wordBody = word ? readBody(child(element, 'wps:bodyPr'), context) : undefined;
  const flow = attribute(linked ?? box, 'id');
  return defined<Shape>({
    type: 'shape',
    ...readProperties(element, context, outer),
    frame: readFrame(child(look, 'a:xfrm')),
    connector,
    textBox: bool(attribute(specific, 'txBox')) || undefined,
    ...(body && readText(body, context)),
    ...(word && {
      text: contents ? context.textBox?.(contents) ?? plain(contents) : linked && EMPTY_TEXT,
      body: unlessEmpty(wordBody),
      textFlow: flow === undefined ? undefined : { id: flow, part: number(attribute(linked, 'seq')) ?? 0 },
    }),
    textFrame: readFrame(child(element, 'dsp:txXfrm')),
    formula: attribute(element, 'textlink') || undefined,
    backgroundFill: bool(attribute(element, 'useBgFill')) || undefined,
    ...readLook(look, context),
    style: readStyle(inner(element, 'style')),
    extra: leftover(element, context),
  });
}

const plain = (content: XmlElement): RichText =>
  ({ blocks: [...elements(content, 'w:p')].map((p) => ({ type: 'paragraph', props: {}, content: [{ text: textContent(p), props: {} }] })) });

function readConnector(element: XmlElement, context: ReadContext): Connector {
  const end = (name: string): Connector['start'] => {
    const found = inner(element, name), id = attribute(found, 'id');
    return id === undefined ? undefined : { shape: context.ids?.refer(id) ?? id, site: number(attribute(found, 'idx')) ?? 0 };
  };
  return defined<Connector>({ start: end('stCxn'), end: end('endCxn') });
}

function readPicture(written: XmlElement, context: ReadContext, outer?: XmlElement): Picture {
  const element = choose(written), fill = inner(element, 'blipFill'), own = inner(element, 'spPr');
  const properties = readProperties(element, context, outer), look = readLook(own, context);
  return defined<Picture>({
    type: 'picture',
    ...properties,
    frame: readFrame(child(own, 'a:xfrm')),
    image: fill ? readImageFill(fill, context) : { type: 'image' },
    media: readPlayback(element, context),
    ...look,
    geometry: isRectangle(look.geometry) && !properties.placeholder ? undefined : look.geometry,
    style: readStyle(inner(element, 'style')),
    extra: leftover(element, context),
  });
}

// A picture is a rectangle unless it says otherwise. One in a placeholder has the placeholder's shape.
const isRectangle = (geometry: Geometry | undefined): boolean => geometry !== undefined && 'preset' in geometry && geometry.preset === 'rect' && !geometry.adjust;

// What is in groups that are deeper in one another than anybody makes them is left out.
const DEEPEST = 100;
function readChildren(element: XmlElement, context: ReadContext): Drawing[] {
  const { depth = 0, warn } = context;
  if (depth < DEEPEST) return readDrawings(element, { ...context, depth: depth + 1 });
  warn?.({ message: `Groups are nested more than ${DEEPEST} deep; what is further in was left out` });
  return [];
}

function readGroup(element: XmlElement, context: ReadContext, outer?: XmlElement): Group {
  const look = inner(element, 'grpSpPr'), transform = child(look, 'a:xfrm');
  const { fill, effects, scene3d } = readLook(look, context), canvas = element.name === 'wpc:wpc';
  const frame = readFrame(transform);
  return defined<Group>({
    type: 'group',
    ...readProperties(element, context, outer),
    frame,
    inner: readInnerFrame(transform) ?? { x: 0, y: 0, width: frame?.width ?? 0, height: frame?.height ?? 0 },
    fill,
    effects,
    scene3d,
    children: readChildren(element, context),
    background: canvas ? readBackdrop(child(element, 'wpc:bg'), child(element, 'wpc:whole'), context) : undefined,
    extra: leftover(element, context),
  });
}

function readInk(element: XmlElement, context: ReadContext, outer?: XmlElement): InkDrawing | undefined {
  const { media } = readTarget(attribute(element, 'r:id'), context);
  return media === undefined ? undefined : defined<InkDrawing>({
    type: 'ink',
    ...readProperties(element, context, outer),
    frame: readFrame(inner(element, 'xfrm')),
    data: media,
    extra: leftover(element, context),
  });
}

// What stands in a Word document's wp:inline or wp:anchor: its a:graphic, with the wp:docPr and wp:cNvGraphicFramePr
// beside it, and its size there (wp:extent), which is the one that counts.
export function readGraphic(
  graphic: XmlElement, context: ReadContext, around: { readonly properties?: XmlElement; readonly frameProperties?: XmlElement; readonly width: number; readonly height: number },
): Drawing | undefined {
  const data = child(graphic, 'a:graphicData');
  const content = [...elements(data)].find((element) => Object.hasOwn(READERS, localName(element)));
  const drawing = content
    ? readDrawing(content, context, around.properties)
    : data && readGraphicData(graphic, readProperties(around.frameProperties ?? data, context, around.properties, around.frameProperties), context);
  if (!drawing) return undefined;
  const { frame } = drawing, { width, height } = around;
  const kept = leftover(around.properties, context);
  const locks = [...new Set([...(drawing.locks ?? []), ...(readProperties(data!, context, around.properties, around.frameProperties).locks ?? [])])];
  return {
    ...drawing,
    frame: { ...frame, x: 0, y: 0, width, height },
    ...(content?.name === 'wpc:wpc' && { inner: { x: 0, y: 0, width, height } }),
    ...(locks.length && { locks }),
    ...(kept && { extra: (drawing.extra ?? '') + kept }),
  } as Drawing;
}

// ---- writing ----

const KINDS = {
  shape: ['sp', 'nvSpPr', 'cNvSpPr', 'a:spLocks'],
  connector: ['cxnSp', 'nvCxnSpPr', 'cNvCxnSpPr', 'a:cxnSpLocks'],
  picture: ['pic', 'nvPicPr', 'cNvPicPr', 'a:picLocks'],
  group: ['grpSp', 'nvGrpSpPr', 'cNvGrpSpPr', 'a:grpSpLocks'],
  frame: ['graphicFrame', 'nvGraphicFramePr', 'cNvGraphicFramePr', 'a:graphicFrameLocks'],
} as const;

export function writeProperties(
  kind: keyof typeof KINDS, drawing: Drawing, words: Vocabulary | 'pic' | 'dsp', context: WriteContext, attributes?: Record<string, boolean | undefined>, ...ends: (XmlElement | undefined)[]
): XmlElement {
  const [, container, specific, locks] = KINDS[kind];
  return xml(`${words}:${container}`, null,
    writeCommon(`${words}:cNvPr`, drawing, context),
    xml(`${words}:${specific}`, attributes, writeLocks(locks, drawing.locks), ends),
    words === 'p' && writeApplication(drawing, context));
}

export const writeDrawings = (drawings: readonly Drawing[], words: Vocabulary, context: WriteContext): XmlElement[] =>
  drawings.map((drawing) => writeDrawing(drawing, words, context));

// One drawing. What older versions of Office cannot read comes with something for them to show instead.
export function writeDrawing(given: Drawing, words: Vocabulary, context: WriteContext): XmlElement {
  if (words === 'p' && given.type === 'group' && !given.children.length && !withBackdrop(given).length) {
    // An empty group is invalid in PowerPoint. Its id can still be a
    // target of animations or connectors, so keep an invisible shape.
    context.warn?.({ message: 'Empty groups become transparent rectangles in PowerPoint' });
    return writePlain({ ...given, type: 'shape', geometry: { preset: 'rect' }, fill: { type: 'none' }, line: { fill: { type: 'none' } } }, words, context);
  }
  const drawing = forOffice(given), written = writePlain(drawing, words, context);
  const needs = isMathematical(drawing) ? 'a14' : drawing.type === 'ink' ? (words === 'xdr' ? 'xdr14' : 'p14') : requiredBy(written, drawing);
  if (!needs || words === 'wps') return written;
  return xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: needs }, written), xml('mc:Fallback', null, writePlain(standIn(drawing), words, context)));
}

const isMathematical = (drawing: Drawing): boolean =>
  (drawing.type === 'shape' ? hasMath(drawing.text) : drawing.type === 'table' && drawing.table.rows.some(({ cells }) => cells.some(({ text }) => hasMath(text))));

// Without formulas, or as a picture, or as an empty box.
function standIn(drawing: Drawing): Drawing {
  const { id, name = '', frame } = drawing, geometry: Geometry = { preset: 'rect' }, box: Shape = { type: 'shape', id, name, geometry, ...(frame?.width && { frame }) };
  switch (drawing.type) {
    case 'shape': return { ...drawing, text: withoutMath(drawing.text ?? EMPTY_TEXT) };
    case 'table': return { ...drawing, table: { ...drawing.table, rows: drawing.table.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, text: withoutMath(cell.text) })) })) } };
    case 'object':
      if (drawing.image) return { type: 'picture', id, name, ...(frame && { frame }), image: drawing.image, geometry };
      return { geometry, name: '', ...drawing.instead, type: 'shape', id, ...(frame?.width && { frame }) };
    case 'ink': return pictureOfInk(drawing) ?? { type: 'shape', id, name, geometry, ...(frame && { frame }) };
    case 'chart': // its picture, for as long as it is the chart's
      return drawing.standIn?.of === digestOf(drawing.chart) ? { type: 'picture', id, name, ...(frame && { frame }), image: drawing.standIn.image, geometry } : box;
    default: return box;
  }
}

function writePlain(drawing: Drawing, words: Vocabulary, context: WriteContext): XmlElement {
  const written = write(drawing, words, context);
  return withExtra(written, drawing.extra, context);
}

function write(drawing: Drawing, words: Vocabulary, context: WriteContext): XmlElement {
  switch (drawing.type) {
    case 'shape': return words === 'wps' ? writeWordShape(drawing, context, true) : writeShape(drawing, words, context);
    case 'picture': return writePicture(drawing, words === 'wps' ? 'pic' : words, context);
    case 'group': return words === 'wps' ? writeWordGroup(drawing, context, 'group') : xml(`${words}:grpSp`, null,
      writeProperties('group', drawing, words, context), writeGroupLook(drawing, `${words}:grpSpPr`, context), writeDrawings(withBackdrop(drawing), words, context));
    case 'ink': return writeInk(drawing, words, context);
    default: return writeFrameDrawing(drawing, words, context);
  }
}

function writeShape(shape: Shape, words: 'p' | 'xdr' | 'cdr', context: WriteContext): XmlElement {
  const { connector } = shape;
  if (connector) {
    const routed = words === 'p' ? powerPointConnector(shape) : shape;
    if (routed !== shape) context.warn?.({ message: 'PowerPoint connectors use the nearest standard route' });
    return xml(`${words}:cxnSp`, null,
      writeProperties('connector', shape, words, context, undefined, ...writeEnds(connector, context)),
      writeLook(routed, `${words}:spPr`, context, routed.frame),
      shape.style && writeStyle(shape.style, `${words}:style`));
  }
  return xml(`${words}:sp`, words === 'p' ? { useBgFill: shape.backgroundFill } : { textlink: shape.formula },
    writeProperties('shape', shape, words, context, { txBox: shape.textBox }),
    writeLook(shape, `${words}:spPr`, context, shape.frame),
    shape.style && writeStyle(shape.style, `${words}:style`),
    (shape.text || shape.listStyle || (shape.body && Object.keys(shape.body).length > 0)) && writeText(shape, `${words}:txBody`, context)); // how text will stand may be said before there is any
}

const writeEnds = ({ start, end }: Connector, context: WriteContext): (XmlElement | undefined)[] => [['a:stCxn', start] as const, ['a:endCxn', end] as const]
  .map(([name, at]) => at && xml(name, { id: context.ids?.write(at.shape) ?? at.shape, idx: at.site }));

function writePicture(picture: Picture, words: 'p' | 'xdr' | 'cdr' | 'pic', context: WriteContext): XmlElement {
  return xml(`${words}:pic`, null,
    writeProperties('picture', picture, words, context),
    writeImageFill(picture.image, `${words}:blipFill`, context),
    writeLook(picture.geometry || picture.placeholder ? picture : { ...picture, geometry: { preset: 'rect' } }, `${words}:spPr`, context, picture.frame),
    picture.style && words !== 'pic' && writeStyle(picture.style, `${words}:style`));
}

function writeGroupLook({ frame, inner: box, fill, effects, scene3d }: Group, name: string, context: WriteContext): XmlElement {
  const look = writeLook({ ...(fill && { fill }), ...(effects && { effects }), ...(scene3d && { scene3d }) }, name, context);
  return { ...look, children: [...(frame ? [writeFrame(frame, 'a:xfrm', box)] : []), ...look.children] };
}

function writeInk(ink: InkDrawing, words: Vocabulary, context: WriteContext): XmlElement {
  const own = { p: 'p14', xdr: 'xdr14', cdr: 'xdr14', wps: 'w14' }[words];
  // Both a Word canvas and a group use the Word 2010 content part, as does a standalone stroke.
  return xml(words === 'wps' ? 'w14:contentPart' : `${words}:contentPart`, { 'r:id': relateMedia(ink.data, context, 'customXml') ?? '' },
    xml(`${own}:nvContentPartPr`, null, writeCommon(`${own}:cNvPr`, ink, context), xml(`${own}:cNvContentPartPr`), words === 'p' && xml('p14:nvPr')),
    writeFrame(ink.frame ?? NO_FRAME, `${own}:xfrm`));
}

const hasMath = (text: RichText | undefined): boolean =>
  text?.blocks.some((block) => isParagraph(block) && block.content.some(({ embed }) => embed?.type === 'math')) ?? false;

const withoutMath = (text: RichText): RichText => ({
  blocks: text.blocks.map((block) => (isParagraph(block) ? { ...block, content: block.content.filter(({ embed }) => embed?.type !== 'math') } : block)),
});

// ---- Word ----

function writeWordShape(shape: Shape, context: WriteContext, nested: boolean): XmlElement {
  const { connector, text, textFlow } = shape;
  const content = text && context.textBox?.(text), flow = textFlow && (context.flows?.write(textFlow.id) ?? textFlow.id);
  return xml('wps:wsp', null,
    nested && writeCommon('wps:cNvPr', shape, context),
    connector
      ? xml('wps:cNvCnPr', null, writeLocks('a:cxnSpLocks', shape.locks), writeEnds(connector, context))
      : xml('wps:cNvSpPr', { txBox: shape.textBox }, writeLocks('a:spLocks', shape.locks)),
    // Word does not open a document with a shape that has no outline.
    writeLook({ geometry: { preset: connector ? 'line' : 'rect' }, ...shape }, 'wps:spPr', context, shape.frame ?? NO_FRAME),
    shape.style && writeStyle(shape.style, 'wps:style'),
    textFlow && textFlow.part > 0 ? xml('wps:linkedTxbx', { id: flow, seq: textFlow.part }) : content && xml('wps:txbx', { id: flow }, content),
    writeBody(shape.body ?? {}, 'wps:bodyPr', context));
}

function writeWordGroup(group: Group, context: WriteContext, parent: 'page' | 'canvas' | 'group'): XmlElement {
  return xml(parent === 'group' ? 'wpg:grpSp' : 'wpg:wgp', null,
    parent !== 'page' && writeCommon('wpg:cNvPr', group, context),
    xml('wpg:cNvGrpSpPr', null, writeLocks('a:grpSpLocks', group.locks)),
    writeGroupLook(group, 'wpg:grpSpPr', context),
    writeDrawings(withBackdrop(group), 'wps', context));
}

// A canvas has no coordinates of its own in the file, so its drawings go where they are since it was resized.
const onCanvas = ({ frame, inner, children }: Group): readonly Drawing[] => (!frame || (frame.width === inner.width && frame.height === inner.height) ? children
  : children.map((child) => (child.frame ? { ...child, frame: frameInParent(child.frame, { frame: { ...frame, x: 0, y: 0, rotation: 0 }, inner }) } : child)));

// The opposite of `readGraphic`: what goes into a wp:inline or wp:anchor.
export function writeGraphic(given: Drawing, context: WriteContext): { readonly properties: XmlElement; readonly frameProperties: XmlElement; readonly graphic: XmlElement } {
  const drawing = forOffice(given), [content, uri] = drawing.type === 'shape' ? [writeWordShape(drawing, context, false), 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape']
    : drawing.type === 'group' ? (drawing.background
      ? [xml('wpc:wpc', null, writeBackdrop(drawing.background, 'wpc', context), onCanvas(drawing).map((item) =>
        item.type === 'group' ? withExtra(writeWordGroup(item, context, 'canvas'), item.extra, context) : writeDrawing(item, 'wps', context))), 'http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas']
      : [writeWordGroup(drawing, context, 'page'), 'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup'])
    : drawing.type === 'picture' ? [writePicture(drawing, 'pic', context), 'http://schemas.openxmlformats.org/drawingml/2006/picture']
    : drawing.type === 'ink' ? [writeInk(drawing, 'wps', context), 'http://schemas.microsoft.com/office/word/2010/wordprocessingInk'] : [];
  return {
    properties: withExtra(writeCommon('wp:docPr', drawing, context), drawing.extra, context),
    frameProperties: xml('wp:cNvGraphicFramePr', null, writeLocks('a:graphicFrameLocks', drawing.locks)),
    graphic: content
      ? xml('a:graphic', null, xml('a:graphicData', { uri }, withExtra(content, drawing.extra, context)))
      : inner(writePlain(drawing, 'wps', context), 'graphic') ?? xml('a:graphic'),
  };
}
