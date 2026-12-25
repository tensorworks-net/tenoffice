// Cells as nearly every program writes them: <c r="B2" s="1" t="s"><v>5</v></c>, <c r="C2"><f>A2*2</f><v>6.5</v></c>. They
// are most of what there is to read in a large file, so they are taken out of the text as it stands, without tags, names and
// attributes for each. Whatever is written in any other way is left to the scanner.
import { decodeText } from '../../core/package/xml.ts';

const QUOTE = 34,
  MINUS = 45,
  POINT = 46,
  SLASH = 47,
  ZERO = 48,
  NINE = 57,
  LESS = 60,
  EQUALS = 61,
  GREATER = 62,
  A = 65,
  Z = 90,
  SPACE = 32,
  CELL = 99,
  REFERENCE = 114,
  STYLE = 115,
  TYPE = 116;

// So many digits are a whole number that is exact, and divided by one of these powers of ten it is the number nearest to what
// is written.
const DIGITS = 15, POWERS = Array.from({ length: DIGITS + 1 }, (_, i) => 10 ** i);

export class QuickCell {
  end = 0;                                 // where it ends in the text
  row = 0;
  column = 0;
  style = 0;
  type = '';
  value: number | string | undefined;      // of a cell with a number or a shared text the number
  formula = '';
  #at = 0;

  // Whether there is such a cell at that place. What it is, is in the fields then.
  read(source: string, at: number): boolean {
    if (source.charCodeAt(at + 1) !== CELL || source.charCodeAt(at + 2) !== SPACE) return false;
    this.row = this.column = this.style = 0;
    this.type = this.formula = '';
    this.value = undefined;
    this.#at = at + 3;
    for (let code = SPACE; code === SPACE; ) {
      if (!this.#attribute(source) || source.charCodeAt(this.#at) !== QUOTE) return false;
      code = source.charCodeAt(++this.#at);
      if (code === SLASH && source.charCodeAt(this.#at + 1) === GREATER) {
        this.end = this.#at + 2;
        return this.column > 0;
      }
      if (code !== SPACE && code !== GREATER) return false;
      this.#at++;
    }
    if (!this.column) return false;
    if (source.startsWith('<f>', this.#at)) {
      this.formula = this.#text(source, '</f>');
      if (!this.formula) return false;
    }
    if (source.startsWith('<v>', this.#at)) {
      const isNumber = this.type === '' || this.type === 'n' || this.type === 's';
      if (isNumber ? !this.#number(source) : !(this.value = this.#text(source, '</v>'))) return false;
    }
    this.end = this.#at + 4;
    return source.startsWith('</c>', this.#at);
  }

  #attribute(source: string): boolean {
    const name = source.charCodeAt(this.#at);
    if (source.charCodeAt(this.#at + 1) !== EQUALS || source.charCodeAt(this.#at + 2) !== QUOTE) return false;
    let at = this.#at + 3, code = 0;
    if (name === REFERENCE) {
      for (; (code = source.charCodeAt(at)) >= A && code <= Z; at++) this.column = this.column * 26 + code - A + 1;
      const start = at;
      for (; (code = source.charCodeAt(at)) >= ZERO && code <= NINE; at++) this.row = this.row * 10 + code - ZERO;
      if (!this.column || at === start || !this.row) return false;
    } else if (name === STYLE) {
      for (; (code = source.charCodeAt(at)) >= ZERO && code <= NINE; at++) this.style = this.style * 10 + code - ZERO;
    } else if (name === TYPE) {
      const end = source.indexOf('"', at);
      this.type = source.slice(at, end);
      at = end;
    } else return false;
    this.#at = at;
    return true;
  }

  // What is between a tag of three characters and its end, or nothing if there is something else in it.
  #text(source: string, close: string): string {
    const start = this.#at + 3, end = source.indexOf('<', start);
    if (end < 0 || !source.startsWith(close, end)) return '';
    this.#at = end + close.length;
    return decodeText(source.slice(start, end));
  }

  #number(source: string): boolean {
    const start = this.#at + 3, isNegative = source.charCodeAt(start) === MINUS;
    let at = isNegative ? start + 1 : start, code = 0, number = 0, digits = 0, point = -1;
    for (; (code = source.charCodeAt(at)) !== LESS; at++) {
      if (code >= ZERO && code <= NINE) {
        number = number * 10 + code - ZERO;
        digits++;
      } else if (code === POINT && point < 0) point = digits;
      else break;
    }
    if (code === LESS && digits && digits <= DIGITS) {
      if (point >= 0) number /= POWERS[digits - point]!;
      this.value = isNegative ? -number : number;
    } else {
      at = source.indexOf('<', at);
      const text = source.slice(start, at);
      if (at < 0 || !/^[-+.\dEe]+$/.test(text)) return false;
      this.value = Number(text);
      if (Number.isNaN(this.value)) return false;
    }
    this.#at = at + 4;
    return source.startsWith('</v>', at);
  }
}
