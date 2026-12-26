// Reads UnicodeMath (Unicode Technical Note 28), the way of writing formulas in a line that Word has: x^2/(a+b) becomes a
// fraction with a script in it. What is no more than half written stays as it is, so that it can be read again later.
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { maxOf } from '../../lists.ts';
import type { XmlElement } from '../../package/xml.ts';
import { classOf } from '../characters.ts';
import { isStructure, type Fraction, type MathNode, type Nary, type Row, type Structure } from '../model.ts';
import { controlOf, joined } from '../omml.ts';
import { ABOVE, APPLY, ARRAY, BEGIN, BELOW, BORDER, BORDER_FLAGS, BOX, CASES, END, FRACTIONS, FUNCTIONS, GROUPS, MATRICES, MATRIX, OF, OVERBAR, PHANTOMS, SEPARATOR, UNDERBAR,
  WITH_LIMITS } from './signs.ts';
import { tokensOf, type Token } from './tokens.ts';
import type { LinearOptions } from './write.ts';

// A piece of a row while it is read.
interface Item {
  readonly nodes: Row;
  readonly kind: 'word' | 'structure' | 'group' | 'sign';  // words are letters and numbers: they count as one before a /
  readonly built?: boolean;                // just now: a space after it only said that it ends
  readonly inner?: Row;                    // of a group in brackets that go away in arguments
  readonly apart?: boolean;                // there was a space before it
}

// In text spaces only keep things apart. In a row someone has typed them, and they stay, but for those that end what is
// built here. `exact`: letters are upright, unless they say that they are italic. That is so too if some letters do say it.
export function fromLinear(source: string | Row, { exact = false }: LinearOptions = {}): Row {
  return joined(new Reader(tokensOf(source, exact), typeof source !== 'string').row());
}

const LETTER = /^[\p{L}\p{M}∂∇∞]$/u, DIGIT = /^\p{Nd}$/u, MARK = /^\p{M}$/u;
const ROOTS: Readonly<Record<string, string>> = { '√': '', '∛': '3', '∜': '4' };

class Reader {
  readonly #tokens: readonly Token[];
  readonly #control: { readonly control?: XmlElement }; // what is built looks as the text does that it is made of, if that all looks the same
  readonly #keepsSpaces: boolean;
  #at = 0;
  #end: number;

  constructor(tokens: readonly Token[], keepsSpaces: boolean) {
    this.#tokens = tokens;
    this.#keepsSpaces = keepsSpaces;
    this.#end = tokens.length;
    const typed = tokens.filter(({ node }) => !node), look = typed[0]?.look.look;
    this.#control = look && typed.every((token) => equal(token.look.look, look)) ? { control: controlOf(look) } : {};
  }
  #structure(node: Structure): Item {
    return { nodes: [{ ...this.#control, ...node }], kind: 'structure', built: true };
  }

  // What the next token says, if it is one that means something.
  get #sign(): string | undefined {
    const token = this.#at < this.#end ? this.#tokens[this.#at] : undefined;
    return token && !token.plain && !token.node ? token.text : undefined;
  }
  #take(): Token {
    return this.#tokens[this.#at++]!;
  }
  #skip(sign: string): boolean {
    if (this.#sign !== sign) return false;
    this.#at++;
    return true;
  }
  #skipSpaces(): boolean {
    const from = this.#at;
    while (this.#skip(' ')) { /* on */ }
    return this.#at > from;
  }

  // ---- rows ----

  row(): Row {
    const items: Item[] = [];
    while (this.#at < this.#end) {
      const from = this.#at, apart = this.#skipSpaces(), sign = this.#sign;
      if (apart && this.#keepsSpaces && !items.at(-1)?.built) items.push({ nodes: this.#tokens.slice(from, this.#at).map(run), kind: 'sign' });
      if (this.#at >= this.#end) break;
      const kind = FRACTIONS[sign as keyof typeof FRACTIONS] as Fraction['kind'];
      if (kind && this.#fraction(items, kind)) continue;
      const item = this.#item();
      items.push(apart ? { ...item, apart } : item);
    }
    return joined(items.flatMap(({ nodes }) => nodes));
  }

  // What is between the brackets of a group, whose first one is next.
  #inside<T>(read: () => T): T {
    const close = this.#take().match!, end = this.#end;
    this.#end = close;
    const result = read();
    this.#at = close + 1;
    this.#end = end;
    return result;
  }

  #fraction(items: Item[], kind: Fraction['kind']): boolean {
    const from = this.#at++;
    this.#skipSpaces();
    const denominator = this.#argument(true);
    let first = items.length;
    const last = items.at(-1);
    if (last?.inner) first--;
    else while (first > 0 && belongs(items[first - 1]!) && (first === items.length || !items[first]!.apart)) first--;
    if (!denominator || first === items.length) {
      this.#at = from;
      return false;
    }
    const numerator = last?.inner ?? items.slice(first).flatMap(({ nodes }) => nodes), { apart } = items[first]!;
    items.splice(first, items.length, { nodes: [{ type: 'fraction', ...(kind !== 'bar' && { kind }), numerator: joined(numerator), denominator }], kind: 'structure', built: true, ...(apart && { apart }) });
    return true;
  }

  // ---- arguments ----

  // What a sign is about: something in brackets, which go away, or as many letters and numbers as follow each other.
  // `scripted`: they may have scripts of their own.
  #argument(scripted: boolean): Row | undefined {
    const token = this.#tokens[this.#at], sign = this.#sign;
    if (this.#at >= this.#end || !token) return undefined;
    if (token.bracket !== undefined && !token.plain) {
      if (token.closes || token.match === undefined) return undefined;
      const item = this.#group();
      return item.inner ?? item.nodes;
    }
    const nodes: MathNode[] = [];
    if (sign !== undefined && /^[+\-−±∓]$/.test(sign) && !scripted) {
      nodes.push(run(this.#take()));
      const rest = this.#argument(scripted);
      return rest ? joined([...nodes, ...rest]) : nodes;
    }
    while (this.#at < this.#end && this.#isWord()) nodes.push(...(scripted ? this.#item() : this.#word()).nodes);
    if (nodes.length) return joined(nodes);
    if (sign !== undefined && (/^[■█Ⓒ□▭¯▁√∛∜]$/u.test(sign) || Object.hasOwn(GROUPS, sign) || Object.hasOwn(PHANTOMS, sign) || Object.hasOwn(MATRICES, sign) || classOf(sign) === 'operator')) return this.#item().nodes;
    if (token.plain && token.text !== ' ') return [run(this.#take())];
    if (sign === undefined || !STANDS_ALONE.test(sign)) return undefined;
    while (this.#sign !== undefined && STANDS_ALONE.test(this.#sign)) nodes.push(run(this.#take()));
    return joined(nodes);
  }
  #isWord(): boolean {
    const token = this.#tokens[this.#at]!;
    return token.node ? isStructure(token.node) || (token.node.type === 'run' && token.node.normal === true) : !token.plain && (LETTER.test(token.text) || DIGIT.test(token.text));
  }

  // ---- items ----

  // Something with the scripts, accents and limits that follow it.
  #item(): Item {
    let item = this.#primary();
    for (;;) {
      const sign = this.#sign;
      if (sign === undefined) return item;
      if (MARK.test(sign) && item.kind !== 'sign') {
        this.#at++;
        item = this.#structure({ type: 'accent', mark: sign, base: item.inner ?? item.nodes });
        continue;
      }
      if (sign === '^' || sign === '_') {
        const [sub, sup] = this.#scripts(), base = seen(item);
        if (!sub && !sup) return item;
        const [group] = base;
        if (group?.type === 'group' && (group.position === 'top' ? sup : sub)) {
          item = this.#structure({ type: 'limit', position: group.position === 'top' ? 'above' : 'below', base, limit: (group.position === 'top' ? sup : sub)! });
        } else {
          item = this.#structure({ type: 'script', base, ...(sub && { sub }), ...(sup && { sup }) });
        }
        continue;
      }
      if (sign === BELOW || sign === ABOVE) {
        this.#at++;
        const limit = this.#argument(false), below = sign === BELOW, [arrow] = item.nodes;
        if (!limit) {
          this.#at--;
          return item;
        }
        const isArrow = item.kind === 'sign' && arrow?.type === 'run' && classOf(arrow.text) === 'relation';
        item = this.#structure(isArrow ? { type: 'group', mark: arrow.text, position: below ? 'top' : 'bottom', align: below ? 'top' : 'bottom', base: limit }
          : { type: 'limit', position: below ? 'below' : 'above', base: seen(item), limit });
        continue;
      }
      if (sign === APPLY && item.kind !== 'sign') {
        this.#at++;
        this.#skipSpaces();
        item = this.#structure({ type: 'function', name: seen(item), base: this.#operand() ?? [] });
        continue;
      }
      return item;
    }
  }

  #scripts(): readonly [sub: Row | undefined, sup: Row | undefined] {
    let sub: Row | undefined, sup: Row | undefined;
    for (;;) {
      const sign = this.#sign, from = this.#at;
      if (sign === '_' ? sub : sign === '^' ? sup : true) return [sub, sup];
      this.#at++;
      let argument = this.#argument(false);
      if (!argument) {
        this.#at = from;
        return [sub, sup];
      }
      // Scripts of the script: x^y^z.
      if (this.#sign === sign) {
        const [below, above] = this.#scripts();
        argument = [...argument.slice(0, -1), { type: 'script', base: argument.slice(-1), ...(below && { sub: below }), ...(above && { sup: above }) }];
      }
      if (sign === '_') sub = argument;
      else sup = argument;
    }
  }

  #word(): Item {
    const token = this.#take();
    if (token.node) return { nodes: [token.node], kind: isStructure(token.node) ? 'structure' : 'word' };
    if (token.plain) return { nodes: [run(token)], kind: 'sign' };
    if (!DIGIT.test(token.text)) return { nodes: [run(token)], kind: 'word' };
    const nodes: MathNode[] = [run(token)];
    for (;;) {
      const next = this.#tokens[this.#at + 1], isPoint = /^[.,]$/.test(this.#sign ?? '') && this.#at + 1 < this.#end && DIGIT.test(next?.text ?? '');
      if (!isPoint && !DIGIT.test(this.#sign ?? '')) return { nodes: joined(nodes), kind: 'word' };
      nodes.push(run(this.#take()));
    }
  }

  #primary(): Item {
    const token = this.#tokens[this.#at]!, sign = this.#sign;
    if (sign === undefined) return this.#word();
    if (token.bracket !== undefined) return token.match !== undefined && !token.closes ? this.#group() : { nodes: [run(this.#take())], kind: 'sign' };
    if (LETTER.test(sign)) return this.#name() ?? this.#word();
    if (DIGIT.test(sign)) return this.#word();
    if (classOf(sign) === 'operator') return this.#nary();
    if (sign === '^' || sign === '_') {
      const [sub, sup] = this.#scripts();
      if (sub || sup) {
        this.#skipSpaces();
        return this.#structure({ type: 'preScript', sub: sub ?? [], sup: sup ?? [], base: this.#argument(true) ?? [] });
      }
    }
    return this.#prefixed(sign) ?? { nodes: [run(this.#take())], kind: 'sign' };
  }

  // Signs that build something of what follows them.
  #prefixed(sign: string): Item | undefined {
    const from = this.#at++;
    const argument = (): Row | undefined => {
      const found = this.#argument(true);
      if (!found) this.#at = from;
      return found;
    };
    const hasBrackets = (): boolean => this.#at < this.#end && this.#sign !== undefined && this.#tokens[this.#at]!.match !== undefined && !this.#tokens[this.#at]!.closes;

    if (Object.hasOwn(ROOTS, sign)) {
      if (hasBrackets()) {
        const [first = [], second] = this.#inside(() => this.#split('&'));
        if (second) return this.#structure({ type: 'radical', degree: first, base: second });
        return this.#structure(root(entryOf(ROOTS, sign)!, first));
      }
      const base = argument();
      return base && this.#structure(root(entryOf(ROOTS, sign)!, base));
    }
    if (sign === OVERBAR || sign === UNDERBAR) {
      const base = argument();
      return base && this.#structure({ type: 'bar', position: sign === OVERBAR ? 'top' : 'bottom', base });
    }
    if (Object.hasOwn(GROUPS, sign)) {
      const base = argument();
      return base && this.#structure({ type: 'group', mark: sign, position: entryOf(GROUPS, sign)!, ...(entryOf(GROUPS, sign) === 'top' && { align: 'bottom' }), base });
    }
    if (Object.hasOwn(PHANTOMS, sign)) {
      const base = argument();
      return base && this.#structure({ type: 'phantom', ...entryOf(PHANTOMS, sign), base });
    }
    if (hasBrackets()) {
      const fence = entryOf(MATRICES, sign);
      if (sign === MATRIX || fence) {
        const rows = this.#inside(() => this.#split('@', () => this.#split('&'))), columns = maxOf(rows.map((row) => row.length));
        const matrix = this.#structure({ type: 'matrix', columns: [{ count: columns, align: 'center' }], rows: rows.map((row) => [...row, ...Array.from({ length: columns - row.length }, () => [])]) });
        return fence ? this.#structure({ type: 'delimiter', open: fence[0], close: fence[1], parts: [matrix.nodes] }) : matrix;
      }
      if (sign === ARRAY || sign === CASES) {
        const array = this.#structure({ type: 'array', rows: this.#inside(() => this.#split('@')) });
        return sign === CASES ? this.#structure({ type: 'delimiter', open: '{', close: '', parts: [array.nodes] }) : array;
      }
      if (sign === BOX) return this.#structure({ type: 'box', base: this.#inside(() => this.row()) });
      if (sign === BORDER) {
        const [first = [], second] = this.#inside(() => this.#split('&')), flags = second && first[0]?.type === 'run' ? Number(first[0].text) || 0 : 0;
        return this.#structure({ type: 'borderBox', ...Object.fromEntries(BORDER_FLAGS.flatMap((name, i) => (flags & (2 ** i) ? [[name, true]] : []))), base: second ?? first });
      }
    }
    this.#at = from;
    return undefined;
  }

  // The parts between signs that are not in brackets of their own.
  #split(sign: string): Row[];
  #split<T>(sign: string, read: () => T): T[];
  #split(sign: string, read: () => unknown = () => this.row()): unknown[] {
    const parts: unknown[] = [], end = this.#end;
    for (;;) {
      let to = this.#at;
      for (let token = this.#tokens[to]; to < end && token && (token.text !== sign || token.plain); token = this.#tokens[to]) {
        to = token.match !== undefined && !token.closes ? token.match : to + 1;
      }
      this.#end = Math.min(to, end);
      parts.push(read());
      this.#end = end;
      this.#at = to + 1;
      if (to >= end) return parts;
    }
  }

  #group(): Item {
    const open = this.#tokens[this.#at]!, close = this.#tokens[open.match!]!, next = this.#tokens[this.#at + 1];
    // (_a^b)x: scripts in front of something.
    if (open.text === '(' && next && !next.plain && /^[_^]$/.test(next.text)) {
      const from = this.#at, end = this.#end;
      this.#at++;
      this.#end = open.match!;
      const [sub, sup] = this.#scripts(), whole = this.#at === open.match!;
      this.#end = end;
      this.#at = whole ? open.match! + 1 : from;
      if (whole && (sub || sup)) return this.#structure({ type: 'preScript', sub: sub ?? [], sup: sup ?? [], base: this.#argument(true) ?? [] });
    }
    if (open.text === BEGIN) {
      const inner = this.#inside(() => this.row());
      return { nodes: inner, inner, kind: 'group' };
    }
    const parts = this.#inside(() => this.#split(SEPARATOR)), [begin, end] = [open.bracket ?? '', close.bracket ?? ''];
    const isRound = begin === '(' && end === ')';
    const nodes: Row = [{ type: 'delimiter', ...(!isRound && { open: begin, close: end }), ...this.#control, parts }];
    return { nodes, kind: 'group', ...(open.text === '(' && isRound && parts.length === 1 && { inner: parts[0]! }) };
  }

  // sin x, log_2 x, lim_(n→∞) a: a name that is known as that of a function, or that has the sign for one after it.
  #name(): Item | undefined {
    let to = this.#at;
    while (to < this.#end && !this.#tokens[to]!.node && !this.#tokens[to]!.plain && !this.#tokens[to]!.italic && /^[A-Za-z]$/.test(this.#tokens[to]!.text)) to++;
    const letters = this.#tokens.slice(this.#at, to), name = letters.map(({ text }) => text).join('');
    if (!FUNCTIONS.has(name) && !(name && this.#tokens[to]?.text === APPLY)) return undefined;
    this.#at = to;
    const { style, ...look } = letters[0]!.look, named: Row = [{ type: 'run', text: name, ...look, style: style === 'bold' || style === 'boldItalic' ? style : 'plain' }];
    let own: Row = named;
    if (this.#sign === BELOW || this.#sign === ABOVE) {
      const below = this.#take().text === BELOW, limit = this.#argument(false);
      own = [{ type: 'limit', position: below ? 'below' : 'above', base: named, limit: limit ?? [] }];
    }
    const [sub, sup] = this.#scripts();
    if (sub && WITH_LIMITS.has(name)) own = [{ type: 'limit', position: 'below', base: sup ? [{ type: 'script', base: own, sup }] : own, limit: sub }];
    else if (sub || sup) own = [{ type: 'script', base: own, ...(sub && { sub }), ...(sup && { sup }) }];

    const begins = this.#skipSpaces(), applied = this.#skip(APPLY);
    if (applied) this.#skipSpaces();
    const base = this.#operand();
    if (!base && !begins && !applied) return { nodes: own, kind: 'word' };
    return this.#structure({ type: 'function', name: own, base: base ?? [] });
  }

  // What a function or a sum is of: brackets around it stay.
  #operand(): Row | undefined {
    const token = this.#tokens[this.#at];
    if (this.#at >= this.#end || !token) return undefined;
    if (token.plain) return undefined;
    if (token.bracket === undefined) {
      const nodes = this.#argument(true), kind = FRACTIONS[this.#sign as keyof typeof FRACTIONS], items: Item[] = nodes ? [{ nodes, kind: 'word' }] : [];
      if (nodes && kind) this.#fraction(items, kind); // sin x/2 is that of x/2
      return items[0]?.nodes;
    }
    if (token.closes || token.match === undefined) return undefined;
    return token.text === BEGIN ? this.#group().nodes : this.#item().nodes;
  }

  #nary(): Item {
    const sign = this.#take(), operator = sign.text;
    let [sub, sup] = this.#scripts(), limits: Nary['limits'];
    while (this.#sign === BELOW || this.#sign === ABOVE) {
      const below = this.#take().text === BELOW, limit = this.#argument(false) ?? [];
      limits = 'stacked';
      if (below) sub = limit;
      else sup = limit;
    }
    const begins = this.#skipSpaces(), applied = this.#skip(OF);
    if (applied) this.#skipSpaces();
    const base = this.#operand();
    if (!sub && !sup && !base && !begins && !applied) return { nodes: [run(sign)], kind: 'sign' };
    return this.#structure({ type: 'nary', operator, ...(limits && { limits }), ...(!sub && { hideSub: true }), ...(!sup && { hideSup: true }), sub: sub ?? [], sup: sup ?? [], base: base ?? [] });
  }
}

// Whether something is above the bar with what comes after it: but for another fraction, and signs.
const belongs = ({ nodes: [node], kind, built }: Item): boolean => kind === 'word' || (kind === 'structure' && !(built && node?.type === 'fraction'));
const STANDS_ALONE = /^[^\s()[\]{}^_/¦⁄∕┬┴▒〖〗├┤│&@■█Ⓒ,;"\\]$/u;

const run = ({ text, look }: Pick<Token, 'text' | 'look'>): MathNode => ({ type: 'run', text, ...look });
const root = (degree: string, base: Row): Structure => ({ type: 'radical', ...(degree ? { degree: [run({ text: degree, look: {} })] } : { hideDegree: true, degree: [] }), base });
// The brackets that one does not see go away around the base of a script too.
const seen = ({ nodes, inner }: Item): Row => (inner && !nodes.some(({ type }) => type === 'delimiter') ? inner : nodes);
