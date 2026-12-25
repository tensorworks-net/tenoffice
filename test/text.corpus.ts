// Compares the layout of paragraphs with LibreOffice's, a feature at a time: each case is written as a Word document,
// which LibreOffice converts to PDF, and is laid out by us with the same fonts. Then every word has a place in both.
//
//   ./dev node test/text.corpus.ts [part of a case's name] [-v]
import type { LayoutInline, LayoutParagraph, TextStyle } from '../src/core/text/layout.ts';
import { layoutParagraph } from '../src/core/text/layout.ts';
import { graphemes } from '../src/core/text/layout/characters.ts';
import { escapeText } from '../src/core/package/xml.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { cases, type Case } from './text.cases.ts';
import { docx, letters } from './libreoffice.ts';

const fonts = labFonts();
const args = process.argv.slice(2), verbose = args.includes('-v'), only = args.find((arg) => !arg.startsWith('-')) ?? '';

interface Word { readonly text: string; readonly x: number; readonly y: number; readonly right: number }

// ---- as Word documents ----

const twips = (points: number): number => Math.round(points * 20);
const on = (name: string, value: boolean | undefined): string =>
  (value === undefined ? '' : `<w:${name}${value ? '' : ' w:val="0"'}/>`);

function runProps(style: TextStyle): string {
  const { font: { latin, other, eastAsian, complex, hint }, size, bold, italic, caps, shift, spacing, scale, kerning, underline,
    strike, rtl, language } = style;
  return `<w:rPr><w:rFonts${hint ? ` w:hint="${hint === 'complex' ? 'cs' : hint}"` : ''} w:ascii="${latin}" w:hAnsi="${other ?? latin}" w:eastAsia="${eastAsian ?? latin}" w:cs="${complex ?? latin}"/>${on('b', bold)}${on('bCs', bold)}${on('i', italic)}${on('iCs', italic)}`
    + `${caps ? (caps === 'all' ? '<w:caps/>' : '<w:smallCaps/>') : ''}${strike ? '<w:strike/>' : ''}${spacing ? `<w:spacing w:val="${twips(spacing)}"/>` : ''}${scale ? `<w:w w:val="${scale * 100}"/>` : ''}${kerning ? '<w:kern w:val="2"/>' : ''}`
    + `<w:sz w:val="${size * 2}"/><w:szCs w:val="${(style.sizeComplex ?? size) * 2}"/>${underline ? '<w:u w:val="single"/>' : ''}${shift ? `<w:vertAlign w:val="${shift.raise > 0 ? 'superscript' : 'subscript'}"/>` : ''}${rtl ? '<w:rtl/>' : ''}`
    + `${language ? `<w:lang w:val="${language}" w:eastAsia="${language}" w:bidi="${language}"/>` : ''}</w:rPr>`;
}

const ALIGN: Readonly<Record<string, string>> = { justify: 'both' };
const TAB: Readonly<Record<string, string>> = { dot: 'dot', hyphen: 'hyphen', underscore: 'underscore' };

function paragraphXml(paragraph: LayoutParagraph, ending: string): string {
  const { inlines, mark, align, rtl, indentStart, indentEnd, indentFirst, lineSpacing, tabs, wordWrap, hangingPunctuation,
    autoSpaceLatin = false, autoSpaceNumbers = false, eastAsianLineBreak } = paragraph;
  const line = !lineSpacing ? '' : 'multiple' in lineSpacing
    ? ` w:line="${Math.round(lineSpacing.multiple * 240)}" w:lineRule="auto"` : 'exactly' in lineSpacing
    ? ` w:line="${twips(lineSpacing.exactly)}" w:lineRule="exact"` : ` w:line="${twips(lineSpacing.atLeast)}" w:lineRule="atLeast"`;
  const props = `<w:widowControl w:val="0"/>${tabs?.length ? `<w:tabs>${tabs.map(({ at, align = 'start', leader }) => `<w:tab w:val="${align}"${leader ? ` w:leader="${TAB[leader]}"` : ''} w:pos="${twips(at)}"/>`).join('')}</w:tabs>` : ''}`
    + `${on('kinsoku', eastAsianLineBreak)}${on('wordWrap', wordWrap)}${on('overflowPunct', hangingPunctuation ?? false)}${on('autoSpaceDE', autoSpaceLatin)}${on('autoSpaceDN', autoSpaceNumbers)}${on('bidi', rtl)}<w:spacing w:before="0" w:after="0"${line}/>`
    + `<w:ind w:start="${twips(indentStart ?? 0)}" w:end="${twips(indentEnd ?? 0)}" ${(indentFirst ?? 0) < 0 ? `w:hanging="${twips(-indentFirst!)}"` : `w:firstLine="${twips(indentFirst ?? 0)}"`}/>${align ? `<w:jc w:val="${ALIGN[align] ?? align}"/>` : ''}${runProps(mark)}${ending}`;
  const runs = inlines.map((inline) => {
    if (!('text' in inline)) return '';
    return `<w:r>${runProps(inline.style)}${inline.text.split(/([\t\v\u00ad])/).map((part) => ({ '\t': '<w:tab/>', '\v': '<w:br/>', '\u00ad': '<w:softHyphen/>', '': '' }[part] ?? `<w:t xml:space="preserve">${escapeText(part)}</w:t>`)).join('')}</w:r>`;
  });
  return `<w:p><w:pPr>${props}</w:pPr>${runs.join('')}</w:p>`;
}

const MARGIN = 72;
const section = (width: number, grid = 0) => `<w:pgSz w:w="${twips(width + 2 * MARGIN)}" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>${grid ? `<w:docGrid w:type="lines" w:linePitch="${twips(grid)}"/>` : ''}`;

// ---- words ----

// Words end at spaces and where there is a large gap. Marks on letters are left out, for each program has them elsewhere
// in the order of its glyphs, and hyphens and ligatures are written in one way.
// Letters of Arabic fonts may stand at other heights in the word, and two in one glyph come in the order they are read.
const EAST_ASIAN = /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uff60]/;
const ARABIC = /\p{Script=Arabic}/u;
const IGNORED = /^[\p{Mn}\u200b-\u200f\ufffd]+$/u;
function wordsOf(places: readonly { readonly text: string; readonly x: number; readonly right: number;
  readonly y: number }[]): Word[] {
  const words: { text: string; x: number; y: number; right: number }[] = [];
  let ended = true;
  const sorted = [...places].sort((a, b) => (Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x));
  for (const [i, { text: raw, x, right, y }] of sorted.entries()) {
    if (IGNORED.test(raw)) continue;
    if (raw === '.' && (sorted[i - 1]?.text === '.' || sorted[i + 1]?.text === '.')) { ended = true; continue; } // leaders of tabs
    const text = raw.replace(/[\u00ad\u2011]/, '-').normalize('NFKC').replace(/\p{Mn}/gu, '');
    if (!text.trim()) { ended = true; continue; }
    const last = words.at(-1);
    const mixed = last !== undefined && EAST_ASIAN.test(text) !== EAST_ASIAN.test(last.text);
    if (!ended && !mixed && last && Math.abs(last.y - y) < (ARABIC.test(text) ? 5 : 0.6) && x - last.right < 6) { last.text += text;
      last.right = Math.max(right, last.right); }
    else words.push({ text, x, y, right });
    ended = false;
  }
  return words;
}

function ours({ paragraphs, width = 300 }: Case): Word[] {
  const places: { text: string; x: number; y: number; right: number }[] = [];
  let top = 0;
  for (const paragraph of paragraphs) {
    const layout = layoutParagraph(paragraph, { fonts, width });
    for (const line of layout.lines) {
      for (const { x, width, baseline, text, font, style, features, rtl, spacing = 0, wordSpacing = 0, kind } of line.fragments) {
        if (!text || !font || kind === 'tab') continue;
        const scale = style.scale ?? 1;
        let at = rtl ? x + width : x;
        let before = '';
        for (const letter of graphemes(text)) {
          const length = (part: string) => fonts.width(part, font, { features, rtl }) * scale;
          const advance = length(before + letter) - length(before) + spacing
            + (letter === ' ' || letter === '\u00a0' ? wordSpacing : 0);
          if (letter !== '\u00ad') places.push({ text: letter, x: rtl ? at - advance + spacing : at,
            right: rtl ? at : at + advance - spacing, y: top + line.top + baseline });
          at += rtl ? -advance : advance;
          before += letter;
        }
      }
    }
    top += layout.height;
  }
  return wordsOf(places);
}

// ---- both ----

const chosen = cases.filter(({ name }) => name.includes(only));
let good = 0, known = 0;
for (const [compatibilityMode, group] of Map.groupBy(chosen, ({ compatibilityMode = 15 }) => compatibilityMode)) {
  // A section for each case, and so a page with its own measures. The last one's are the document's.
  const sections = group.map(({ width = 300, grid }) => section(width, grid));
  const body = group.map(({ paragraphs }, i) =>
    paragraphs.map((paragraph, k) =>
    paragraphXml(paragraph, k === paragraphs.length - 1
    && i < group.length - 1 ? `<w:sectPr>${sections[i]}</w:sectPr>` : '')).join('')).join('');
  const lines = letters(docx(body, { compatibilityMode, section: sections.at(-1)! }));
  for (const [i, one] of group.entries()) {
    const theirs = wordsOf(lines.filter(({ page }) => page === i).flatMap((line) => line.letters).map(({ text, x, right, y }) =>
      ({ text, x: x - MARGIN, right: right - MARGIN, y: y - MARGIN }))), mine = ours(one);
    const plain = (words: readonly Word[]) =>
      words.map(({ text }) => (ARABIC.test(text) ? [...text].sort().join('') : text)).join('|');
    const sameWords = plain(theirs) === plain(mine);
    const apart = (part: 'x' | 'y') =>
      (sameWords ? Math.max(0, ...theirs.map((word, k) => Math.abs(word[part] - mine[k]![part]))) : NaN);
    // Rounding may add up along a justified line and down the page. What is known to differ says why.
    const dx = apart('x'), dy = apart('y'),
      justified = one.paragraphs.some(({ align = 'start' }) => /justify|distribute/.test(align)),
      fine = dx < (justified ? 0.9 : 0.4) && dy < (theirs.some(({ text }) => ARABIC.test(text)) ? 4 : 0.3);
    if (!fine && one.differs) { known++; if (verbose) console.log(`KNOWN ${one.name}: ${one.differs}`); continue; }
    if (fine) good++;
    if (fine && !verbose) continue;
    console.log(`${fine ? 'good' : 'BAD '} ${one.name}: ${sameWords ? `apart ${dx.toFixed(2)} across, ${dy.toFixed(2)} down` : 'other words or breaks'}`);
    const show = (words: readonly Word[]) =>
      [...Map.groupBy(words, ({ y }) => Math.round(y))].map(([, line]) =>
      `${line[0]!.y.toFixed(2)}: ${line.map(({ text, x }) => `${text}@${x.toFixed(1)}`).join(' ')}`).slice(0,
      16).join('\n        ');
    console.log(`  theirs ${show(theirs)}\n  ours   ${show(mine)}`);
  }
}
console.log(`${good} of ${chosen.length} cases as in LibreOffice, ${known} differ for a reason`);
if (good + known < chosen.length) process.exitCode = 1;
