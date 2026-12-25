// Drawings in slides (p:sp), sheets (xdr:sp), charts (cdr:sp), diagrams (dsp:sp) and Word documents (wps:wsp). They are read
// by the local names of their elements, which are the same everywhere; for writing one says whose words to use.
import type { Connector, Drawing, Frame, Geometry, Group, ImageFill, InkDrawing, Picture, Shape } from '../model.ts';
import { chooseAlternates } from '../../package/opc.ts';
import { attribute, child, elements, isElement, textContent, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import { EMPTY_TEXT, isParagraph, type RichText } from '../../text/text.ts';
import { readTarget, relateMedia, type ReadContext, type WriteContext } from './context.ts';
import { leftover, withExtra } from './extra.ts';
import { readImageFill, writeImageFill } from './fill.ts';
import { readFrameDrawing, readGraphicData, requiredBy, writeFrameDrawing, type FrameDrawing } from './frame.ts';
import { readFrame, readInnerFrame, writeFrame } from './geometry.ts';
import { readLook, readStyle, writeLook, writeStyle } from './look.ts';
import { inner, propertiesOf, readPlayback, readProperties, writeApplication, writeCommon, writeLocks } from './properties.ts';
import { readBody, readText, writeBody, writeText } from './text.ts';
import { attributesOfNamespaces, bool, defined, localName, number } from './values.ts';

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
  (PREFIXES.has(element.name.slice(0, element.name.indexOf(':'))) ? READERS[localName(element)]?.(element, context, outer) : undefined);

// All drawings that are children of an element, from the back to the front.
export function readDrawings(parent: XmlElement | undefined, context: ReadContext): Drawing[] {
  return [...elements(parent)].flatMap((element) => (element.name === 'mc:AlternateContent' ? readAlternates(element, context) : readDrawing(element, context) ?? []));
}

// The first choice that is understood, else the fallback. Either may be there for the other: ink and unknown objects take
// their picture from the fallback.
export function readAlternates(element: XmlElement, context: ReadContext): Drawing[] {
  const fallback = child(element, 'mc:Fallback');
  const choices = [...elements(element, 'mc:Choice')];
  const requires = (choice: XmlElement): string[] => (attribute(choice, 'Requires') ?? '').split(/\s+/).filter(Boolean);
  const understood = choices.find((choice) => requires(choice).every((prefix) => UNDERSTOOD.has(prefix)));
  const chosen = readDrawings(understood, context);
  if (chosen.length && chosen.every((drawing) => drawing.type !== 'ink')) return chosen;
  const instead = readDrawings(fallback, context);
  const [seen] = instead, image = seen?.type === 'picture' ? seen.image : undefined;
  if (chosen.length) return chosen.map((drawing) => (drawing.type === 'ink' && image ? { ...drawing, image: { ...image, ...reaching(seen!.frame, drawing.frame) } } : drawing));

  // An object of an unknown kind is kept with its picture; but a frame that only wants VML has all it needs in the fallback.
  const unknown = choices.find((choice) => !requires(choice).includes('v'));
  const frame = [...elements(unknown)].find((node) => localName(node) === 'graphicFrame');
  const object = frame && image && readFrameDrawing({ ...frame, attributes: { ...attributesOfNamespaces(unknown!), ...frame.attributes } }, context);
  return object?.type === 'object' ? [{ ...object, image }] : instead;
}

// PowerPoint for the Mac offers a picture's file in two versions, as a PDF for itself. Alternates of drawings are not meant here.
const choose = (element: XmlElement): XmlElement => {
  const isPart = (node: XmlNode): node is XmlElement => isElement(node) && node.name === 'mc:AlternateContent';
  return element.children.some(isPart) ? { ...element, children: element.children.flatMap((node) => (isPart(node) ? chooseAlternates({ ...element, children: [node] }, UNDERSTOOD).children : [node])) } : element;
};

// The picture of ink is larger than the ink by the width of the pen.
function reaching(outer: Frame | undefined, frame: Frame | undefined): Pick<ImageFill, 'stretch'> | undefined {
  if (!outer || !frame || !(frame.width > 0 && frame.height > 0)) return undefined;
  const left = (outer.x - frame.x) / frame.width, top = (outer.y - frame.y) / frame.height;
  const right = 1 - left - outer.width / frame.width, bottom = 1 - top - outer.height / frame.height;
  return left || top || right || bottom ? { stretch: { left, top, right, bottom } } : undefined;
}

function pictureOfInk({ id, name = '', frame, image }: InkDrawing): Picture {
  const { stretch, ...rest } = image!;
  const outer = frame && stretch ? {
    ...frame, x: frame.x + stretch.left * frame.width, y: frame.y + stretch.top * frame.height,
    width: frame.width * (1 - stretch.left - stretch.right), height: frame.height * (1 - stretch.top - stretch.bottom),
  } : frame;
  return { type: 'picture', id, name, ...(outer && { frame: outer }), image: rest, geometry: { preset: 'rect' } };
}

function readShape(element: XmlElement, context: ReadContext, outer?: XmlElement): Shape {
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
      body: wordBody && Object.keys(wordBody).length ? wordBody : undefined,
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

function readGroup(element: XmlElement, context: ReadContext, outer?: XmlElement): Group {
  const look = inner(element, 'grpSpPr'), transform = child(look, 'a:xfrm');
  const canvas = element.name === 'wpc:wpc';
  const { fill, effects } = readLook(canvas ? child(element, 'wpc:bg') : look, context);
  const frame = readFrame(transform);
  return defined<Group>({
    type: 'group',
    ...readProperties(element, context, outer),
    frame,
    inner: readInnerFrame(transform) ?? { x: 0, y: 0, width: frame?.width ?? 0, height: frame?.height ?? 0 },
    fill,
    effects,
    children: readDrawings(element, context),
    extra: leftover(element, context) ?? (canvas ? '<wpc:wpc/>' : undefined),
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
  const content = [...elements(data)].find((element) => localName(element) in READERS);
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
  kind: keyof typeof KINDS, drawing: Drawing, words: Vocabulary | 'pic', context: WriteContext, attributes?: Record<string, boolean | undefined>, ...ends: (XmlElement | undefined)[]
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
export function writeDrawing(drawing: Drawing, words: Vocabulary, context: WriteContext): XmlElement {
  const written = writePlain(drawing, words, context);
  const needs = (drawing.type === 'shape' && hasMath(drawing.text)) || (drawing.type === 'table' && drawing.table.rows.some(({ cells }) => cells.some(({ text }) => hasMath(text)))) ? 'a14' : drawing.type === 'ink' ? (words === 'xdr' ? 'xdr14' : 'p14') : requiredBy(written);
  if (!needs || words === 'wps') return written;
  const image = drawing.type === 'object' ? drawing.image : undefined;
  const { extra: _, ...rest } = drawing;
  const instead: Drawing = drawing.type === 'ink' && drawing.image ? pictureOfInk(drawing) : image
    ? { type: 'picture', id: drawing.id, name: drawing.name ?? '', ...(drawing.frame && { frame: drawing.frame }), image, geometry: { preset: 'rect' } }
    : drawing.type === 'shape' ? { ...drawing, text: withoutMath(drawing.text!) }
    : drawing.type === 'table' ? { ...drawing, table: { ...drawing.table, rows: drawing.table.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, text: withoutMath(cell.text) })) })) } }
    : { type: 'shape', id: rest.id, name: rest.name ?? '', ...(rest.frame && { frame: rest.frame }), geometry: { preset: 'rect' } };
  return xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: needs }, written), xml('mc:Fallback', null, writePlain(instead, words, context)));
}

function writePlain(drawing: Drawing, words: Vocabulary, context: WriteContext): XmlElement {
  const written = write(drawing, words, context);
  return withExtra(written, drawing.extra, context);
}

function write(drawing: Drawing, words: Vocabulary, context: WriteContext): XmlElement {
  switch (drawing.type) {
    case 'shape': return words === 'wps' ? writeWordShape(drawing, context, true) : writeShape(drawing, words, context);
    case 'picture': return writePicture(drawing, words === 'wps' ? 'pic' : words, context);
    case 'group': return words === 'wps' ? writeWordGroup(drawing, context, 'wpg:grpSp') : xml(`${words}:grpSp`, null,
      writeProperties('group', drawing, words, context), writeGroupLook(drawing, `${words}:grpSpPr`, context), writeDrawings(drawing.children, words, context));
    case 'ink': return writeInk(drawing, words, context);
    default: return writeFrameDrawing(drawing, words, context);
  }
}

const NO_FRAME = { x: 0, y: 0, width: 0, height: 0 };

function writeShape(shape: Shape, words: 'p' | 'xdr' | 'cdr', context: WriteContext): XmlElement {
  const { connector } = shape;
  if (connector) {
    return xml(`${words}:cxnSp`, null,
      writeProperties('connector', shape, words, context, undefined, ...writeEnds(connector, context)),
      writeLook(shape, `${words}:spPr`, context, shape.frame),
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

function writeGroupLook({ frame, inner: box, fill, effects }: Group, name: string, context: WriteContext): XmlElement {
  const look = writeLook({ ...(fill && { fill }), ...(effects && { effects }) }, name, context);
  return { ...look, children: [...(frame ? [writeFrame(frame, 'a:xfrm', box)] : []), ...look.children] };
}

function writeInk(ink: InkDrawing, words: Vocabulary, context: WriteContext): XmlElement {
  const own = { p: 'p14', xdr: 'xdr14', cdr: 'xdr14', wps: 'w14' }[words];
  return xml(words === 'wps' ? 'wpg:contentPart' : `${words}:contentPart`, { 'r:id': relateMedia(ink.data, context, 'customXml') ?? '' },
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
  const content = text && context.textBox?.(text);
  return xml('wps:wsp', null,
    nested && writeCommon('wps:cNvPr', shape, context),
    connector
      ? xml('wps:cNvCnPr', null, writeLocks('a:cxnSpLocks', shape.locks), writeEnds(connector, context))
      : xml('wps:cNvSpPr', { txBox: shape.textBox }, writeLocks('a:spLocks', shape.locks)),
    writeLook(shape, 'wps:spPr', context, shape.frame ?? NO_FRAME),
    shape.style && writeStyle(shape.style, 'wps:style'),
    textFlow && textFlow.part > 0 ? xml('wps:linkedTxbx', { id: textFlow.id, seq: textFlow.part }) : content && xml('wps:txbx', { id: textFlow?.id }, content),
    writeBody(shape.body ?? {}, 'wps:bodyPr', context));
}

function writeWordGroup(group: Group, context: WriteContext, name: 'wpg:wgp' | 'wpg:grpSp'): XmlElement {
  return xml(name, null,
    name === 'wpg:grpSp' && writeCommon('wpg:cNvPr', group, context),
    xml('wpg:cNvGrpSpPr', null, writeLocks('a:grpSpLocks', group.locks)),
    writeGroupLook(group, 'wpg:grpSpPr', context),
    writeDrawings(group.children, 'wps', context));
}

// The opposite of `readGraphic`: what goes into a wp:inline or wp:anchor.
export function writeGraphic(drawing: Drawing, context: WriteContext): { readonly properties: XmlElement; readonly frameProperties: XmlElement; readonly graphic: XmlElement } {
  const canvas = drawing.type === 'group' && drawing.extra?.startsWith('<wpc:wpc');
  const [content, uri] = drawing.type === 'shape' ? [writeWordShape(drawing, context, false), 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape']
    : drawing.type === 'group' ? (canvas
      ? [xml('wpc:wpc', null, writeDrawings(drawing.children, 'wps', context)), 'http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas']
      : [writeWordGroup(drawing, context, 'wpg:wgp'), 'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup'])
    : drawing.type === 'picture' ? [writePicture(drawing, 'pic', context), 'http://schemas.openxmlformats.org/drawingml/2006/picture']
    : drawing.type === 'ink' ? [{ ...writeInk(drawing, 'wps', context), name: 'w14:contentPart' }, 'http://schemas.microsoft.com/office/word/2010/wordprocessingInk'] : [];
  return {
    properties: withExtra(writeCommon('wp:docPr', drawing, context), drawing.extra, context),
    frameProperties: xml('wp:cNvGraphicFramePr', null, writeLocks('a:graphicFrameLocks', drawing.locks)),
    graphic: content
      ? xml('a:graphic', null, xml('a:graphicData', { uri }, withExtra(content, drawing.extra, context)))
      : inner(writePlain(drawing, 'wps', context), 'graphic') ?? xml('a:graphic'),
  };
}
