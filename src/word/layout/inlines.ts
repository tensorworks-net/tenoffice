// The content of a paragraph as the text engine takes it: runs with their styles resolved, objects with their sizes,
// fields with what they say on this page, and nothing of what is hidden, or deleted when the final text is wanted.
import type { Rgba } from '../../core/color.ts';
import { solid } from '../../core/paint/scene.ts';
import type { LayoutInline, TextStyle } from '../../core/text/layout.ts';
import type { CharacterProps, Revision, TabStop } from '../../core/text/properties.ts';
import { inlineLength, type Embed, type Paragraph } from '../../core/text/text.ts';
import type { FieldStart, FormField, InlineDrawing, Note, WordEmbed } from '../model.ts';
import { fieldName, pageField } from './fields.ts';
import type { PageFacts } from './format.ts';

// Which version of a document with tracked changes is shown: with all of them marked, as it will be if they are
// accepted (`simple` with bars beside the lines that change), or as it was.
export type Markup = 'all' | 'simple' | 'final' | 'original';

export interface InlineContext {
  readonly markup: Markup;
  readonly fieldCodes: boolean;
  style(props: CharacterProps): { readonly style: TextStyle; readonly hidden: boolean };
  noteNumber(note: Note, facts: PageFacts): string;
  readonly ownNumber?: string;             // of the note this text is in
  object(embed: WordEmbed, style: TextStyle, width: number): Extents | undefined; // its size, if it is one that takes room
}
export interface Extents {
  readonly width: number;
  readonly ascent: number;
  readonly descent: number;
}

export interface BuiltInlines {
  readonly inlines: readonly LayoutInline[];
  readonly dynamic: boolean;               // some of it depends on the page, or the width of the column
}

export const isShown = ({ inserted, deleted, movedFrom, movedTo }: CharacterProps, markup: Markup): boolean =>
  markup === 'all' || (markup === 'original' ? !(inserted ?? movedTo) : !(deleted ?? movedFrom));
export const isChanged = ({ inserted, deleted, movedFrom, movedTo, formatChange }: CharacterProps): boolean => (inserted ?? deleted ?? movedFrom ?? movedTo ?? formatChange) !== undefined;

export function buildInlines(paragraphs: readonly Paragraph[], context: InlineContext, facts: PageFacts, width: number): BuiltInlines {
  const inlines: LayoutInline[] = [];
  let dynamic = false, covered = 0;        // within how many fields whose result is replaced by something else
  const open: boolean[] = [];              // for each field that has begun: whether it is such a one
  const { markup } = context;

  for (const [index, { content, mark }] of paragraphs.entries()) {
    for (const inline of content) {
      const { props } = inline, { style: plain, hidden: unseen } = context.style(props);
      const style = markup === 'all' && isChanged(props) ? markedStyle(plain, props) : plain;
      const hidden = unseen || !isShown(props, markup) || covered > 0;
      if (inline.text !== undefined) {
        inlines.push(hidden ? { text: inline.text, style, hidden: true } : { text: inline.text, style });
        continue;
      }
      const embed = inline.embed as WordEmbed;
      if (embed.type === 'fieldStart') {
        const shown = hidden ? undefined : fieldText(embed, context, facts);
        open.push(shown?.replaces === true);
        if (shown?.replaces) covered++;
        dynamic ||= shown?.dynamic === true;
        inlines.push(shown?.text ? { embed, style, shows: shown.text } : { embed, style });
        continue;
      }
      if (embed.type === 'fieldEnd') {
        if (open.pop()) covered--;
        inlines.push({ embed, style });
        continue;
      }
      if (hidden) { inlines.push({ embed, style }); continue; }
      const made = object(embed, style, context, facts, width);
      dynamic ||= embed.type === 'positionedTab' || ((embed.type === 'footnote' || embed.type === 'endnote') && facts.noteNumber !== undefined);
      inlines.push(made);
    }
    // The hidden mark between two paragraphs shown as one keeps its place in the count.
    if (index < paragraphs.length - 1) inlines.push({ text: ' ', style: context.style(mark ?? {}).style, hidden: true });
  }
  return { inlines, dynamic };
}

function object(embed: WordEmbed, style: TextStyle, context: InlineContext, facts: PageFacts, width: number): LayoutInline {
  switch (embed.type) {
    case 'footnote': case 'endnote': return { embed, style, shows: context.noteNumber(embed, facts) };
    case 'noteMark': return context.ownNumber ? { embed, style, shows: context.ownNumber } : { embed, style };
    case 'positionedTab': return { embed, style, tab: { at: embed.align === 'left' ? 0 : embed.align === 'center' ? width / 2 : width, align: ALIGN[embed.align], ...(embed.leader && { leader: embed.leader as NonNullable<TabStop['leader']> }) } };
    case 'clearingBreak': return { text: '\v', style };
    default: {
      const size = context.object(embed, style, width);
      return size ? { embed, style, ...size } : { embed, style };
    }
  }
}
const ALIGN = { left: 'start', center: 'center', right: 'end' } as const;

// ---- fields ----

interface FieldText {
  readonly text: string;
  readonly replaces: boolean;              // instead of the result that is in the document
  readonly dynamic?: boolean;
}

function fieldText(field: FieldStart, context: InlineContext, facts: PageFacts): FieldText | undefined {
  if (context.fieldCodes) return { text: `{ ${field.instruction.trim()} }`, replaces: true };
  if (field.form && field.form.type !== 'text') return { text: formText(field.form), replaces: true };
  const text = pageField(field.instruction, facts);
  return text === undefined ? (PAGED.has(fieldName(field.instruction)) ? { text: '', replaces: false, dynamic: true } : undefined) : { text, replaces: true, dynamic: true };
}
const PAGED: ReadonlySet<string> = new Set(['PAGE', 'NUMPAGES', 'SECTION', 'SECTIONPAGES']);

function formText({ type, checked, default: initial, entries = [] }: FormField): string {
  if (type === 'checkbox') return checked ?? initial === true ? '\u2612' : '\u2610';
  return entries[typeof initial === 'number' ? initial : 0] ?? '';
}

// ---- tracked changes ----

// One color for each person, in the order in which their names happen to fall.
const AUTHOR_COLORS: readonly Rgba[] = [[209, 52, 56, 1], [0, 90, 158, 1], [16, 124, 16, 1], [135, 100, 184, 1], [202, 80, 16, 1], [3, 131, 135, 1], [194, 57, 179, 1], [122, 117, 116, 1]];

export function authorColor(author = ''): Rgba {
  let hash = 0;
  for (let i = 0; i < author.length; i++) hash = (hash * 31 + author.charCodeAt(i)) | 0;
  return AUTHOR_COLORS[Math.abs(hash) % AUTHOR_COLORS.length]!;
}

const marked = new WeakMap<TextStyle, Map<string, TextStyle>>();

function markedStyle(style: TextStyle, { inserted, deleted, movedFrom, movedTo }: CharacterProps): TextStyle {
  const gone = deleted ?? movedFrom, revision: Revision | undefined = gone ?? inserted ?? movedTo;
  if (!revision) return style;             // only formatting has changed: there is the bar in the margin
  const key = `${gone ? '-' : '+'}${movedFrom || movedTo ? '>' : ''}${revision.author ?? ''}`;
  let styles = marked.get(style);
  if (!styles) marked.set(style, (styles = new Map()));
  let result = styles.get(key);
  if (!result) {
    const fill = solid(movedFrom || movedTo ? MOVED : authorColor(revision.author)), double = movedFrom !== undefined || movedTo !== undefined;
    styles.set(key, (result = { ...style, fill, ...(gone ? { strike: double ? 'double' as const : 'single' as const } : { underline: { style: double ? 'double' as const : 'single' as const } }) }));
  }
  return result;
}
const MOVED: Rgba = [16, 124, 16, 1];

// ---- what is in it ----

export interface Contents {
  readonly floats: readonly { readonly offset: number; readonly drawing: InlineDrawing }[];
  readonly notes: readonly { readonly offset: number; readonly note: Note }[];
}

// What stands in paragraphs that layout has to place elsewhere on the page.
export function contentsOf(paragraphs: readonly Paragraph[], shown: (props: CharacterProps) => boolean): Contents {
  const floats: { offset: number; drawing: InlineDrawing }[] = [], notes: { offset: number; note: Note }[] = [];
  let offset = 0;
  for (const { content } of paragraphs) {
    for (const inline of content) {
      const embed: Embed | undefined = inline.embed;
      if (embed && shown(inline.props)) {
        if (embed.type === 'drawing' && (embed as InlineDrawing).anchor) floats.push({ offset, drawing: embed as InlineDrawing });
        else if (embed.type === 'footnote') notes.push({ offset, note: embed as Note });
      }
      offset += inlineLength(inline);
    }
    offset++;
  }
  return { floats, notes };
}
