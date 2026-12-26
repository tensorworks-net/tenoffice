// How something stands in space. In a file of its own, for themes say it too, and every document has one.
import { elements, serialize, type XmlElement, type XmlRaw } from '../../package/xml.ts';
import { localName } from './values.ts';

// The camera and lights (a:scene3d) and the depth of the shape (a:sp3d) are kept as XML, one after the other. The styles
// of diagrams have the same in a namespace of their own.
export function readScene(parent: XmlElement | undefined): string | undefined {
  const found = [...elements(parent)].filter(({ name }) => /^(a|dgm):(scene3d|sp3d)$/.test(name));
  return found.length ? found.map((element) => serialize({ ...element, name: `a:${localName(element)}` })).join('') : undefined;
}
export const writeScene = (scene: string | undefined): XmlRaw | undefined => (scene ? { raw: scene } : undefined);
