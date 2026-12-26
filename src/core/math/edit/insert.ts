// What every application has of equations before there is one: the key for a new one, and loading what writes in them (writing.ts).
import type { Command, KeyPress, Typing } from '../../text/edit/input/index.ts';
import type { MathChange } from './rows.ts';
import { isMac } from '../../text/edit/input/keys.ts';
import { serialize, xml } from '../../package/nodes.ts';
import { sliceText } from '../../text/delta.ts';
import { equationOf, rangeOf, select, textOf, type TextEdit, type TextSelection } from '../../text/edit/selection.ts';
import { insertEmbed } from '../../text/edit/type.ts';
import { blockLength, isParagraph, locate, plainText, type Embed } from '../../text/text.ts';

type Writing = typeof import('./writing.ts');

// `now` as soon as it is there. Without a network the next time tries again.
export class Equations {
  now: Writing | undefined;
  #loading: Promise<Writing> | undefined;

  load(): Promise<Writing> {
    return (this.#loading ??= import('./writing.ts').then((all) => (this.now = all)).catch((problem: unknown) => {
      this.#loading = undefined;
      throw problem;
    }));
  }
  // For whoever does not wait for it.
  prepare(): void { if (!this.now) this.load().catch(() => {}); }
  // For `Commands.ready`: who is in an equation waits with what is typed, or it would be in place of the equation.
  ready(selection: TextSelection): Promise<unknown> | undefined { return equationOf(selection) && !this.now ? this.load().catch(() => {}) : undefined; }
  type(document: unknown, selection: TextSelection, typing: Typing, recorded?: Parameters<Writing['type']>[3]): TextEdit | undefined {
    return this.now ? this.now.type(document, selection, typing, recorded) : equationOf(selection) && { ops: [], selection };
  }
}

// The commands for buttons that an application's input has.
export interface EquationCommands<D, S> {
  // `input.run(input.newEquation)`: where somebody writes. The key for it is Alt and =.
  readonly newEquation: Command<D, S>;
  // On the equation in which somebody writes: `input.run(input.onEquation(insertStructure(…)))`.
  readonly onEquation: (...changes: readonly MathChange[]) => Command<D, S>;
}

// Alt and =, on a Mac Control and =, as in Office.
export const isEquationKey = ({ key, code, altKey, ctrlKey, metaKey, shiftKey }: KeyPress): boolean =>
  (key === '=' || code === 'Equal') && !shiftKey && !metaKey && (isMac() ? ctrlKey && !altKey : altKey && !ctrlKey);

interface NewEquation extends Embed {
  readonly type: 'math';
  readonly omml: string;
  readonly display?: unknown;
}
export interface InsertOptions<D> {
  readonly display?: unknown;              // how one stands that has its paragraph for itself, as the document's model has it
  readonly insert?: (document: D, selection: TextSelection, embed: NewEquation) => TextEdit; // if that is more than core/text/edit does
}

// A new equation in a text, for somebody to write in. What is selected becomes what is in it, as in Word.
export function insertEquation<D>(document: D, selection: TextSelection, { display, insert = insertEmbed }: InsertOptions<D> = {}): TextEdit {
  const { path, from, to } = rangeOf(document, selection), all = textOf(document, path), own = plainText(sliceText(all, from, to), () => '\n'), text = own.includes('\n') ? '' : own;
  const { index } = locate(all, from), paragraph = all.blocks[index], isAlone = isParagraph(paragraph) && blockLength(paragraph) - (paragraph.open ? 0 : 1) === text.length;
  const omml = serialize(xml('m:oMath', null, text ? xml('m:r', null, xml('m:t', { 'xml:space': 'preserve' }, text)) : undefined)), end = { row: [0], offset: text.length };
  const { ops } = insert(document, selection, { type: 'math', omml, ...(isAlone && display !== undefined && { display }) });
  return { ops, selection: { ...select(path, from, from + 1), equation: { anchor: end, focus: end } } };
}
