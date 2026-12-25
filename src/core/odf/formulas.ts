// A formula is an object in a frame: a document of its own whose content is MathML.
import { fromMathML } from '../math/mathml.ts';
import { child, serialize, type XmlElement } from '../package/xml.ts';
import type { OdfFile } from './package.ts';
import { readConfiguration } from './settings.ts';

const USUAL_SIZE = 12; // points, of formulas that do not say theirs

// That of a <draw:object>, if it is one.
export function readFormula(object: XmlElement, file: OdfFile): { readonly omml: string; readonly size: number } | undefined {
  const inner = child(object, 'math:math'), part = inner ? undefined : file.object(object.attributes['xlink:href'], object);
  const root = inner ?? (part && (part.isFlat ? child(child(part.xml('content.xml'), 'office:body'), 'math:math') : part.xml('content.xml')));
  return root?.name === 'math:math' ? { omml: serialize(fromMathML(root)), size: (part && Number(readConfiguration(part).get('BaseFontHeight'))) || USUAL_SIZE } : undefined;
}
