// How many paragraphs are laid out in a second, and how long one takes after a keystroke:
//   ./dev node test/text.speed.ts
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import { caretAt, layoutParagraph, offsetAt, paintLines, type LayoutParagraph, type TextStyle } from '../src/core/text/layout.ts';
import { labFonts } from '../tools/lab-fonts.ts';

const WORDS = 'the of and layout page section when lines are broken between two columns a paragraph has more words than its width allows for reading'.split(' ');
let seed = 1;
const random = (below: number): number => (seed = (seed * 16807) % 2147483647) % below;
const words = (count: number, list = WORDS): string => Array.from({ length: count }, () => list[random(list.length)]).join(' ');
const styleOf = (family: string): TextStyle =>
  ({ font: { latin: family }, size: 11, fill: { type: 'solid', color: [0, 0, 0, 1] } });
const make = (inlines: LayoutParagraph['inlines'], extra: Partial<LayoutParagraph> = {}): LayoutParagraph =>
  ({ inlines, mark: inlines[0]!.style, ...extra });

const plain = styleOf('Carlito'), bold = { ...plain, bold: true }, cjk = styleOf('Noto Serif CJK SC'),
  arabic = styleOf('Noto Naskh Arabic');
const CHINESE = '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏闰余成岁律吕调阳',
  ARABIC = 'يولد جميع الناس أحرارا متساوين في الكرامة والحقوق وقد وهبوا عقلا وضميرا'.split(' ');
const KINDS: Readonly<Record<string, () => LayoutParagraph>> = {
  'plain, 90 words': () => make([{ text: words(90), style: plain }], { align: 'justify' }),
  'of several styles': () => make([{ text: `${words(30)} `, style: plain }, { text: words(5), style: bold },
    { text: ` ${words(50)}`, style: plain }]),
  'Chinese, 300 letters': () => make([{ text: Array.from({ length: 300 }, () => CHINESE[random(CHINESE.length)]).join(''),
    style: cjk }]),
  'Arabic, 60 words': () => make([{ text: words(60, ARABIC), style: { ...arabic, rtl: true } }], { rtl: true, align: 'justify' }),
};

// Time on a processor, in milliseconds, for others use the machine too.
const busy = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

const measure = (name: string, fonts: Fonts, kind: () => LayoutParagraph): void => {
  const paragraphs = Array.from({ length: 400 }, kind), options = { fonts, width: 450 };
  for (const paragraph of paragraphs.slice(0, 100)) layoutParagraph(paragraph, options);
  const start = busy();
  for (const paragraph of paragraphs.slice(100)) layoutParagraph(paragraph, options);
  const each = (busy() - start) / 300;
  const again = busy();
  for (const paragraph of paragraphs) layoutParagraph(paragraph, { fonts, width: 300 });
  const other = (busy() - again) / 400;

  const times: number[] = [];
  for (let i = 0; i < 300; i++) {                             // a letter typed, drawn, and the caret placed
    const paragraph = paragraphs[i]!, [first] = paragraph.inlines, at = 20 + random(100);
    if (!first || !('text' in first)) continue;
    const from = performance.now();
    const layout = layoutParagraph({ ...paragraph,
      inlines: [{ ...first, text: `${first.text.slice(0, at)}x${first.text.slice(at)}` }, ...paragraph.inlines.slice(1)] },
      options);
    paintLines(layout, 0, 0);
    const caret = caretAt(layout, at + 1, fonts);
    offsetAt(layout, caret.x, caret.y + 1, fonts);
    times.push(performance.now() - from);
  }
  times.sort((a, b) => a - b);
  console.log(`  ${name.padEnd(24)}${(1000 / each).toFixed(0).padStart(7)} a second, ${(1000 / other).toFixed(0).padStart(7)} in another width; a keystroke ${times[times.length >> 1]!.toFixed(3)} ms, one in a hundred ${times[Math.floor(times.length * 0.99)]!.toFixed(3)}`);
};
for (const [what, fonts] of [['fixed widths', fixedFonts(0.5)], ['fonts from files', labFonts()]] as const) {
  console.log(what);
  for (const [name, kind] of Object.entries(KINDS)) measure(name, fonts, kind);
}
