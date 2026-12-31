// How the letters and paragraphs of a shape look, and the block that they stand in: from the rows of its sections to the
// properties that all of this library shares, and back again.
import { resolveColor, type Color } from '../../core/color.ts';
import type { TextBody } from '../../core/drawing/model.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Bullet, CharacterProps, ParagraphProps, TabStop } from '../../core/text/properties.ts';
import { isParagraph, type Inline, type RichText } from '../../core/text/text.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell, Sheet, VisioField } from '../model.ts';
import { tabsRow } from '../vsdx/text.ts';
import { colorAt, colorCell, plainColor } from './colors.ts';
import type { SheetView } from './sheets.ts';
import { namedColors } from './theme.ts';

const INCH = 72, SMALLEST = 1;             // point. Letters of size 0 are shown in that

type Read = (cell: string) => ReturnType<typeof placeOf>;
const cellsOf = (section: string, row: string): Read => (cell) => placeOf(cell, section, row);

const BOLD = 1, ITALIC = 2, UNDERLINE = 4, SMALL_CAPS = 8, COMPLEX_BOLD = 16, COMPLEX_ITALIC = 32;
const flag = (value: number, bit: number): boolean => (value & bit) !== 0;

export function characterProps(view: SheetView, row = '0'): CharacterProps {
  const at = cellsOf('Character', row), style = view.number(at('Style')), color = colorAt(view, at('Color'), at('ColorTrans'));
  const bold = flag(style, BOLD), italic = flag(style, ITALIC), boldComplex = flag(style, COMPLEX_BOLD), italicComplex = flag(style, COMPLEX_ITALIC);
  const name = (cell: string): string | undefined => { const value = view.string(at(cell)); return value === '' || value === '0' || /^\d+$/.test(value) ? undefined : value; };
  const latin = name('Font'), eastAsian = name('AsianFont'), complex = name('ComplexScriptFont'), language = view.string(at('LangID')), position = view.number(at('Pos'));
  const spacing = view.number(at('Letterspace')) * INCH, scale = view.number(at('FontScale'), 1), small = view.number(at('ComplexScriptSize'), -1), size = Math.max(SMALLEST, view.number(at('Size'), 1 / 6) * INCH);
  return {
    // Visio advances by the individual letters, including pairs such as AV and To.
    font: { ...(latin && { latin }), ...(eastAsian && { eastAsian }), ...(complex && { complex }) }, size, bold, italic, kerning: 0,
    ...(bold !== boldComplex && { boldComplex }), ...(italic !== italicComplex && { italicComplex }),
    ...(small !== -1 && small !== 0 && { sizeComplex: small > 0 ? small * INCH : size * -small }),
    ...(flag(style, UNDERLINE) || view.is(at('DblUnderline')) ? { underline: view.is(at('DblUnderline')) ? 'double' as const : 'single' as const } : {}),
    ...(view.is(at('Overline')) ? { overline: true } : {}),
    ...(view.is(at('DoubleStrikethrough')) ? { strike: 'double' as const } : view.is(at('Strikethru')) ? { strike: 'single' as const } : {}),
    ...(flag(style, SMALL_CAPS) ? { caps: 'small' as const } : view.number(at('Case')) === 1 ? { caps: 'all' as const } : {}),
    ...(position === 1 ? { script: 'super' as const } : position === 2 ? { script: 'sub' as const } : {}),
    ...(color && { color }), ...(spacing && { spacing }), ...(scale !== 1 && scale >= 0 && scale <= 6.5535 && { scale }), ...(/^[a-z]{2,3}(?:-|$)/i.test(language) && { language }),
  };
}

const ALIGNMENTS = ['start', 'center', 'end', 'justify', 'distribute'] as const;
const BULLETS: readonly (readonly [text: string, font: string])[] = [['', ''], ['\u2022', ''], ['\u25cb', ''], ['\u25a0', ''], ['\u25a1', ''], ['\u2756', ''], ['\u27a2', ''], ['\u2713', '']]; // those of Symbol and Wingdings, as Unicode has them

function bulletAt(view: SheetView, at: Read): Bullet | undefined {
  const kind = view.number(at('Bullet')), own = view.string(at('BulletStr'));
  if (!kind && !own) return undefined;
  const text = own || BULLETS[kind]?.[0] || '\u2022', font = view.string(at('BulletFont')), size = view.number(at('BulletFontSize'), -1);
  return { type: 'character', text, ...(own && font && !/^\d+$/.test(font) && { font }), ...(size > 0 ? { size: { points: size * INCH } } : size < 0 && size !== -1 ? { size: { relative: -size } } : {}) };
}

const TAB_ALIGNMENTS = ['start', 'center', 'end', 'decimal'] as const;
// A row can skip indexes, and an alignment can refer to a position that
// only the master or the text style has. Check the indexes actually used
// by these sheets, up to stop 59 (MS-VSDX 2.4.4.262).
const tabIndexes = new WeakMap<readonly Sheet[], readonly number[]>();
const noTabs: readonly number[] = [];
function positionsOf(sheets: readonly Sheet[]): readonly number[] {
  let indexes = tabIndexes.get(sheets);
  if (indexes) return indexes;
  let found: Set<number> | undefined;
  for (const sheet of sheets) {
    const tabs = sheet.sections['Tabs'];
    if (!tabs) continue;
    for (const { cells } of Object.values(tabs.rows)) for (const name of Object.keys(cells)) {
      const match = /^Position([1-5]?\d)$/.exec(name);
      if (match) (found ??= new Set()).add(Number(match[1]));
    }
  }
  tabIndexes.set(sheets, indexes = found ? [...found].sort((a, b) => a - b) : noTabs);
  return indexes;
}

function tabsAt(view: SheetView, row: string): TabStop[] {
  const stops: TabStop[] = [], own = positionsOf(view.levels), styles = positionsOf(view.page.common.drawing.styles);
  const indexes = own.length && styles.length ? [...new Set([...own, ...styles])].sort((a, b) => a - b) : own.length ? own : styles;
  for (const number of indexes) {
    const at = view.value(placeOf(`Position${number}`, 'Tabs', row));
    if (at === undefined) continue;
    stops.push({ at: view.number(placeOf(`Position${number}`, 'Tabs', row)) * INCH, align: TAB_ALIGNMENTS[view.number(placeOf(`Alignment${number}`, 'Tabs', row))] ?? 'start' });
  }
  return stops;
}

const USUAL_LINE = 1.2;                    // times the size of its letters: that is what a line is high when nothing else is said, whatever the font

// A hanging indent can use the margin, up to the edge of the text box.
// Leave the original distances alone for the ruler and when saving.
function inMargins(view: SheetView, props: ParagraphProps): ParagraphProps {
  const { indentStart = 0, indentFirst = 0, indentEnd = 0, rtl } = props;
  if (indentStart >= 0 && indentStart + indentFirst >= 0 && indentEnd >= 0) return props;
  const vertical = view.is('TextDirection'), left = vertical ? 'TopMargin' : 'LeftMargin', right = vertical ? 'BottomMargin' : 'RightMargin';
  const least = -view.number(rtl ? right : left) * INCH, start = Math.max(least, indentStart);
  return { ...props, indentStart: start, indentFirst: Math.max(least, indentStart + indentFirst) - start, indentEnd: Math.max(-view.number(rtl ? left : right) * INCH, indentEnd) };
}

export function paragraphProps(view: SheetView, row = '0', tabs = '0'): ParagraphProps {
  const at = cellsOf('Paragraph', row), inches = (cell: string): number => view.number(at(cell)) * INCH, line = view.number(at('SpLine'), -USUAL_LINE);
  const bullet = bulletAt(view, at), stops = tabsAt(view, tabs), usual = view.number('DefaultTabStop'), before = inches('SpBefore'), after = inches('SpAfter');
  const first = inches('IndFirst'), space = view.number(at('TextPosAfterBullet')) * INCH || 18;
  return {
    align: ALIGNMENTS[view.number(at('HorzAlign'))] ?? 'start', indentStart: inches('IndLeft'), indentEnd: inches('IndRight'), indentFirst: first,
    lineSpacing: line < 0 ? { multiple: -line / USUAL_LINE } : line > 0 ? { exactly: line * INCH } : { multiple: 1 / USUAL_LINE }, spaceBefore: before, spaceAfter: after,
    ...(bullet && { bullet, ...(first >= 0 && { indentStart: inches('IndLeft') + space, indentFirst: -space }) }),
    ...(view.is(at('Flags')) && { rtl: true }), ...(stops.length && { tabs: stops }), ...(usual > 0 && { defaultTabSize: usual * INCH }),
  };
}

const ANCHORS = ['top', 'center', 'bottom'] as const;
// A block that is as wide as its text has it in one line, also where another font than the one meant is a little wider.
const AS_WIDE = /^\s*(?:GUARD\(\s*)?(?:MAX\(\s*)?TEXTWIDTH\(\s*TheText\s*\)/i;
const isAsWide = (view: SheetView): boolean => { const own = view.find(placeOf('TxtWidth')); return AS_WIDE.test((own ? own.formula : view.find(placeOf('Width'))?.formula) ?? ''); };
export function textBody(view: SheetView): TextBody {
  const margin = (cell: string): number => view.number(cell) * INCH;
  return {
    insetLeft: margin('LeftMargin'), insetRight: margin('RightMargin'), insetTop: margin('TopMargin'), insetBottom: margin('BottomMargin'), anchor: ANCHORS[view.number('VerticalAlign', 1)] ?? 'center',
    ...(view.is('TextDirection') && { direction: 'eastAsian' }), ...(isAsWide(view) && { wrap: false }),
  };
}

// Char.Case 2 uses Visio's word boundaries, including the soft hyphen and
// some full-width punctuation. A change of character style can split a word.
const BREAK = /[ \t-\r!?\u007c}\u00a0\u00ad\u2000-\u200b\u2028\u2029\u202f\u205f\u3000！－？｜｝-]/;
const INITIAL = new RegExp(`(^|${BREAK.source})(\\p{Ll})`, 'gu');
function capital(text: string, start: boolean): string {
  return text.replace(INITIAL, (_, before: string, letter: string) => {
    if (!before && !start) return letter;
    const upper = letter.toUpperCase();
    return before + (upper.length === letter.length ? upper : letter);
  });
}

// The text with all that its rows say. `field` gives what a field shows.
export function resolvedText(view: SheetView, text: RichText, field: (field: VisioField) => string = ({ text: shown }) => shown): RichText {
  const letters = new Map<string, CharacterProps>(), lines = new Map<string, ParagraphProps>(), words = new Set<string>();
  let start = true;
  const lookOf = ({ style = '0', ...own }: CharacterProps): CharacterProps => {
    let props = letters.get(style);
    if (!props) {
      letters.set(style, props = characterProps(view, style));
      if (view.number(placeOf('Case', 'Character', style)) === 2) words.add(style);
    }
    if (!Object.keys(own).length) return props;
    return { ...props, ...own, ...(own.color && 'theme' in own.color && { color: plainColor(resolveColor(own.color, { theme: namedColors(view) })) }) };
  };
  const shown = (inline: Inline): Inline => {
    const props = lookOf(inline.props);
    if (inline.embed?.type === 'field') {
      start = true;
      return { text: field(inline.embed as VisioField), props };
    }
    if (!inline.text) return { ...inline, props };
    const text = words.has(inline.props.style ?? '0') ? capital(inline.text, start) : inline.text;
    start = BREAK.test(text.at(-1)!);
    return { text, props };
  };
  return { blocks: text.blocks.filter(isParagraph).map((block, index) => {
    start = true;
    const { style = '0', extra: _, ...own } = block.props, tabs = tabsRow(block.props), key = `${style} ${tabs}`;
    let props = lines.get(key);
    if (!props) lines.set(key, props = paragraphProps(view, style, tabs));
    const { spaceBefore, ...rest } = props;
    return { type: 'paragraph', props: inMargins(view, { ...(index ? props : { ...rest, spaceBefore: 0 }), ...own }), content: block.content.map(shown), mark: lookOf(block.mark ?? block.content.at(-1)?.props ?? {}) };
  }) };
}

// ---- and back: the cells that say the same ----

type Written = Readonly<Record<string, Cell>>;
const number = (value: number, unit?: string): Cell => ({ value: Number(value.toPrecision(15)), ...(unit && { unit }) });
const alphaOf = (color: Color): number => color.changes?.reduce((alpha, [name, value]) => (name === 'alpha' ? value : name === 'alphaMod' ? alpha * value : alpha), 1) ?? 1;

// `before` is what counts now: bold, italic and the like share one cell.
export function characterCells(props: CharacterProps, before: CharacterProps): Written {
  const all = { ...before, ...props }, has = (...names: (keyof CharacterProps)[]): boolean => names.some((name) => name in props), cells: Record<string, Cell> = {};
  if (has('bold', 'italic', 'boldComplex', 'italicComplex', 'underline', 'caps')) {
    const underline = all.underline !== undefined && all.underline !== 'none';
    // The drawing-window Bold and Italic commands set both scripts together.
    // An explicit script-specific setting wins, even when the ordinary bit differs.
    const boldComplex = props.boldComplex ?? props.bold ?? before.boldComplex ?? before.bold;
    const italicComplex = props.italicComplex ?? props.italic ?? before.italicComplex ?? before.italic;
    cells['Style'] = number((all.bold ? BOLD : 0) | (all.italic ? ITALIC : 0) | (underline && all.underline !== 'double' ? UNDERLINE : 0) | (all.caps === 'small' ? SMALL_CAPS : 0)
      | (boldComplex ? COMPLEX_BOLD : 0) | (italicComplex ? COMPLEX_ITALIC : 0));
  }
  if (has('underline')) cells['DblUnderline'] = number(all.underline === 'double' ? 1 : 0);
  if (has('overline')) cells['Overline'] = number(all.overline ? 1 : 0);
  if (has('caps')) cells['Case'] = number(all.caps === 'all' ? 1 : 0);
  if (has('strike')) { cells['Strikethru'] = number(all.strike === 'single' ? 1 : 0); cells['DoubleStrikethrough'] = number(all.strike === 'double' ? 1 : 0); }
  if (has('script')) cells['Pos'] = number(all.script === 'super' ? 1 : all.script === 'sub' ? 2 : 0);
  if (has('size') && all.size) cells['Size'] = number(all.size / INCH, 'PT');
  if (has('sizeComplex')) cells['ComplexScriptSize'] = number(all.sizeComplex ? all.sizeComplex / INCH : -1);
  if (has('spacing')) cells['Letterspace'] = number((all.spacing ?? 0) / INCH, 'PT');
  if (has('scale')) cells['FontScale'] = number(all.scale ?? 1);
  if (props.color) { cells['Color'] = colorCell(props.color); cells['ColorTrans'] = number(1 - alphaOf(props.color)); }
  if (props.font?.latin) cells['Font'] = { value: props.font.latin };
  if (props.font?.eastAsian) cells['AsianFont'] = { value: props.font.eastAsian };
  if (props.font?.complex) cells['ComplexScriptFont'] = { value: props.font.complex };
  if (props.language) cells['LangID'] = { value: props.language };
  return cells;
}

export function paragraphCells(props: ParagraphProps): Written {
  const cells: Record<string, Cell> = {}, { align, lineSpacing, bullet } = props;
  const length = (key: 'indentStart' | 'indentEnd' | 'indentFirst' | 'spaceBefore' | 'spaceAfter', cell: string): void => { const value = props[key]; if (typeof value === 'number') setEntry(cells, cell, number(value / INCH, 'PT')); };
  length('indentStart', 'IndLeft'); length('indentEnd', 'IndRight'); length('indentFirst', 'IndFirst'); length('spaceBefore', 'SpBefore'); length('spaceAfter', 'SpAfter');
  if (align) cells['HorzAlign'] = number(entryOf({ start: 0, left: 0, center: 1, end: 2, right: 2, justify: 3, distribute: 4 } as Readonly<Record<string, number>>, align) ?? 0);
  if (lineSpacing) cells['SpLine'] = 'multiple' in lineSpacing ? number(-lineSpacing.multiple * USUAL_LINE) : number(('exactly' in lineSpacing ? lineSpacing.exactly : lineSpacing.atLeast) / INCH, 'PT');
  if (props.rtl !== undefined) cells['Flags'] = number(props.rtl ? 1 : 0);
  if (bullet) {
    const known = BULLETS.findIndex(([text]) => text !== '' && text === bullet.text);
    cells['Bullet'] = number(bullet.type === 'none' ? 0 : known > 0 ? known : 0);
    cells['BulletStr'] = { value: bullet.type === 'none' || known > 0 ? '' : bullet.text ?? '\u2022' };
  }
  return cells;
}

export function bodyCells(body: TextBody): Written {
  const cells: Record<string, Cell> = {};
  for (const [key, cell] of [['insetLeft', 'LeftMargin'], ['insetRight', 'RightMargin'], ['insetTop', 'TopMargin'], ['insetBottom', 'BottomMargin']] as const) if (body[key] !== undefined) cells[cell] = number(body[key] / INCH, 'PT');
  if (body.anchor) cells['VerticalAlign'] = number(Math.max(0, (ANCHORS as readonly string[]).indexOf(body.anchor)));
  if (body.direction) cells['TextDirection'] = number(body.direction === 'horizontal' ? 0 : 1);
  return cells;
}
