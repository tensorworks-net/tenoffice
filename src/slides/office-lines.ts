// Lines of OpenDocument are as high as their fonts are; those of PowerPoint are 1.2 times the size, whatever the font. A
// presentation from there says so (`lineHeight: 'fonts'`), for which PowerPoint has no word: here the difference becomes a
// part of the line spacing, so that lines stay where they are. For the writers of Office's formats.
import { cascadeCharacter, cascadeParagraph, mergeCharacter } from '../core/drawing/list-style.ts';
import type { Drawing, ListStyle, TextLevel } from '../core/drawing/model.ts';
import { themeFonts } from '../core/drawing/paint/paragraphs.ts';
import { textLayout } from '../core/drawing/paint/text.ts';
import type { Theme } from '../core/drawing/theme.ts';
import type { Fonts } from '../core/fonts/fonts.ts';
import type { CharacterProps, LineSpacing, ParagraphProps } from '../core/text/properties.ts';
import { isParagraph, type Paragraph, type RichText } from '../core/text/text.ts';
import { isWide } from '../core/text/unicode/line-break.ts';
import type { Master, Presentation, SlideBase } from './model.ts';
import { environmentFor } from './layout/environment.ts';
import { resolveDrawing, sheetOf, sheetOfLayout, sheetOfMaster, sheetOfNotes, stylesOf, type Sheet } from './resolve/index.ts';

const OFFICE = 1.2, DEFAULT_SIZE = 18, USUAL = 'Arial';

// Above and below the baseline, of a size of 1: of fonts that Office does not come with, and of those whose room between
// lines is a part of what is known of them elsewhere, which OpenDocument's lines leave out.
type Heights = readonly [ascent: number, descent: number];
const HEIGHTS: readonly (readonly [name: RegExp, heights: Heights])[] = [
  [/^(calibri|carlito|candara|corbel|constantia)\b/i, [0.75, 0.25]], [/^(dejavu|bitstream vera|droid sans)\b/i, [0.928, 0.236]], [/^(open sans|noto (sans|serif)(?! cjk))\b/i, [1.069, 0.293]],
  [/^(noto (sans|serif) cjk|source han)\b/i, [1.16, 0.288]], [/^(liberation serif|thorndale)\b/i, [0.891, 0.216]], [/^(liberation mono|cumberland)\b/i, [0.833, 0.3]],
];
// Texts of East Asia often name a font that has none of their letters, such as Segoe UI. Then they are shown in one like Noto Sans CJK.
const EAST_ASIAN = /^(ms |microsoft (yahei|jhenghei)|simsun|nsimsun|simhei|kaiti|fangsong|dengxian|p?mingliu|meiryo|yu |malgun|batang|gulim|dotum|gungsuh|noto (sans|serif) cjk|source han)/i;
const OTHER_EAST_ASIAN: Heights = [1.16, 0.288];

type Styles = readonly (ListStyle | undefined)[];

// Whether anything is so: the whole presentation, or what was brought into it from another one.
export function goesByFonts({ defaultText, masters, layouts, slides }: Presentation): boolean {
  const says = (style: ListStyle | undefined): boolean => style !== undefined && [style.base, ...style.levels].some((level) => level?.paragraph?.lineHeight === 'fonts');
  const inText = (text: RichText | undefined): boolean => text?.blocks.some((block) => isParagraph(block) && block.props.lineHeight === 'fonts') ?? false;
  const inDrawing = (drawing: Drawing): boolean => (drawing.type === 'group' ? drawing.children.some(inDrawing) : drawing.type === 'shape' ? says(drawing.listStyle) || inText(drawing.text)
    : drawing.type === 'table' && drawing.table.rows.some(({ cells }) => cells.some((cell) => says(cell.listStyle) || inText(cell.text))));
  const on = (page: SlideBase | undefined): boolean => page?.shapes.some(inDrawing) ?? false;
  return says(defaultText) || Object.values(masters).some((master) => says(master.titleStyle) || says(master.bodyStyle) || says(master.otherStyle) || on(master))
    || Object.values(layouts).some(on) || slides.some((slide) => on(slide) || on(slide.notes));
}

// `parts`: how finely the format can say line spacing, by default in whole percents.
export function withOfficeLines(presentation: Presentation, fonts: Fonts, parts = 100): Presentation {
  if (!presentation.legacyTextOverflow && !goesByFonts(presentation)) return presentation;
  const environment = { fonts };

  // How high a line of these texts is by its fonts, as a part of what PowerPoint makes it.
  function share(runs: readonly { readonly text: string; readonly props: CharacterProps }[], theme: Theme): number {
    let ascent = 0, descent = 0, largest = 0;
    for (const { text, props: { font, size = DEFAULT_SIZE, bold, italic } } of runs) {
      const { latin = USUAL, eastAsian } = themeFonts({ latin: '+mn-lt', ...font }, theme) ?? {}, wide = [...text].some((character) => isWide(character.codePointAt(0)!));
      const family = (wide && eastAsian) || latin;
      const known = wide && !EAST_ASIAN.test(family) ? OTHER_EAST_ASIAN : HEIGHTS.find(([name]) => name.test(family))?.[1];
      const metrics = known ? { ascent: known[0] * size, descent: known[1] * size } : fonts.metrics({ family, size, ...(bold && { bold }), ...(italic && { italic }) });
      [ascent, descent, largest] = [Math.max(ascent, metrics.ascent), Math.max(descent, metrics.descent), Math.max(largest, size)];
    }
    return largest > 0 ? (ascent + descent) / (OFFICE * largest) : 1;
  }

  // Undefined if there is nothing to change. Lengths are the same in both.
  function spacing({ lineHeight, lineSpacing }: ParagraphProps, part: number): LineSpacing | undefined {
    if (lineHeight !== 'fonts' || (lineSpacing && !('multiple' in lineSpacing))) return undefined;
    const before = lineSpacing?.multiple ?? 1, multiple = Math.round(before * part * parts) / parts;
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
    if (drawing.type === 'shape' && drawing.text && !drawing.body?.warp) {
      const text = inText(drawing.text, stylesOf(drawing, sheet, {}), sheet.theme);
      // PowerPoint has no switch for old Impress overflow. Change the anchor
      // only where the text actually overflows at the size being saved.
      if (presentation.legacyTextOverflow && (!drawing.placeholder || sheet.slide)) {
        const shown = resolveDrawing(drawing, sheet);
        if ((shown.body?.anchorSide || shown.body?.anchorCenter) && shown.body.anchor && shown.body.anchor !== 'top' && textLayout(shown, environmentFor(sheet, environment))?.overflowFromTop)
          return { ...drawing, text, body: { ...drawing.body, anchor: 'top' } };
      }
      return { ...drawing, text };
    }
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
