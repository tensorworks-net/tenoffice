// What the definitions of diagrams have in common.
import type { XmlElement } from '../../../../package/xml.ts';
import { box, by, each, says, when, yields } from '../definition.ts';

export const DIR = { dir: undefined, resizeHandles: 'exact' }, BULLETS = { bulletEnabled: 1 }, HEADING = { chMax: 0, bulletEnabled: 1 };
export const margins = (aside: number, upright: number): readonly string[] => [`lMarg = primFontSz * ${aside}`, `rMarg = primFontSz * ${aside}`, `tMarg = primFontSz * ${upright}`, `bMarg = primFontSz * ${upright}`];
export const SHRINKS = yields('primFontSz 5');
export const nodes = (...content: readonly XmlElement[]): XmlElement => each('ch', 'node', {}, ...content);
// For the child of this number, or if there are not so many the other.
export const ofChild = (nth: number, content: XmlElement, none?: XmlElement): XmlElement => {
  const one = each('ch', 'node', { st: nth, cnt: 1 }, content);
  return none ? when(`cnt ch node >= ${nth}`, [one], [none]) : one;
};
export const HAS_CHILDREN = 'cnt ch node >= 1';

export const ARROW = { begPts: 'auto', endPts: 'auto' };
// An arrow to the next one, with the text of the transition on it.
export const arrow = (name: string, parameters: Readonly<Record<string, string>> = ARROW, ...constraints: readonly string[]): XmlElement =>
  box(name, by('conn', parameters), { label: 'sibTrans2D1', shape: 'conn', shows: 'self' }, says(...constraints),
    box('connectorText', by('tx', { autoTxRot: 'grav' }), { label: 'sibTrans2D1', shape: 'conn', unseen: true, shows: 'self' }, says('lMarg = 0', 'rMarg = 0', 'tMarg = 0', 'bMarg = 0'), SHRINKS));
