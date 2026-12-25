// ActiveX controls of a slide (p:controls): buttons, players and the like, on top of its shapes and seen as they last
// looked. In the model each is an object that has the p:control, with the name of its part, as its `extra`.
import type { Drawing, ObjectFrame } from '../model.ts';
import { attribute, child, isElement, xml, type XmlElement } from '../../package/xml.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { readDrawing, writeDrawing } from './drawing.ts';
import { leftover, withExtra } from './extra.ts';
import { legacyPicture } from './frame.ts';
import { defined } from './values.ts';

export const isControl = (drawing: Drawing): drawing is ObjectFrame & { readonly extra: string } => drawing.type === 'object' && drawing.extra?.startsWith('<p:control') === true;

// `rest` has those of which no picture is found.
export function readControls(element: XmlElement | undefined, context: ReadContext): { readonly controls: ObjectFrame[]; readonly rest?: XmlElement } {
  const controls: ObjectFrame[] = [];
  const rest = element?.children.filter((node) => {
    const control = isElement(node) ? readControl(node, context) : undefined;
    if (control) controls.push(control);
    return isElement(node) && !control;
  });
  return { controls, ...(rest?.length && { rest: { ...element!, children: rest } }) };
}

function readControl(element: XmlElement, context: ReadContext): ObjectFrame | undefined {
  const control = element.name === 'p:control' ? element : child(element, 'mc:Fallback', 'p:control') ?? child(element, 'mc:Choice', 'p:control');
  const drawn = child(control, 'p:pic'), picture = drawn && readDrawing(drawn, context), extra = leftover(control, context);
  if (!control || extra === undefined) return undefined;
  if (picture?.type !== 'picture') {
    const old = legacyPicture(attribute(control, 'spid'), context), name = attribute(control, 'name');
    return old.image && { type: 'object', id: context.ids?.another() ?? '0', ...(name && { name }), ...old, extra };
  }
  const { geometry: _, fill, line, effects, style, scene3d, blackWhite, media: __, ...base } = picture;
  const look = defined<NonNullable<ObjectFrame['look']>>({ fill, line, effects, style, scene3d, blackWhite });
  return { ...base, type: 'object', ...(Object.keys(look).length && { look }), extra };
}

export function writeControls(controls: readonly ObjectFrame[], context: WriteContext): XmlElement {
  return xml('p:controls', null, controls.map(({ image = { type: 'image' }, look, extra, icon: _, ...base }) =>
    withExtra(xml('p:control', null, writeDrawing({ ...base, ...look, type: 'picture', image }, 'p', context)), extra, context)));
}
