// Lists on pages as slides have them. There each paragraph has a sign of its own, and its number is how many of the kind
// stand before it, beginning with one that all of them say. So a list that goes on behind something else says where.
import { entryOf } from '../../../core/entries.ts';
import { symbolText } from '../../../core/fonts/symbols.ts';
import type { Styled } from '../../../core/html/style.ts';
import { slideSign, wordSign } from '../../../core/html/signs.ts';
import type { XmlElement } from '../../../core/package/xml.ts';
import type { Bullet, ParagraphProps } from '../../../core/text/properties.ts';
import type { Paragraph } from '../../../core/text/text.ts';

// `value` is the number that is to be seen, `text` stands for a sign that no slide can make by itself.
export interface Item { readonly level: number; readonly bullet?: Bullet; readonly value?: number; readonly text?: string }

const KINDS: Readonly<Record<string, string>> = { decimal: 'arabic', 'lower-alpha': 'alphaLc', 'lower-latin': 'alphaLc', 'upper-alpha': 'alphaUc', 'upper-latin': 'alphaUc', 'lower-roman': 'romanLc', 'upper-roman': 'romanUc' };
const SIGNS: Readonly<Record<string, string>> = { disc: '•', circle: '○', square: '▪' };
const DOT = { type: 'character', text: '•', font: 'Arial' } as const;

export class ListReader {
  readonly #next = new Map<XmlElement, number>(); // number of a list
  readonly #values = new WeakMap<ParagraphProps, number>();
  readonly #web = new Map<string, readonly number[]>(); // what the levels of a list of Word on the web are at

  // `depth`: in how many lists it is.
  item({ style, element, parent }: Styled, depth: number): Item {
    const { 'data-listid': id, 'data-aria-level': told, 'data-aria-posinset': position, 'data-leveltext': pattern = '' } = element.attributes, isWeb = id !== undefined && /^[1-9]$/.test(told ?? '');
    const type = style['list-style-type'] ?? 'disc', kind = entryOf(KINDS, type), level = isWeb ? Number(told) - 1 : Math.min(8, Math.max(0, depth - 1));
    if (isWeb && pattern.includes('%')) {
      // There every item is in a list of its own, which says little.
      const counts = this.#web.get(id) ?? [], value = Number.parseInt(position ?? '', 10) || (counts[level] ?? 0) + 1, now = [...Array.from({ length: level }, (_, i) => counts[i] ?? 1), value];
      this.#web.set(id, now);
      if (/%\d.*%\d/.test(pattern)) return { level, text: pattern.replace(/%(\d)/g, (_, at: string) => String(now[Number(at) - 1] ?? 1)) };
      return { level, bullet: { type: 'number', scheme: `${kind ?? 'arabic'}${pattern.endsWith(')') ? (pattern.startsWith('(') ? 'ParenBoth' : 'ParenR') : pattern.endsWith('.') ? 'Period' : 'Plain'}` }, value };
    }
    if (type === 'none') return { level, bullet: { type: 'none' } };
    if (!kind) return { level, bullet: { ...DOT, text: entryOf(SIGNS, type) ?? '•' } };
    const list = parent?.element, start = Number.parseInt(list?.attributes.start ?? '', 10), own = Number.parseInt(element.attributes.value ?? '', 10);
    const value = !Number.isNaN(own) ? own : (list && this.#next.get(list)) ?? (Number.isNaN(start) ? 1 : start);
    if (list) this.#next.set(list, value + 1);
    return { level, bullet: { type: 'number', scheme: `${kind}Period` }, value };
  }

  says(props: ParagraphProps, { value }: Item): void { if (value !== undefined) this.#values.set(props, value); }

  counted(paragraphs: readonly Paragraph[]): Paragraph[] {
    const last: (Counted | undefined)[] = [];
    return paragraphs.map((paragraph) => {
      const { props } = paragraph, { bullet, level = 0 } = props, value = this.#values.get(props), scheme = bullet?.scheme, above = last[level];
      last.length = Math.min(last.length, level); // what is deeper begins anew
      if (value === undefined || scheme === undefined) return paragraph;
      const start = above?.scheme === scheme && above.value + 1 === value ? above.start : value;
      last[level] = { scheme, start, value };
      return start === 1 ? paragraph : { ...paragraph, props: { ...props, bullet: { ...bullet, start } } };
    });
  }
}
interface Counted { readonly scheme: string; readonly start: number; readonly value: number }

// ---- what Office writes ----

// It writes paragraphs with the sign in front, which says what kind of list it is: `before` is the item of the same level before it.
// Slides have no numbers of several levels, such as '2.1': they are text there.
export function officeItem(element: XmlElement, level: number, before?: Item): Item {
  const { sign = '', font } = wordSign(element) ?? {}, text = sign.trim(), [, open, number = '', close] = /^(\(?)([0-9]{1,9}|[a-z]{1,9}|[A-Z]{1,9})([.)]?)$/.exec(text) ?? [];
  if (/\d[.-]\w/.test(text)) return { level, text };
  if (!number || (!close && !/\d/.test(number))) return { level, bullet: { ...DOT, text: shapeOf(text, font) } };
  const numbers = valuesOf(number).map(([kind, value]) => ({ level, bullet: { type: 'number' as const, scheme: `${kind}${open ? 'ParenBoth' : close === ')' ? 'ParenR' : close ? 'Period' : 'Plain'}` }, value }));
  // 'i.' is one, but nine behind 'h.'.
  return numbers.find(({ bullet, value }) => before?.bullet?.scheme === bullet.scheme && before.value! + 1 === value) ?? numbers.find(({ value }) => value === 1) ?? numbers[0]!;
}

// PowerPoint says the kind and the number that the first one has. `inset` is how far in its sign is.
export function slideItem(element: XmlElement, inset: number): Item | undefined {
  const { sign = '', kind = '', font } = slideSign(element) ?? {}, [, scheme, start] = /^numbullet(\d+)(?:,(\d+))?/i.exec(kind) ?? [], level = Math.min(8, Math.max(0, Math.round(inset / 36)));
  if (!kind) return undefined;
  if (scheme === undefined) return { level, bullet: { ...DOT, text: shapeOf(sign, font) } };
  const name = SCHEMES[Number(scheme)] ?? 'arabicPeriod', value = valuesOf(sign.replace(/[().]/g, '')).find(([own]) => name.startsWith(own))?.[1];
  return { level, bullet: { type: 'number', scheme: name, ...(value === undefined && start !== undefined && start !== '1' && { start: Number(start) }) }, ...(value !== undefined && { value }) };
}
// By their numbers in PowerPoint (PpNumberedBulletStyle).
const SCHEMES = ('alphaLcPeriod alphaUcPeriod arabicParenR arabicPeriod romanLcParenBoth romanLcParenR romanLcPeriod romanUcPeriod alphaLcParenBoth alphaLcParenR alphaUcParenBoth alphaUcParenR arabicParenBoth arabicPlain romanUcParenBoth romanUcParenR '
  + 'ea1ChsPlain ea1ChsPeriod circleNumDbPlain circleNumWdWhitePlain circleNumWdBlackPlain ea1ChtPlain ea1ChtPeriod arabic1Minus arabic2Minus hebrew2Minus ea1JpnKorPlain ea1JpnKorPeriod arabicDbPlain arabicDbPeriod '
  + 'thaiAlphaPeriod thaiAlphaParenR thaiAlphaParenBoth thaiNumPeriod thaiNumParenR thaiNumParenBoth hindiAlphaPeriod hindiNumPeriod ea1JpnChsDbPeriod hindiNumParenR hindiAlpha1Period').split(' ');

const ROMAN: Readonly<Record<string, number>> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
function valuesOf(number: string): (readonly [kind: string, value: number])[] {
  if (/\d/.test(number)) return [['arabic', Number(number)]];
  const small = number.toLowerCase(), size = small === number ? 'Lc' : 'Uc', digits = Array.from(small, (letter) => entryOf(ROMAN, letter));
  const roman = digits.includes(undefined) ? undefined : digits.reduce<number>((sum, digit, i) => sum + (digit! < (digits[i + 1] ?? 0) ? -digit! : digit!), 0);
  const letters = /^(.)\1*$/.test(small) ? (small.length - 1) * 26 + small.charCodeAt(0) - 96 : undefined;
  return [...(roman === undefined ? [] : [[`roman${size}`, roman] as const]), ...(letters === undefined ? [] : [[`alpha${size}`, letters] as const])];
}

// In the fonts that Word has its signs in, or without them, as others leave them.
const BARE: Readonly<Record<string, string>> = { '·': '•', o: '○', '§': '▪', '\uf0b7': '•', '\uf0a7': '▪', '': '•' };
function shapeOf(sign: string, font: string | undefined): string {
  const shown = entryOf(BARE, sign) ?? (font ? symbolText(font, sign) : sign), [first = '•'] = shown;
  return /[\x21-\x7e\ue000-\uf8ff]/.test(first) ? '•' : first;
}
