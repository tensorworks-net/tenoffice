// How something stands in space. In a file of its own, for themes say it too, and every document has one.
import { elements, serialize, type XmlElement, type XmlRaw } from '../../package/xml.ts';
import { localName } from './values.ts';

// The camera and lights (a:scene3d) and the depth of the shape (a:sp3d) are kept as XML, one after the other. The styles
// of diagrams have the same in a namespace of their own.
export const readScene = (parent: XmlElement | undefined): string | undefined => sceneIn(parent, /^(a|dgm):(scene3d|sp3d)$/);
// Of a whole diagram, which has no depth; and of a box in one that has a camera, which has only that.
export const readStage = (parent: XmlElement | undefined): string | undefined => sceneIn(parent, /^(a|dgm):scene3d$/);
export const readDepth = (parent: XmlElement | undefined): string | undefined => sceneIn(parent, /^(a|dgm):sp3d$/);

function sceneIn(parent: XmlElement | undefined, names: RegExp): string | undefined {
  const found = [...elements(parent)].filter(({ name }) => names.test(name));
  return found.length ? found.map((element) => serialize({ ...element, name: `a:${localName(element)}` })).join('') : undefined;
}
export const writeScene = (scene: string | undefined): XmlRaw | undefined => (scene ? { raw: scene } : undefined);
