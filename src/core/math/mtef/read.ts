// Equations of Equation Editor 3 and MathType, which documents hold as embedded objects with a picture, as equations that
// can be edited. There scripts are signs that follow a character; here they hold it.
import { isCfb, readCfb, readStream } from '../../package/cfb.ts';
import { DamagedError } from '../../error.ts';
import { symbolFor } from '../../fonts/symbols.ts';
import { classOf } from '../characters.ts';
import { mathRun, type BorderBox, type Delimiter, type Equation, type LetterStyle, type MathNode, type MathRun, type Row, type Script } from '../model.ts';
import { joined } from '../omml.ts';
import { readMtef, type Mtef, type MtefChar, type MtefMatrix, type MtefPile, type MtefRecord, type MtefTemplate } from './records.ts';
import { characterOf, FACES, FUNCTION_FACE, lookOfFont, MARKS, templateOf, type Mark } from './tables.ts';

// `data`: the object as documents hold it, a compound file, or its stream 'Equation Native'. Nothing if it is no such
// equation, or a damaged one.
export function readEquationObject(data: Uint8Array): Equation | undefined {
  const stream = nativeOf(data), length = stream && (stream[0]! | (stream[1]! << 8));
  if (!stream || !length || length < 12 || length > stream.length) return undefined;
  const mtef = readMtef(stream.subarray(length));
  return mtef && { lines: [new Converter(mtef).row(mtef.records)] };
}

function nativeOf(data: Uint8Array): Uint8Array | undefined {
  if (!isCfb(data)) return data;
  try {
    return readStream(readCfb(data), 'Equation Native');
  } catch (error) {
    if (error instanceof DamagedError) return undefined;
    throw error;
  }
}

// Word marks a part that has nothing in it; these have a space without width instead.
const NOTHING: Row = [mathRun('\u200b')];

const isLine = (record: MtefRecord): boolean => record.type !== 'char';
const text = (value: string): MathRun => mathRun(value);
const plainText = ([node, ...others]: Row): string => (node?.type === 'run' && !others.length ? node.text : '');

class Converter {
  readonly #mtef: Mtef;
  readonly #names = new WeakSet<MathNode>(); // of functions, which take what follows them

  constructor(mtef: Mtef) {
    this.#mtef = mtef;
  }

  row(records: readonly MtefRecord[]): Row {
    const nodes: MathNode[] = [];
    let before: Pick<Script, 'sub' | 'sup'> | undefined; // scripts of what comes next
    for (let i = 0; i < records.length; i++) {
      const record = records[i]!, template = record.type === 'template' ? templateOf(this.#mtef.version, record.selector, record.variation) : undefined;
      if (record.type === 'template' && template?.kind === 'script') {
        const [sub = [], sup = []] = this.#parts(record), scripts = { ...(sub.length && { sub }), ...(sup.length && { sup }) };
        if (!sub.length && !sup.length) continue;
        if (template.before || (!nodes.length && i + 1 < records.length)) before = scripts;
        else this.#attach(nodes, scripts);
        continue;
      }
      let added: Row;
      if (record.type === 'char' && record.face === FUNCTION_FACE && !record.marks.length) {
        let name = this.#letter(record);
        for (let next = records[i + 1]; next?.type === 'char' && next.face === FUNCTION_FACE && !next.marks.length; next = records[i + 1]) name += this.#letter(next), i++;
        const run = mathRun(name, FACES[FUNCTION_FACE]);
        if (/^\p{L}{2,}$/u.test(name)) this.#names.add(run);
        added = [run];
      } else added = this.#nodes(record);
      const [first, ...others] = added;
      if (before && first) {
        added = [{ type: 'preScript', sub: before.sub ?? NOTHING, sup: before.sup ?? NOTHING, base: [first] }, ...others];
        before = undefined;
      }
      nodes.push(...added);
    }
    if (before) this.#attach(nodes, before);
    return joined(this.#applied(nodes));
  }

  // What stands in the parts of a template, one after another. Those it does not have are empty.
  #parts({ parts }: MtefTemplate): Row[] {
    return parts.filter(isLine).map((part) => this.row([part]));
  }

  // Scripts belong to the letter before them, all digits of a number, or the name of a function.
  #attach(nodes: MathNode[], { sub, sup }: Pick<Script, 'sub' | 'sup'>): void {
    const last = nodes.pop();
    if (last?.type === 'script' && isPrimes(last.sup) && !last.sub) { // x′ with an index, or to a power
      nodes.push({ ...last, ...(sub && { sub }), sup: [...last.sup!, ...sup ?? []] });
      return;
    }
    const base = last ? [last] : [];
    while (isDigit(base[0]) && isDigit(nodes.at(-1))) base.unshift(nodes.pop()!);
    const script: Script = { type: 'script', base: base.length ? joined(base) : NOTHING, ...(sub && { sub }), ...(sup && { sup }) };
    if (last && this.#names.has(last)) this.#names.add(script);
    nodes.push(script);
  }

  // Functions with what they are of, and sums whose place for that was left empty.
  #applied(nodes: readonly MathNode[]): MathNode[] {
    const result: MathNode[] = [];
    for (const node of nodes.toReversed()) {
      const next = result.at(-1), takes = next !== undefined && !(next.type === 'run' && (next.normal || classOf(next.text) !== 'ordinary'));
      if (this.#names.has(node) && takes) result.push({ type: 'function', name: [node], base: [result.pop()!] });
      else if (node.type === 'nary' && !node.base.length && takes) result.push({ ...node, base: [result.pop()!] });
      else result.push(node);
    }
    return result.reverse();
  }

  #nodes(record: MtefRecord): Row {
    switch (record.type) {
      case 'char': return this.#char(record);
      case 'line': return this.row(record.items);
      case 'pile': return this.#pile(record);
      case 'matrix': return this.#matrix(record);
      case 'template': return this.#template(record);
    }
  }

  // ---- characters ----

  #letter({ face, code, position }: MtefChar): string {
    const font = this.#mtef.fonts.get(face)?.name ?? (face === 11 ? 'MT Extra' : face >= 4 && face <= 6 ? 'Symbol' : '');
    const character = code === undefined ? undefined : characterOf(code);
    return character ?? (position === undefined || position < 32 ? '' : symbolFor(font, String.fromCharCode(position)));
  }

  #char(char: MtefChar): Row {
    const letter = this.#letter(char), font = this.#mtef.fonts.get(char.face);
    if (!letter) return [];
    const own = font ? { style: lookOfFont(font.bold, font.italic) } : FACES[char.face] ?? {}, isLetter = /\p{L}/u.test(letter);
    const style: LetterStyle | undefined = isLetter || own.style === 'bold' ? own.style : undefined;
    let node: MathNode = mathRun(letter, own.normal ? { normal: true } : style && style !== 'italic' ? { style } : {});
    for (const mark of char.marks) if (MARKS[mark]) node = this.#marked(node, MARKS[mark]);
    return [node];
  }

  #marked(node: MathNode, mark: Mark): MathNode {
    const base = [node];
    switch (mark.kind) {
      case 'accent': return { type: 'accent', mark: mark.mark, base };
      case 'prime': return mark.before ? { type: 'preScript', sub: NOTHING, sup: [text(mark.sign)], base } : { type: 'script', base, sup: [text(mark.sign)] };
      case 'bar': return { type: 'bar', position: mark.below ? 'bottom' : 'top', base };
      case 'strike': return struck(base, mark.variation);
      case 'not': return node.type === 'run' ? { ...node, text: `${node.text}\u0338`.normalize('NFC') } : struck(base, 2);
      case 'under': return { type: 'limit', position: 'below', base, limit: [text(mark.sign)] };
    }
  }

  // ---- templates ----

  #template(record: MtefTemplate): Row {
    const template = templateOf(this.#mtef.version, record.selector, record.variation), parts = this.#parts(record), [main = [], second = [], third = []] = parts;
    switch (template?.kind) {
      case 'fence': return [fenced([main], template.open, template.close)];
      case 'root': return [{ type: 'radical', ...(!second.length && { hideDegree: true }), degree: second, base: main }];
      case 'fraction': return [{ type: 'fraction', ...(template.form && { kind: template.form }), numerator: main, denominator: second }];
      case 'bar': {
        const bar = (base: Row): MathNode => ({ type: 'bar', position: template.below ? 'bottom' : 'top', base });
        return [template.double ? bar([bar(main)]) : bar(main)];
      }
      case 'arrow': {
        const [above, below] = template.below && !second.length ? [[], main] : [main, second];
        if (!above.length) return [{ type: 'group', mark: template.sign, position: 'top', align: 'top', base: below }];
        const arrow: MathNode = { type: 'group', mark: template.sign, position: 'bottom', align: 'bottom', base: above };
        return [below.length ? { type: 'limit', position: 'below', base: [arrow], limit: below } : arrow];
      }
      case 'operator': {
        const own = parts.at(-1) ?? [], { sign = plainText(own), stacked } = template, limits = { ...(second.length && { sub: second }), ...(third.length && { sup: third }) };
        if (Array.from(sign).length !== 1) {
          if (!limits.sub && !limits.sup) return [...own, ...main];
          return [stacked ? this.#limit(own, second, third) : { type: 'script', base: own, ...limits }, ...main];
        }
        return [{ type: 'nary', operator: sign, limits: stacked ? 'stacked' : 'beside', ...(!limits.sub && { hideSub: true }), ...(!limits.sup && { hideSup: true }), sub: [], sup: [], ...limits, base: main }];
      }
      case 'limit': return [this.#limit(main, second, third)];
      case 'group': {
        const position = template.below ? 'bottom' : 'top', group: MathNode = { type: 'group', mark: template.sign, position, ...(!template.below && { align: 'bottom' }), base: main };
        return [second.length ? { type: 'limit', position: template.below ? 'below' : 'above', base: [group], limit: second } : group];
      }
      case 'accent': return [template.below ? { type: 'group', mark: template.below, position: 'bottom', base: main } : { type: 'accent', mark: template.mark, base: main }];
      case 'strike': return [struck(main, template.variation)];
      case 'box': {
        const hides = (bit: number): boolean => (template.variation & bit) === 0;
        return [{ type: 'borderBox', ...(hides(8) && { hideTop: true }), ...(hides(16) && { hideBottom: true }), ...(hides(2) && { hideLeft: true }), ...(hides(4) && { hideRight: true }), base: main }];
      }
      case 'division': {
        const inside: MathNode = { type: 'borderBox', hideBottom: true, hideRight: true, base: main };
        return [second.length ? { type: 'limit', position: 'above', base: [inside], limit: second } : inside];
      }
      case 'dirac': return [main.length && second.length ? fenced([main, second], '⟨', '⟩') : main.length ? fenced([main], '⟨', '|') : fenced([second], '|', '⟩')];
      default: return parts.flat();        // of a kind that is not known, or scripts, which are done with
    }
  }

  #limit(base: Row, below: Row, above: Row): MathNode {
    const [only] = base, isName = base.length === 1 && only !== undefined && this.#names.has(only);
    const under: Row = below.length ? [{ type: 'limit', position: 'below', base, limit: below }] : base;
    const node: MathNode = above.length || !below.length ? { type: 'limit', position: 'above', base: under, limit: above } : under[0]!;
    if (isName) this.#names.add(node);
    return node;
  }

  // ---- what has rows ----

  #pile({ align, lines }: MtefPile): Row {
    const rows = lines.filter(isLine).map((line) => this.row([line]));
    if (rows.length < 2) return rows.flat();
    return [{ type: 'array', rows: rows.map((row) => joined(align === 1 ? [text('&'), ...row] : align === 3 ? [...row, text('&')] : align === 4 ? marked(row) : row)) }];
  }

  #matrix({ align, columns, cells }: MtefMatrix): Row {
    const all = cells.filter(isLine).map((cell) => this.row([cell])), count = Math.max(1, columns), side = align === 0 ? 'left' : align === 2 ? 'right' : undefined;
    const rows = Array.from({ length: Math.ceil(all.length / count) }, (_, i) => Array.from({ length: count }, (_, j) => all[i * count + j] ?? []));
    return rows.length ? [{ type: 'matrix', hidePlaceholders: true, ...(side && { columns: [{ count, align: side }] }), rows }] : [];
  }
}

const isDigit = (node: MathNode | undefined): boolean => node?.type === 'run' && !node.normal && /^\d$/.test(node.text);
const isPrimes = (row: Row | undefined): boolean => row?.length === 1 && row[0]!.type === 'run' && /^[′″‴]$/.test(row[0]!.text);

const fenced = (parts: readonly Row[], open: string, close: string): Delimiter => ({ type: 'delimiter', ...(open !== '(' && { open }), ...(close !== ')' && { close }), parts });
const struck = (base: Row, variation: number): BorderBox => ({
  type: 'borderBox', hideTop: true, hideBottom: true, hideLeft: true, hideRight: true, ...(variation & 1 && { strikeHorizontal: true }), ...(variation & 2 && { strikeUp: true }),
  ...(variation & 4 && { strikeDown: true }), base,
});

// With the sign that rows line up at before the first relation.
function marked(row: Row): Row {
  for (const [i, node] of row.entries()) {
    const at = node.type === 'run' && !node.normal ? Array.from(node.text).findIndex((character) => classOf(character) === 'relation') : -1;
    if (at < 0 || node.type !== 'run') continue;
    const letters = Array.from(node.text);
    return [...row.slice(0, i), { ...node, text: `${letters.slice(0, at).join('')}&${letters.slice(at).join('')}` }, ...row.slice(i + 1)];
  }
  return row;
}
