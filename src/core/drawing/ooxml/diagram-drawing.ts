// The drawing that Office's files have of a diagram (dsp:drawing), for programs that cannot lay it out: its shapes, each
// with the id of the box in the data that it shows. MS-ODRAWXML 2.7.
import { child, elements, xml, type XmlElement } from '../../package/xml.ts';
import type { Drawing, Frame, Shape } from '../model.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { changed, withTextColors, type DiagramColors } from './diagram-text.ts';
import { readDrawings, writeProperties } from './drawing.ts';
import { writeFrame } from './geometry.ts';
import { ShapeIds } from './ids.ts';
import { writeLook, writeStyle } from './look.ts';
import { writeText } from './text.ts';

// The shapes have the ids '<the diagram's>/<the box's>', for their numbers are all 0.
export function readDrawn(drawing: XmlElement, parts: DiagramColors, id: string, context: ReadContext): Drawing[] {
  const tree = child(drawing, 'dsp:spTree');
  const names = new Map([...elements(tree, 'dsp:sp')].flatMap((shape) => {
    const own = child(shape, 'dsp:nvSpPr', 'dsp:cNvPr'), box = shape.attributes['modelId'];
    return own && box ? [[own, box] as const] : [];
  }));
  return readDrawings(tree && withTextColors(tree, parts), { ...context, ids: new ShapeIds(drawing, `${id}/`, names) });
}

export const boxOf = ({ id }: Pick<Drawing, 'id'>): string => id.slice(id.indexOf('/') + 1);

const NAMELESS = { id: 0, name: '' };

// `place`: where its text is, which every shape there says.
export const writeDrawnShape = (shape: Shape, box: string, place: Frame | undefined, context: WriteContext): XmlElement => xml('dsp:sp', { modelId: box },
  changed(writeProperties('shape', shape, 'dsp', context), 'dsp:cNvPr', (own) => ({ ...own, attributes: { ...own.attributes, id: '0' } })),
  writeLook(shape, 'dsp:spPr', context, shape.frame),
  writeStyle(shape.style ?? {}, 'dsp:style'),
  shape.text && writeText(shape, 'dsp:txBody', context),
  shape.text && place && writeFrame(place, 'dsp:txXfrm'));

export const writeDrawn = (shapes: readonly XmlElement[]): XmlElement =>
  xml('dsp:drawing', null, xml('dsp:spTree', null, xml('dsp:nvGrpSpPr', null, xml('dsp:cNvPr', NAMELESS), xml('dsp:cNvGrpSpPr')), xml('dsp:grpSpPr'), shapes));

// ---- changing one ----

export type ShapeKey = keyof Shape;
export interface ShapeChange { readonly from: Shape; readonly to: Shape; readonly keys: ReadonlySet<ShapeKey> }
export const LOOK_KEYS = ['fill', 'line', 'effects', 'scene3d', 'blackWhite'] as const satisfies readonly ShapeKey[];
export const NAME_KEYS = ['name', 'title', 'description', 'decorative', 'link', 'hoverLink'] as const satisfies readonly ShapeKey[];

// What each part of a shape says. For the rest of what shapes can have there is no place.
const SAYS: readonly (readonly [part: string, keys: readonly ShapeKey[]])[] = [
  ['dsp:nvSpPr', NAME_KEYS], ['dsp:spPr', ['frame', 'geometry', ...LOOK_KEYS]], ['dsp:style', ['style']], ['dsp:txBody', ['text', 'body', 'listStyle']], ['dsp:txXfrm', ['textFrame']],
];
export const DRAWN_KEYS: ReadonlySet<ShapeKey> = new Set(SAYS.flatMap(([, keys]) => keys));

// The drawing with some of its shapes changed, by their places. Parts of them that say nothing else than before stay as they were.
export function withShapes(drawing: XmlElement, changes: ReadonlyMap<number, ShapeChange>, context: WriteContext): XmlElement {
  let at = 0;
  return changed(drawing, 'dsp:spTree', (tree) => changed(tree, 'dsp:sp', (old) => {
    const change = changes.get(at++);
    if (!change) return old;
    const { to, keys } = change, written = writeDrawnShape(to, old.attributes['modelId'] ?? '', to.textFrame ?? to.frame, context);
    const parts = SAYS.flatMap(([name, own]) => child(own.some((key) => keys.has(key)) ? written : old, name) ?? []);
    return { ...old, children: [...parts, ...elements(old, 'dsp:extLst')] };
  }));
}
