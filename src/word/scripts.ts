// In OpenDocument, on the web and in plain text the letters alone say which way they run, and in OpenDocument which of the three
// fonts, sizes and weights of a style they have. Word goes by marks: Hebrew, Arabic and Thai without one have the font, size and
// weight that are for Latin letters, and signs and digits beside them run from left to right (Word 2021, .docx to PDF: w:cs,
// w:szCs and w:bCs count for runs with w:rtl or w:cs alone). So text from there gets these marks here.
import type { Inline } from '../core/text/text.ts';
import { fontRole } from '../core/text/layout/characters.ts';
import { bidiClassOf, bidiLevels, L } from '../core/text/unicode/bidi.ts';

const COMPLEX = /[\u0590-\u109f\u1780-\u17ff\u1950-\u1c7f\ua840-\ua95f\ua980-\uab2f\ufb1d-\ufdff\ufe70-\ufeff\ud802\ud803\ud83a\ud83b]/, LETTER = /[\p{L}\p{N}]/u, OBJECT = '\ufffc';
type Mark = 'rtl' | 'complex';

// What runs from right to left is that with the numbers and signs in it, as in LibreOffice. Behind other letters signs are
// like the letter before them.
function marksOf(text: string, base: 'ltr' | 'rtl'): readonly (Mark | undefined)[] {
  const { levels } = bidiLevels(text, base), marks = Array.from({ length: text.length }, (): Mark | undefined => undefined);
  for (let from = 0, to = 0; from < text.length; from = to) {
    const level = levels[from]!;
    let isLatin = level === 0;
    for (; to < text.length && levels[to] === level; to++) if (level % 2 === 0 && bidiClassOf(text.charCodeAt(to)) === L) isLatin = true;
    if (!isLatin) marks.fill('rtl', from, to);
  }
  for (let i = 0; i < text.length; i++) if (!marks[i] && (fontRole(text.charCodeAt(i)) === 'complex' || (marks[i - 1] === 'complex' && !LETTER.test(text[i]!)))) marks[i] = 'complex';
  return marks;
}

export function markScripts(content: readonly Inline[], base: 'ltr' | 'rtl'): readonly Inline[] {
  if (!content.some(({ text }) => text !== undefined && COMPLEX.test(text))) return content;
  const marks = marksOf(content.map(({ text = OBJECT }) => text).join(''), base), result: Inline[] = [];
  let at = 0;
  for (const inline of content) {
    const { text, props } = inline, looks = new Map<Mark | undefined, Inline['props']>([[undefined, props]]);
    if (text === undefined) { result.push(inline); at++; continue; }
    for (let from = 0, to = 0; from < text.length; from = to) {
      const mark = marks[at + from];
      while (to < text.length && marks[at + to] === mark) to++;
      if (!looks.has(mark)) looks.set(mark, { ...props, [mark!]: true });
      result.push({ text: text.slice(from, to), props: looks.get(mark)! });
    }
    at += text.length;
  }
  return result;
}
