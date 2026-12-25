// Numbers in front of paragraphs on slides: 'arabicPeriod', 'romanLcParenBoth', 'circleNumDbPlain'… (§20.1.10.61).

const letters = (value: number): string => String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.floor((value - 1) / 26) + 1); // z, aa, bb

const ROMAN: readonly (readonly [number, string])[] = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
];
function roman(value: number): string {
  let left = value, text = '';
  for (const [worth, numeral] of ROMAN) for (; left >= worth; left -= worth) text += numeral;
  return text;
}

// ①–⑳ and the like are characters of their own.
const enclosed = (first: number, last: number) => (value: number): string => (value <= last ? String.fromCodePoint(first + value - 1) : String(value));
const digits = (zero: number) => (value: number): string => String(value).replace(/\d/g, (digit) => String.fromCodePoint(zero + Number(digit)));

function counting(numerals: string, tens: string) { // 十二, 二十, up to 99
  return (value: number): string => {
    if (value > 99) return [...String(value)].map((digit) => numerals[Number(digit)]!).join('');
    const ten = Math.floor(value / 10), one = value % 10;
    return `${ten > 1 ? numerals[ten]! : ''}${ten ? tens : ''}${one || !ten ? numerals[one]! : ''}`;
  };
}
const inOrder = (alphabet: string) => (value: number): string => alphabet[(value - 1) % alphabet.length]!.repeat(Math.floor((value - 1) / alphabet.length) + 1);

const FORMATS: readonly (readonly [name: RegExp, format: (value: number) => string])[] = [
  [/^arabicDb/, digits(0xff10)],
  [/^arabic[12]/, inOrder('أبتثجحخدذرزسشصضطظعغفقكلمنهوي')],
  [/^arabic/, String],
  [/^alphaLc/, letters],
  [/^alphaUc/, (value) => letters(value).toUpperCase()],
  [/^romanLc/, roman],
  [/^romanUc/, (value) => roman(value).toUpperCase()],
  [/^circleNumDb/, enclosed(0x2460, 20)],
  [/^circleNumWdBlack/, enclosed(0x2776, 10)],
  [/^circleNumWdWhite/, enclosed(0x2460, 20)],
  [/^ea1Cht/, counting('零一二三四五六七八九', '十')],
  [/^ea1(Chs|Jpn)/, counting('〇一二三四五六七八九', '十')],
  [/^hebrew/, inOrder('אבגדהוזחטיכלמנסעפצקרשת')],
  [/^hindiAlpha1/, inOrder('अआइईउऊऋऌएऐओऔअंअः')],
  [/^hindiAlpha/, inOrder('कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह')],
  [/^hindiNum/, digits(0x966)],
  [/^thaiAlpha/, inOrder('กขคงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ')],
  [/^thaiNum/, digits(0xe50)],
];

const MOST = 32_767; // that a list may start at; more letters or numerals than for these nobody could read

const MARKS: readonly (readonly [name: RegExp, before: string, after: string])[] = [
  [/ParenBoth$/, '(', ')'], [/ParenR$/, '', ')'], [/DbPeriod$/, '', '．'], [/(Minus|2)$/, '', '-'], [/Period$/, '', '.'],
];

export function bulletNumber(scheme: string, value: number): string {
  const [, format] = FORMATS.find(([name]) => name.test(scheme)) ?? [undefined, String];
  const [, before, after] = MARKS.find(([name]) => name.test(scheme)) ?? [undefined, '', ''];
  return `${before}${format(Math.min(MOST, Math.max(1, Math.trunc(value))))}${after}`;
}
