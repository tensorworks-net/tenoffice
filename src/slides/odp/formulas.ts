// Formulas are objects in frames of their own there, and text here: a text box with an equation in it.
import type { Drawing, TextMath } from '../../core/drawing/model.ts';
import type { OdfInput } from '../../core/odf/context.ts';
import { readFormula } from '../../core/odf/formulas.ts';
import type { XmlElement } from '../../core/package/xml.ts';
import { embedded, paragraph } from '../../core/text/text.ts';

const NONE = { type: 'none' } as const;

export function readFormulaBox(object: XmlElement, { file }: OdfInput): Drawing | undefined {
  const formula = readFormula(object, file);
  if (!formula) return undefined;
  const { omml, size } = formula;
  return {
    type: 'shape', id: '', textBox: true, geometry: { preset: 'rect' }, fill: NONE, line: { fill: NONE },
    text: { blocks: [paragraph([embedded({ type: 'math', omml } as TextMath, { size })], { align: 'center' })] },
    body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0, anchor: 'center', wrap: false },
  };
}
