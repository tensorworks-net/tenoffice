// Looks for regular expressions that take too long: with two ways to read the same letters, what a hostile file says can keep
// a pattern busy for minutes. Each pattern in the sources gets texts that are made from itself, with a piece of them repeated,
// and has to be done with them in time. It finds what grows with the square of the length, and what doubles with every letter.
//
// `test/patterns.test.ts` does the same with a few texts for each and is quick; this one thinks of more.
//
//   ./dev small node test/patterns.ts [file or directory …] [--each 1000]     milliseconds for each pattern
import { parseArgs } from 'node:util';
import vm from 'node:vm';
import { patternsOf } from '../tools/fuzz/patterns.ts';
import { dice, pick } from './dice.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { each: { type: 'string', default: '1000' } } });
const LONG = 60_000, FEW = 28, TOO_LONG = 400, SLOW = 120, roll = dice(5);

// ---- a text that a pattern might match ----

const LETTERS: Readonly<Record<string, readonly string[]>> = { d: ['1', '0'], D: ['a', ' '], w: ['a', '1', '_'], W: [' ', '-'], s: [' ', '\n', '\t'], S: ['a', '-'], n: ['\n'], r: ['\r'], t: ['\t'], f: ['\f'], v: ['\v'], 0: ['\0'] };
const OTHERS = ['a', ' ', '1', '-', '<', '"', '\n', '(', ':', '\\', '*', 'z', 'é'];

class Sampler {
  readonly source: string;
  #at = 0;
  readonly #groups: string[] = [];
  constructor(source: string) { this.source = source; }

  // One of the ways through it.
  choice(): string {
    const ways = [this.#sequence()];
    while (this.source[this.#at] === '|') { this.#at++; ways.push(this.#sequence()); }
    return pick(roll, ways);
  }
  #sequence(): string {
    let text = '';
    while (this.#at < this.source.length && !'|)'.includes(this.source[this.#at]!)) {
      const from = this.#at, first = this.#atom(), after = this.#at;
      const [quantifier = '', low, high] = /^(?:[*+?]|\{(\d+)(,\d*)?\})\??/.exec(this.source.slice(after)) ?? [];
      const least = low === undefined ? (quantifier.startsWith('+') || !quantifier ? 1 : 0) : Number(low);
      const most = !quantifier || quantifier.startsWith('?') || (low !== undefined && high === undefined) ? Math.max(1, least) : Math.min(least + 3, Number(high?.slice(1) || Infinity));
      const count = least + roll(most - least + 1);
      for (let i = 0; i < Math.min(count, 40); i++) { if (i) this.#at = from; text += i ? this.#atom() : first; }
      this.#at = after + quantifier.length;
    }
    return text;
  }
  #atom(): string {
    const { source } = this, sign = source[this.#at++]!;
    if (sign === '(') {
      const [kind = ''] = /^\?(?:<?[=!]|:|<\w+>)/.exec(source.slice(this.#at)) ?? [], isAround = /[=!]$/.test(kind);
      this.#at += kind.length;
      const inner = this.choice();
      this.#at++;
      if (kind !== '?:' && !isAround) this.#groups.push(inner);
      return isAround ? '' : inner;
    }
    if (sign === '[') return this.#class();
    if (sign === '\\') return /[bB]/.test(source[this.#at]!) ? (this.#at++, '') : /[1-9]/.test(source[this.#at]!) ? this.#groups[Number(source[this.#at++]) - 1] ?? '' : pick(roll, this.#escape());
    return sign === '^' || sign === '$' ? '' : sign === '.' ? pick(roll, ['a', ' ', '-']) : sign;
  }
  #escape(): readonly string[] {
    const rest = this.source.slice(this.#at), [code = '', hex, brace, property] = /^(?:(?:x|u(?!\{))([\da-f]{2,4})|u\{([\da-f]+)\}|([pPk][{<][^}>]*[}>]))/i.exec(rest) ?? [];
    if (code) { this.#at += hex !== undefined && rest[0] === 'x' ? 3 : code.length; return property ? ['a'] : [String.fromCodePoint(Number.parseInt(rest[0] === 'x' ? hex!.slice(0, 2) : hex ?? brace!, 16))]; }
    this.#at++;
    return Object.hasOwn(LETTERS, rest[0]!) ? LETTERS[rest[0]!]! : [rest[0]!];
  }
  #class(): string {
    const { source } = this, from = this.#at, isOther = source[this.#at] === '^', letters: string[] = [];
    if (isOther) this.#at++;
    while (this.#at < source.length && source[this.#at] !== ']') {
      const sign = source[this.#at++]!;
      if (sign === '\\') letters.push(...this.#escape());
      else letters.push(sign);
    }
    this.#at++;
    if (!isOther) return letters.length ? pick(roll, letters) : '';
    const own = new RegExp(`[${source.slice(from, this.#at)}`, 'u'), free = OTHERS.filter((letter) => own.test(letter));
    return free.length ? pick(roll, free) : 'é';
  }
}

// ---- all of them ----

const context = vm.createContext({}) as { pattern?: RegExp; text?: string }, attempt = new vm.Script('text.match(pattern)');
function timeOf(pattern: RegExp, text: string): number {
  Object.assign(context, { pattern, text });
  const start = process.threadCpuUsage(); // for the processor has something else to do as well
  try { attempt.runInContext(context, { timeout: 8 * TOO_LONG }); } catch { /* the time that it had counts */ }
  return process.threadCpuUsage(start).user / 1000;
}

function slowestOf({ source, flags }: RegExp): string | undefined {
  const isSticky = flags.includes('y'), pattern = new RegExp(isSticky ? `^(?:${source})` : source, flags.replace(isSticky ? /[yg]/g : '', '')), end = performance.now() + Number(values.each);
  for (let round = 0; round < 100 && performance.now() < end; round++) {
    const text = new Sampler(source).choice();
    if (!text || text.length > 200) continue;
    for (let i = 0; i < 8; i++) {
      const from = roll(text.length), to = Math.min(text.length, from + 1 + roll(12)), piece = text.slice(from, to);
      for (const after of ['\u0001', '', text.slice(to)]) for (const times of [FEW, Math.ceil(LONG / piece.length)]) {
        const long = (times: number): string => text.slice(0, from) + piece.repeat(times) + after, time = timeOf(pattern, long(times));
        // What takes half as long for half of the text is only thorough.
        if (time > SLOW && timeOf(pattern, long(times)) > SLOW && (time > TOO_LONG || times === FEW || time > 3 * timeOf(pattern, long(times / 2)))) return `${JSON.stringify(text.slice(0, from))}, ${JSON.stringify(piece)} ${times} times, ${JSON.stringify(after)}`;
      }
    }
  }
  return undefined;
}

const patterns = patternsOf((path) => !positionals.length || positionals.some((part) => path.startsWith(part))).filter(({ pattern }) => /[*+]|\{\d+,\}/.test(pattern.source));
let slow = 0;
for (const { pattern, text, places } of patterns) {
  const worst = slowestOf(pattern);
  if (worst === undefined) continue;
  slow++;
  console.log(`${places.join(' ')}  ${text}\n    ${worst.slice(0, 300)}`);
}
console.log(`${patterns.length} patterns, ${slow} slow`);
