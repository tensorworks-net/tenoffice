// The formulas of a workbook as they are compiled: one program for all that say the same from where they stand.
import { compile, type Context, type Program } from './compile.ts';
import { findFunction, isKnownFunction, loadFunctions } from './functions/index.ts';
import type { Node } from './ast.ts';
import type { Formula } from './graph.ts';
import { relativeKey } from './key.ts';
import { tryParse } from './parse.ts';
import type { Definition } from './signature.ts';

const MOST_TEXTS = 10_000;                 // to be kept: INDIRECT can make any number
const MOST_PARSED = 500;
const MOST_KEPT = 200_000;

// Where a formula is, and what it is to give.
type Stands = Pick<Formula, 'sheet' | 'row' | 'column' | 'kind'>;
const everywhereKey = (prefix: string, text: string): string => `\x03${prefix}${text}`;

export class Programs {
  readonly missing = new Set<string>();    // functions that are used and not loaded
  readonly #context: Context;
  readonly #ofCells = new Map<string, Program>();
  readonly #ofTexts = new Map<string, Program>(); // of formulas in strings
  readonly #parsed = new Map<string, Node | undefined>(); // the last ones
  #repeated: { readonly text: string; readonly prefix: string; readonly program: Program } | undefined; // the last text that came again

  constructor(context: Context) {
    this.#context = context;
  }

  // A name may mean something else on another sheet, then each has its own. Some programs write the very same text into cell after
  // cell, a million times 'A1+1' with no $. What means something else in each cell does so only by its relative places: so if a
  // text comes again and none was relative to the cell in the same way, it is compiled for the places that it names.
  of(text: string, { sheet, row, column, kind }: Stands): Program {
    const prefix = this.#prefix(sheet, kind);
    if (this.#repeated?.text === text && this.#repeated.prefix === prefix) return this.#repeated.program;
    const key = prefix + relativeKey(text, row, column), known = this.#ofCells.get(key);
    if (known) return known;
    const isAgain = this.#parsed.has(text), node = isAgain ? this.#parsed.get(text) : tryParse(text);
    if (!isAgain) {
      if (this.#parsed.size >= MOST_PARSED) this.#parsed.clear();
      this.#parsed.set(text, node);
    }
    const name = isAgain ? everywhereKey(prefix, text) : key;
    let program = this.#ofCells.get(name);
    if (!program) this.#ofCells.set(name, (program = compile(node, isAgain ? undefined : { row, column }, sheet, kind !== 'cell', this.#context)));
    if (isAgain) this.#repeated = { text, prefix, program };
    return program;
  }

  #prefix(sheet: number, kind: Formula['kind']): string {
    return `${kind === 'cell' ? '' : '{'}${this.#context.directory.hasSheetNames ? `${sheet}!` : ''}`;
  }

  // For all formulas that shared a program before some lines came or went, by what one of them says now.
  after(program: Program, text: string, { sheet, row, column, kind }: Stands): Program {
    const { everywhere } = program, prefix = this.#prefix(sheet, kind);
    const key = everywhere ? everywhereKey(prefix, text) : prefix + relativeKey(text, row, column);
    let next = this.#ofCells.get(key);
    if (!next) this.#ofCells.set(key, (next = compile(tryParse(text), everywhere ? undefined : { row, column }, sheet, kind !== 'cell', this.#context)));
    return next;
  }

  // Forgets what has another meaning now that names, tables or the workbook changed.
  dropNamed(): void {
    this.#repeated = undefined;
    this.#ofTexts.clear();
    if (this.#ofCells.size > MOST_KEPT) this.#ofCells.clear(); // those in use stay with their formulas
    else for (const [key, { named }] of this.#ofCells) if (named) this.#ofCells.delete(key);
  }

  // Of a formula that is in no cell. Its places are as seen from `base`.
  ofText(text: string, sheet: number, base: { readonly row: number; readonly column: number }): Program {
    const key = `${sheet}!${relativeKey(text, base.row, base.column)}`;
    let program = this.#ofTexts.get(key);
    if (!program) {
      if (this.#ofTexts.size >= MOST_TEXTS) this.#ofTexts.clear();
      program = compile(tryParse(text), base, sheet, true, this.#context);
      this.#ofTexts.set(key, program);
    }
    return program;
  }

  clear(): void {
    this.#repeated = undefined;
    this.#ofCells.clear();
    this.#ofTexts.clear();
  }

  find(name: string): Definition | undefined {
    const found = findFunction(name);
    if (!found && isKnownFunction(name)) this.missing.add(name.toUpperCase());
    return found;
  }

  // Loads the functions that are missing and gives their names. What was compiled without them is forgotten.
  async load(): Promise<readonly string[]> {
    const names = [...this.missing];
    await loadFunctions(names);
    this.missing.clear();
    this.clear();
    return names;
  }
}
