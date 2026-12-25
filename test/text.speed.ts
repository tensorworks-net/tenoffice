// How many paragraphs are laid out in a second, and how long one takes after a keystroke:
//   ./dev node test/text.speed.ts [part of a name] [--fonts fixed|files] [--only first|again|width|key]
//   ./dev node tools/bench/profile.ts test/text.speed.ts Arabic --only first       what takes the time
import { parseArgs } from 'node:util';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import { caretAt, layoutParagraph, offsetAt, paintLines, type LayoutParagraph, type TextStyle } from '../src/core/text/layout.ts';
import { labFonts } from '../tools/lab-fonts.ts';

const { values: { fonts: wantedFonts = '', only }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { fonts: { type: 'string' }, only: { type: 'string' } } });

const WORDS = 'the of and layout page section when lines are broken between two columns a paragraph has more words than its width allows for reading'.split(' ');
let seed = 1;
const random = (below: number): number => (seed = (seed * 16807) % 2147483647) % below;
const words = (count: number, list = WORDS): string => Array.from({ length: count }, () => list[random(list.length)]).join(' ');
// Words that nobody has seen before
const letters = (from: string, count: number): string => Array.from({ length: count }, () => from[random(from.length)]).join('');
const strange = (count: number, from: string): string => Array.from({ length: count }, () => letters(from, 2 + random(8))).join(' ');
const styleOf = (family: string): TextStyle =>
  ({ font: { latin: family }, size: 11, fill: { type: 'solid', color: [0, 0, 0, 1] } });
const make = (inlines: LayoutParagraph['inlines'], extra: Partial<LayoutParagraph> = {}): LayoutParagraph =>
  ({ inlines, mark: inlines[0]!.style, ...extra });

const plain = styleOf('Carlito'), bold = { ...plain, bold: true }, cjk = styleOf('Noto Serif CJK SC'), japanese = styleOf('Noto Serif CJK JP'),
  arabic = { ...styleOf('Noto Naskh Arabic'), rtl: true };
const LATIN = 'etaoinshrdlucmfwypvbgkjqxz', CHINESE = '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏闰余成岁律吕调阳',
  JAPANESE = 'すべての人間は生れながらにして自由でありかつ尊厳と権利について平等である理性良心を授けられており互いに同胞精神もって行動しなければならないカタカナ、。「」',
  ARABIC = 'يولد جميع الناس أحرارا متساوين في الكرامة والحقوق وقد وهبوا عقلا وضميرا'.split(' '), ARABIC_LETTERS = 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي';
// What is usual, and the same with words that were never measured
const KINDS: Readonly<Record<string, readonly [usual: () => LayoutParagraph, first?: () => LayoutParagraph]>> = {
  'plain, 90 words': [() => make([{ text: words(90), style: plain }], { align: 'justify' }), () => make([{ text: strange(90, LATIN), style: plain }], { align: 'justify' })],
  'of several styles': [() => make([{ text: `${words(30)} `, style: plain }, { text: words(5), style: bold }, { text: ` ${words(50)}`, style: plain }])],
  'Chinese, 300 letters': [() => make([{ text: letters(CHINESE, 300), style: cjk }])],
  'Japanese, 300 letters': [() => make([{ text: letters(JAPANESE, 300), style: japanese }], { align: 'justify' }),
    () => make([{ text: Array.from({ length: 300 }, () => String.fromCharCode(0x4e00 + random(0x5000))).join(''), style: japanese }], { align: 'justify' })],
  'Arabic, 60 words': [() => make([{ text: words(60, ARABIC), style: arabic }], { rtl: true, align: 'justify' }),
    () => make([{ text: strange(60, ARABIC_LETTERS), style: arabic }], { rtl: true, align: 'justify' })],
};

const COUNT = 1000, BATCH = 20;
// Time on a processor, in milliseconds, for others use the machine too.
const busy = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
// The median of many short runs: what the others do counts as little as it can.
function timed(paragraphs: readonly LayoutParagraph[], run: (paragraphs: readonly LayoutParagraph[]) => void): number {
  const each: number[] = [];
  for (let from = 0; from < paragraphs.length; from += BATCH) {
    const some = paragraphs.slice(from, from + BATCH), start = busy();
    run(some);
    each.push((busy() - start) / some.length);
  }
  return each.sort((a, b) => a - b)[each.length >> 1]!;
}
const isWanted = (what: string): boolean => !only || only === what;

function typed(paragraphs: readonly LayoutParagraph[], fonts: Fonts): void {    // a letter typed, drawn, and the caret placed
  for (const paragraph of paragraphs) {
    const [first] = paragraph.inlines, at = 20 + random(100);
    if (!first || !('text' in first)) continue;
    const layout = layoutParagraph({ ...paragraph, inlines: [{ ...first, text: `${first.text.slice(0, at)}x${first.text.slice(at)}` }, ...paragraph.inlines.slice(1)] }, { fonts, width: 450 });
    paintLines(layout, 0, 0);
    const caret = caretAt(layout, at + 1, fonts);
    offsetAt(layout, caret.x, caret.y + 1, fonts);
  }
}

function measure(name: string, fonts: Fonts, [usual, first]: (typeof KINDS)[string]): void {
  const said: string[] = [], lay = (width: number) => (paragraphs: readonly LayoutParagraph[]): void => { for (const paragraph of paragraphs) layoutParagraph(paragraph, { fonts, width }); };
  const paragraphs = Array.from({ length: COUNT }, usual), say = (what: string, each: number): void => { said.push(`${what} ${each.toFixed(3)}`); };
  if (first) lay(450)(Array.from({ length: 200 }, first));                        // until the code is as fast as it gets
  lay(450)(Array.from({ length: 300 }, usual));
  if (first && isWanted('first')) say('first', timed(Array.from({ length: COUNT }, first), lay(450)));
  if (isWanted('again')) say('known words', timed(paragraphs, lay(450)));
  if (isWanted('width')) say('another width', timed(paragraphs, lay(300)));
  if (isWanted('key')) say('a keystroke', timed(paragraphs, (some) => typed(some, fonts)));
  console.log(`  ${name.padEnd(24)}${said.join(', ')}`);
}
for (const [what, make] of [['fixed', () => fixedFonts(0.5)], ['files', labFonts]] as const) {
  if (!what.includes(wantedFonts)) continue;
  console.log(`milliseconds for a paragraph, fonts: ${what}`);
  for (const [name, kind] of Object.entries(KINDS)) if (name.includes(wanted)) measure(name, make(), kind);
}
