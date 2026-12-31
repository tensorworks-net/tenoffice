// Writer names the next frame, Word the text shared by all the boxes and the position in it.
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { child, elements, type XmlElement } from '../../core/package/xml.ts';
import { linkedBoxes } from '../layout/linked.ts';
import type { WordDocument } from '../model.ts';
import { drawingsIn } from '../walk.ts';

type Flow = NonNullable<Shape['textFlow']>;
export type FrameFlows = ReadonlyMap<XmlElement, Flow>;
type FrameNames = ReadonlyMap<Flow, { readonly name: string; readonly next?: string }>;

// A continuation frame typically has a single empty paragraph. Never replace text of its own, even in a broken chain.
const empty = (box: XmlElement): boolean => {
  for (const block of elements(box)) if (block.name !== 'text:p' || block.children.length) return false;
  return true;
};

// Links can point backwards in the XML, even across cells and pages. Only follow unambiguous names within this story.
export function frameFlows(frames: readonly XmlElement[], count: (what: string) => number): FrameFlows {
  const targets = new Map<string, XmlElement | undefined>(), after = new Map<XmlElement, string>(), result = new Map<XmlElement, Flow>();
  for (const frame of frames) {
    const box = child(frame, 'draw:text-box');
    if (!box) continue;
    const name = frame.attributes['draw:name'], next = box.attributes['draw:chain-next-name'];
    if (name) targets.set(name, !targets.has(name) && empty(box) ? frame : undefined);
    if (next) after.set(frame, next);
  }
  const followed = new Set<XmlElement>(), links = new Map<XmlElement, XmlElement>();
  for (const [frame, name] of after) {
    const next = targets.get(name);
    if (!next || frame === next || followed.has(next)) continue;
    followed.add(next);
    links.set(frame, next);
  }
  // A cycle has no head and therefore no text to flow.
  for (const first of links.keys()) {
    if (followed.has(first)) continue;
    const id = String(count('frame chain'));
    let part = 0;
    for (let frame: XmlElement | undefined = first; frame; frame = links.get(frame)) result.set(frame, { id, part: part++ });
  }
  return result;
}

// Only a frame can send its text on in Writer. Other outlines and rotated text need a drawing shape.
const canChain = ({ frame, geometry, connector, body, scene3d }: Shape): boolean =>
  !frame?.rotation && !frame?.flipV && !connector && (!body?.warp || body.warp.preset === 'textNoShape') && !scene3d && (!geometry || ('preset' in geometry && geometry.preset === 'rect'));
const linked = (drawing: Drawing): boolean => drawing.type === 'group' ? drawing.children.some(linked) : drawing.type === 'shape' && drawing.textFlow !== undefined;

export function frameNames(document: WordDocument, drawings: readonly Drawing[]): FrameNames {
  const result = new Map<Flow, { name: string; next?: string }>();
  if (!drawings.some(linked)) return result;
  const taken = new Set<string>(), kept = new Set<string>();
  for (const drawing of drawings) for (const shape of drawingsIn(drawing)) if (shape.name) {
    taken.add(shape.name);
    if (shape.type !== 'shape' || !shape.textFlow) kept.add(shape.name);
  }
  let serial = 0;
  for (const boxes of new Set(linkedBoxes(document).values())) {
    if (boxes.length < 2 || boxes[0]!.shape.textFlow!.part || boxes.some(({ shape }) => !canChain(shape))) continue;
    let previous: { name: string; next?: string } | undefined;
    for (const { shape } of boxes) {
      let name = shape.name;
      if (!name || kept.has(name)) {
        do name = `Frame${++serial}`; while (taken.has(name));
      }
      kept.add(name);
      if (previous) previous.next = name;
      result.set(shape.textFlow!, (previous = { name }));
    }
  }
  return result;
}
