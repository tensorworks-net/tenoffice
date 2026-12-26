// Lines of OpenDocument are as high as their fonts are; those of PowerPoint are 1.2 times the size, whatever the font. A
// presentation from there says so (`lineHeight: 'fonts'`), for which PowerPoint has no word: here the difference becomes a
// part of the line spacing, so that lines stay where they are.
import { cascadeCharacter, cascadeParagraph, mergeCharacter } from '../../core/drawing/list-style.ts';
import type { Drawing, ListStyle, TextLevel } from '../../core/drawing/model.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { CharacterProps, LineSpacing, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Paragraph, type RichText } from '../../core/text/text.ts';
import { isWide } from '../../core/text/unicode/line-break.ts';
import type { Master, Presentation, SlideBase } from '../model.ts';
import { sheetOf, sheetOfLayout, sheetOfMaster, sheetOfNotes, stylesOf, type Sheet } from '../resolve/index.ts';
import { fontName } from './write-style.ts';

const OFFICE = 1.2, DEFAULT_SIZE = 18, USUAL = 'Arial', PERCENT = 100;

// Above and below the baseline, of a size of 1: of fonts that Office does not come with, and of those whose room between
// lines is a part of what is known of them elsewhere, which OpenDocument's lines leave out.
const HEIGHTS: readonly (readonly [name: RegExp, ascent: number, descent: number])[] = [
  [/^(calibri|carlito|candara|corbel|constantia)\b/i, 0.75, 0.25], [/^(dejavu|bitstream vera|droid sans)\b/i, 0.928, 0.236], [/^(open sans|noto (sans|serif)(?! cjk))\b/i, 1.069, 0.293],
  [/^(noto (sans|serif) cjk|source han)\b/i, 1.16, 0.288], [/^(liberation serif|thorndale)\b/i, 0.891, 0.216], [/^(liberation mono|cumberland)\b/i, 0.833, 0.3],
];

type Styles = readonly (ListStyle | undefined)[];

export function withOfficeLines(presentation: Presentation, fonts: Fonts): Presentation {
  if (cascadeParagraph([presentation.defaultText], 0, {}).lineHeight !== 'fonts') return presentation;

  // How high a line of these texts is by its fonts, as a part of what PowerPoint makes it.
  function share(runs: readonly { readonly text: string; readonly props: CharacterProps }[], theme: Theme): number {
    let ascent = 0, descent = 0, largest = 0;
    for (const { text, props: { font, size = DEFAULT_SIZE, bold, italic } } of runs) {
      const latin = fontName(font?.latin ?? '+mn-lt', theme) ?? USUAL, wide = [...text].some((character) => isWide(character.codePointAt(0)!));
      const family = (wide && fontName(font?.eastAsian, theme)) || latin, known = HEIGHTS.find(([name]) => name.test(family));
      const metrics = known ? { ascent: known[1] * size, descent: known[2] * size } : fonts.metrics({ family, size, ...(bold && { bold }), ...(italic && { italic }) });
      [ascent, descent, largest] = [Math.max(ascent, metrics.ascent), Math.max(descent, metrics.descent), Math.max(largest, size)];
    }
    return largest > 0 ? (ascent + descent) / (OFFICE * largest) : 1;
  }

  // Undefined if there is nothing to change. Lengths are the same in both.
  function spacing({ lineHeight, lineSpacing }: ParagraphProps, part: number): LineSpacing | undefined {
    if (lineHeight !== 'fonts' || (lineSpacing && !('multiple' in lineSpacing))) return undefined;
    const before = lineSpacing?.multiple ?? 1, multiple = Math.round(before * part * PERCENT) / PERCENT; // the format has whole percents
    return multiple === before ? undefined : { multiple };
  }

  function inText(text: RichText, styles: Styles, theme: Theme): RichText {
    const inParagraph = (block: Paragraph): Paragraph => {
      const level = block.props.level ?? 0, below = cascadeCharacter(styles, level);
      const said = block.content.filter((inline) => inline.text || inline.embed), props = cascadeParagraph(styles, level, block.props);
      const runs = said.length ? said.map(({ text = '', props }) => ({ text, props: mergeCharacter(below, props) })) : [{ text: '', props: mergeCharacter(below, block.mark) }];
      const lineSpacing = spacing(props, share(runs, theme));
      return lineSpacing ? { ...block, props: { ...block.props, lineSpacing } } : block;
    };
    return { ...text, blocks: text.blocks.map((block) => (isParagraph(block) ? inParagraph(block) : block)) };
  }

  function inDrawing(drawing: Drawing, sheet: Sheet): Drawing {
    if (drawing.type === 'group') return { ...drawing, children: drawing.children.map((child) => inDrawing(child, sheet)) };
    if (drawing.type === 'shape' && drawing.text && !drawing.body?.warp) return { ...drawing, text: inText(drawing.text, stylesOf(drawing, sheet, {}), sheet.theme) };
    if (drawing.type !== 'table') return drawing;
    const { table } = drawing;
    return { ...drawing, table: { ...table, rows: table.rows.map((row, r) => ({
      ...row, cells: row.cells.map((cell, column) => (cell.text ? { ...cell, text: inText(cell.text, stylesOf(drawing, sheet, {}, { row: r, column }), sheet.theme) } : cell)),
    })) } };
  }

  const on = <P extends SlideBase>(page: P, sheet: Sheet): P => ({ ...page, shapes: page.shapes.map((drawing) => inDrawing(drawing, sheet)) });

  // What is typed later on a master's places has the lines of its styles.
  function inStyle(style: ListStyle, theme: Theme): ListStyle {
    const levels = Array.from({ length: Math.max(1, style.levels.length) }, (_, level): TextLevel => {
      const own = style.levels[level] ?? {}, lineSpacing = spacing(cascadeParagraph([style], level, {}), share([{ text: '', props: cascadeCharacter([style], level) }], theme));
      return lineSpacing ? { ...own, paragraph: { ...own.paragraph, lineSpacing } } : own;
    });
    return { ...style, levels };
  }

  const inMaster = (master: Master, { theme }: Sheet): Master => ({
    ...master, ...(master.titleStyle && { titleStyle: inStyle(master.titleStyle, theme) }), ...(master.bodyStyle && { bodyStyle: inStyle(master.bodyStyle, theme) }),
  });

  const entries = <V>(record: Readonly<Record<string, V>>, change: (value: V, id: string) => V): Record<string, V> => Object.fromEntries(Object.entries(record).map(([id, value]) => [id, change(value, id)]));
  return {
    ...presentation,
    masters: entries(presentation.masters, (master, id) => { const sheet = sheetOfMaster(presentation, id); return inMaster(on(master, sheet), sheet); }),
    layouts: entries(presentation.layouts, (layout, id) => on(layout, sheetOfLayout(presentation, id))),
    slides: presentation.slides.map((slide) => ({
      ...on(slide, sheetOf(presentation, slide)), ...(slide.notes && { notes: on(slide.notes, sheetOfNotes(presentation, slide)) }),
    })),
  };
}
