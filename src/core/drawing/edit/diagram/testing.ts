// Diagrams edited at random, for tests.
import { pick, type Dice } from '../../../../../test/dice.ts';
import { get, type Edit, type Path } from '../../../document/op.ts';
import { richText, textLength, type RichText } from '../../../text/text.ts';
import type { DiagramFrame, ShapeStyle } from '../../model.ts';
import {
  addPoint, DIAGRAM_COLORS, DIAGRAM_LAYOUTS, DIAGRAM_STYLES, demote, joinPoint, movePoints, placePoints, pointPath, promote, removePoints, resetDiagram, setBranch, setColors, setLayout, setPointLook, setReversed, setStyle, splitPoint,
  type DiagramSelection,
} from './index.ts';

type Command = (document: unknown, selection: DiagramSelection, roll: Dice, any: () => Path) => Edit<unknown>;
const COLOR = { theme: 'accent2' } as const, STYLE: ShapeStyle = { line: { index: 2, color: COLOR }, fill: { index: 1, color: COLOR }, effect: { index: 0, color: COLOR }, font: { role: 'minor', color: { theme: 'lt1' } } };
const TEXTS = ['New', 'Some more words than before', ''];

const COMMANDS: Readonly<Record<string, Command>> = {
  add: (document, selection, roll) => addPoint(document, selection, pick(roll, ['after', 'before', 'above', 'below', 'assistant']), richText(pick(roll, TEXTS))),
  remove: (document, selection, roll) => removePoints(document, selection, roll(3) === 0),
  promote, demote,
  move: (document, selection, roll) => movePoints(document, selection, pick(roll, ['up', 'down'])),
  place: (document, selection, roll, any) => placePoints(document, selection, { path: any() }, pick(roll, ['before', 'after', 'below'])),
  split: (document, selection, roll) => { const path = [...selection.points[0]!.path, 'text']; return splitPoint(document, { path, offset: roll(1 + textLength(get(document, path) as RichText)) }); },
  join: (document, selection) => joinPoint(document, { path: [...selection.points[0]!.path, 'text'], offset: 0 }),
  branch: (document, selection, roll) => setBranch(document, selection, pick(roll, ['standard', 'both', 'left', 'right', null])),
  look: (document, selection, roll) => setPointLook(document, selection, pick(roll, [{ fill: { type: 'solid', color: { rgb: 'FF8800' } } }, { fill: null }, { style: STYLE }, { style: null }, undefined])),
  layout: (document, selection, roll) => setLayout(document, selection, pick(roll, DIAGRAM_LAYOUTS).id),
  colors: (document, selection, roll) => setColors(document, selection, pick(roll, DIAGRAM_COLORS).id),
  style: (document, selection, roll) => setStyle(document, selection, pick(roll, DIAGRAM_STYLES).id),
  reversed: (document, selection, roll) => setReversed(document, selection, roll(2) === 0),
  reset: (document, selection) => resetDiagram(document, selection),
};

// Undefined if what came up is not possible.
export function randomDiagramEdit(document: unknown, path: Path, roll: Dice): { readonly name: string; readonly edit: Edit<unknown> } | undefined {
  const count = (get(document, path) as DiagramFrame).content?.points.length ?? 0, any = (): Path => pointPath(path, roll(count)), name = pick(roll, Object.keys(COMMANDS));
  if (!count && name !== 'add') return undefined;
  const points = count ? Array.from({ length: 1 + roll(2) }, () => ({ path: any() })) : [], edit = COMMANDS[name]!(document, { diagram: { path }, points }, roll, any);
  return edit.ops.length ? { name, edit } : undefined;
}
