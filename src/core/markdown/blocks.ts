// The blocks of a Markdown text by the CommonMark specification 0.31, with GitHub's tables and footnotes: paragraphs,
// headings, code and so on within quotations and lists. A line first goes through the blocks that are open and may go on in
// it, then may begin new ones, and what is left is text. What is in the text is for inlines.ts.

export interface Node {
  type: 'document' | 'quote' | 'list' | 'item' | 'note' | 'paragraph' | 'heading' | 'code' | 'math' | 'html' | 'rule' | 'table' | 'nothing';
  readonly children: Node[];
  readonly first: number;                  // lines, counted from 0
  last: number;                            // the last that is not empty
  text: string;                            // of those without children
  readonly level?: number;                 // of a heading
  readonly info?: string;                  // code: what stands behind the fence
  readonly list?: ListKind;                // a list, and an item for itself
  readonly name?: string;                  // of a note
  readonly rows?: string[][];              // a table: its head is the first
  readonly aligns?: readonly (string | undefined)[];
  tight?: boolean;                         // a list without empty lines
}
interface ListKind {
  readonly mark: string;                   // the bullet, or what stands behind the number
  readonly start?: number;                 // of a numbered one
}

// A block that may go on. `goesOn` takes from the line what belongs to the block and says whether it is still in it.
interface Open {
  readonly node: Node;
  readonly goesOn: (line: Line) => boolean | 'done'; // done: it was the last line, and is all taken
  readonly takesLines?: boolean;           // of text, whatever stands there
  readonly lines: string[];
}

export interface BlockOptions {
  readonly github: boolean;
  readonly math: boolean;
}
export interface Reference {
  readonly url: string;
  readonly title?: string;
}
// Takes the definitions of links from the start of a paragraph and says what is left.
export type TakeReferences = (text: string) => string;

const DEEPEST = 100, CODE_INDENT = 4;
const LEAVES: ReadonlySet<Node['type']> = new Set(['paragraph', 'heading', 'code', 'math', 'html', 'rule', 'table', 'nothing']);

// A line and how far it has been read, in letters and in columns: a tab goes to the next that 4 divides, and only part of it
// may have been used up.
class Line {
  readonly text: string;
  at = 0;
  column = 0;
  #tabLeft = 0;                            // columns of a tab that `at` is behind
  #next: { readonly at: number; readonly column: number } | undefined;

  constructor(text: string) {
    this.text = text;
  }
  get next(): { readonly at: number; readonly column: number } { // the first that is not a space
    if (this.#next) return this.#next;
    let { at, column } = this;
    column += this.#tabLeft;
    for (; at < this.text.length; at++) { if (this.text[at] === ' ') column++; else if (this.text[at] === '\t') column += 4 - (column % 4); else break; }
    return this.#next = { at, column };
  }
  get indent(): number { return this.next.column - this.column; }
  get isBlank(): boolean { return this.next.at >= this.text.length; }
  get isCode(): boolean { return this.indent >= CODE_INDENT; }
  get rest(): string { return this.text.slice(this.next.at); }

  skipSpaces(): void { ({ at: this.at, column: this.column } = this.next); this.#tabLeft = 0; this.#next = undefined; }
  letters(count: number): void { this.skipSpaces(); this.at += count; this.column += count; this.#next = undefined; }
  // Where the first is that is not a space stays the same: lines are not looked through again for every list around them.
  columns(count: number): void {
    for (; count > 0; ) {
      if (this.#tabLeft) { const used = Math.min(count, this.#tabLeft); this.#tabLeft -= used; this.column += used; count -= used; continue; }
      const letter = this.text[this.at];
      if (letter === ' ') { this.at++; this.column++; count--; } else if (letter === '\t') { this.#tabLeft = 4 - (this.column % 4); this.at++; } else return;
    }
  }
  // What is left, with the spaces that are left of a tab.
  take(): string { return ' '.repeat(this.#tabLeft) + this.text.slice(this.at); }
}

// ---- what begins a block ----

const RULE = /^(?:\*[ \t]*){3,}$|^(?:_[ \t]*){3,}$|^(?:-[ \t]*){3,}$/, HEADING = /^(#{1,6})(?:[ \t]+|$)/, UNDERLINE = /^(=+|-+)[ \t]*$/, FENCE = /^(`{3,})([^`]*)$|^(~{3,})(?!~)(.*)$/;
const ITEM = /^(?:([*+-])|(\d{1,9})([.)]))(?=[ \t]|$)/, NOTE = /^\[\^([^\s\]]+)\]:/, DELIMITERS = /^\|?[ \t]*:?-+:?(?:[ \t]*\|[ \t]*:?-+:?)*[ \t]*(?:\|[ \t]*)?$/;
const BLOCK_TAGS = 'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul';
const ATTRIBUTE = `\\s+[a-zA-Z_:][\\w.:-]*(?:\\s*=\\s*(?:[^\\s"'=<>\`]+|'[^']*'|"[^"]*"))?`;
export const OPEN_TAG = `<[a-zA-Z][a-zA-Z0-9-]*(?:${ATTRIBUTE})*\\s*/?>`, CLOSE_TAG = '</[a-zA-Z][a-zA-Z0-9-]*\\s*>';
// How HTML begins and ends that Markdown leaves alone. Those without an end go on to an empty line.
const HTML: readonly (readonly [begin: RegExp, end?: RegExp])[] = [
  [/^<(?:script|pre|style|textarea)(?:[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i], [/^<!--/, /-->/], [/^<\?/, /\?>/], [/^<![a-zA-Z]/, />/], [/^<!\[CDATA\[/, /\]\]>/],
  [new RegExp(`^</?(?:${BLOCK_TAGS})(?:\\s|/?>|$)`, 'i')], [new RegExp(`^(?:${OPEN_TAG}|${CLOSE_TAG})\\s*$`)],
];
const ANY_TAG = HTML.length - 1;           // the only one that is no end of a paragraph

export function parseBlocks(source: string, options: BlockOptions, takeReferences: TakeReferences): Node {
  return new BlockParser(options, takeReferences).parse(source);
}

class BlockParser {
  readonly #github: boolean;
  readonly #math: boolean;
  readonly #takeReferences: TakeReferences;
  readonly #open: Open[] = [];             // from the document inward
  #number = 0;                             // of the line
  #lastFormulaEnd = -1;                    // the last line that could end a formula

  constructor({ github, math }: BlockOptions, takeReferences: TakeReferences) {
    [this.#github, this.#math, this.#takeReferences] = [github, math, takeReferences];
  }

  parse(source: string): Node {
    const document = this.#begin({ type: 'document' }, () => true), lines = source.replace(/\0/g, '\ufffd').split(/\r\n|\n|\r/);
    if (lines.at(-1) === '') lines.pop();
    if (this.#math) this.#lastFormulaEnd = lines.findLastIndex((line) => FORMULA_END.test(line));
    for (const text of lines) { this.#line(new Line(text)); this.#number++; }
    this.#close(0);
    return document.node;
  }

  get #tip(): Open { return this.#open.at(-1)!; }

  #begin(node: Partial<Node> & Pick<Node, 'type'>, goesOn: Open['goesOn'], takesLines = false): Open {
    const open: Open = { node: { children: [], first: this.#number, last: this.#number, text: '', ...node }, goesOn, takesLines, lines: [] };
    // Text cannot have blocks in it, and a list only items.
    while (LEAVES.has(this.#open.at(-1)?.node.type ?? 'document') || (node.type !== 'item' && this.#open.at(-1)?.node.type === 'list')) this.#close(this.#open.length - 1);
    this.#open.at(-1)?.node.children.push(open.node);
    this.#open.push(open);
    return open;
  }

  // Everything from this depth on is over.
  #close(to: number): void {
    while (this.#open.length > to) {
      const { node, lines } = this.#open.pop()!, parent = this.#open.at(-1)?.node;
      if (node.type === 'paragraph') this.#finishParagraph(node, lines);
      else if (node.type === 'code') node.text = codeOf(node, lines);
      else if (node.type === 'math') node.text = lines.join('\n').replace(FORMULA_END, '');
      else if (node.type === 'html') node.text = lines.join('\n').replace(/(?<!\n)\n+$/, '');
      else if (node.type === 'list') node.tight = isTight(node);
      if (parent) parent.last = Math.max(parent.last, node.last);
    }
  }
  #finishParagraph(node: Node, lines: readonly string[]): void {
    node.text = this.#takeReferences(lines.join('\n')).trimEnd();
    if (!node.text) node.type = 'nothing';
  }

  #line(line: Line): void {
    let depth = 1;
    for (; depth < this.#open.length; depth++) {
      const goesOn = this.#open[depth]!.goesOn(line);
      if (goesOn === 'done') { this.#open[depth]!.node.last = this.#number; this.#close(depth); return; }
      if (!goesOn) break;
      if (this.#open[depth]!.node.type === 'quote') this.#open[depth]!.node.last = this.#number; // for it has its mark, even if nothing follows
    }
    const whole = this.#open.length, container = this.#open[depth - 1]!;
    const begun = !container.takesLines && this.#starts(line, depth);
    if (begun === 'done') return;
    // A paragraph may leave out what is around it.
    if (!begun && depth < whole && !line.isBlank && this.#tip.node.type === 'paragraph') { this.#add(line); return; }
    if (!begun) this.#close(depth);
    this.#text(line);
  }

  // The rest of the line, which begins nothing.
  #text(line: Line): void {
    const { node, takesLines } = this.#tip;
    if (takesLines) {
      this.#add(line);
      if (node.type === 'html') { const end = HTML[node.level!]![1]; if (end?.test(line.text)) this.#close(this.#open.length - 1); }
    } else if (node.type === 'paragraph') { if (!line.isBlank) this.#add(line); } else if (node.type === 'table') {
      node.rows!.push(this.#cells(line.rest, node.aligns!.length));
      node.last = this.#number;
    } else if (!line.isBlank) { this.#begin({ type: 'paragraph' }, (next) => !next.isBlank); this.#add(line); }
  }
  #add(line: Line): void {
    const { node, lines } = this.#tip;
    if (node.type === 'paragraph') line.skipSpaces();
    lines.push(line.take());
    // Empty lines at the end are no part of a block, but for code between fences.
    if (!line.isBlank || node.info !== undefined) node.last = this.#number;
  }

  // Begins all the blocks that begin in this line.
  #starts(line: Line, depth: number): boolean | 'done' {
    let hasBegun = false;
    const begin = (node: Partial<Node> & Pick<Node, 'type'>, goesOn: Open['goesOn'], takesLines = false): Open => {
      if (!hasBegun) this.#close(depth);
      hasBegun = true;
      return this.#begin(node, goesOn, takesLines);
    };
    for (;;) {
      if (line.isBlank) return hasBegun;
      const around = hasBegun ? this.#tip : this.#open[depth - 1]!, inParagraph = !hasBegun && this.#tip.node.type === 'paragraph', here = around.node.type === 'paragraph', { rest } = line;
      if (line.isCode) {
        if (inParagraph) return hasBegun;
        line.columns(CODE_INDENT);
        begin({ type: 'code' }, (next) => { if (next.isBlank) { next.columns(CODE_INDENT); return true; } if (!next.isCode) return false; next.columns(CODE_INDENT); return true; }, true);
        return true;
      }
      if (this.#open.length > DEEPEST) return hasBegun;
      if (rest[0] === '>') {
        begin({ type: 'quote' }, (next) => { if (next.isCode || next.rest[0] !== '>') return false; quoteMark(next); return true; });
        quoteMark(line);
        continue;
      }
      const heading = HEADING.exec(rest), fence = FENCE.exec(rest);
      if (heading) {
        begin({ type: 'heading', level: heading[1]!.length, text: rest.slice(heading[0].length).replace(/^#+[ \t]*$|(?<![ \t])[ \t]+#+[ \t]*$/, '').trim() }, () => false);
        this.#close(this.#open.length - 1);
        return 'done';
      }
      if (this.#math && rest.startsWith('$$') && this.#formula(line, begin)) return 'done';
      if (fence) { this.#fence(line, (fence[1] ?? fence[3])!, (fence[2] ?? fence[4])!, begin); return 'done'; }
      const kind = rest[0] === '<' ? HTML.findIndex(([test], i) => test.test(rest) && !(i === ANY_TAG && inParagraph)) : -1;
      if (kind >= 0) { begin({ type: 'html', level: kind }, (next) => HTML[kind]![1] !== undefined || !next.isBlank, true); return true; }
      if (here && this.#underline(rest)) return 'done';
      if (here && this.#github && this.#table(rest)) return 'done';
      if (RULE.test(rest)) { begin({ type: 'rule' }, () => false); this.#close(this.#open.length - 1); return 'done'; }
      const note = this.#github ? NOTE.exec(rest) : null;
      if (note) {
        begin({ type: 'note', name: note[1]! }, (next) => { if (next.isBlank) return true; if (!next.isCode) return false; next.columns(CODE_INDENT); return true; });
        line.letters(note[0].length);
        continue;
      }
      const item = ITEM.exec(rest);
      if (!item || (here && !this.#mayInterrupt(item, rest))) return hasBegun;
      this.#item(line, item, around.node, begin);
    }
  }

  // Only a list that begins with 1 and is not empty can end a paragraph: numbers often come first in a line by chance.
  #mayInterrupt([mark, , number]: RegExpExecArray, rest: string): boolean {
    return rest.slice(mark.length).trim() !== '' && (number === undefined || Number(number) === 1);
  }

  #item(line: Line, [mark, bullet, number, dot]: RegExpExecArray, around: Node, begin: (node: Partial<Node> & Pick<Node, 'type'>, goesOn: Open['goesOn']) => Open): void {
    const { indent } = line, list: ListKind = { mark: bullet ?? dot!, ...(number !== undefined && { start: Number(number) }) };
    line.letters(mark.length);
    // Text begins one to four columns after the mark. What is further in is code, and an empty line says nothing.
    const spaces = line.isBlank || line.indent > CODE_INDENT ? 1 : line.indent, width = indent + mark.length + spaces;
    line.columns(spaces);
    if (around.type !== 'list' || around.list?.mark !== list.mark) begin({ type: 'list', list }, () => true);
    const { node } = begin({ type: 'item', list }, (next) => {
      if (next.isBlank) return node.children.length > 0;
      if (next.indent < width) return false;
      next.columns(width);
      return true;
    });
  }

  // From '$$' at the start of a line to '$$' at the end of one, in which nothing else has a meaning.
  #formula(line: Line, begin: (node: Partial<Node> & Pick<Node, 'type'>, goesOn: Open['goesOn'], takesLines: boolean) => Open): boolean {
    const first = line.rest.slice(2), isWhole = FORMULA_END.test(first);
    if (isWhole ? !first.replace(FORMULA_END, '').trim() || first.replace(FORMULA_END, '').includes('$$') : first.includes('$$') || this.#lastFormulaEnd <= this.#number) return false;
    const open = begin({ type: 'math' }, (next) => { if (FORMULA_END.test(next.text)) { open.lines.push(next.take()); return 'done'; } return true; }, true);
    open.lines.push(first);
    if (isWhole) this.#close(this.#open.length - 1);
    return true;
  }

  #fence(line: Line, marks: string, info: string, begin: (node: Partial<Node> & Pick<Node, 'type'>, goesOn: Open['goesOn'], takesLines: boolean) => Open): void {
    const { indent } = line, end = new RegExp(`^\\${marks[0]}{${marks.length},}[ \\t]*$`);
    begin({ type: 'code', info: info.trim() }, (next) => {
      if (!next.isCode && end.test(next.rest)) return 'done';
      next.columns(Math.min(indent, next.indent));
      return true;
    }, true);
  }

  // The lines before were a heading.
  #underline(rest: string): boolean {
    const mark = UNDERLINE.exec(rest)?.[1], tip = this.#tip;
    if (!mark || tip.node.type !== 'paragraph') return false;
    const text = this.#takeReferences(tip.lines.join('\n')).trim();
    if (!text) { tip.lines.splice(0); return false; }
    this.#open.pop();
    const parent = this.#tip.node, node: Node = { ...tip.node, type: 'heading', level: mark[0] === '=' ? 1 : 2, text, last: this.#number };
    parent.children[parent.children.length - 1] = node;
    parent.last = this.#number;
    return true;
  }

  // The line before was the head of a table.
  #table(rest: string): boolean {
    const tip = this.#tip;
    if (tip.node.type !== 'paragraph' || !DELIMITERS.test(rest) || !/[|:]/.test(rest + tip.lines.at(-1)!)) return false;
    const aligns = split(rest).map((cell) => { const [left, right] = [cell.startsWith(':'), cell.endsWith(':')]; return left && right ? 'center' : right ? 'right' : left ? 'left' : undefined; }), head = split(tip.lines.at(-1)!);
    if (head.length !== aligns.length) return false;
    tip.lines.pop();
    if (tip.lines.length) { tip.node.last = this.#number - 2; this.#close(this.#open.length - 1); } else { this.#open.pop(); this.#tip.node.children.pop(); }
    const { node } = this.#begin({ type: 'table', first: this.#number - 1, aligns, rows: [head] }, (next) => !next.isBlank);
    node.last = this.#number;
    return true;
  }
  #cells(rest: string, count: number): string[] { const cells = split(rest).slice(0, count); while (cells.length < count) cells.push(''); return cells; }
}

const FORMULA_END = /\$\$[ \t]*$/;
const quoteMark = (line: Line): void => { line.letters(1); if (line.indent) line.columns(1); };

// Cells between bars, of which those with a backslash are text, even in code.
function split(row: string): string[] {
  const cells = Array.from(row.trim().replace(/^\|/, '').matchAll(/((?:\\[^]|[^\\|]|\\$)*)(?:\||$)/g), ([, cell]) => cell!);
  if (cells.length > 1 && cells.at(-1) === '') cells.pop();
  return cells.map((cell) => cell.trim().replaceAll('\\|', '|'));
}

function codeOf({ info }: Node, lines: readonly string[]): string {
  let to = lines.length, from = 0;
  if (info === undefined) { // only fences can have empty lines at their ends
    while (to > 0 && !lines[to - 1]!.trim()) to--;
    while (from < to && !lines[from]!.trim()) from++;
  }
  return to > from ? `${lines.slice(from, to).join('\n')}\n` : '';
}

// Without an empty line between its items, or between what is in one.
function isTight({ children }: Node): boolean {
  const isClose = (nodes: readonly Node[]): boolean => nodes.every((node, i) => i === 0 || node.first <= nodes[i - 1]!.last + 1);
  return isClose(children) && children.every((item) => isClose(item.children));
}
