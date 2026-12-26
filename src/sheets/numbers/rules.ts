// Rules by which cells are highlighted: Numbers has them as formulas in which a node stands for the cell itself, so all of them are rules
// with a formula here.
import type { Message } from '../../core/iwa/message.ts';
import type { Reading } from '../../core/iwa/reading.ts';
import { characterOf, colorOf } from '../../core/iwa/style.ts';
import type { IwaTable, TableCell } from '../../core/iwa/table.ts';
import { CELL } from '../../core/iwa/table-look.ts';
import { joined } from '../edit/ranges.ts';
import type { CellFormat, ConditionalFormat } from '../model.ts';
import { rangesName } from '../refs.ts';
import { formulaText, type FormulaContext } from './formula.ts';

const RULES = 6010;

// The cells that a list of things in the file is for, by the key that they have for it.
export class Places<Key> {
  readonly #cells = new Map<Key, TableCell[]>();
  add(key: Key, cell: TableCell): void { const cells = this.#cells.get(key); if (cells) cells.push(cell); else this.#cells.set(key, [cell]); }
  *[Symbol.iterator](): Generator<readonly [key: Key, ranges: string, first: TableCell]> {
    for (const [key, cells] of this.#cells) {
      const ranges = joined(cells.map(({ row, column }) => ({ top: row, left: column, bottom: row, right: column })));
      yield [key, rangesName(ranges), cells.find(({ row, column }) => row === ranges[0]!.top && column === ranges[0]!.left)!];
    }
  }
}

export function conditionsOf(reading: Reading, table: IwaTable, places: Places<number>, tableOf: FormulaContext['tableOf']): ConditionalFormat[] {
  const found: ConditionalFormat[] = [];
  for (const [key, ranges, { row, column }] of places) {
    for (const rule of reading.file.get(table.entry('condition', key)?.reference(9) ?? table.entry('condition', key)?.reference(4), RULES)?.messages(2) ?? []) {
      const formula = rule.message(1)?.message(1), text = formula && formulaText(formula, { row, column, tableOf });
      if (text !== undefined) found.push({ ranges, priority: found.length + 1, stop: true, format: lookOf(reading, rule), rule: { type: 'formula', formulas: [text] } });
    }
  }
  return found;
}

// Only what the rule changes.
function lookOf({ styles }: Reading, rule: Message): CellFormat {
  const { color, bold, italic, underline, strike } = characterOf(styles.own(rule.reference(3), 11)), fill = colorOf(styles.own(rule.reference(2), 11).message(CELL.fill)?.message(1));
  const font = { ...(color && { color }), ...(bold !== undefined && { bold }), ...(italic !== undefined && { italic }), ...(underline && { underline }), ...(strike && { strike }) };
  return { ...(Object.keys(font).length && { font }), ...(fill && { fill: { type: 'pattern' as const, pattern: 'solid' as const, color: fill } }) };
}
