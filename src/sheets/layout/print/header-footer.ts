// Headers and footers: text with codes in it. "&L&"Arial,Bold"&12Budget&RPage &P of &N" has a left and a right part.
import type { Color } from '../../../core/color.ts';
import { entryOf } from '../../../core/entries.ts';
import type { Fonts } from '../../../core/fonts/fonts.ts';
import { maxOf } from '../../../core/lists.ts';
import type { Item, Scene } from '../../../core/paint/scene.ts';
import { layoutBlock, paintBlock, type BlockParagraph, type LayoutInline } from '../../../core/text/layout.ts';
import type { CellFont, HeaderPicture } from '../../model.ts';
import { formatValue } from '../../number/index.ts';
import type { Looks } from '../look.ts';
import { DOT, lineOnPaper, PRINTED_IN_MIDDLE } from '../sizes.ts';

export type Part = 'left' | 'center' | 'right';
export type HeaderRun = { readonly font: CellFont } & (
  | { readonly text: string }
  | { readonly field: 'page' | 'pages' | 'date' | 'time' | 'path' | 'file' | 'sheet' | 'picture'; readonly add?: number });
export type HeaderParts = Readonly<Record<Part, readonly HeaderRun[]>>;

const FIELDS = { P: 'page', N: 'pages', D: 'date', T: 'time', Z: 'path', F: 'file', A: 'sheet', G: 'picture' } as const;
const PARTS = { L: 'left', C: 'center', R: 'right' } as const;
const TOGGLES: Readonly<Record<string, (font: CellFont) => CellFont>> = {
  B: (font) => ({ ...font, bold: !font.bold }),
  I: (font) => ({ ...font, italic: !font.italic }),
  U: (font) => ({ ...font, underline: font.underline === 'single' ? 'none' : 'single' }),
  E: (font) => ({ ...font, underline: font.underline === 'double' ? 'none' : 'double' }),
  S: (font) => ({ ...font, strike: font.strike === 'single' ? 'none' : 'single' }),
  X: (font) => ({ ...font, script: font.script === 'super' ? 'normal' : 'super' }),
  Y: (font) => ({ ...font, script: font.script === 'sub' ? 'normal' : 'sub' }),
};

// A code, or a stretch of text without any. `&P+2` adds to the page's number; a size is up to three digits.
const TOKEN = /&"([^"]*)"|&K(\d\d[+-]\d{3}|[0-9A-F]{6})|&(\d{1,3})|&([PN])([+-]\d+)(?!\d)|&([\s\S])|([^&]+)/gi;

export function parseHeader(source: string): HeaderParts {
  const parts: Record<Part, HeaderRun[]> = { left: [], center: [], right: [] };
  let part: Part = 'center', font: CellFont = {};
  const write = (text: string): void => {
    const last = parts[part].at(-1);
    if (last && 'text' in last && last.font === font) parts[part].splice(-1, 1, { text: last.text + text, font });
    else parts[part].push({ text, font });
  };
  for (const [, name, color, size, counted, add, code, text] of source.matchAll(TOKEN)) {
    if (text !== undefined) write(text);
    else if (name !== undefined) font = named(font, name);
    else if (color !== undefined) font = { ...font, color: colorOf(color) };
    else if (size !== undefined) font = { ...font, size: Number(size) };
    else if (counted !== undefined) parts[part].push({ field: FIELDS[counted.toUpperCase() as 'P'], add: Number(add), font });
    else {
      const letter = code!.toUpperCase();
      if (Object.hasOwn(PARTS, letter)) [part, font] = [PARTS[letter as 'L'], {}];
      else if (Object.hasOwn(FIELDS, letter)) parts[part].push({ field: FIELDS[letter as 'P'], font });
      else if (Object.hasOwn(TOGGLES, letter)) font = entryOf(TOGGLES, letter)!(font);
      else if (letter === '&') write('&');
    }
  }
  return parts;
}

// "Arial,Bold Italic": the name of the style may be in any language. "-" is the font as it is.
function named(font: CellFont, name: string): CellFont {
  const [family = '', style = ''] = name.split(',');
  const bold = /bold|fett|gras|negrita|grassetto|vet/i.test(style), italic = /italic|oblique|kursiv|italique|cursiva|corsivo/i.test(style);
  const { font: before, ...rest } = font, own = family && family !== '-' ? { latin: family } : before;
  return { ...rest, ...(own && { font: own }), bold, italic };
}

const THEME = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'] as const;
const colorOf = (code: string): Color => {
  const tint = /^(\d\d)([+-]\d{3})$/.exec(code);
  if (!tint) return { rgb: code.toUpperCase() };
  return { theme: THEME[Number(tint[1])] ?? 'dk1', ...(Number(tint[2]) && { changes: [['tint', Number(tint[2]) / 100]] }) };
};

export interface HeaderFacts {
  readonly page: number;
  readonly pages: () => number | string;   // counted only if someone asks
  readonly sheet: string;
  readonly file: string;
  readonly now: Date;
  readonly locale?: string;
  readonly pictures: Partial<Readonly<Record<Part, HeaderPicture>>>;
}

const two = (number: number): string => String(number).padStart(2, '0');
const serial = (now: Date): number => Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000) + 25_569;

function textOf(run: HeaderRun, facts: HeaderFacts): string {
  if ('text' in run) return run.text;
  const { now, locale } = facts;
  switch (run.field) {
    case 'page': return String(facts.page + (run.add ?? 0));
    case 'pages': { const pages = facts.pages(); return typeof pages === 'number' ? String(pages + (run.add ?? 0)) : pages; }
    case 'date': return formatValue(serial(now), 'm/d/yyyy', { ...(locale && { locale }) }).text;
    case 'time': return `${now.getHours() % 12 || 12}:${two(now.getMinutes())} ${now.getHours() < 12 ? 'AM' : 'PM'}`;
    case 'path': case 'picture': return '';
    case 'file': return facts.file;
    case 'sheet': return facts.sheet;
  }
}

export interface HeaderOptions {
  readonly dot?: number;                   // of Excel's printer: lines are as high as there
  readonly atBottom?: boolean;             // where parts end together that have less lines than others
}
const FREE = 8;                            // dots on each side of a single line, but only one beside several (asked with 20 workbooks)

// A header or a footer in a room so wide. The parts may run into each other, as they do on Excel's pages.
export function layoutHeader(
  parts: HeaderParts, width: number, facts: HeaderFacts, looks: Looks, fonts: Fonts, { dot, atBottom = false }: HeaderOptions = {},
): { readonly height: number; readonly scene: Scene } {
  const base = looks.style({});
  const pitchOf = (line: readonly LayoutInline[]): number => maxOf(line.map((inline) => ('text' in inline ? lineOnPaper(fonts, { ...inline.style, family: inline.style.font.latin }) * DOT : 0)), 0);
  const blocks = (['left', 'center', 'right'] as const).filter((part) => parts[part].length).map((part) => {
    const inlines = parts[part].flatMap((run): LayoutInline[] => {
      const picture = 'field' in run && run.field === 'picture' ? facts.pictures[part] : undefined;
      if (picture) {
        const { media: image, width, height } = picture;
        const scene: Scene = [{ type: 'image', image, bounds: { x: 0, y: 0, width, height } }];
        return [{ embed: { type: 'picture' }, style: base, width, ascent: height, descent: 0, scene }];
      }
      const text = textOf(run, facts);
      return text ? [{ text, style: looks.style(run.font, base) }] : [];
    });
    const lines = linesOf(inlines), scene: Item[] = [];
    if (dot === undefined) {
      const block = layoutBlock(lines.map((inlines): BlockParagraph => ({ paragraph: { inlines, mark: base, align: part } })), { fonts, width });
      return { height: block.height, scene: paintBlock(block) };
    }
    const isText = inlines.every((inline) => 'text' in inline), above = isText && lines.length === 1 ? FREE * dot : 0, beside = isText ? (lines.length === 1 ? FREE : 1) * dot : 0;
    let height = above;
    for (const inlines of lines) {
      const block = layoutBlock([{ paragraph: { inlines, mark: base, align: part } }], { fonts, width: Math.max(1, width - 2 * beside) });
      scene.push(...paintBlock(block, beside + (part === 'center' ? (PRINTED_IN_MIDDLE / DOT) * dot : 0), height));
      height += Math.max(block.height, pitchOf(inlines));
    }
    return { height: height + above, scene };
  });
  const height = maxOf(blocks.map(({ height }) => height), 0);
  return {
    height, scene: blocks.flatMap((block): Scene => (atBottom && block.height < height ? [{ type: 'group', items: block.scene, transform: [1, 0, 0, 1, 0, height - block.height] }] : block.scene)),
  };
}

// Text is cut into paragraphs where its lines end.
function linesOf(inlines: readonly LayoutInline[]): LayoutInline[][] {
  const lines: LayoutInline[][] = [[]];
  for (const inline of inlines) {
    if (!('text' in inline)) {
      lines.at(-1)!.push(inline);
      continue;
    }
    inline.text.split(/\r\n|\r|\n/).forEach((text, i) => {
      if (i) lines.push([]);
      if (text) lines.at(-1)!.push({ ...inline, text });
    });
  }
  return lines;
}
