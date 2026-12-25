// What Office expects of a diagram beside what it says: which boxes the layout made of its points, and the drawing of them,
// which is what older versions and other programs show. Made anew whenever the diagram was edited.
import type { Color } from '../../color.ts';
import type { Media } from '../../document/document.ts';
import { entryOf } from '../../entries.ts';
import { child, elements, xml, type XmlElement } from '../../package/xml.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import type { DiagramFrame, Frame, Shape } from '../model.ts';
import type { WriteContext } from '../ooxml/context.ts';
import { idFor } from '../diagram-outline.ts';
import { withSettings } from '../ooxml/diagram-data.ts';
import { writeFrame } from '../ooxml/geometry.ts';
import { writeLook, writeStyle } from '../ooxml/look.ts';
import { writeText } from '../ooxml/text.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { overStyle, themeFill } from '../paint/look.ts';
import type { Box } from './boxes.ts';
import { within } from './constraints.ts';
import { DEFAULTS } from './data.ts';
import { diagramSource } from './index.ts';
import { placeBoxes } from './layout.ts';
import { idOf, isSeen, labelOf, shapesOf } from './shapes.ts';

export interface DrawnDiagram {
  readonly shapes: readonly Shape[];
  withBoxes(data: XmlElement, drawing: string): XmlElement; // the data with the boxes in place of those that it had. `drawing` is the relationship to that
  drawing(context: WriteContext): XmlElement;
  boxId(name: string): string | undefined; // in the file, of the shape whose id ends with this, or else of the first shape of the point with this id
}

// Undefined where there is nothing to lay it out by: Office will do it then.
export function drawDiagram(diagram: DiagramFrame, media: Readonly<Record<string, Media>>, environment: DrawingEnvironment): DrawnDiagram | undefined {
  const source = diagramSource(diagram, media), { frame } = diagram, placed = source && frame && placeBoxes(source, frame.width, frame.height, environment);
  if (!placed) return undefined;
  const { root } = placed, shapes = shapesOf(placed, source, environment, ''), ids = idsOf([root, ...within(root)]), byName = new Map([...ids].map(([box, id]) => [idOf(box, ''), id]));
  const layout = source.layout.attributes['uniqueId'] ?? '', isReversed = diagram.content?.reversed === true;
  return {
    shapes,
    withBoxes: (data, drawing) => withBoxes(data, drawing, root, ids, layout, isReversed),
    drawing: (context) => writeDrawing(shapes, (id) => byName.get(id) ?? id, environment, context),
    boxId: (name) => {
      const seen = new Set(shapes.map(({ id }) => id)), first = [...ids].find(([box]) => box.point.id === name && seen.has(idOf(box, '')));
      return byName.get(name) ?? first?.[1];
    },
  };
}

// ---- the boxes ----

// A layout may make two boxes of the same name of a point.
function idsOf(boxes: readonly Box[]): Map<Box, string> {
  const used = new Set<string>(boxes.flatMap(({ written }) => written?.id ?? [])), kept = new Set<string>();
  return new Map(boxes.map((box) => {
    let id = box.written?.id ?? idFor(idOf(box, ''));
    for (let i = 2; kept.has(id) || (box.written?.id !== id && used.has(id)); i++) id = idFor(`${idOf(box, '')} ${i}`);
    kept.add(id);
    return [box, id];
  }));
}

function withBoxes(data: XmlElement, drawing: string, root: Box, ids: ReadonlyMap<Box, string>, presId: string, isReversed: boolean): XmlElement {
  const boxes = [root, ...within(root)], counts = Map.groupBy(boxes.filter(isSeen), labelOf), used = new Map<string, number>(), shown = new Map<string, number>();
  const next = (counter: Map<string, number>, key: string): number => { const at = counter.get(key) ?? 0; counter.set(key, at + 1); return at; };
  const connection = (type: string, from: string, box: Box, srcOrd: number, destOrd = 0): XmlElement =>
    xml('dgm:cxn', { modelId: idFor(`${type} ${from} ${ids.get(box)!}`), type, srcId: from, destId: ids.get(box)!, srcOrd, destOrd, presId });
  const points = boxes.map((box) => {
    const { name, point, written, defaults } = box, variables: Record<string, string | undefined> = Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, entryOf(point.variables, key) ?? (value === entryOf(DEFAULTS, key) ? '' : value)]));
    if ('dir' in defaults) variables['dir'] = isReversed ? 'rev' : '';
    // Of each label those that are seen are counted, and another one goes with the last before it.
    const looks = isShape(box) ? labelOf(box) : undefined, index = !looks ? undefined : isSeen(box) ? next(used, looks) : Math.max(0, (used.get(looks) ?? 0) - 1);
    const settings = { presAssocID: point.id, presName: name, presStyleLbl: looks, presStyleIdx: index === undefined ? undefined : String(index), presStyleCnt: String(counts.get(looks ?? '')?.length ?? 0) };
    const bare = written?.element ?? xml('dgm:pt', { modelId: ids.get(box)!, type: 'pres' }, xml('dgm:prSet'), xml('dgm:spPr'));
    return withSettings(bare, settings, Object.keys(variables).length ? variables : undefined);
  });
  const connections = boxes.flatMap((box) => [
    ...(box === root ? [connection('presOf', root.point.id, root, 0)] : []),
    ...(isShape(box) ? box.texts : []).map((text, i) => connection('presOf', text.id, box, next(shown, text.id), i)),
    ...box.children.map((one, i) => connection('presParOf', ids.get(box)!, one, i)),
  ]);
  const isOwn = ({ attributes: { type = '' } }: XmlElement): boolean => !type.startsWith('pres');
  const list = (name: string, more: readonly XmlElement[]): XmlElement => xml(name, null, [...elements(child(data, name))].filter(isOwn), more);
  const rest = [...elements(data)].filter(({ name }) => name !== 'dgm:ptLst' && name !== 'dgm:cxnLst' && name !== 'dgm:extLst'), extensions = [...elements(child(data, 'dgm:extLst'))].filter((one) => !child(one, 'dsp:dataModelExt'));
  return {
    ...data, children: [list('dgm:ptLst', points), list('dgm:cxnLst', connections), ...rest, xml('dgm:extLst', null, extensions,
      xml('a:ext', { uri: 'http://schemas.microsoft.com/office/drawing/2008/diagram' }, xml('dsp:dataModelExt', { relId: drawing, minVer: 'http://schemas.openxmlformats.org/drawingml/2006/diagram' })))],
  };
}

// One that only holds others shows nothing.
const isShape = ({ shape }: Box): boolean => !!shape?.attributes['type'];

// ---- the drawing ----

function writeDrawing(shapes: readonly Shape[], modelId: (id: string) => string, environment: DrawingEnvironment, context: WriteContext): XmlElement {
  const nameless = xml('dsp:cNvPr', { id: 0, name: '' });
  return xml('dsp:drawing', null, xml('dsp:spTree', null, xml('dsp:nvGrpSpPr', null, nameless, xml('dsp:cNvGrpSpPr')), xml('dsp:grpSpPr'), shapes.map((shape) => {
    const text = shape.text && textFrameOf(shape, environment);
    return xml('dsp:sp', { modelId: modelId(shape.id) },
      xml('dsp:nvSpPr', null, nameless, xml('dsp:cNvSpPr')),
      writeLook(withLooks(shape, environment), 'dsp:spPr', context, shape.frame),
      writeStyle(shape.style ?? {}, 'dsp:style'),
      shape.text && writeText(shape, 'dsp:txBody', context),
      text && writeFrame(text, 'dsp:txXfrm'));
  })));
}

// A shape there says itself what it takes from the theme: programs that show it do not all look that up.
function withLooks(shape: Shape, environment: DrawingEnvironment): Shape {
  const { fill, line, style } = shape, { theme } = environment;
  const own = overStyle(fill, style?.fill && colored(themeFill(style.fill, environment), style.fill.color)), themeLine = style?.line && colored(theme?.lines[style.line.index - 1], style.line.color);
  return { ...shape, ...(own && { fill: own }), ...((themeLine || line) && { line: { ...themeLine, ...line } }) };
}

// The look with a color in place of 'phClr', wherever in it that is.
function colored<T>(value: T, color: Color | undefined): T {
  if (typeof value !== 'object' || value === null || !color) return value;
  if (Array.isArray(value)) return value.map((one) => colored(one, color)) as T;
  if ('theme' in value && value.theme === 'phClr') { const changes = [...color.changes ?? [], ...(value as Color).changes ?? []]; return { ...color, ...(changes.length && { changes }) } as T; }
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, colored(inner, color)])) as T;
}

// Where its text is: every shape of a drawing says it.
function textFrameOf({ frame, geometry, textFrame }: Shape, { presets }: DrawingEnvironment): Frame | undefined {
  if (textFrame || !frame) return textFrame;
  const { textRect } = resolveGeometry(geometry, frame.width, frame.height, presets);
  return { ...frame, x: frame.x + textRect.x, y: frame.y + textRect.y, width: textRect.width, height: textRect.height };
}
