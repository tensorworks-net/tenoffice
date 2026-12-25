// Commands on an equation in a document, as docs/architecture.md has them: `edit(document, selection, …changes)` gives the
// operations and the selection after them. The changes themselves know nothing of documents: typeText, deleteText,
// insertStructure, formatMath… The selection is where the equation is, and two places in it.
import { get, type Edit, type Path } from '../../document/op.ts';
import { setProps } from '../../document/patch.ts';
import type { MathSelection } from '../caret.ts';
import { rowAt, rowLength, type Equation, type MathPlace } from '../model.ts';
import { equationIn, equationText } from '../omml.ts';
import type { MathChange } from './rows.ts';

export { breakLine, deleteText, insertRow, insertStructure, insertText, typeText } from './typing.ts';
export * from './structures.ts';
export { tracking } from './tracking.ts';
export { buildDown, buildUp, formatMath, formattingAt, type MathFormatting } from './format.ts';
export type { MathChange, MathState } from './rows.ts';

export interface EquationSelection extends MathSelection {
  readonly path: Path;                     // of the object that has the equation in it
}

interface Embedded {
  readonly omml: string;
}

export function equationAt(document: unknown, path: Path): Equation | undefined {
  const embed = get(document, path) as Partial<Embedded> | undefined;
  return typeof embed?.omml === 'string' ? equationIn(embed as Embedded) : undefined;
}

// Someone else may have changed the equation meanwhile: a place that is gone becomes the end of what is left around it.
export function settled(equation: Equation, { row, offset }: MathPlace): MathPlace {
  for (let path = row; path.length; path = path.slice(0, -2)) {
    const own = rowAt(equation, path);
    if (own) return { row: path, offset: Math.min(path.length === row.length ? offset : path.length < row.length ? row[path.length]! + 1 : 0, rowLength(own)) };
  }
  return { row: [0], offset: 0 };
}

export function editEquation(document: unknown, selection: EquationSelection, ...changes: readonly MathChange[]): Edit<EquationSelection> {
  const { path } = selection, equation = equationAt(document, path);
  if (!equation) return { ops: [], selection };
  const before = { equation, selection: { anchor: settled(equation, selection.anchor), focus: settled(equation, selection.focus) } };
  const after = changes.reduce((state, change) => change(state), before);
  return { ops: after.equation === equation ? [] : setProps<Embedded>(document, path, { omml: equationText(after.equation) }), selection: { path, ...after.selection } };
}
