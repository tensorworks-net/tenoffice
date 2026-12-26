// Reads formulas in LaTeX, as people write them with amsmath. Commands that are not known stay as they are, as text.
import { entryOf } from '../../entries.ts';
import { maxOf } from '../../lists.ts';
import { classOf, isIntegral, plainLetter, TYPED } from '../characters.ts';
import type { Delimiter, Equation, MathNode, MathRun, Matrix, Row, Structure } from '../model.ts';
import { ACCENTS, characterNamed } from '../linear/symbols.ts';
import { joined } from '../omml.ts';
import { ALIGNED, ARROWS, ENVIRONMENTS, FUNCTION_COMMANDS, LETTERS, NEGATED, OVER_AND_UNDER, SPACE_COMMANDS } from './tables.ts';

export function fromLatex(source: string): Equation {
  const text = source.trim().replace(/^(\$\$?|\\\[|\\\()([^]*?)(\$\$?|\\\]|\\\))$/, '$2').trim();
  const reader = new Reader(text), rows: Row[] = [];
  // Lines at the top are those of the paragraph.
  do rows.push(reader.row([]).nodes); while (reader.lineEnded);
  const [first = []] = rows;
  return rows.length === 1 ? { lines: [first] } : { lines: [joined(rows.flatMap((row, i) => (i ? [run('\v'), ...row] : row)))] };
}

const run = (text: string, look: Look = {}): MathRun => ({ type: 'run', text, ...look });
type Look = Pick<MathRun, 'style' | 'script' | 'normal'>;

interface RowRead {
  readonly nodes: Row;
  readonly end?: string;                   // what ended it
}

const SPACE_BY_NAME = new Map(SPACE_COMMANDS);
const TOKEN = /\\([A-Za-z]+)\*?|\\([^])|%.*(?:\n|$)|\s+|[^]/uy;
const DEEPEST = 200;

class Reader {
  readonly #source: string;
  #at = 0;
  #look: Look = {};
  #depth = 0;
  lineEnded = false;

  constructor(source: string) {
    this.#source = source;
  }

  // The next token, without going on. Spaces and comments are nothing.
  #peek(): { readonly text: string; readonly end: number } | undefined {
    for (;;) {
      TOKEN.lastIndex = this.#at;
      const found = this.#at < this.#source.length ? TOKEN.exec(this.#source) : null;
      if (!found) return undefined;
      const [text] = found;
      if (!/^(\s|%)/.test(text)) return { text, end: this.#at + text.length };
      this.#at += text.length;
    }
  }
  #next(): string | undefined {
    const token = this.#peek();
    if (token) this.#at = token.end;
    return token?.text;
  }
  #skip(text: string): boolean {
    const token = this.#peek();
    if (token?.text !== text) return false;
    this.#at = token.end;
    return true;
  }

  // ---- rows ----

  // Up to one of some tokens, which is passed, or the end.
  row(ends: readonly string[]): RowRead {
    const nodes: MathNode[] = [];
    this.lineEnded = false;
    if (++this.#depth > DEEPEST) {
      this.#at = this.#source.length;
      return { nodes };
    }
    const look = this.#look;
    try {
      for (;;) {
        const token = this.#peek();
        if (!token) return { nodes: joined(nodes) };
        if (ends.includes(token.text)) {
          this.#at = token.end;
          return { nodes: joined(nodes), end: token.text };
        }
        if (token.text === '\\\\' && !ends.length) {
          this.#at = token.end;
          this.#bracketed();
          this.lineEnded = true;
          return { nodes: joined(nodes) };
        }
        if (token.text === '}' || token.text === '\\end' || token.text === '\\right') {
          // Not ours to close; without one that waits for it, it means nothing.
          if (this.#depth > 1) return { nodes: joined(nodes) };
          this.#at = token.end;
          continue;
        }
        if (/^\\(over|atop|choose)$/.test(token.text)) {
          this.#at = token.end;
          const rest = this.row(ends), kind = token.text === '\\over' ? undefined : 'noBar';
          const fraction: Structure = { type: 'fraction', ...(kind && { kind }), numerator: joined(nodes), denominator: rest.nodes };
          return { nodes: token.text === '\\choose' ? [{ type: 'delimiter', parts: [[fraction]] }] : [fraction], ...(rest.end !== undefined && { end: rest.end }) };
        }
        this.#item(nodes);
      }
    } finally {
      this.#look = look;
      this.#depth--;
    }
  }

  // One token or a group in braces, for a command.
  #argument(): Row {
    if (this.#skip('{')) return this.row(['}']).nodes;
    const nodes: MathNode[] = [], token = this.#depth > DEEPEST ? undefined : this.#peek();
    if (!token || token.text === '}' || token.text === '&' || token.text === '\\\\') return nodes;
    if (/^[0-9]$/.test(token.text)) {      // one digit, not all of the number
      this.#at = token.end;
      return [run(token.text, this.#look)];
    }
    this.#depth++;
    nodes.push(...this.#primary() ?? []);
    this.#depth--;
    return nodes;
  }
  // [something], if there is that next.
  #bracketed(): Row | undefined {
    if (!this.#skip('[')) return undefined;
    return this.row([']']).nodes;
  }
  #raw(): string {
    if (this.#peek()?.text !== '{') return this.#next() ?? '';
    this.#at = this.#peek()!.end;
    let depth = 1, text = '';
    while (this.#at < this.#source.length) {
      const character = this.#source[this.#at++]!;
      if (character === '\\' && this.#at < this.#source.length) {
        text += character + this.#source[this.#at++]!;
        continue;
      }
      depth += character === '{' ? 1 : character === '}' ? -1 : 0;
      if (!depth) break;
      text += character;
    }
    return text;
  }

  // ---- items ----

  // What comes next, with its scripts.
  #item(nodes: MathNode[]): void {
    let base = this.#primary();
    if (base === undefined) return;
    const isEmptyGroup = !base.length;
    let sub: Row | undefined, sup: Row | undefined, primes = '', limits: 'stacked' | 'beside' | undefined;
    for (;;) {
      const token = this.#peek()?.text;
      if (token === '_' || token === '^') {
        this.#next();
        const argument = this.#argument();
        if (token === '_') sub = [...sub ?? [], ...argument];
        else sup = [...sup ?? [], ...argument];
      } else if (token === "'") {
        this.#next();
        primes += '′';
      } else if (token === '\\limits' || token === '\\nolimits') {
        this.#next();
        limits = token === '\\limits' ? 'stacked' : 'beside';
      } else break;
    }
    if (primes) sup = [run(primes), ...sup ?? []];
    const [only] = base;
    if (base.length === 1 && only!.type === 'nary') {
      base = [this.#nary(only as Extract<Structure, { type: 'nary' }>, sub, sup, limits)];
    } else if (base.length === 1 && only!.type === 'function') {
      base = [this.#function(only as Extract<Structure, { type: 'function' }>, sub, sup, limits)];
    } else if (base.length === 1 && only!.type === 'group' && (only!.position === 'top' ? sup : sub)) {
      base = [{ type: 'limit', position: only!.position === 'top' ? 'above' : 'below', base, limit: (only!.position === 'top' ? sup : sub)! }];
    } else if (limits === 'stacked' && (sub || sup)) {
      if (sub) base = [{ type: 'limit', position: 'below', base, limit: joined(sub) }];
      if (sup) base = [{ type: 'limit', position: 'above', base, limit: joined(sup) }];
    } else if (isEmptyGroup && (sub || sup)) {
      base = [{ type: 'preScript', sub: joined(sub ?? []), sup: joined(sup ?? []), base: this.#argument() }];
    } else if (sub || sup) {
      base = [{ type: 'script', base, ...(sub && { sub: joined(sub) }), ...(sup && { sup: joined(sup) }) }];
    }
    nodes.push(...base);
  }

  // What a sum or a function is of: all up to the next operator, as TeX itself does not say it. Of a function, brackets are all.
  #operand(ofSum: boolean): Row {
    const nodes: MathNode[] = [];
    for (;;) {
      const token = this.#peek()?.text;
      if (token === undefined || /^([}&)\]]|\\\\|\\(end|right|middle|over|atop|choose|limits|nolimits))$/.test(token) || (nodes.length > 0 && !this.#goesOn(token) && !/^([([]|\\left)$/.test(token))) return joined(nodes);
      if (!nodes.length && !this.#goesOn(token) && !/^([-+(|[]|\\(left|pm|mp|lvert|lVert|langle|lfloor|lceil|big\w*|Big\w*|\{|\|))$/.test(token)) return nodes;
      const before = nodes.length;
      this.#item(nodes);
      if (nodes.length === before && this.#peek()?.text === token) return joined(nodes);
      if (!ofSum && /^(\(|\\left)$/.test(token)) return joined(nodes);
    }
  }
  #goesOn(token: string): boolean {
    if (token.length === 1) return /[\p{L}\p{N}{.]/u.test(token) || classOf(token) === 'ordinary';
    const name = token.replace(/^\\|\*$/g, ''), character = characterNamed(name);
    if (character) return /^(ordinary|operator)$/.test(classOf(character));
    return /^(d|t|c)?frac$/.test(name) || Object.hasOwn(LETTERS, name) || Object.hasOwn(ACCENTS, name) || Object.hasOwn(OVER_AND_UNDER, name) || SPACE_BY_NAME.has(name) || /^(sqrt|binom|overline|underline|text|operatorname|overset|underset|boxed|phantom|displaystyle|textstyle|partial)$/.test(name);
  }
  #nary(nary: Extract<Structure, { type: 'nary' }>, sub: Row | undefined, sup: Row | undefined, limits: 'stacked' | 'beside' | undefined): Structure {
    const usual = isIntegral(nary.operator ?? '∫') ? 'beside' : 'stacked';
    return { type: 'nary', operator: nary.operator ?? '∫', ...(limits && limits !== usual && { limits }), ...(!sub && { hideSub: true }), ...(!sup && { hideSup: true }), sub: joined(sub ?? []), sup: joined(sup ?? []), base: this.#operand(true) };
  }
  #function({ name }: Extract<Structure, { type: 'function' }>, sub: Row | undefined, sup: Row | undefined, limits: 'stacked' | 'beside' | undefined): Structure {
    const [only] = name, stacks = limits ? limits === 'stacked' : only?.type === 'run' && /^(lim|max|min|sup|inf|det|gcd|Pr|limsup|liminf|argmax|argmin|lim sup|lim inf)$/.test(only.text);
    let own: Row = name;
    if (stacks && sup) own = [{ type: 'script', base: own, sup: joined(sup) }];
    if (stacks && sub) own = [{ type: 'limit', position: 'below', base: own, limit: joined(sub) }];
    if (!stacks && (sub || sup)) own = [{ type: 'script', base: own, ...(sub && { sub: joined(sub) }), ...(sup && { sup: joined(sup) }) }];
    return { type: 'function', name: own, base: this.#operand(stacks === true) };
  }

  // Undefined where there is nothing to have scripts, such as after a switch of the size.
  #primary(): Row | undefined {
    const text = this.#next();
    if (text === undefined) return undefined;
    if (text === '{') return this.row(['}']).nodes;
    if (text.startsWith('\\')) return this.#command(text.slice(1).replace(/(?<=.)\*$/, ''));
    if (text === '_' || text === '^') {    // of nothing
      this.#at -= 1;
      return [];
    }
    if (text === "'") return [run('′')];
    if (text === '~') return [run('\u00a0')];
    if (/[()[\]|]/.test(text)) return this.#brackets(text) ?? [run(text)];
    // The digits of a number are one, for a script is of all of it.
    if (/[0-9]/.test(text)) {
      const more = /^[0-9]*(?:[.,][0-9]+)*/.exec(this.#source.slice(this.#at))![0];
      this.#at += more.length;
      return [run(text + more, this.#look)];
    }
    return [this.#letter(text)];
  }
  #letter(text: string): MathRun {
    const known = plainLetter(text);
    if (!known) return run(entryOf(TYPED, text) ?? text, /[\p{L}\p{N}]/u.test(text) ? this.#look : {});
    const { style, script } = known.look;
    return run(known.letter, { ...(style !== 'italic' && { style }), ...(script !== 'roman' && { script }) });
  }

  // Round and square ones that have each other in the same row are one thing, so that a script is of all of it.
  #brackets(open: string): Row | undefined {
    if (open !== '(' && open !== '[') return undefined;
    const close = open === '(' ? ')' : ']';
    let depth = 0, braces = 0;
    for (let at = this.#at; at < this.#source.length; at++) {
      const character = this.#source[at]!;
      if (character === '\\') {
        if (/^\\(end|right|middle|\\)/.test(this.#source.slice(at, at + 8)) && !braces) return undefined;
        at++;
      } else if (character === '{') braces++;
      else if (character === '}') {
        if (--braces < 0) return undefined;
      } else if (character === '&' && !braces) return undefined;
      else if (!braces && character === open) depth++;
      else if (!braces && character === close && --depth < 0) {
        const { nodes } = this.row([close]);
        return [{ type: 'delimiter', ...(open !== '(' && { open, close }), parts: [nodes] }];
      }
    }
    return undefined;
  }

  // ---- commands ----

  #command(name: string): Row | undefined {
    const space = SPACE_BY_NAME.get(name);
    if (space !== undefined) return space ? [run(space)] : undefined;
    if (Object.hasOwn(LETTERS, name)) return this.#styled(entryOf(LETTERS, name)!);
    if (FUNCTION_COMMANDS.has(name)) return [{ type: 'function', name: [run(entryOf(FUNCTION_NAMES, name) ?? name, { style: 'plain' })], base: [] }];
    const command = entryOf(this.#commands, name);
    if (command) return command(name);
    if (Object.hasOwn(OVER_AND_UNDER, name)) {
      const { mark, position } = entryOf(OVER_AND_UNDER, name)!;
      return [{ type: 'group', mark, position, ...(position === 'top' && { align: 'bottom' }), base: this.#argument() }];
    }
    if (Object.hasOwn(ARROWS, name)) {
      const below = this.#bracketed(), above = this.#argument(), mark = entryOf(ARROWS, name)!;
      const arrow: Structure = below && !above.length ? { type: 'group', mark, position: 'top', align: 'top', base: below } : { type: 'group', mark, position: 'bottom', align: 'bottom', base: above };
      return [below && above.length ? { type: 'limit', position: 'below', base: [arrow], limit: below } : arrow];
    }
    if (Object.hasOwn(ACCENTS, name)) return [{ type: 'accent', mark: entryOf(ACCENTS, name)!, base: this.#argument() }];
    const character = characterNamed(name) ?? (/^[^A-Za-z]$/.test(name) ? (name === '|' ? '‖' : name) : undefined);
    if (character === undefined) return [run(`\\${name}`, { normal: true })];
    if (classOf(character) === 'operator') return [{ type: 'nary', operator: character, sub: [], sup: [], base: [] }];
    return [run(character, /\p{L}/u.test(character) ? this.#look : {})];
  }

  #styled(look: Look): Row {
    const before = this.#look;
    this.#look = look.style === 'italic' ? {} : look;
    const nodes = this.#argument();
    this.#look = before;
    return nodes;
  }

  readonly #commands: Readonly<Record<string, (name: string) => Row | undefined>> = {
    frac: () => [{ type: 'fraction', numerator: this.#argument(), denominator: this.#argument() }],
    dfrac: () => this.#commands.frac!(''), tfrac: () => this.#commands.frac!(''),
    cfrac: () => {
      this.#bracketed();
      return this.#commands.frac!('');
    },
    sfrac: () => [{ type: 'fraction', kind: 'skewed', numerator: this.#argument(), denominator: this.#argument() }],
    nicefrac: () => this.#commands.sfrac!(''),
    binom: () => [{ type: 'delimiter', parts: [[{ type: 'fraction', kind: 'noBar', numerator: this.#argument(), denominator: this.#argument() }]] }],
    dbinom: () => this.#commands.binom!(''), tbinom: () => this.#commands.binom!(''),
    genfrac: () => {
      const [open, close, thickness] = [this.#raw(), this.#raw(), this.#raw()];
      this.#raw();
      const fraction: Structure = { type: 'fraction', ...(/^0/.test(thickness) && { kind: 'noBar' }), numerator: this.#argument(), denominator: this.#argument() };
      return open || close ? [{ type: 'delimiter', open, close, parts: [[fraction]] }] : [fraction];
    },
    sqrt: () => {
      const degree = this.#bracketed();
      return [{ type: 'radical', ...(!degree && { hideDegree: true }), degree: degree ?? [], base: this.#argument() }];
    },
    overline: () => [{ type: 'bar', position: 'top', base: this.#argument() }],
    underline: () => [{ type: 'bar', position: 'bottom', base: this.#argument() }],
    overset: () => {
      const limit = this.#argument();
      return [{ type: 'limit', position: 'above', base: this.#argument(), limit }];
    },
    stackrel: () => this.#commands.overset!(''),
    underset: () => {
      const limit = this.#argument();
      return [{ type: 'limit', position: 'below', base: this.#argument(), limit }];
    },
    text: () => [run(plainText(this.#raw()), { normal: true })],
    textrm: () => this.#commands.text!(''), textnormal: () => this.#commands.text!(''), mbox: () => this.#commands.text!(''), textit: () => this.#commands.text!(''), textbf: () => this.#commands.text!(''),
    operatorname: () => [{ type: 'function', name: [run(plainText(this.#raw()).replaceAll('\\,', ''), { style: 'plain' })], base: [] }],
    boxed: () => [{ type: 'borderBox', base: this.#argument() }], fbox: () => this.#commands.boxed!(''),
    cancel: () => [{ type: 'borderBox', ...NO_SIDES, strikeUp: true, base: this.#argument() }],
    bcancel: () => [{ type: 'borderBox', ...NO_SIDES, strikeDown: true, base: this.#argument() }],
    xcancel: () => [{ type: 'borderBox', ...NO_SIDES, strikeUp: true, strikeDown: true, base: this.#argument() }],
    phantom: () => [{ type: 'phantom', show: false, base: this.#argument() }],
    hphantom: () => [{ type: 'phantom', show: false, zeroAscent: true, zeroDescent: true, base: this.#argument() }],
    vphantom: () => [{ type: 'phantom', show: false, zeroWidth: true, base: this.#argument() }],
    smash: () => {
      const which = this.#bracketed()?.[0], only = which?.type === 'run' ? which.text : '';
      return [{ type: 'phantom', ...(only !== 'b' && { zeroAscent: true }), ...(only !== 't' && { zeroDescent: true }), base: this.#argument() }];
    },
    mathbin: () => [{ type: 'box', operator: true, base: this.#argument() }], mathrel: () => this.#argument(), mathord: () => this.#argument(), mathop: () => this.#argument(), mathopen: () => this.#argument(),
    mathclose: () => this.#argument(), mathinner: () => this.#argument(), mathpunct: () => this.#argument(), ensuremath: () => this.#argument(),
    not: () => {
      const [node] = this.#argument();
      return node?.type === 'run' ? [run(entryOf(NEGATED, node.text) ?? `${node.text}\u0338`)] : node ? [node] : [];
    },
    bmod: () => [run('mod', { style: 'plain' })],
    pmod: () => [{ type: 'delimiter', parts: [[run('mod', { style: 'plain' }), run('\u2009'), ...this.#argument()]] }],
    substack: () => {
      this.#skip('{');
      return [{ type: 'array', rows: this.#lines(['}']) }];
    },
    left: () => this.#fence(), middle: () => [run(this.#bracket())],
    begin: () => this.#environment(this.#raw()),
    label: () => void this.#raw(), tag: () => [run('#'), { type: 'delimiter', parts: [this.#argument()] }],
    color: () => void this.#raw(),
    textcolor: () => {
      this.#raw();
      return this.#argument();
    },
    limits: () => undefined, nolimits: () => undefined, displaystyle: () => undefined, textstyle: () => undefined, scriptstyle: () => undefined, scriptscriptstyle: () => undefined, nonumber: () => undefined,
    notag: () => undefined, big: () => undefined, Big: () => undefined, bigg: () => undefined, Bigg: () => undefined, bigl: () => undefined, bigr: () => undefined, Bigl: () => undefined,
    Bigr: () => undefined, biggl: () => undefined, biggr: () => undefined, Biggl: () => undefined, Biggr: () => undefined, bigm: () => undefined, Bigm: () => undefined, hline: () => undefined,
    rm: () => this.#switch({ style: 'plain' }), bf: () => this.#switch({ style: 'bold' }), it: () => this.#switch({}), cal: () => this.#switch(LETTERS.mathcal!),
  };
  // For all that follows in the group.
  #switch(look: Look): undefined {
    this.#look = look;
    return undefined;
  }

  #bracket(): string {
    const text = this.#next() ?? '.';
    if (text === '.') return '';
    if (!text.startsWith('\\')) return text === '<' ? '⟨' : text === '>' ? '⟩' : text;
    const name = text.slice(1);
    return name === '|' ? '‖' : characterNamed(name) ?? (name.length === 1 ? name : '');
  }

  #fence(): Row {
    const open = this.#bracket(), parts: Row[] = [];
    let separator: string | undefined, close = '';
    for (;;) {
      const { nodes, end } = this.row(['\\middle', '\\right']);
      parts.push(nodes);
      if (end === '\\middle') separator = this.#bracket();
      else {
        if (end) close = this.#bracket();
        else this.#skip('\\right');
        break;
      }
    }
    const delimiter: Delimiter = { type: 'delimiter', ...((open !== '(' || close !== ')') && { open, close }), ...(separator !== undefined && separator !== '|' && separator !== '∣' && { separator }), parts };
    return [delimiter];
  }

  // ---- environments ----

  // Rows of cells up to an end, which is passed.
  #grid(ends: readonly string[]): Row[][] {
    const rows: Row[][] = [[]];
    for (;;) {
      const { nodes, end } = this.row(['&', '\\\\', ...ends]);
      rows.at(-1)!.push(nodes);
      if (end === '&') continue;
      if (end !== '\\\\') break;
      this.#bracketed();
      rows.push([]);
    }
    const last = rows.at(-1)!;
    if (rows.length > 1 && last.every((cell) => !cell.length)) rows.pop();
    return rows;
  }
  #lines(ends: readonly string[]): Row[] {
    return this.#grid(ends).map((cells) => joined(cells.flatMap((cell, i) => (i ? [run('&'), ...cell] : cell))));
  }

  #environment(name: string): Row {
    const plain = name.replace(/\*$/, ''), finish = (): void => void this.#raw();
    if (ALIGNED.test(name)) {
      if (/at$/.test(plain)) this.#raw();
      const rows = this.#lines(['\\end']);
      finish();
      return [{ type: 'array', rows }];
    }
    const environment = entryOf(ENVIRONMENTS, plain);
    if (!environment) {                    // equation, and what is not known: just what is in it
      const { nodes } = this.row(['\\end']);
      finish();
      return nodes;
    }
    const aligns = plain === 'array' ? this.#raw().replace(/[^lcr]/g, '') : '';
    if (name.endsWith('*')) this.#bracketed();
    if (/cases$/.test(plain)) {
      const rows = this.#lines(['\\end']);
      finish();
      return [{ type: 'delimiter', open: environment.open!, close: environment.close!, parts: [[{ type: 'array', rows }]] }];
    }
    const rows = this.#grid(['\\end']), count = maxOf(rows.map((row) => row.length));
    finish();
    const columns: Matrix['columns'] = /[lr]/.test(aligns) ? Array.from(aligns, (align) => ({ count: 1, align: align === 'l' ? 'left' : align === 'r' ? 'right' : 'center' })) : [{ count, align: 'center' }];
    const matrix: Matrix = { type: 'matrix', columns, rows: rows.map((row) => [...row, ...Array.from({ length: count - row.length }, (): Row => [])]) };
    if (environment.open === undefined) return [matrix];
    return [{ type: 'delimiter', ...(environment.open !== '(' && { open: environment.open, close: environment.close! }), parts: [[matrix]] }];
  }
}

const FUNCTION_NAMES: Readonly<Record<string, string>> = { limsup: 'lim sup', liminf: 'lim inf' };
const NO_SIDES = { hideTop: true, hideBottom: true, hideLeft: true, hideRight: true } as const;
const plainText = (text: string): string => text.replace(/\\textbackslash(\{\})?/g, '\\\\').replace(/\\([^A-Za-z])(\{\})?/g, '$1').replace(/~/g, '\u00a0').replace(/\$/g, '');

export const isLatex = (text: string): boolean => /\\[A-Za-z]+|[_^]\{/.test(text);
