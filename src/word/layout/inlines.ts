// The content of a paragraph as the text engine takes it: runs with their styles resolved, objects with their sizes,
// fields with what they say on this page, and nothing of what is hidden, or deleted when the final text is wanted.
import type { Rgba } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { EquationsSet } from '../../core/math/in-text.ts';
import { equationLetters } from '../../core/math/letters.ts';
import { pathBounds } from '../../core/paint/bounds.ts';
import type { PageEnvironment } from '../../core/paint/pages.ts';
import { rectPath, solid, type GroupItem, type PathItem } from '../../core/paint/scene.ts';
import type { LayoutInline, TextStyle } from '../../core/text/layout.ts';
import { fontExtent } from '../../core/text/layout/height.ts';
import { settingOf } from '../../core/text/layout/setting.ts';
import type { CharacterProps, Revision, TabStop } from '../../core/text/properties.ts';
import { inlineLength, type Embed, type Inline, type Paragraph } from '../../core/text/text.ts';
import { fieldName, linkOf, quotesStyle } from '../fields/instruction.ts';
import { withoutStyle } from '../resolve/index.ts';
import { NUMBER_ERROR } from '../resolve/sequences.ts';
import type { ClearingBreak, FieldStart, FormField, InlineDrawing, Note, WordEmbed } from '../model.ts';
import { pageField } from './fields.ts';
import type { PageFacts } from './format.ts';
import type { Turn } from './turn.ts';

// Which version of a document with tracked changes is shown: with all of them marked, as it will be if they are
// accepted (`simple` with bars beside the lines that change), or as it was.
export type Markup = 'all' | 'simple' | 'final' | 'original';

export interface InlineContext {
  readonly markup: Markup;
  readonly fieldCodes: boolean;
  readonly environment: Pick<PageEnvironment, 'now' | 'fileName' | 'fonts'>;
  readonly inCell?: boolean;               // of a table, where breaks of pages and columns are nothing: they do not even end a line
  readonly bodyBlock?: number;             // for chapter numbers in fields
  style(props: CharacterProps, paragraph: number): { readonly style: TextStyle; readonly hidden: boolean };
  readonly ownNumber?: string;             // of the note this text is in
  // what fields that number say, by where they start in its content
  readonly numbers?: (paragraph: number) => ReadonlyMap<number, string> | undefined;
  readonly plainLinks?: (paragraph: number) => ReadonlySet<number> | undefined; // what is not to look like a link though its style says so
  readonly indents: number;                // what they take off the width of the column
  readonly turn?: Turn;                    // of the text
  // puts equations where their letters are, if there is what it takes
  readonly equations?: (inlines: readonly LayoutInline[], width: number | undefined) => EquationsSet;
}

// What the content of a paragraph depends on beside itself: the page it is on and the width it has, or the number of
// pages there are as well, or the text on the page.
export type Dependence = 'nothing' | 'page' | 'totals' | 'text';

export interface BuiltInlines {
  readonly inlines: readonly LayoutInline[];
  readonly depends: Dependence;
  readonly noIndent?: boolean;             // nothing but equations in lines of their own, whose first is not indented
}

type Changes = Pick<CharacterProps, 'inserted' | 'deleted' | 'movedFrom' | 'movedTo'>;
export const isShown = ({ inserted, deleted, movedFrom, movedTo }: Changes, markup: Markup): boolean =>
  markup === 'all' || (markup === 'original' ? !(inserted ?? movedTo) : !(deleted ?? movedFrom));
export const isChanged = ({ inserted, deleted, movedFrom, movedTo, formatChange }: CharacterProps): boolean =>
  (inserted ?? deleted ?? movedFrom ?? movedTo ?? formatChange) !== undefined;

export function buildInlines(paragraphs: readonly Paragraph[], context: InlineContext, facts: PageFacts, width: number): BuiltInlines {
  const inlines: LayoutInline[] = [];
  let depends: Dependence = 'nothing', covered = 0; // within how many fields whose result is replaced by something else
  const open: { readonly replaced: boolean; readonly link: TextStyle['link'] }[] = []; // the fields that have begun
  const { markup } = context;

  for (const [index, { content, mark }] of paragraphs.entries()) {
    const numbers = context.numbers?.(index), links = context.plainLinks?.(index);
    let place = -1;
    for (const inline of content) {
      place++;
      const { props } = inline, { style: plain, hidden: unseen } = context.style(links?.has(place) ? withoutStyle(props) : props, index);
      const own = markup === 'all' && isChanged(props) ? markedStyle(plain, props) : plain, leads = open.at(-1)?.link;
      const style = leads && !own.link ? linkedStyle(own, leads) : own;
      const hidden = unseen || !isShown(props, markup) || covered > 0;
      if (inline.text !== undefined) {
        for (const text of context.inCell && PAGE_BREAKS.test(inline.text) ? inline.text.split(PAGE_BREAKS) : [inline.text]) {
          if (text) inlines.push(hidden || (context.inCell && PAGE_BREAKS.test(text)) ? { text, style, hidden: true } : { text, style });
        }
        continue;
      }
      const embed = inline.embed as WordEmbed;
      if (embed.type === 'fieldStart' && embed.form?.type === 'checkbox' && !hidden && !context.fieldCodes) {
        open.push({ replaced: true, link: leads });
        covered++;
        inlines.push(tickBox(embed, embed.form, style, context.environment.fonts));
        continue;
      }
      if (embed.type === 'fieldStart') {
        const shown = hidden ? undefined : fieldText(embed, context, facts, numbers?.get(place), index, style.language);
        open.push({ replaced: shown?.replaces === true, link: linkIn(embed) ?? leads });
        if (shown?.replaces) covered++;
        if (shown?.depends && RANK[shown.depends] > RANK[depends]) depends = shown.depends;
        const old = shown?.replaces && !context.fieldCodes ? oldLook(embed, content, place + 1) : undefined;
        const look = old ? context.style(old, index).style : style;
        const result = shown?.text === NUMBER_ERROR && ['PAGE', 'PAGEREF'].includes(fieldName(embed.instruction))
          ? { ...look, bold: true, boldComplex: true } : look;
        inlines.push(shown?.text ? { embed, style: result, shows: shown.text, isText: true } : { embed, style });
        continue;
      }
      if (embed.type === 'fieldEnd') {
        if (open.pop()?.replaced) covered--;
        inlines.push({ embed, style });
        continue;
      }
      if (hidden) { inlines.push({ embed, style }); continue; }
      const made = object(embed, style, context, facts, width);
      const byPage = embed.type === 'positionedTab' || (embed.type === 'footnote' && facts.notesByPage)
        || (embed.type === 'drawing' && (facts.endless || embed.rule !== undefined));
      if (depends === 'nothing' && byPage) depends = 'page';
      inlines.push(made);
    }
    // The hidden mark between two paragraphs shown as one keeps its place in the count.
    if (index < paragraphs.length - 1) inlines.push({ text: ' ', style: context.style(mark ?? {}, index).style, hidden: true });
  }
  if (!context.equations || !inlines.some((inline) => 'shows' in inline && inline.embed.type === 'math')) return { inlines, depends };
  // Without a width the question is how wide a column has to be.
  const set = context.equations(inlines, width > 0 ? Math.max(0, width - context.indents) : undefined);
  return { inlines: set.inlines, depends: set.placed && depends === 'nothing' ? 'page' : depends, ...(set.alone && { noIndent: true }) };
}

const PAGE_BREAKS = /([\f\x0e]+)/;

function object(embed: WordEmbed, style: TextStyle, context: InlineContext, facts: PageFacts, width: number): LayoutInline {
  switch (embed.type) {
    case 'footnote': case 'endnote': return { embed, style, shows: facts.noteNumber(embed) };
    case 'noteMark': return context.ownNumber ? { embed, style, shows: context.ownNumber } : { embed, style };
    case 'positionedTab': return { embed, style, tab: { at: embed.align === 'left' ? 0 : embed.align === 'center' ? width / 2
      : width, align: ALIGN[embed.align], ...(embed.leader && { leader: embed.leader as NonNullable<TabStop['leader']> }) } };
    case 'math': return { embed, style, shows: equationLetters(embed.omml) };
    case 'clearingBreak': return { text: '\v', style };
    default: {
      const size = facts.sizeOf(embed, style, width - context.indents, context.turn);
      return size ? { embed, style, ...size } : { embed, style };
    }
  }
}
const ALIGN = { left: 'start', center: 'center', right: 'end' } as const;

// ---- fields ----

interface FieldText {
  readonly text: string;
  readonly replaces: boolean;              // instead of the result that is in the document
  readonly depends?: Dependence;
}

// What stands for a result looks like the first letter of the field's code, or with \* MERGEFORMAT like the result (asked of Word 2021).
function oldLook({ instruction, form }: FieldStart, content: readonly Inline[], start: number): CharacterProps | undefined {
  if (!form && !/\\\*\s*mergeformat/i.test(instruction)) return undefined;
  for (let i = start; i < content.length; i++) {
    const { text, embed, props } = content[i]!;
    if (text !== undefined) return props;
    if (embed?.type === 'fieldEnd') break;
  }
  return undefined;
}

function fieldText(field: FieldStart, context: InlineContext, facts: PageFacts, number: string | undefined, index: number, language?: string): FieldText | undefined {
  if (context.fieldCodes) return { text: `{ ${field.instruction.trim()} }`, replaces: true };
  if (field.form && field.form.type !== 'text') return { text: chosen(field.form), replaces: true };
  if (number !== undefined) return { text: number, replaces: true };
  const name = fieldName(field.instruction), depends = name === 'QUOTE' && quotesStyle(field.instruction) ? 'text' : entryOf(PAGED, name);
  const inNote = context.ownNumber !== undefined && (name === 'PAGE' || name === 'SECTION' || name === 'SECTIONPAGES');
  if ((name === 'PAGEREF' || inNote) && !facts.endless && !field.locked) {
    const text = facts.reference?.(field);
    return { text: text ?? '', replaces: text !== undefined, depends: 'text' };
  }
  if (!depends || facts.endless || (depends === 'text' && !facts.styled)) return undefined;
  // In a header or footer Word updates PAGE and NUMPAGES even when locked.
  const locked = field.locked && !(facts.styled && (name === 'PAGE' || name === 'NUMPAGES'));
  const at = !locked && name === 'PAGE' && facts.chapterStart !== undefined && !facts.styled
    ? facts.numberAt?.(field, context.bodyBlock === undefined ? undefined : context.bodyBlock + index) : undefined;
  const text = locked ? undefined : pageField(name, field.instruction, facts, context.environment, language, at);
  return { text: text ?? '', replaces: text !== undefined, depends: at ? 'text' : depends };
}
const PAGED: Readonly<Record<string, Dependence>> = { PAGE: 'page', SECTION: 'page', NUMPAGES: 'totals', SECTIONPAGES: 'totals',
  STYLEREF: 'text', FILENAME: 'page', DATE: 'nothing', TIME: 'nothing' };
const RANK: Readonly<Record<Dependence, number>> = { nothing: 0, page: 1, totals: 2, text: 3 };

export const chosen = ({ selected, default: initial, entries = [] }: FormField): string => entries[selected ?? (typeof initial === 'number' ? initial : 0)] ?? '';

// A legacy checkbox fills one square of the font's line height, with a fixed inset on all sides. Word 2021,
// measured in four fonts at 6 to 72 points including explicit sizes different from the run (tdf165315).
const INSET = 1.125, BORDER = 0.75, CROSS = 0.5;
const ticked = ({ checked, default: initial }: FormField): boolean => checked ?? initial === true;
export const tickOf = (form: FormField): string => (ticked(form) ? '\u2612' : '\u2610');
function tickBox(embed: FieldStart, form: FormField, style: TextStyle, fonts: Fonts): LayoutInline {
  const { font } = settingOf(style), { ascent, descent } = fontExtent(fonts.metrics(form.size ? { ...font, size: form.size } : font));
  const width = ascent + descent, inset = Math.min(INSET, width / 2), side = width - 2 * inset;
  const frame: PathItem = { type: 'path', path: rectPath({ x: inset, y: inset, width: side, height: side }), stroke: { paint: style.fill, width: BORDER, join: 'round' } };
  return { embed, style, width, ascent, descent, scene: [drawnBox(frame, ticked(form))] };
}

// The same two appearances when filled in, in a PDF.
export function drawnBox(frame: PathItem, checked: boolean): GroupItem {
  const items = [frame];
  if (checked && frame.stroke) {
    const { x, y, width, height } = pathBounds(frame.path), more = (BORDER - CROSS) / 2;
    const left = x - more, right = x + width + more, top = y - more, bottom = y + height + more;
    items.push({ type: 'path', path: [['M', left, top], ['L', right, bottom], ['M', right, top], ['L', left, bottom]], stroke: { paint: frame.stroke.paint, width: CROSS } });
  }
  return { type: 'group', items, tag: { role: 'Figure', alt: checked ? '\u2612' : '\u2610' } };
}

// ---- links ----

// What a HYPERLINK field shows leads somewhere just like a run that is a link itself.
const leading = new WeakMap<FieldStart, { readonly link: TextStyle['link'] }>();
function linkIn(field: FieldStart): TextStyle['link'] {
  let known = leading.get(field);
  if (!known) {
    const { url, anchor } = (fieldName(field.instruction) === 'HYPERLINK' && linkOf(field.instruction)) || {};
    leading.set(field, (known = { link: url ?? anchor ? { ...(url && { url }), ...(anchor && { anchor }) } : undefined }));
  }
  return known.link;
}

const linked = new WeakMap<TextStyle, WeakMap<object, TextStyle>>();
function linkedStyle(style: TextStyle, link: NonNullable<TextStyle['link']>): TextStyle {
  let styles = linked.get(style);
  if (!styles) linked.set(style, (styles = new WeakMap()));
  let result = styles.get(link);
  if (!result) styles.set(link, (result = { ...style, link }));
  return result;
}

// ---- tracked changes ----

// One color for each person, in the order in which their names happen to fall.
const AUTHOR_COLORS: readonly Rgba[] = [[209, 52, 56, 1], [0, 90, 158, 1], [16, 124, 16, 1], [135, 100, 184, 1], [202, 80, 16, 1],
  [3, 131, 135, 1], [194, 57, 179, 1], [122, 117, 116, 1]];

export function authorColor(author = ''): Rgba {
  let hash = 0;
  for (let i = 0; i < author.length; i++) hash = (hash * 31 + author.charCodeAt(i)) | 0;
  return AUTHOR_COLORS[Math.abs(hash) % AUTHOR_COLORS.length]!;
}

const marked = new WeakMap<TextStyle, Map<string, TextStyle>>();

export function markedStyle(style: TextStyle, { inserted, deleted, movedFrom, movedTo }: CharacterProps): TextStyle {
  const gone = deleted ?? movedFrom, revision: Revision | undefined = gone ?? inserted ?? movedTo;
  if (!revision) return style;             // only formatting has changed: there is the bar in the margin
  const key = `${gone ? '-' : '+'}${movedFrom || movedTo ? '>' : ''}${revision.author ?? ''}`;
  let styles = marked.get(style);
  if (!styles) marked.set(style, (styles = new Map()));
  let result = styles.get(key);
  if (!result) {
    const fill = solid(movedFrom || movedTo ? MOVED : authorColor(revision.author)), double = movedFrom !== undefined
      || movedTo !== undefined;
    styles.set(key, (result = { ...style, fill, ...(gone ? { strike: double ? 'double' as const : 'single' as const }
      : { underline: { style: double ? 'double' as const : 'single' as const } }) }));
  }
  return result;
}
const MOVED: Rgba = [16, 124, 16, 1];

// ---- what is in it ----

export interface Contents {
  readonly floats: readonly { readonly offset: number; readonly drawing: InlineDrawing }[];
  readonly notes: readonly { readonly offset: number; readonly note: Note }[];
  readonly clears: readonly { readonly offset: number; readonly side: ClearingBreak['side'] }[];
}

// What stands in paragraphs that layout has to place elsewhere on the page.
export function contentsOf(paragraphs: readonly Paragraph[], shown: (props: CharacterProps) => boolean): Contents {
  const floats: { offset: number; drawing: InlineDrawing }[] = [], notes: { offset: number; note: Note }[] = [],
    clears: { offset: number; side: ClearingBreak['side'] }[] = [];
  let offset = 0;
  for (const { content } of paragraphs) {
    for (const inline of content) {
      const embed: Embed | undefined = inline.embed;
      if (embed && shown(inline.props)) {
        if (embed.type === 'drawing' && (embed as InlineDrawing).anchor) floats.push({ offset, drawing: embed as InlineDrawing });
        else if (embed.type === 'footnote') notes.push({ offset, note: embed as Note });
        else if (embed.type === 'clearingBreak') clears.push({ offset, side: (embed as ClearingBreak).side });
      }
      offset += inlineLength(inline);
    }
    offset++;
  }
  return { floats, notes, clears };
}
